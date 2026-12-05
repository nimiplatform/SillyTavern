import { SILLY_INTEGRATION_ID, SILLY_UPLOAD_LIMIT, SILLY_CHUNK_BYTES, SILLY_RESULT_BYTES } from './web-contract.js';
import { toSdkInput } from './mobile-bridge.js';

const isWeb = typeof document !== 'undefined' && Boolean(document.getElementById('nimi-web-config'));
const SILLY_COORDINATION_RE = /^\/api\/(?:runtime-access\/|auth\/runtime-clients\/)/;
const SILLY_WORKSPACE_PATH_RE = /^\/(?:api\/|csrf-token$|version$|thumbnail$|css\/user\.css$|backgrounds\/|characters\/|User%20Avatars\/|assets\/|user\/(?:images|files)\/|scripts\/extensions\/third-party\/)/;
const SILLY_REQUEST_HEADER_NAMES = ['content-type', 'x-csrf-token', 'accept', 'range', 'if-none-match', 'if-modified-since'];

let scope;
let dataBinding;
let namespace = '';
let ended = false;
let inPageInstalled = false;
let userCssBlobUrl = '';
const assetBlobUrls = new Map();

export const isNimiWeb = () => isWeb;
export const hasSillyWebDataSession = () => Boolean(dataBinding);
export function isSillyWorkspacePath(pathname) {
    return !SILLY_COORDINATION_RE.test(pathname) && SILLY_WORKSPACE_PATH_RE.test(pathname);
}
export function bindSillyWebScope(value) {
    if (scope && value && scope !== value && (!scope.viewKey || scope.viewKey !== value.viewKey)) {
        throw new Error('Reload SillyTavern for a new Nimi account.');
    }
    scope = value;
    if (value) value.signal.addEventListener('abort', () => {
        if (scope === value) window.dispatchEvent(new Event('nimi-web-scope-changed'));
    }, { once: true });
    window.dispatchEvent(new Event('nimi-web-scope-changed'));
}
export function getSillyWebScope() {
    if (!scope || scope.signal.aborted || ended) throw new Error('The Nimi connection ended. Reconnect to continue.');
    return scope;
}
export function webCacheName(name) {
    if (!isWeb) return name;
    if (!namespace) throw new Error('The SillyTavern business account is not ready.');
    return `SillyTavern_Web_${namespace}_${name}`;
}
export async function workspaceCacheNamespace(verifiedNamespace, targetRef) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifiedNamespace + '\0' + targetRef));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
const pause = signal => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
    };
    const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
    }, 100);
    signal.addEventListener('abort', abort, { once: true });
});
const encode = bytes => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
};
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));

export function getSillyWebSession() {
    getSillyWebScope();
    if (!dataBinding) throw new Error('Open the PC workspace first.');
    return dataBinding;
}

