// No credentials, cached App data, or mutable caller mapping. Each real document handles its own request.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;
    if (/^\/api\/(?:runtime-access\/|auth\/runtime-clients\/)/.test(url.pathname)) return;
    if (!/^\/(?:api\/|csrf-token$|version$|thumbnail$|css\/user\.css$|backgrounds\/|characters\/|User%20Avatars\/|assets\/|user\/(?:images|files)\/|scripts\/extensions\/third-party\/)/.test(url.pathname)) return;
    event.respondWith((async () => {
        const client = event.clientId ? await self.clients.get(event.clientId) : null;
        if (!client || new URL(client.url).origin !== self.location.origin) return new Response('Open this item from the connected SillyTavern App.', { status: 403 });
        const channel = new MessageChannel();let controller, resolveHeaders, rejectHeaders, ended = false;
        const headers = new Promise((resolve, reject) => { resolveHeaders = resolve;rejectHeaders = reject; });
        const stream = new ReadableStream({ start(value) { controller = value; }, pull() { channel.port1.postMessage({ type: 'pull' }); }, cancel() { ended = true;channel.port1.postMessage({ type: 'cancel' }); } });
        channel.port1.onmessage = message => { if (ended) return;const value = message.data;if (value.type === 'headers')resolveHeaders(value);else if (value.type === 'data')controller.enqueue(new Uint8Array(value.bytes));else if (value.type === 'end') { ended = true;controller.close();channel.port1.close(); } else if (value.type === 'error') { ended = true;const error = new Error(value.error);rejectHeaders(error);controller.error(error);channel.port1.close(); } };
        event.request.signal.addEventListener('abort', () => channel.port1.postMessage({ type: 'cancel' }), { once: true });
        const body = ['GET', 'HEAD'].includes(event.request.method) ? undefined : await event.request.arrayBuffer();
        const requestHeaders = {};for (const name of ['content-type', 'x-csrf-token', 'accept', 'range', 'if-none-match', 'if-modified-since']) { const value = event.request.headers.get(name);if (value)requestHeaders[name] = value; }
        client.postMessage({ type: 'sillytavern-data-fetch', path: url.pathname + url.search, method: event.request.method, headers: requestHeaders, body }, [channel.port2, ...(body ? [body] : [])]);
        try { const response = await headers;return new Response(event.request.method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : stream, { status: response.status, headers: response.headers }); } catch (error) { return new Response(JSON.stringify({ error: String(error) }), { status: 503, headers: { 'content-type': 'application/json' } }); }
    })());
});
