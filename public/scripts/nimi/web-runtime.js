import { toSdkInput, toSdkOptions } from './mobile-bridge.js';

const isWeb = typeof document !== 'undefined' && (document.body?.dataset?.nimiWebReady !== undefined || Boolean(document.getElementById('nimi-web-config')));
const SILLY_COORDINATION_RE = /^\/api\/(?:runtime-access\/|auth\/runtime-clients\/)/;
const SILLY_WORKSPACE_PATH_RE = /^\/(?:api\/|csrf-token$|version$|thumbnail$|css\/user\.css$|backgrounds\/|characters\/|User%20Avatars\/|assets\/|user\/(?:images|files)\/|scripts\/extensions\/third-party\/)/;

let scope;
let boundViewKey;
let namespace = '';
let ended = false;
let revocationLocked = false;
let assetHydrationInstalled = false;
let mobileTunnelFetchInstalled = false;
let userCssBlobUrl = '';
const assetBlobUrls = new Map();

export const REVOCATION_REASON_CODES = new Set([
    'RUNTIME_CLIENT_SOURCE_PAUSED',
    'RUNTIME_CLIENT_NOT_ADMITTED',
    'SOURCE_NOT_ALLOWED',
    'RUNTIME_CLIENT_CONTEXT_INVALID',
    'PRIMARY_RUNTIME_BINDING_CHANGED',
    'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export function isSnapshotRevoked(snapshot) {
    if (!snapshot) return false;
    return Boolean(
        snapshot.pendingRevocation
        || REVOCATION_REASON_CODES.has(snapshot.issue?.reasonCode ?? ''),
    );
}

/**
 * @param {any} detail
 * @param {any} snapshot
 * @param {any} [liveScope]
 */
export function resolveStableViewKey(detail, snapshot, liveScope = null) {
    const activeScope = detail && 'scope' in detail ? detail.scope : liveScope;
    return detail?.viewKey ?? snapshot?.webView?.viewKey ?? activeScope?.viewKey ?? null;
}

export function isSillyWebRevocationLocked() {
    return revocationLocked;
}

export const isNimiWeb = () => isWeb;

export function isSillyWorkspacePath(pathname) {
    return !SILLY_COORDINATION_RE.test(pathname) && SILLY_WORKSPACE_PATH_RE.test(pathname);
}

function matchRoutePattern(pattern, pathname) {
    const clean = typeof pattern === 'string' ? pattern.trim() : '';
    if (!clean.startsWith('/') || clean.includes('*') || clean.includes('..') || clean.includes('//') || /[\s?#\\]/u.test(clean)) {
        return false;
    }
    if (clean === pathname) return true;
    const ruleSegments = clean.slice(1).split('/');
    const pathSegments = pathname.slice(1).split('/');
    if (ruleSegments.length !== pathSegments.length) return false;
    for (let i = 0; i < ruleSegments.length; i += 1) {
        const ruleSegment = ruleSegments[i];
        const pathSegment = pathSegments[i];
        if (ruleSegment.startsWith(':') && ruleSegment.length > 1) {
            if (!pathSegment) return false;
            continue;
        }
        if (ruleSegment !== pathSegment) return false;
    }
    return true;
}

function hasTraversalSegment(pathname) {
    return pathname.split('/').some(segment => segment === '.' || segment === '..');
}

export function matchesSillyTunnelRoute(routes, method, pathname) {
    if (!Array.isArray(routes) || routes.length === 0) return false;
    if (!pathname || !pathname.startsWith('/') || pathname.startsWith('/__nimi/')) return false;
    const lower = pathname.toLowerCase();
    if (
        lower.includes('%2f')
        || lower.includes('%5c')
        || pathname.includes('//')
        || pathname.includes('\\')
        || pathname.includes('\0')
        || hasTraversalSegment(pathname)
    ) {
        return false;
    }
    try {
        const decoded = decodeURIComponent(pathname);
        if (
            decoded.includes('//')
            || decoded.includes('\\')
            || decoded.includes('\0')
            || hasTraversalSegment(decoded)
        ) {
            return false;
        }
    } catch {
        return false;
    }
    const upperMethod = String(method || 'GET').trim().toUpperCase();
    for (const rule of routes) {
        if (!rule || typeof rule.path !== 'string' || rule.kind === 'websocket') continue;
        if (!matchRoutePattern(rule.path, pathname)) continue;
        if (Array.isArray(rule.methods) && rule.methods.some(m => typeof m === 'string' && m.trim().toUpperCase() === upperMethod)) {
            return true;
        }
    }
    return false;
}

export function clearSillyWebPrivateState({ resetViewBinding = false } = {}) {
    bindSillyWebScope(null);
    namespace = '';
    ended = true;
    const revoke = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
        ? (url) => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }
        : () => {};
    if (userCssBlobUrl) {
        revoke(userCssBlobUrl);
        userCssBlobUrl = '';
    }
    for (const pending of assetBlobUrls.values()) {
        void pending.then(revoke).catch(() => {});
    }
    assetBlobUrls.clear();
    if (resetViewBinding) {
        boundViewKey = undefined;
    }
}

// Only the admitted view owns the editor. Individual PC connections can change
// while that same view remains authorized.
/**
 * @param {any} shell
 * @param {any} [detail]
 */
export function bindHostedView(shell, detail = null) {
    const snapshot = shell?.snapshot;
    const identity = snapshot?.identity;
    const runtime = snapshot?.runtime;
    const liveScope = detail && 'scope' in detail ? detail.scope : (shell?.scope ?? null);

    // Check pendingRevocation & revocation reason codes FIRST.
    const revoked = detail?.reason === 'revoked' || isSnapshotRevoked(snapshot);
    if (revoked) {
        revocationLocked = true;
        clearSillyWebPrivateState();
        return null;
    }

    // Handle signed-out (including state-change-only explicit signed-out after
    // manual-disconnect or revocation): clear revocation latch & private state.
    const explicitSignedOut = detail?.reason === 'signed-out'
        || runtime?.reason === 'signed-out'
        || (!revocationLocked && identity?.status === 'signed-out');
    if (explicitSignedOut) {
        const hadBound = Boolean(boundViewKey);
        revocationLocked = false;
        clearSillyWebPrivateState({ resetViewBinding: !hadBound });
        return hadBound ? null : { scope: null, viewKey: null, signedOut: true };
    }

    if (detail?.reason === 'manual-disconnect' || runtime?.reason === 'manual-disconnect') {
        const hadBound = Boolean(boundViewKey);
        clearSillyWebPrivateState({ resetViewBinding: !hadBound });
        return hadBound ? null : { scope: null, viewKey: null };
    }

    if (revocationLocked && !(identity?.status === 'signed-in' && runtime?.status === 'connected' && liveScope && !liveScope.signal?.aborted)) {
        clearSillyWebPrivateState();
        return null;
    }

    const viewKey = identity?.status === 'signed-in'
        ? resolveStableViewKey(detail, snapshot, liveScope)
        : null;
    if (boundViewKey && boundViewKey !== viewKey) {
        clearSillyWebPrivateState();
        return null;
    }
    const connection = viewKey ? liveScope : null;
    if (connection) revocationLocked = false;
    bindSillyWebScope(connection, viewKey);
    return { scope: connection, viewKey };
}

export function bindSillyWebScope(value, viewKey = value?.viewKey) {
    if (value && boundViewKey && boundViewKey !== viewKey) {
        throw new Error('Reload SillyTavern for a new Nimi account.');
    }
    if (value === scope) return;
    if (value) boundViewKey = viewKey;
    scope = value;
    if (value) {
        ended = false;
        value.signal.addEventListener('abort', () => {
            if (scope === value) bindSillyWebScope(null);
        }, { once: true });
    }
    window.dispatchEvent(new Event('nimi-web-scope-changed'));
}

export function getSillyWebScope() {
    if (!scope || scope.signal.aborted || ended) throw new Error('The Nimi connection ended. Reconnect to continue.');
    return scope;
}

export function setSillyWebNamespace(value) {
    if (typeof value !== 'string' || !value) {
        throw new Error('Invalid SillyTavern account partition.');
    }
    if (namespace && namespace !== value) {
        ended = true;
        const reason = 'The SillyTavern business account changed. Sign in again to open its library.';
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('nimi-web-ended', { detail: reason }));
        }
        throw new Error(reason);
    }
    namespace = value;
    return namespace;
}

