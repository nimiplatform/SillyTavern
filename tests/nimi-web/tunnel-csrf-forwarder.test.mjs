import { test } from 'node:test';
import assert from 'node:assert/strict';
import http, { createServer } from 'node:http';
import express from 'express';
import cookieSession from 'cookie-session';
import { csrfSync } from 'csrf-sync';
import { REMOTE_TUNNEL_STREAM_KIND, matchTunnelRoute } from '@nimiplatform/kit/shell/electron/main';
import { SILLYTAVERN_TUNNEL_ROUTES } from '../../src/electron/tunnel-routes.mjs';
import { createSillyTavernTunnelCsrfForwarder } from '../../src/electron/tunnel-csrf-forwarder.mjs';

/**
 * @param {string} urlString
 * @param {{method?: string, headers?: import('node:http').OutgoingHttpHeaders, body?: string | Buffer}} [options]
 */
function localHttpRequest(urlString, { method = 'GET', headers = {}, body } = {}) {
    const target = new URL(urlString);
    const originPrefix = /^https?:\/\/[^/?#]+/u.exec(urlString)?.[0];
    const requestPath = originPrefix ? (urlString.slice(originPrefix.length) || '/') : `${target.pathname}${target.search}`;
    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: target.hostname,
            port: Number(target.port),
            method,
            path: requestPath,
            headers,
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                resolve({
                    status: res.statusCode ?? 0,
                    headers: {
                        get(name) {
                            const value = res.headers[name.toLowerCase()];
                            return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value;
                        },
                    },
                    async text() {
                        return raw;
                    },
                    async json() {
                        return JSON.parse(raw);
                    },
                });
            });
        });
        req.on('error', reject);
        if (body !== undefined) req.write(body);
        req.end();
    });
}

async function createUpstreamFixture(t) {
    const saved = [];
    const seenPaths = [];
    let csrfGeneration = 1;
    let loginAttempts = 0;
    let csrfFetches = 0;

    const app = express();
    app.use((req, _res, next) => {
        seenPaths.push(`${req.method} ${req.path}`);
        next();
    });
    app.use(cookieSession({
        name: 'st-test-session',
        secret: 'unit-test-cookie-secret-only',
        httpOnly: true,
        sameSite: 'lax',
    }));

    /** @param {import('express').Request} req */
    function session(req) {
        assert.ok(req.session);
        return req.session;
    }

    const csrf = csrfSync({
        getTokenFromState: (req) => session(req).csrfToken,
        storeTokenInState: (req, token) => {
            session(req).csrfToken = token;
            session(req).csrfGeneration = csrfGeneration;
        },
        getTokenFromRequest: (req) => req.headers['x-csrf-token']?.toString(),
    });

    app.get('/csrf-token', (req, res) => {
        csrfFetches += 1;
        if (session(req).csrfGeneration !== csrfGeneration) {
            session(req).csrfToken = undefined;
        }
        const token = csrf.generateToken(req, session(req).csrfGeneration !== csrfGeneration);
        session(req).csrfGeneration = csrfGeneration;
        res.json({ token });
    });

    app.get('/version', (_req, res) => {
        res.json({ pkgVersion: '1.19.9-test' });
    });

    app.get('/api/users/me', (req, res) => {
        res.json({ handle: session(req).handle || 'default-user' });
    });

    app.get('/characters/:file', (req, res) => {
        res.json({ file: req.params.file });
    });

    app.use((req, res, next) => {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        if (session(req).csrfGeneration !== csrfGeneration) {
            return res.status(403).send('\x1b[31mInvalid CSRF token. Please refresh the page and try again.\x1b[39m');
        }
        return csrf.csrfSynchronisedProtection(req, res, next);
    });

    app.use(express.raw({ type: () => true, limit: '20mb' }));

    app.post('/api/ping', (_req, res) => res.sendStatus(204));

    app.post('/api/users/login', (req, res) => {
        loginAttempts += 1;
        const body = JSON.parse(Buffer.from(req.body).toString('utf8'));
        if (body.password !== 'correct-password') {
            return res.status(403).json({ error: 'Incorrect credentials' });
        }
        session(req).handle = body.handle;
        return res.json({ handle: body.handle });
    });

    app.post('/api/users/logout', (req, res) => {
        req.session = null;
        return res.sendStatus(204);
    });

    app.post('/api/chats/save', (req, res) => {
        saved.push(Buffer.from(req.body));
        res.json({ saved: true, size: req.body.length });
    });

    app.post('/api/search/:provider', (_req, res) => res.json({ leaked: true }));
    app.post('/api/tokenizers/remote/:provider/:action', (_req, res) => res.json({ leaked: true }));
    app.post('/api/extensions/version', (_req, res) => res.json({ leaked: true }));

    app.use((error, _req, res, _next) => {
        res.status(error.status || 500).send(`\x1b[31m${error.message}\x1b[39m`);
    });

    const server = createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const targetOrigin = `http://127.0.0.1:${address.port}`;
    const forwarder = await createSillyTavernTunnelCsrfForwarder({
        targetOrigin,
        routes: SILLYTAVERN_TUNNEL_ROUTES,
    });

    t.after(async () => {
        await forwarder.close();
        await new Promise((resolve) => server.close(resolve));
    });

    return {
        forwarder,
        saved,
        seenPaths,
        rotateCsrfGeneration() {
            csrfGeneration += 1;
        },
        getLoginAttempts: () => loginAttempts,
        getCsrfFetches: () => csrfFetches,
    };
}

