import { SILLY_INTEGRATION_ID, SILLY_UPLOAD_LIMIT, SILLY_CHUNK_BYTES, SILLY_RESULT_BYTES } from './web-contract.js';
import { toSdkInput } from './mobile-bridge.js';

const isWeb = typeof document !== 'undefined' && Boolean(document.getElementById('nimi-web-config'));
let scope;
let dataBinding;
let namespace = '';
let ended = false;
export const isNimiWeb = () => isWeb;
export const hasSillyWebDataSession = () => Boolean(dataBinding);
export function bindSillyWebScope(value) {
    if (scope && scope !== value) throw new Error('Reload SillyTavern for a new Nimi scope.');
    scope = value;
    value.signal.addEventListener('abort', () => window.dispatchEvent(new Event('nimi-web-ended')), { once: true });
}
export function getSillyWebScope() {
    if (!scope || scope.signal.aborted || ended) throw new Error('The original Nimi connection ended. Reload SillyTavern to continue.');
    return scope;
}
export function webCacheName(name) { if (!isWeb) return name;if (!namespace) throw new Error('The SillyTavern business account is not ready.');return `SillyTavern_Web_${namespace}_${name}`; }
export async function workspaceCacheNamespace(verifiedNamespace, targetRef) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifiedNamespace + '\0' + targetRef));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
const pause = signal => new Promise((resolve, reject) => {
    signal.throwIfAborted();const abort = () => { clearTimeout(timer);reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort);resolve(); }, 100);
    signal.addEventListener('abort', abort, { once: true });
});
const encode = bytes => { let text = '';for (let i = 0;i < bytes.length;i += 8192)text += String.fromCharCode(...bytes.subarray(i, i + 8192));return btoa(text); };
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
export async function openSillyWebData(resume) {
    if (dataBinding) return dataBinding;
    const captured = getSillyWebScope();
    const targets = (await captured.client.integration.listCatalog()).filter(row => row.integrationId === SILLY_INTEGRATION_ID && row.available && row.permittedOperations.includes('workspace.open'));
    if (targets.length !== 1) throw new Error('Open SillyTavern on your PC, then allow this source to use SillyTavern PC data in Nimi Home → Integrations.');
    const target = targets[0].targetRef;
    if (resume && resume.targetRef !== target) throw new Error('Reconnect the original PC, or explicitly open a new PC workspace.');
    async function call(operation, input = {}) {
        getSillyWebScope();
        captured.signal.throwIfAborted();
        let result = await captured.client.integration.invoke(toSdkInput({ targetRef: target, operation, inputJson: JSON.stringify(input) }));
        while (result.status === 'accepted') { await pause(captured.signal);result = await captured.client.integration.getCall(toSdkInput({ callId: result.callId })); }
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
    const inspect = async () => {
        const status = await invoke('workspace.inspect');
        if (status.ready && !status.loginRequired) {
            if (!/^[a-f0-9]{64}$/.test(status.namespace)) throw new Error('Invalid SillyTavern account partition.');
            const partition = await workspaceCacheNamespace(status.namespace, target);
            if (namespace && namespace !== partition) throw new Error('The SillyTavern business account changed. Reconnect before continuing.');
            namespace = partition;
        }
        return status;
    };
    dataBinding = { invoke, route, inspect, scope: captured, descriptor: { targetRef: target, id: sessionId, routes: opened.routes }, get namespace() { return namespace; } };
    const keepalive = setInterval(() => {
        if (captured.signal.aborted || ended) return;
        void inspect().then(status => {
            if (!status.ready || (namespace && status.loginRequired)) throw new Error('The PC business account is no longer available.');
        }).catch(error => {
            if (captured.signal.aborted || ended) return;
            ended = true; clearInterval(keepalive);
            window.dispatchEvent(new CustomEvent('nimi-web-ended', { detail: String(error.message || error) }));
        });
    }, 30000);
    captured.signal.addEventListener('abort', () => clearInterval(keepalive), { once: true });
    window.addEventListener('pagehide', () => clearInterval(keepalive), { once: true });
    return dataBinding;
}
export async function installSillyWebData(binding) {
    const registration = await navigator.serviceWorker.register('/sillytavern-worker.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((resolve, reject) => {
        const ready = () => { clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange', ready);resolve(); };
        const timer = setTimeout(() => { navigator.serviceWorker.removeEventListener('controllerchange', ready);reject(new Error('Reload after the SillyTavern Web worker becomes ready.')); }, 10000);
        navigator.serviceWorker.addEventListener('controllerchange', ready, { once: true });
    });
    navigator.serviceWorker.addEventListener('message', event => {
        if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'sillytavern-data-fetch' || !event.ports[0]) return;
        const port = event.ports[0], id = crypto.randomUUID();let stopped = false, submitted = false, started = false, polling = false, headersSent = false, offset = 0, uploadId;
        const stop = () => binding.invoke('request.stop', { id }).then(() => binding.invoke('request.release', { id })).catch(() => {});
        async function poll() {
            if (stopped || !started || polling) return;polling = true;
            try {
                while (!stopped) {
                    const result = await binding.invoke('request.read', { id, offset });
                    if (['failed', 'canceled', 'unknown'].includes(result.state)) throw new Error(result.error || `SillyTavern request ${result.state}`);
                    if (result.status && !headersSent) { port.postMessage({ type: 'headers', status: result.status, headers: result.headers });headersSent = true; }
                    if (result.data) { const bytes = decode(result.data);if (bytes.length > SILLY_RESULT_BYTES || result.offset !== offset || result.nextOffset !== offset + bytes.length) throw new Error('Invalid SillyTavern response offset.');offset += bytes.length;port.postMessage({ type: 'data', bytes: bytes.buffer }, [bytes.buffer]);break; }
                    if (result.state === 'completed') { port.postMessage({ type: 'end' });await binding.invoke('request.release', { id });stopped = true;break; }
                    await pause(binding.scope.signal);
                }
            } catch (error) { stopped = true;port.postMessage({ type: 'error', error: String(error.message || error) });void stop(); } finally { polling = false; }
        }
        port.onmessage = message => { if (message.data?.type === 'pull') void poll();if (message.data?.type === 'cancel') { stopped = true;if (started) void stop(); } };port.start();
        void (async () => {
            try {
                const request = event.data, selected = binding.route(request.method, request.path), bytes = new Uint8Array(request.body || new ArrayBuffer(0));
                if (bytes.length > SILLY_UPLOAD_LIMIT) throw new Error('SillyTavern upload exceeds 512 MiB.');
                let body = {};
                if (bytes.length <= SILLY_CHUNK_BYTES) { if (bytes.length)body = { bodyBase64: encode(bytes) }; } else {
                    if (selected.route.startsWith('POST /api/users/')) throw new Error('Account input is too large.');
                    uploadId = (await binding.invoke('upload', { action: 'begin', size: bytes.length })).id;
                    for (let position = 0;position < bytes.length;position += SILLY_CHUNK_BYTES) { if (stopped) return;await binding.invoke('upload', { action: 'append', id: uploadId, offset: position, data: encode(bytes.subarray(position, position + SILLY_CHUNK_BYTES)) }); }
                    await binding.invoke('upload', { action: 'finish', id: uploadId });body = { bodyId: uploadId };
                }
                if (stopped) return;submitted = true;
                await binding.invoke(selected.operation, { ...selected, operation: undefined, requestId: id, headers: request.headers, ...body });
                started = true;if (stopped) { await stop();return; } await poll();
            } catch (error) { port.postMessage({ type: 'error', error: String(error.message || error) }); } finally { if (uploadId && !submitted) await binding.invoke('upload', { action: 'release', id: uploadId }).catch(() => {}); }
        })();
    });
    return registration;
}