export function getSillyWebNamespace() {
    return namespace;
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

export async function inspectSillyTunnelWorkspace(fetchImpl = globalThis.fetch) {
    const versionResponse = await fetchImpl('/version', { cache: 'no-store' });
    if (versionResponse.status === 401 || versionResponse.status === 403 || versionResponse.redirected) {
        return { ready: true, loginRequired: true };
    }
    if (!versionResponse.ok) {
        return { ready: false, loginRequired: false, status: versionResponse.status };
    }
    const meResponse = await fetchImpl('/api/users/me', { cache: 'no-store' });
    if (meResponse.status === 401 || meResponse.status === 403 || meResponse.redirected) {
        return { ready: true, loginRequired: true };
    }
    if (!meResponse.ok) {
        return { ready: false, loginRequired: false, status: meResponse.status };
    }
    const user = await meResponse.json();
    if (typeof user?.handle !== 'string' || !user.handle) {
        throw new Error('SillyTavern did not confirm its business account.');
    }
    return { ready: true, loginRequired: false, userHandle: user.handle };
}

/**
 * Installs standard DC2 `scope.client.tunnel.fetch` routing inside the Android
 * Capacitor workspace iframe (`workspace.html`), where no hosting edge server
 * injects `shell-preload.js`. Hosted Web uses host-injected `shell-preload.js`
 * directly without calling this helper.
 */
export function installSillyMobileTunnelFetch(activeScope, routes) {
    if (mobileTunnelFetchInstalled) return;
    const tunnel = activeScope?.client?.tunnel;
    if (!tunnel || typeof tunnel.fetch !== 'function') {
        throw new Error('Android PC app tunnel transport is unavailable.');
    }
    mobileTunnelFetchInstalled = true;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
        const baseHref = location.href || location.origin;
        const resolvedInput = typeof input === 'string' || input instanceof URL
            ? new URL(input, baseHref).href
            : input;
        const request = new Request(resolvedInput, init);
        const url = new URL(request.url, baseHref);
        if (url.origin !== location.origin || !isSillyWorkspacePath(url.pathname)) {
            return originalFetch.call(globalThis, input, init);
        }
        if (!matchesSillyTunnelRoute(routes, request.method, url.pathname)) {
            return new Response(JSON.stringify({
                error: 'tunnel_route_forbidden',
                reasonCode: 'REMOTE_TUNNEL_RESET_ROUTE_FORBIDDEN',
                message: 'This SillyTavern action is a PC-only control.',
            }), {
                status: 403,
                headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
            });
        }
        const pathAndQuery = url.pathname + url.search;
        if (init?.cache === 'reload') {
            const previous = assetBlobUrls.get(pathAndQuery);
            if (previous) {
                assetBlobUrls.delete(pathAndQuery);
                void previous.then(blobUrl => URL.revokeObjectURL(blobUrl)).catch(() => {});
            }
        }
        const requestHeaders = {};
        request.headers.forEach((value, key) => {
            requestHeaders[key] = value;
        });
        let bodyBytes;
        if (!['GET', 'HEAD'].includes(request.method)) {
            const raw = new Uint8Array(await request.arrayBuffer());
            if (raw.byteLength > 0) {
                bodyBytes = toSdkInput(raw);
            }
        }
        const tunnelInit = toSdkOptions({
            method: request.method,
            headers: toSdkInput(requestHeaders),
            ...(bodyBytes !== undefined ? { body: bodyBytes } : {}),
            signal: request.signal,
        });
        const response = await tunnel.fetch(pathAndQuery, tunnelInit);
        if (init?.cache === 'reload' && typeof document !== 'undefined') {
            void refreshHydratedMedia(pathAndQuery);
        }
        return response;
    };
    activeScope.signal.addEventListener('abort', () => {
        globalThis.fetch = originalFetch;
        mobileTunnelFetchInstalled = false;
    }, { once: true });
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
        const targetPath = node.getAttribute('data-nimi-pc-src');
        if (targetPath === path || targetPath?.startsWith(path + '&')) {
            assetBlobUrls.delete(targetPath);
            try {
                const url = await fetchAssetBlobUrl(targetPath);
                if (node.getAttribute('data-nimi-pc-src') === targetPath) node.setAttribute('src', url);
            } catch { /* retain prior display on refresh error */ }
        }
    }
}