test('Host CSRF forwarder injects X-CSRF-Token and session cookie on POSTs, strips set-cookie, and handles concurrent requests', async (t) => {
    const { forwarder, saved, getCsrfFetches } = await createUpstreamFixture(t);

    // Concurrent POSTs before any client-side GET /csrf-token all succeed without 403.
    const payloads = ['{"chat":1}', '{"chat":2}', '{"chat":3}', '{"chat":4}'];
    const responses = await Promise.all(payloads.map((body) => localHttpRequest(`${forwarder.origin}/api/chats/save`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-csrf-token': 'stale-or-missing-client-token',
        },
        body,
    })));

    for (const res of responses) {
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('set-cookie'), null);
        const json = await res.json();
        assert.equal(json.saved, true);
    }
    assert.equal(saved.length, 4);
    assert.equal(getCsrfFetches(), 1, 'concurrent POSTs should share one serialized /csrf-token bootstrap');

    // GET /csrf-token also succeeds and strips set-cookie from the downstream response.
    const csrfRes = await localHttpRequest(`${forwarder.origin}/csrf-token`);
    assert.equal(csrfRes.status, 200);
    assert.equal(csrfRes.headers.get('set-cookie'), null);
    const csrfData = await csrfRes.json();
    assert.equal(typeof csrfData.token, 'string');
    assert.ok(csrfData.token.length > 0);

    // POST /api/ping succeeds with 204.
    const pingRes = await localHttpRequest(`${forwarder.origin}/api/ping`, { method: 'POST' });
    assert.equal(pingRes.status, 204);
    assert.equal(pingRes.headers.get('set-cookie'), null);
});

test('Host CSRF forwarder retries once on 403 CSRF mismatch and never retries non-CSRF 403 responses', async (t) => {
    const { forwarder, saved, rotateCsrfGeneration, getLoginAttempts } = await createUpstreamFixture(t);

    const first = await localHttpRequest(`${forwarder.origin}/api/chats/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ step: 'initial' }),
    });
    assert.equal(first.status, 200);
    assert.equal(saved.length, 1);

    // Rotate upstream CSRF state so the cached token triggers a 403 CSRF mismatch.
    rotateCsrfGeneration();
    const afterRotate = await localHttpRequest(`${forwarder.origin}/api/chats/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ step: 'after-rotate' }),
    });
    assert.equal(afterRotate.status, 200);
    assert.equal(afterRotate.headers.get('set-cookie'), null);
    assert.equal(saved.length, 2);
    assert.deepEqual(JSON.parse(saved[1].toString('utf8')), { step: 'after-rotate' });

    // Non-CSRF 403 (incorrect login password) must be forwarded once without retrying.
    const badLogin = await localHttpRequest(`${forwarder.origin}/api/users/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle: 'alice', password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 403);
    assert.equal(badLogin.headers.get('set-cookie'), null);
    assert.deepEqual(await badLogin.json(), { error: 'Incorrect credentials' });
    assert.equal(getLoginAttempts(), 1, 'non-CSRF 403 must not be retried');
});

test('Host CSRF forwarder keeps single-account cookies on PC and clears cookie jar on clearSession() and close()', async (t) => {
    const { forwarder } = await createUpstreamFixture(t);

    const loginRes = await localHttpRequest(`${forwarder.origin}/api/users/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle: 'alice', password: 'correct-password' }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.headers.get('set-cookie'), null);
    assert.ok(forwarder.cookieCount > 0);
    assert.equal(forwarder.hasCsrfToken, true);

    const meSignedIn = await localHttpRequest(`${forwarder.origin}/api/users/me`);
    assert.equal(meSignedIn.status, 200);
    assert.deepEqual(await meSignedIn.json(), { handle: 'alice' });

    // Invalidation wipes cookies and CSRF token immediately.
    forwarder.clearSession();
    assert.equal(forwarder.cookieCount, 0);
    assert.equal(forwarder.hasCsrfToken, false);

    const meAfterClear = await localHttpRequest(`${forwarder.origin}/api/users/me`);
    assert.equal(meAfterClear.status, 200);
    assert.deepEqual(await meAfterClear.json(), { handle: 'default-user' });
});

