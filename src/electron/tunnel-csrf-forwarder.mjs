import http from 'node:http';
import { REMOTE_TUNNEL_STREAM_KIND, matchTunnelRoute } from '@nimiplatform/kit/shell/electron/main';
import { SILLYTAVERN_TUNNEL_ROUTES } from './tunnel-routes.mjs';

const DEFAULT_MAX_RETRYABLE_BODY_BYTES = 16 * 1024 * 1024;
const MAX_CSRF_ERROR_INSPECT_BYTES = 16 * 1024;
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const STRIPPED_UPSTREAM_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'cookie',
  'authorization',
  'x-csrf-token',
  'accept-encoding',
  'content-length',
]);

const STRIPPED_DOWNSTREAM_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'set-cookie',
]);

function parseLoopbackTargetOrigin(targetOrigin) {
  const parsed = new URL(targetOrigin);
  const host = parsed.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '::1'].includes(host)
    || !parsed.port
    || parsed.username
    || parsed.password
  ) {
    throw new Error(`Tunnel CSRF forwarder requires a loopback HTTP target origin: ${targetOrigin}`);
  }
  return parsed;
}

function hasTraversalSegment(pathname) {
  return pathname.split('/').some((seg) => seg === '.' || seg === '..');
}

function isSafeTunnelPathname(pathname) {
  if (!pathname || !pathname.startsWith('/')) return false;
  const lower = pathname.toLowerCase();
  if (
    lower.includes('%2e')
    || lower.includes('%2f')
    || lower.includes('%5c')
    || pathname.includes('//')
    || pathname.includes('\\')
    || hasTraversalSegment(pathname)
  ) {
    return false;
  }
  try {
    const decoded = decodeURIComponent(pathname);
    if (decoded.includes('//') || decoded.includes('\\') || decoded.includes('\0') || hasTraversalSegment(decoded)) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

function stripAnsi(text) {
  return text.replace(/\x1b\[[0-9;]*m/gu, '');
}

function isCsrfMismatchBody(text) {
  const clean = stripAnsi(text);
  return /\binvalid\s+csrf\s+token\b|\bebadcsrftoken\b|\bcsrf\b/iu.test(clean);
}

function applySetCookieHeaders(cookieJar, rawSetCookie) {
  if (!rawSetCookie) return;
  const list = Array.isArray(rawSetCookie) ? rawSetCookie : [rawSetCookie];
  for (const line of list) {
    if (typeof line !== 'string') continue;
    const firstPart = line.split(';', 1)[0] ?? '';
    const separator = firstPart.indexOf('=');
    if (separator < 1) continue;
    const name = firstPart.slice(0, separator).trim();
    const value = firstPart.slice(separator + 1).trim();
    if (!name) continue;
    if (
      !value
      || /;\s*max-age\s*=\s*0(?:;|$)/iu.test(line)
      || /;\s*expires\s*=\s*thu,\s*01\s+jan\s+1970/iu.test(line)
    ) {
      cookieJar.delete(name);
    } else {
      cookieJar.set(name, value);
    }
  }
}

function serializeCookieJar(cookieJar) {
  if (cookieJar.size === 0) return '';
  return [...cookieJar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function sanitizeDownstreamResponseHeaders(rawHeaders) {
  /** @type {import('node:http').OutgoingHttpHeaders} */
  const out = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (STRIPPED_DOWNSTREAM_RESPONSE_HEADERS.has(lower)) continue;
    out[lower] = value;
  }
  return out;
}

/**
 * @param {import('node:http').IncomingHttpHeaders} incomingHeaders
 * @param {string} targetHost
 * @param {{cookieHeader?: string, csrfToken?: string, contentLength?: number}} [options]
 * @returns {import('node:http').OutgoingHttpHeaders}
 */
function buildUpstreamRequestHeaders(incomingHeaders, targetHost, { cookieHeader, csrfToken, contentLength } = {}) {
  /** @type {import('node:http').OutgoingHttpHeaders} */
  const out = {};
  for (const [key, value] of Object.entries(incomingHeaders)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (STRIPPED_UPSTREAM_REQUEST_HEADERS.has(lower)) continue;
    out[lower] = value;
  }
  out.host = targetHost;
  out['accept-encoding'] = 'identity';
  if (cookieHeader) out.cookie = cookieHeader;
  if (csrfToken) out['x-csrf-token'] = csrfToken;
  if (contentLength !== undefined) out['content-length'] = String(contentLength);
  return out;
}

function readStreamCapped(stream, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    stream.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (total + buf.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(buf.subarray(0, remaining));
        stream.pause();
        finish(resolve, { complete: false, buffer: Buffer.concat(chunks), overflowChunk: remaining > 0 ? buf.subarray(remaining) : buf });
        return;
      }
      chunks.push(buf);
      total += buf.byteLength;
    });
    stream.once('end', () => finish(resolve, { complete: true, buffer: Buffer.concat(chunks), overflowChunk: null }));
    stream.once('error', (error) => finish(reject, error));
  });
}