export async function openSillyWebData(resume) {
    if (dataBinding) return dataBinding;
    const captured = getSillyWebScope();
    const targets = (await captured.client.integration.listCatalog()).filter(row => row.integrationId === SILLY_INTEGRATION_ID && row.available && row.permittedOperations.includes('workspace.open'));
    if (targets.length !== 1) throw new Error('Open SillyTavern on your PC, then allow this source to use SillyTavern PC data in Nimi Home → Integrations.');
    const target = targets[0].targetRef;
    if (resume && resume.targetRef !== target) throw new Error('Reconnect the original PC, or explicitly open a new PC workspace.');
    async function call(operation, input = {}) {
        const captured = getSillyWebScope();
        let result = await captured.client.integration.invoke(toSdkInput({ targetRef: target, operation, inputJson: JSON.stringify(input) }));
        while (result.status === 'accepted') {
            await pause(captured.signal);
            result = await captured.client.integration.getCall(toSdkInput({ callId: result.callId }));
        }
        captured.signal.throwIfAborted();
        if (result.status !== 'completed') throw new Error(result.errorCode || `SillyTavern action ${result.status}; inspect the original result before retrying.`);
        return JSON.parse(result.resultJson);
    }
    const opened = resume || await call('workspace.open');
    if (typeof opened.id !== 'string' || !Array.isArray(opened.routes)) throw new Error('Invalid SillyTavern workspace response.');
    const sessionId = opened.id;
    const invoke = (operation, input = {}) => call(operation, { ...input, sessionId });
    function route(method, path) {
        const url = new URL(path, location.origin);
        if (url.origin !== location.origin) throw new Error('External URLs are not SillyTavern data operations.');
        for (const row of opened.routes) {
            if (row.method !== method) continue;
            const expression = row.template.split(/(\/:[A-Za-z_][A-Za-z0-9_]*\??|\/\*)/).map(part => part === '/*' ? '/(.+)' : part.startsWith('/:') ? (part.endsWith('?') ? '(?:/([^/]+))?' : '/([^/]+)') : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
            const match = new RegExp('^' + expression + (row.template.includes('*') || row.template === '/' ? '$' : '/?$')).exec(url.pathname);
            if (match) return { operation: row.operation, route: row.id, parameters: match.slice(1).map(value => value === undefined ? '' : decodeURIComponent(value)), query: url.search.slice(1) };
        }
        throw new Error('This action is configured on the PC.');
    }
    const endBusinessIdentity = () => {
        ended = true;
        const reason = 'The SillyTavern business account changed. Sign in again to open its library.';
        window.dispatchEvent(new CustomEvent('nimi-web-ended', { detail: reason }));
        throw new Error(reason);
    };
    const inspect = async () => {
        const status = await invoke('workspace.inspect');
        if (status.ready && status.loginRequired && namespace) endBusinessIdentity();
        if (status.ready && !status.loginRequired) {
            if (!/^[a-f0-9]{64}$/.test(status.namespace)) throw new Error('Invalid SillyTavern account partition.');
            const partition = await workspaceCacheNamespace(status.namespace, target);
            if (namespace && namespace !== partition) endBusinessIdentity();
            namespace = partition;
        }
        return status;
    };
    dataBinding = { invoke, route, inspect, requestProof: opened.requestProof, get scope() { return getSillyWebScope(); }, descriptor: { targetRef: target, id: sessionId, routes: opened.routes }, get namespace() { return namespace; } };
    const keepalive = setInterval(() => {
        const current = scope;
        if (!current || current.signal.aborted || ended) return;
        void inspect().then(status => {
            if (!status.ready || (namespace && status.loginRequired)) throw new Error('The PC business account is no longer available.');
        }).catch(error => {
            if (current.signal.aborted || current !== scope || ended) return;
            // The retained Web view keeps its local draft across temporary provider or transport failures.
            if (document.body?.dataset.nimiWebSession === 'true') return;
            ended = true;
            clearInterval(keepalive);
            window.dispatchEvent(new CustomEvent('nimi-web-ended', { detail: String(error.message || error) }));
        });
    }, 30000);
    if (document.getElementById('nimi-mobile-workspace')) {
        captured.signal.addEventListener('abort', () => clearInterval(keepalive), { once: true });
    }
    window.addEventListener('pagehide', () => clearInterval(keepalive), { once: true });
    return dataBinding;
}

function runBoundTransfer(binding, { method, path, headers, body, onHeaders, onChunk, onEnd, onError }) {
    const id = crypto.randomUUID();
    let stopped = false;
    let submitted = false;
    let started = false;
    let polling = false;
    let headersSent = false;
    let offset = 0;
    let uploadId;
    const stop = () => binding.invoke('request.stop', { id }).then(() => binding.invoke('request.release', { id })).catch(() => {});
    async function poll() {
        if (stopped || !started || polling) return;
        polling = true;
        try {
            while (!stopped) {
                const result = await binding.invoke('request.read', { id, offset });
                if (['failed', 'canceled', 'unknown'].includes(result.state)) throw new Error(result.error || `SillyTavern request ${result.state}`);
                if (result.status && !headersSent) {
                    headersSent = true;
                    onHeaders(result.status, result.headers || {});
                }
                if (result.data) {
                    const bytes = decode(result.data);
                    if (bytes.length > SILLY_RESULT_BYTES || result.offset !== offset || result.nextOffset !== offset + bytes.length) throw new Error('Invalid SillyTavern response offset.');
                    offset += bytes.length;
                    onChunk(bytes);
                    break;
                }
                if (result.state === 'completed') {
                    stopped = true;
                    onEnd();
                    await binding.invoke('request.release', { id });
                    break;
                }
                await pause(binding.scope.signal);
            }
        } catch (error) {
            stopped = true;
            onError(String(error.message || error));
            void stop();
        } finally {
            polling = false;
        }
    }
    void (async () => {
        try {
            const selected = binding.route(method, path);
            const bytes = new Uint8Array(body || new ArrayBuffer(0));
            if (bytes.length > SILLY_UPLOAD_LIMIT) throw new Error('SillyTavern upload exceeds 512 MiB.');
            let payload = {};
            if (bytes.length <= SILLY_CHUNK_BYTES) {
                if (bytes.length) payload = { bodyBase64: encode(bytes) };
            } else {
                if (selected.route.startsWith('POST /api/users/')) throw new Error('Account input is too large.');
                uploadId = (await binding.invoke('upload', { action: 'begin', size: bytes.length })).id;
                for (let position = 0; position < bytes.length; position += SILLY_CHUNK_BYTES) {
                    if (stopped) return;
                    await binding.invoke('upload', { action: 'append', id: uploadId, offset: position, data: encode(bytes.subarray(position, position + SILLY_CHUNK_BYTES)) });
                }
                await binding.invoke('upload', { action: 'finish', id: uploadId });
                payload = { bodyId: uploadId };
            }
            if (stopped) return;
            submitted = true;
            await binding.invoke(selected.operation, { ...selected, operation: undefined, requestId: id, headers, ...payload });
            started = true;
            if (stopped) {
                await stop();
                return;
            }
            await poll();
        } catch (error) {
            onError(String(error.message || error));
        } finally {
            if (uploadId && !submitted) await binding.invoke('upload', { action: 'release', id: uploadId }).catch(() => {});
        }
    })();
    return {
        pull() { void poll(); },
        cancel() {
            stopped = true;
            if (started) void stop();
        },
    };
}

export async function executeSillyWebFetch(binding, input, init, baseFetch) {
    const request = new Request(input, init);
    const url = new URL(request.url, location.origin);
    if (url.origin !== location.origin || !isSillyWorkspacePath(url.pathname)) {
        return baseFetch(input, init);
    }
    const path = url.pathname + url.search;
    if (init?.cache === 'reload') {
        const previous = assetBlobUrls.get(path);
        if (previous) {
            assetBlobUrls.delete(path);
            void previous.then(blobUrl => URL.revokeObjectURL(blobUrl)).catch(() => {});
        }
    }
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    const requestHeaders = {};
    for (const name of SILLY_REQUEST_HEADER_NAMES) {
        const value = request.headers.get(name);
        if (value) requestHeaders[name] = value;
    }
    let controller;
    let resolveHeaders;
    let rejectHeaders;
    let closed = false;
    const headersReady = new Promise((resolve, reject) => {
        resolveHeaders = resolve;
        rejectHeaders = reject;
    });
    let transfer;
    const stream = new ReadableStream({
        start(value) { controller = value; },
        pull() { transfer?.pull(); },
        cancel() {
            closed = true;
            transfer?.cancel();
        },
    });
    transfer = runBoundTransfer(binding, {
        method: request.method,
        path,
        headers: requestHeaders,
        body,
        onHeaders(status, headers) { resolveHeaders({ status, headers }); },
        onChunk(bytes) { if (!closed) controller.enqueue(bytes); },
        onEnd() {
            if (!closed) {
                closed = true;
                controller.close();
            }
        },
        onError(message) {
            const error = new Error(message);
            rejectHeaders(error);
            if (!closed) {
                closed = true;
                controller.error(error);
            }
        },
    });
    request.signal.addEventListener('abort', () => transfer.cancel(), { once: true });
    let head;
    try {
        head = await headersReady;
    } catch (error) {
        return new Response(JSON.stringify({ error: String(error.message || error) }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
        });
    }
    const response = new Response(request.method === 'HEAD' || [204, 205, 304].includes(head.status) ? null : stream, {
        status: head.status,
        headers: head.headers,
    });
    if (init?.cache === 'reload' && typeof document !== 'undefined') {
        void refreshHydratedMedia(path);
    }
    return response;
}

function fetchAssetBlobUrl(path) {
    let pending = assetBlobUrls.get(path);
    if (!pending) {
        pending = (async () => {
            const response = await globalThis.fetch(path);
            if (!response.ok) throw new Error(`Workspace asset ${response.status}`);
            const blob = await response.blob();
            return URL.createObjectURL(blob);
        })();
        pending.catch(() => {
            if (assetBlobUrls.get(path) === pending) assetBlobUrls.delete(path);
        });
        assetBlobUrls.set(path, pending);
    }
    return pending;
}

async function refreshHydratedMedia(path) {
    const nodes = document.querySelectorAll?.('[data-nimi-pc-src]') || [];
    for (const node of nodes) {
        if (node.dataset.nimiPcSrc === path || node.dataset.nimiPcSrc?.startsWith(path + '&')) {
            const targetPath = node.dataset.nimiPcSrc;
            assetBlobUrls.delete(targetPath);
            try {
                node.setAttribute('src', await fetchAssetBlobUrl(targetPath));
            } catch { /* retain prior display on refresh error */ }
        }
    }
}

function hydrateElementAssets(node) {
    if (!(node instanceof Element)) return;
    if (['IMG', 'AUDIO', 'VIDEO', 'SOURCE'].includes(node.tagName)) {
        const raw = node.getAttribute('src');
        if (raw && !raw.startsWith('blob:') && !raw.startsWith('data:')) {
            try {
                const parsed = new URL(raw, location.origin);
                if (parsed.origin === location.origin && isSillyWorkspacePath(parsed.pathname)) {
                    const key = parsed.pathname + parsed.search;
                    node.dataset.nimiPcSrc = key;
                    void fetchAssetBlobUrl(key).then(blobUrl => {
                        if (node.dataset.nimiPcSrc === key && node.getAttribute('src') !== blobUrl) {
                            node.setAttribute('src', blobUrl);
                        }
                    }).catch(() => {});
                }
            } catch { /* ignore malformed src */ }
        }
    }
    const inlineStyle = node.getAttribute('style');
    if (inlineStyle && inlineStyle.includes('url(') && !inlineStyle.includes('blob:')) {
        const match = /url\(\s*['"]?([^'")]+)['"]?\s*\)/.exec(inlineStyle);
        if (match && !match[1].startsWith('data:') && !match[1].startsWith('blob:')) {
            try {
                const parsed = new URL(match[1], location.origin);
                if (parsed.origin === location.origin && isSillyWorkspacePath(parsed.pathname)) {
                    const key = parsed.pathname + parsed.search;
                    const original = match[0];
                    void fetchAssetBlobUrl(key).then(blobUrl => {
                        const current = node.getAttribute('style') || '';
                        if (current.includes(original)) {
                            node.setAttribute('style', current.replace(original, `url("${blobUrl}")`));
                        }
                    }).catch(() => {});
                }
            } catch { /* ignore malformed url */ }
        }
    }
}

function installInPageSillyWebData(binding) {
    if (inPageInstalled) return;
    inPageInstalled = true;
    const baseFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, init) => executeSillyWebFetch(binding, input, init, baseFetch);
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.documentElement) {
        const walk = root => {
            hydrateElementAssets(root);
            if (root instanceof Element) {
                for (const child of root.querySelectorAll('img[src],audio[src],video[src],source[src],[style*="url("]')) {
                    hydrateElementAssets(child);
                }
            }
        };
        walk(document.documentElement);
        const observer = new MutationObserver(mutations => {
            for (const mutation of mutations) {
                if (mutation.type === 'attributes') hydrateElementAssets(mutation.target);
                else {
                    for (const added of mutation.addedNodes) walk(added);
                }
            }
        });
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['src', 'style'],
        });
        document.addEventListener('click', event => {
            const anchor = event.target instanceof Element ? event.target.closest('a[download][href]') : null;
            if (!anchor) return;
            const raw = anchor.getAttribute('href') || '';
            if (!raw || raw.startsWith('blob:') || raw.startsWith('data:')) return;
            let parsed;
            try { parsed = new URL(raw, location.origin); } catch { return; }
            if (parsed.origin !== location.origin || !isSillyWorkspacePath(parsed.pathname)) return;
            event.preventDefault();
            const filename = anchor.getAttribute('download') || parsed.pathname.split('/').pop() || 'download';
            void (async () => {
                const response = await globalThis.fetch(parsed.pathname + parsed.search);
                if (!response.ok) return;
                const blobUrl = URL.createObjectURL(await response.blob());
                const temp = document.createElement('a');
                temp.href = blobUrl;
                temp.download = filename;
                document.body.append(temp);
                temp.click();
                temp.remove();
                setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
            })();
        });
        window.addEventListener('pagehide', () => {
            observer.disconnect();
            if (userCssBlobUrl) URL.revokeObjectURL(userCssBlobUrl);
            for (const pending of assetBlobUrls.values()) {
                void pending.then(url => URL.revokeObjectURL(url)).catch(() => {});
            }
            assetBlobUrls.clear();
        }, { once: true });
    }
}