test('Host CSRF forwarder and tunnel allowlist reject SSRF, OS git, admin, secret, and traversal routes', async (t) => {
    const { forwarder, seenPaths } = await createUpstreamFixture(t);

    const blockedRoutes = [
        ['POST', '/api/search/visit'],
        ['POST', '/api/search/serpapi'],
        ['POST', '/api/tokenizers/remote/kobold/count'],
        ['POST', '/api/tokenizers/remote/textgenerationwebui/encode'],
        ['POST', '/api/extensions/version'],
        ['POST', '/api/users/promote'],
        ['POST', '/api/secrets/read'],
        ['POST', '/api/extensions/install'],
        ['POST', '/api/content/importURL'],
        ['POST', '/api/content/importUUID'],
        ['POST', '/api/assets/download'],
        ['GET', '/api/system/info'],
        ['GET', '/characters/./config.yaml'],
        ['GET', '/characters/../config.yaml'],
        ['GET', '/characters/..'],
        ['GET', '/characters/%2e%2e/config.yaml'],
    ];

    for (const [method, routePath] of blockedRoutes) {
        assert.equal(
            matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, method, routePath),
            false,
            `expected tunnel allowlist to reject ${method} ${routePath}`,
        );
        const res = await localHttpRequest(`${forwarder.origin}${routePath}`, {
            method,
            ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
        });
        assert.equal(res.status, 403, `expected forwarder to reject ${method} ${routePath}`);
    }

    for (const allowedAssetPath of ['/api/assets/get', '/api/assets/delete', '/api/assets/character']) {
        assert.equal(
            matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', allowedAssetPath),
            true,
            `expected explicit asset route to remain allowed: ${allowedAssetPath}`,
        );
    }

    assert.deepEqual(seenPaths, [], 'upstream SillyTavern server must never receive rejected tunnel routes');

    // Legitimate filenames containing consecutive dots must remain allowed.
    const doubleDotRes = await localHttpRequest(`${forwarder.origin}/characters/Portrait..v2.png`);
    assert.equal(doubleDotRes.status, 200);
    assert.deepEqual(await doubleDotRes.json(), { file: 'Portrait..v2.png' });
});

test('Host CSRF forwarder rejects mismatched Host, browser/auth headers, and WebSocket upgrade attempts', async (t) => {
    const { forwarder, seenPaths } = await createUpstreamFixture(t);
    const target = new URL(forwarder.origin);

    const rawReq = (pathAndQuery, headers = {}) => new Promise((resolve, reject) => {
        const req = http.request({
            hostname: target.hostname,
            port: Number(target.port),
            method: 'GET',
            path: pathAndQuery,
            headers,
        }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
        });
        req.on('error', reject);
        req.end();
    });

    assert.equal(await rawReq('/version', { host: 'evil.example:8000' }), 403);
    assert.equal(await rawReq('/version', { origin: 'https://evil.example' }), 403);
    assert.equal(await rawReq('/version', { referer: 'https://evil.example/page' }), 403);
    assert.equal(await rawReq('/version', { cookie: 'st-session=forged' }), 403);
    assert.equal(await rawReq('/version', { authorization: 'Bearer forged' }), 403);
    assert.equal(await rawReq('/version', { 'sec-fetch-mode': 'cors' }), 403);
    assert.equal(await rawReq('/api/users/..%2fsecrets'), 403);

    // WebSocket upgrade must be rejected with 403 and closed.
    const upgradeStatus = await new Promise((resolve, reject) => {
        const req = http.request({
            hostname: target.hostname,
            port: Number(target.port),
            method: 'GET',
            path: '/version',
            headers: {
                connection: 'Upgrade',
                upgrade: 'websocket',
                'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
                'sec-websocket-version': '13',
            },
        });
        req.on('response', (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
        });
        req.on('upgrade', (_res, socket) => {
            socket.destroy();
            resolve(101);
        });
        req.on('error', reject);
        req.end();
    });
    assert.equal(upgradeStatus, 403);
    assert.deepEqual(seenPaths, []);
});