function hydrateElementAssets(node) {
    if (!(node instanceof Element)) return;
    if (node instanceof HTMLElement && ['IMG', 'AUDIO', 'VIDEO', 'SOURCE'].includes(node.tagName)) {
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

/**
 * Hydrates DOM media tags and inline `url(...)` styles targeting PC-owned
 * workspace paths using standard DC2 `globalThis.fetch` (zero Service Worker).
 */
export function installSillyWebAssetHydration({ interceptDownloads = true } = {}) {
    if (assetHydrationInstalled || typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.documentElement) {
        return;
    }
    assetHydrationInstalled = true;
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
    const onDownloadClick = event => {
        const anchor = event.target instanceof Element ? event.target.closest('a[download][href]') : null;
        if (!anchor || event.defaultPrevented) return;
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
    };
    if (interceptDownloads) {
        document.addEventListener('click', onDownloadClick);
    }
    window.addEventListener('pagehide', () => {
        observer.disconnect();
        if (interceptDownloads) document.removeEventListener('click', onDownloadClick);
        if (userCssBlobUrl) URL.revokeObjectURL(userCssBlobUrl);
        for (const pending of assetBlobUrls.values()) {
            void pending.then(url => URL.revokeObjectURL(url)).catch(() => {});
        }
        assetBlobUrls.clear();
        assetHydrationInstalled = false;
    }, { once: true });
}

export async function applySillyWebUserCss() {
    const userCss = document.querySelector('link[href$="/nimi-default-user.css"]');
    if (!userCss) return;
    try {
        const response = await globalThis.fetch('/css/user.css?nimi-web=1');
        if (!response.ok) return;
        const text = await response.text();
        if (userCssBlobUrl) URL.revokeObjectURL(userCssBlobUrl);
        userCssBlobUrl = URL.createObjectURL(new Blob([text], { type: 'text/css' }));
        userCss.setAttribute('href', userCssBlobUrl);
    } catch { /* retain placeholder CSS if unavailable */ }
}