/**
 * Single-account Host HTTP forwarder placed in front of `bridge.startLocalAppTunnel`.
 *
 * `local-app-tunnel-proxy` strips `Cookie` and `Set-Cookie` across DC2 by contract,
 * whereas SillyTavern's Express server enforces `cookie-session` + `csrf-sync` on
 * every mutating request. This loopback-only forwarder owns a single-account cookie
 * jar and CSRF token synchronized with `/csrf-token` on the local business server,
 * injects `Cookie` + `X-CSRF-Token` on tunneled requests, strips `Set-Cookie` from
 * responses, retries once on a 403 CSRF mismatch, and wipes its jar on invalidation
 * or tunnel close.
 */
export async function createSillyTavernTunnelCsrfForwarder({
  targetOrigin,
  routes = SILLYTAVERN_TUNNEL_ROUTES,
  maxRetryableBodyBytes = DEFAULT_MAX_RETRYABLE_BODY_BYTES,
}) {
  const targetUrl = parseLoopbackTargetOrigin(targetOrigin);
  const targetHostname = targetUrl.hostname.replace(/^\[|\]$/gu, '');
  const targetPort = Number(targetUrl.port);
  const cookieJar = new Map();
  const activeSockets = new Set();
  const activeUpstreamRequests = new Set();
  let csrfToken = '';
  let csrfRefreshPromise = null;
  let csrfForceRefreshPromise = null;
  let sessionEpoch = 0;
  let closed = false;

  function clearSession() {
    sessionEpoch += 1;
    cookieJar.clear();
    csrfToken = '';
    csrfRefreshPromise = null;
    csrfForceRefreshPromise = null;
  }

  /**
   * @param {{method: string, pathAndQuery: string, headers: import('node:http').OutgoingHttpHeaders, bodyBuffer?: Buffer}} request
   * @returns {Promise<import('node:http').IncomingMessage>}
   */
  function requestUpstream({ method, pathAndQuery, headers, bodyBuffer }) {
    return new Promise((resolve, reject) => {
      if (closed) {
        reject(new Error('Tunnel CSRF forwarder is closed.'));
        return;
      }
      const upstreamReq = http.request({
        hostname: targetHostname,
        port: targetPort,
        method,
        path: pathAndQuery,
        headers,
      }, (upstreamRes) => {
        activeUpstreamRequests.delete(upstreamReq);
        resolve(upstreamRes);
      });
      activeUpstreamRequests.add(upstreamReq);
      upstreamReq.once('error', (error) => {
        activeUpstreamRequests.delete(upstreamReq);
        reject(error);
      });
      if (bodyBuffer !== undefined) {
        upstreamReq.end(bodyBuffer);
      } else {
        upstreamReq.end();
      }
    });
  }

  async function fetchCsrfFromUpstream(requestEpoch, { clearBeforeFetch = false } = {}) {
    if (clearBeforeFetch && requestEpoch === sessionEpoch) {
      cookieJar.clear();
      csrfToken = '';
    }
    const headers = {
      host: targetUrl.host,
      accept: 'application/json',
      'accept-encoding': 'identity',
    };
    const cookieHeader = serializeCookieJar(cookieJar);
    if (cookieHeader) headers.cookie = cookieHeader;

    const upstreamRes = await requestUpstream({
      method: 'GET',
      pathAndQuery: '/csrf-token',
      headers,
    });
    const chunks = [];
    for await (const chunk of upstreamRes) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyBuffer = Buffer.concat(chunks);
    const statusCode = upstreamRes.statusCode ?? 502;
    if (requestEpoch === sessionEpoch) {
      applySetCookieHeaders(cookieJar, upstreamRes.headers['set-cookie']);
    }
    const responseHeaders = sanitizeDownstreamResponseHeaders(upstreamRes.headers);
    let parsedToken = '';
    if (statusCode === 200) {
      try {
        const json = JSON.parse(bodyBuffer.toString('utf8'));
        if (typeof json?.token === 'string' && json.token) {
          parsedToken = json.token;
          if (requestEpoch === sessionEpoch) {
            csrfToken = parsedToken;
          }
        }
      } catch {
        // Leave parsedToken empty; caller decides whether to fail.
      }
    }
    return { statusCode, headers: responseHeaders, bodyBuffer, token: parsedToken };
  }

  async function ensureCsrfToken({ forceRefresh = false, rejectedToken = '' } = {}) {
    const requestEpoch = sessionEpoch;
    if (!forceRefresh && csrfToken && (cookieJar.size > 0 || csrfToken === 'disabled')) {
      return { token: csrfToken, epoch: requestEpoch };
    }
    if (forceRefresh && rejectedToken && csrfToken && csrfToken !== rejectedToken && (cookieJar.size > 0 || csrfToken === 'disabled')) {
      return { token: csrfToken, epoch: requestEpoch };
    }
    if (forceRefresh && csrfForceRefreshPromise) {
      const shared = await csrfForceRefreshPromise;
      if (!shared.token) throw new Error('SillyTavern did not return a CSRF token.');
      return { token: shared.token, epoch: requestEpoch };
    }
    if (!forceRefresh && csrfRefreshPromise) {
      const shared = await csrfRefreshPromise;
      if (!shared.token) throw new Error('SillyTavern did not return a CSRF token.');
      return { token: shared.token, epoch: requestEpoch };
    }
    const refreshWork = (async () => {
      let result = await fetchCsrfFromUpstream(requestEpoch, { clearBeforeFetch: false });
      if (forceRefresh && (!result.token || (rejectedToken && result.token === rejectedToken))) {
        // The existing cookie session returned the same rejected token or failed;
        // reset the single-account cookie jar and fetch a fresh session + CSRF token.
        result = await fetchCsrfFromUpstream(requestEpoch, { clearBeforeFetch: true });
      }
      return result;
    })();
    csrfRefreshPromise = refreshWork;
    if (forceRefresh) csrfForceRefreshPromise = refreshWork;
    try {
      const result = await refreshWork;
      if (!result.token) {
        throw new Error(`SillyTavern /csrf-token failed (${result.statusCode}).`);
      }
      return { token: result.token, epoch: requestEpoch };
    } finally {
      if (csrfRefreshPromise === refreshWork) {
        csrfRefreshPromise = null;
      }
      if (csrfForceRefreshPromise === refreshWork) {
        csrfForceRefreshPromise = null;
      }
    }
  }

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{method: string, pathAndQuery: string, csrfTokenToUse: string, initialChunks?: Buffer[], requestEpoch: number}} request
   */
  function pipeStreamingUpstream(req, res, { method, pathAndQuery, csrfTokenToUse, initialChunks = [], requestEpoch }) {
    const headers = buildUpstreamRequestHeaders(req.headers, targetUrl.host, {
      cookieHeader: serializeCookieJar(cookieJar),
      csrfToken: csrfTokenToUse,
    });
    if (req.headers['content-length'] !== undefined) {
      headers['content-length'] = req.headers['content-length'];
    }
    const upstreamReq = http.request({
      hostname: targetHostname,
      port: targetPort,
      method,
      path: pathAndQuery,
      headers,
    }, (upstreamRes) => {
      activeUpstreamRequests.delete(upstreamReq);
      if (requestEpoch === sessionEpoch) {
        applySetCookieHeaders(cookieJar, upstreamRes.headers['set-cookie']);
      }
      const statusCode = upstreamRes.statusCode ?? 502;
      const responseHeaders = sanitizeDownstreamResponseHeaders(upstreamRes.headers);
      res.writeHead(statusCode, responseHeaders);
      upstreamRes.pipe(res);
      upstreamRes.once('error', () => {
        res.destroy();
      });
    });
    activeUpstreamRequests.add(upstreamReq);
    upstreamReq.once('error', () => {
      activeUpstreamRequests.delete(upstreamReq);
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'SillyTavern local server is unavailable.' }));
      } else {
        res.destroy();
      }
    });
    req.once('aborted', () => upstreamReq.destroy());
    for (const chunk of initialChunks) {
      if (chunk && chunk.byteLength > 0) upstreamReq.write(chunk);
    }
    req.resume();
    req.pipe(upstreamReq);
  }