export async function applySillyWebUserCss() {
    const userCss = document.querySelector('link[href$="/nimi-default-user.css"]');
    if (!userCss) return;
    if (!inPageInstalled && navigator.serviceWorker?.controller) {
        userCss.href = '/css/user.css?nimi-web=1';
        return;
    }
    try {
        const response = await globalThis.fetch('/css/user.css?nimi-web=1');
        if (!response.ok) return;
        const text = await response.text();
        if (userCssBlobUrl) URL.revokeObjectURL(userCssBlobUrl);
        userCssBlobUrl = URL.createObjectURL(new Blob([text], { type: 'text/css' }));
        userCss.href = userCssBlobUrl;
    } catch { /* retain placeholder CSS if unavailable */ }
}

export async function installSillyWebData(binding) {
    if (typeof document !== 'undefined' && document.body?.dataset?.nimiAssetBase) {
        if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
            try {
                const stale = await navigator.serviceWorker.getRegistrations();
                await Promise.all(stale.map(reg => reg.unregister()));
            } catch { /* ignore unavailable SW storage */ }
        }
        installInPageSillyWebData(binding);
        return null;
    }
    const registration = await navigator.serviceWorker.register('/sillytavern-worker.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((resolve, reject) => {
        const ready = () => {
            clearTimeout(timer);
            navigator.serviceWorker.removeEventListener('controllerchange', ready);
            resolve();
        };
        const timer = setTimeout(() => {
            navigator.serviceWorker.removeEventListener('controllerchange', ready);
            reject(new Error('Reload after the SillyTavern Web worker becomes ready.'));
        }, 10000);
        navigator.serviceWorker.addEventListener('controllerchange', ready, { once: true });
    });
    navigator.serviceWorker.addEventListener('message', event => {
        if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'sillytavern-data-fetch' || !event.ports[0]) return;
        const port = event.ports[0];
        const transfer = runBoundTransfer(binding, {
            method: event.data.method,
            path: event.data.path,
            headers: event.data.headers,
            body: event.data.body,
            onHeaders(status, headers) { port.postMessage({ type: 'headers', status, headers }); },
            onChunk(bytes) {
                const copy = bytes.slice();
                port.postMessage({ type: 'data', bytes: copy.buffer }, [copy.buffer]);
            },
            onEnd() {
                port.postMessage({ type: 'end' });
                port.close();
            },
            onError(error) {
                port.postMessage({ type: 'error', error });
                port.close();
            },
        });
        port.onmessage = message => {
            if (message.data?.type === 'pull') transfer.pull();
            if (message.data?.type === 'cancel') transfer.cancel();
        };
        port.start();
    });
    return registration;
}