const REJECTED_BROWSER_HEADERS = new Set(['origin', 'referer', 'cookie', 'authorization']);

function isLoopbackAddress(remoteAddress) {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::ffff:127.0.0.1' || remoteAddress === '::1';
}

function hasForbiddenBrowserHeader(headers) {
  for (const key of Object.keys(headers || {})) {
    const lower = key.toLowerCase();
    if (REJECTED_BROWSER_HEADERS.has(lower) || lower.startsWith('sec-fetch-')) {
      return true;
    }
  }
  return false;
}

  async function handleRequest(req, res) {
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: 'Loopback access only.' }));
      return;
    }
    if (!boundHost || req.headers.host !== boundHost) {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: 'Invalid Host header.' }));
      return;
    }
    if (hasForbiddenBrowserHeader(req.headers)) {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: 'Browser-originated requests are not permitted.' }));
      return;
    }
    const rawUrl = typeof req.url === 'string' ? req.url : '';
    const rawPathname = rawUrl.split(/[?#]/u, 1)[0] || '';
    if (!rawPathname.startsWith('/') || !isSafeTunnelPathname(rawPathname)) {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: 'Tunnel route is not permitted.' }));
      return;
    }
    const method = (req.method || 'GET').toUpperCase();
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl || '/', targetUrl.origin);
    } catch {
      res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: 'Invalid request URL.' }));
      return;
    }
    const pathname = parsedUrl.pathname;
    const pathAndQuery = `${pathname}${parsedUrl.search}`;

    if (
      pathname !== rawPathname
      || !isSafeTunnelPathname(pathname)
      || !matchTunnelRoute(routes, REMOTE_TUNNEL_STREAM_KIND.HTTP, method, pathname)
    ) {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: 'Tunnel route is not permitted.' }));
      return;
    }

    const requestEpoch = sessionEpoch;

    // Dedicated serialized handling for GET /csrf-token so the client and the
    // Host forwarder cookie jar stay strictly synchronized.
    if (method === 'GET' && pathname === '/csrf-token') {
      try {
        const result = csrfRefreshPromise
          ? await csrfRefreshPromise
          : await (async () => {
              const work = fetchCsrfFromUpstream(requestEpoch, { clearBeforeFetch: false });
              csrfRefreshPromise = work;
              try {
                return await work;
              } finally {
                if (csrfRefreshPromise === work) csrfRefreshPromise = null;
              }
            })();
        res.writeHead(result.statusCode, {
          ...result.headers,
          'content-length': String(result.bodyBuffer.byteLength),
        });
        res.end(result.bodyBuffer);
      } catch {
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ error: 'Failed to read SillyTavern CSRF token.' }));
        }
      }
      return;
    }

    if (SAFE_HTTP_METHODS.has(method)) {
      try {
        const headers = buildUpstreamRequestHeaders(req.headers, targetUrl.host, {
          cookieHeader: serializeCookieJar(cookieJar),
        });
        const upstreamRes = await requestUpstream({
          method,
          pathAndQuery,
          headers,
        });
        if (requestEpoch === sessionEpoch) {
          applySetCookieHeaders(cookieJar, upstreamRes.headers['set-cookie']);
        }
        const statusCode = upstreamRes.statusCode ?? 502;
        const responseHeaders = sanitizeDownstreamResponseHeaders(upstreamRes.headers);
        res.writeHead(statusCode, responseHeaders);
        if (method === 'HEAD') {
          upstreamRes.resume();
          res.end();
        } else {
          upstreamRes.pipe(res);
        }
      } catch {
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ error: 'SillyTavern local server is unavailable.' }));
        }
      }
      return;
    }

    // Mutating HTTP request: ensure CSRF token + session cookie are ready first.
    let activeToken;
    try {
      const ensured = await ensureCsrfToken();
      activeToken = ensured.token;
    } catch {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'Failed to prepare SillyTavern CSRF session.' }));
      }
      return;
    }

    const declaredLength = req.headers['content-length'] !== undefined
      ? Number(req.headers['content-length'])
      : NaN;
    if (Number.isFinite(declaredLength) && declaredLength > maxRetryableBodyBytes) {
      pipeStreamingUpstream(req, res, {
        method,
        pathAndQuery,
        csrfTokenToUse: activeToken,
        requestEpoch,
      });
      return;
    }

    let bodyRead;
    try {
      bodyRead = await readStreamCapped(req, maxRetryableBodyBytes);
    } catch {
      if (!res.headersSent) {
        res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'Request body stream aborted.' }));
      }
      return;
    }

    if (!bodyRead.complete) {
      pipeStreamingUpstream(req, res, {
        method,
        pathAndQuery,
        csrfTokenToUse: activeToken,
        initialChunks: [bodyRead.buffer, bodyRead.overflowChunk],
        requestEpoch,
      });
      return;
    }

    const bodyBuffer = bodyRead.buffer;
    const sendBufferedAttempt = async (tokenForAttempt) => {
      const headers = buildUpstreamRequestHeaders(req.headers, targetUrl.host, {
        cookieHeader: serializeCookieJar(cookieJar),
        csrfToken: tokenForAttempt,
        contentLength: bodyBuffer.byteLength,
      });
      return requestUpstream({
        method,
        pathAndQuery,
        headers,
        bodyBuffer,
      });
    };

    try {
      let upstreamRes = await sendBufferedAttempt(activeToken);
      if (requestEpoch === sessionEpoch) {
        applySetCookieHeaders(cookieJar, upstreamRes.headers['set-cookie']);
      }

      if ((upstreamRes.statusCode ?? 0) === 403 && requestEpoch === sessionEpoch) {
        const inspect = await readStreamCapped(upstreamRes, MAX_CSRF_ERROR_INSPECT_BYTES);
        if (isCsrfMismatchBody(inspect.buffer.toString('utf8'))) {
          upstreamRes.resume();
          const refreshed = await ensureCsrfToken({ forceRefresh: true, rejectedToken: activeToken });
          upstreamRes = await sendBufferedAttempt(refreshed.token);
          if (requestEpoch === sessionEpoch) {
            applySetCookieHeaders(cookieJar, upstreamRes.headers['set-cookie']);
          }
        } else {
          // Non-CSRF 403 (e.g., invalid business credentials): forward verbatim without retrying.
          const responseHeaders = sanitizeDownstreamResponseHeaders(upstreamRes.headers);
          res.writeHead(403, responseHeaders);
          if (inspect.buffer.byteLength > 0) res.write(inspect.buffer);
          if (inspect.overflowChunk && inspect.overflowChunk.byteLength > 0) res.write(inspect.overflowChunk);
          if (inspect.complete) {
            res.end();
          } else {
            upstreamRes.resume();
            upstreamRes.pipe(res);
          }
          return;
        }
      }

      const statusCode = upstreamRes.statusCode ?? 502;
      if (
        method === 'POST'
        && pathname === '/api/users/logout'
        && statusCode >= 200
        && statusCode < 300
        && requestEpoch === sessionEpoch
      ) {
        csrfToken = '';
      }
      const responseHeaders = sanitizeDownstreamResponseHeaders(upstreamRes.headers);
      res.writeHead(statusCode, responseHeaders);
      upstreamRes.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'SillyTavern local server is unavailable.' }));
      }
    }
  }

  let boundHost = '';
  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  server.on('upgrade', (_req, socket) => {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
  });

  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.once('close', () => activeSockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(undefined);
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind SillyTavern tunnel CSRF forwarder port.');
  }
  boundHost = `127.0.0.1:${address.port}`;
  const origin = `http://${boundHost}`;

  return Object.freeze({
    origin,
    clearSession,
    get cookieCount() {
      return cookieJar.size;
    },
    get hasCsrfToken() {
      return csrfToken.length > 0;
    },
    async close() {
      if (closed) return;
      closed = true;
      clearSession();
      for (const upstreamReq of activeUpstreamRequests) {
        upstreamReq.destroy();
      }
      activeUpstreamRequests.clear();
      for (const socket of activeSockets) {
        socket.destroy();
      }
      activeSockets.clear();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  });
}
