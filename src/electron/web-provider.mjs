// @nimi-authority: rule.nimi.runtime.integration.fixed-operations
import { randomUUID, createHash } from 'node:crypto';
import { appendFile, mkdir, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import path from 'node:path';
import { SILLY_INTEGRATION_ID, SILLY_UPLOAD_LIMIT, SILLY_CHUNK_BYTES, SILLY_RESULT_BYTES, sillyRoutes, sillyOperations, selectSillyRoute, sillyRequestHeaders, sillyResponseHeaders } from './web-policy.mjs';

const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
export class SillyTavernDataProvider {
    sessions = new Map();
    uploads = new Map();
    requests = new Map();
    stopped = false;
    targetRef = '';
    error = '';
    constructor(integration, origin, temporaryRoot, { idleMs = 300000 } = {}) {
        this.integration = integration;
        this.origin = new URL(origin).origin;
        this.temporaryRoot = temporaryRoot;
        this.idleMs = idleMs;
        this.sweeper = setInterval(() => void this.expireIdleSessions().catch(error => console.warn('[sillytavern-session-cleanup]', String(error))), Math.min(15000, idleMs));
        this.sweeper.unref();
        this.loop = this.run();
    }
    async run() {
        try {
            await mkdir(this.temporaryRoot, { recursive: true });
            const registered = await this.integration.registerProvider({ integrationId: SILLY_INTEGRATION_ID, displayName: 'SillyTavern PC data', operations: sillyOperations,
                skill: 'Use the original SillyTavern characters, Persona, chats, worlds, media and business accounts on this PC. Each session keeps its own real SillyTavern cookies and CSRF state. The Web renderer owns its original AI workflow and calls Nimi directly. Never treat display identity as a business login, forward arbitrary URLs or SDK methods, or automatically replay a write.' });
            this.targetRef = registered.targetRef;
            if (this.stopped) { await this.integration.unregisterProvider({ targetRef: this.targetRef }); return; }
            while (!this.stopped) {
                const batch = await this.integration.pollProvider({ waitMs: 25000 });
                for (const call of batch.calls) {
                    if (this.stopped) return;
                    try {
                        this.activeCall = this.dispatch(call.consumerRef, call.operation, JSON.parse(call.inputJson));
                        const result = await this.activeCall;
                        this.activeCall = undefined;
                        if (!this.stopped) await this.integration.completeProvider({ callId: call.callId, resultJson: JSON.stringify(result), errorCode: '' });
                    } catch (error) {
                        this.activeCall = undefined;
                        this.error = String(error);
                        if (!this.stopped) await this.integration.completeProvider({ callId: call.callId, resultJson: '', errorCode: 'SILLYTAVERN_DATA_FAILED' }).catch(() => {});
                    }
                }
            }
        } catch (error) {
            if (!this.stopped) { this.error = `${error.message || error}${error.reasonMetadata?.integration_reason ? ' · ' + error.reasonMetadata.integration_reason : ''}`; console.error('[sillytavern-web]', this.error); }
        }
    }
    owned(map, id, owner) {
        const entry = map.get(id);
        if (!entry || entry.owner !== owner) throw new Error('Unknown SillyTavern session or transfer.');
        entry.lastActivity = Date.now();
        return entry;
    }
    async fetch(session, pathname, init = {}) {
        const headers = new Headers(init.headers);
        headers.set('accept-encoding', 'identity');
        const cookies = [...session.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
        if (cookies) headers.set('cookie', cookies);
        const response = await fetch(this.origin + pathname, { ...init, headers, redirect: 'manual' });
        for (const line of response.headers.getSetCookie()) {
            const first = line.split(';')[0], separator = first.indexOf('=');
            if (separator < 1) continue;
            const name = first.slice(0, separator), value = first.slice(separator + 1);
            if (!value || /;\s*max-age=0(?:;|$)/i.test(line)) session.cookies.delete(name);
            else session.cookies.set(name, value);
        }
        return response;
    }
    async inspect(session) {
        const response = await this.fetch(session, '/');
        const loginRequired = response.status === 302 && new URL(response.headers.get('location') || '', this.origin).pathname === '/login';
        const ready = response.ok || loginRequired;
        await response.body?.cancel();
        if (!ready) return { ready: false, loginRequired: false };
        if (loginRequired) return { ready: true, loginRequired: true, routes: sillyRoutes };
        const userResponse = await this.fetch(session, '/api/users/me');
        if (!userResponse.ok) { await userResponse.body?.cancel(); return { ready: true, loginRequired: true, routes: sillyRoutes }; }
        const user = await userResponse.json();
        if (typeof user.handle !== 'string' || !user.handle) throw new Error('SillyTavern did not confirm its business account.');
        return { ready: true, loginRequired: false, namespace: createHash('sha256').update(session.consumer + '\0' + user.handle + '\0' + this.origin).digest('hex'), routes: sillyRoutes };
    }
    async dispatch(consumer, operation, input) {
        if (this.stopped || !consumer) throw new Error('SillyTavern PC session ended.');
        if (operation === 'workspace.open') {
            if (this.sessions.size >= 64) throw new Error('Close unused SillyTavern Web sessions.');
            const id = randomUUID();
            const session = { owner: consumer, consumer, cookies: new Map(), lastActivity: Date.now(), requestProof: randomUUID() };
            const response = await this.fetch(session, '/csrf-token');
            if (!response.ok) throw new Error('The PC could not prepare the SillyTavern session.');
            const { token } = await response.json();
            if (typeof token !== 'string' || !token) throw new Error('The PC session did not return a CSRF token.');
            session.csrfToken = token;
            this.sessions.set(id, session);
            return { id, routes: sillyRoutes, requestProof: session.requestProof };
        }
        const session = this.owned(this.sessions, input.sessionId, consumer);
        session.lastActivity = Date.now();
        const owner = consumer + ':' + input.sessionId;
        if (operation === 'workspace.inspect') return this.inspect(session);
        if (operation === 'workspace.close') {
            await this.releaseSession(input.sessionId); return { closed: true };
        }
        if (operation === 'upload') {
            if (input.action === 'begin') {
                if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > SILLY_UPLOAD_LIMIT || this.uploads.size >= 64 || [...this.uploads.values()].reduce((n, u) => n + u.size, 0) + input.size > 2 * SILLY_UPLOAD_LIMIT) throw new Error('SillyTavern upload capacity exceeded.');
                const id = randomUUID();this.uploads.set(id, { owner, file: path.join(this.temporaryRoot, id), size: input.size, received: 0, finished: false, inUse: false, lastActivity: Date.now() });return { id };
            }
            const upload = this.owned(this.uploads, input.id, owner);
            if (input.action === 'release') { if (upload.inUse) throw new Error('The request owns this upload.');this.uploads.delete(input.id);await rm(upload.file, { force: true });return { released: true }; }
            if (input.action === 'finish') { if (upload.received !== upload.size) throw new Error('Incomplete upload.');upload.finished = true;return { id: input.id }; }
            if (input.action !== 'append' || upload.finished || input.offset !== upload.received) throw new Error('Invalid upload order.');
            const bytes = Buffer.from(input.data, 'base64');
            if (!bytes.length || bytes.length > SILLY_CHUNK_BYTES || bytes.toString('base64') !== input.data || upload.received + bytes.length > upload.size) throw new Error('Invalid upload bytes.');
            await appendFile(upload.file, bytes);upload.received += bytes.length;return { received: upload.received };
        }
        if (operation.startsWith('request.')) {
            const record = this.requests.get(input.id);
            if (!record || record.owner !== owner) return { state: 'unknown' };
            record.lastActivity = Date.now();
            if (operation === 'request.stop') { record.controller.abort();record.wake?.();await record.work;return { state: record.state }; }
            if (operation === 'request.release') { if (!['completed', 'failed', 'canceled'].includes(record.state)) throw new Error('Response is still running.');await this.releaseRequest(input.id, false);return { released: true }; }
            if (operation !== 'request.read' || !Number.isSafeInteger(input.offset)) throw new Error('Invalid response read.');
            if (record.last && input.offset === record.last.offset) return { ...record.last, status: record.status, headers: record.headers, state: record.state, error: record.error };
            if (input.offset !== record.offset) throw new Error('Unexpected response offset.');
            const bytes = record.queue.shift();
            if (bytes) { record.buffered -= bytes.length;record.wake?.();record.wake = undefined;const last = { offset: record.offset, nextOffset: record.offset + bytes.length, data: bytes.toString('base64') };record.offset += bytes.length;record.last = last;return { ...last, status: record.status, headers: record.headers, state: record.state, error: record.error }; }
            return { offset: record.offset, nextOffset: record.offset, data: '', status: record.status, headers: record.headers, state: record.state, error: record.error };
        }
        const selected = selectSillyRoute(operation, input.route, input.parameters, input.query);
        if (this.requests.has(input.requestId) || this.requests.size >= 128) throw new Error('Observe the original request; never automatically repeat it.');
        const upload = input.bodyId ? this.owned(this.uploads, input.bodyId, owner) : undefined;
        if (upload && (!upload.finished || upload.inUse)) throw new Error('Finish a new upload first.');
        const headers = {};
        for (const [name, value] of Object.entries(input.headers)) { if (!sillyRequestHeaders.has(name) || typeof value !== 'string' || /[\r\n]/.test(value)) throw new Error('Unsupported SillyTavern header.');headers[name] = value; }
        if (headers['x-csrf-token'] === session.requestProof) headers['x-csrf-token'] = session.csrfToken;
        const inline = input.bodyBase64 === undefined ? undefined : Buffer.from(input.bodyBase64, 'base64');
        if (inline && (inline.length > SILLY_CHUNK_BYTES || inline.toString('base64') !== input.bodyBase64)) throw new Error('Invalid inline body.');
        if (upload)upload.inUse = true;
        const record = { owner, state: 'pending', controller: new AbortController(), queue: [], buffered: 0, offset: 0, last: null, wake: undefined, work: Promise.resolve(), status: undefined, headers: undefined, error: undefined, lastActivity: Date.now() };
        this.requests.set(input.requestId, record);
        const uploadStream = upload ? createReadStream(upload.file) : undefined;
        record.work = (async () => {
            try {
                const response = await this.fetch(session, selected.path, { method: selected.method, headers, body: uploadStream || inline, duplex: 'half', signal: record.controller.signal });
                record.status = response.status;record.headers = {};
                for (const [name, value] of response.headers) if (sillyResponseHeaders.has(name) && !(name === 'content-length' && response.headers.has('content-encoding'))) {
                    if (name === 'location') { const target = new URL(value, this.origin);if (target.origin !== this.origin) throw new Error('Unexpected external data redirect.');record.headers[name] = target.pathname + target.search; } else record.headers[name] = value;
                }
                record.state = 'running';
                if (response.body) for await (const chunk of response.body) {
                    for (let offset = 0;offset < chunk.length;offset += SILLY_RESULT_BYTES) {
                        while (record.buffered >= MAX_BUFFERED_BYTES && !record.controller.signal.aborted) await new Promise(resolve => { record.wake = resolve; });
                        record.controller.signal.throwIfAborted();
                        const bytes = Buffer.from(chunk.subarray(offset, offset + SILLY_RESULT_BYTES));record.queue.push(bytes);record.buffered += bytes.length;
                    }
                }
                record.state = 'completed';
            } catch (error) { record.state = record.controller.signal.aborted ? 'canceled' : 'failed';record.error = String(error.message || error); } finally { if (uploadStream) { uploadStream.destroy();await finished(uploadStream, { cleanup: true }).catch(() => {}); } if (upload) { this.uploads.delete(input.bodyId);await rm(upload.file, { force: true }); } }
        })();
        return { id: input.requestId };
    }
    async releaseRequest(id, abort) { const record = this.requests.get(id);if (!record) return;if (abort) { record.controller.abort();record.wake?.(); } await record.work;record.queue.length = 0;this.requests.delete(id); }
    async releaseSession(id) {
        const session = this.sessions.get(id);
        if (!session || !this.sessions.delete(id)) return;
        const owner = session.owner + ':' + id;
        for (const [requestId, record] of this.requests) if (record.owner === owner) await this.releaseRequest(requestId, true);
        for (const [uploadId, upload] of this.uploads) if (upload.owner === owner) { this.uploads.delete(uploadId); await rm(upload.file, { force: true }); }
    }
    async expireIdleSessions() {
        const now = Date.now();
        for (const [id, session] of this.sessions) if (now - session.lastActivity > this.idleMs) await this.releaseSession(id);
        for (const [id, request] of this.requests) if (now - request.lastActivity > this.idleMs) await this.releaseRequest(id, true);
        for (const [id, upload] of this.uploads) if (!upload.inUse && now - upload.lastActivity > this.idleMs) { this.uploads.delete(id); await rm(upload.file, { force: true }); }
    }
    async close() {
        if (this.stopped) return;this.stopped = true;
        clearInterval(this.sweeper);
        for (const record of this.requests.values()) { record.controller.abort();record.wake?.(); }
        await this.activeCall?.catch(() => {});
        await Promise.all([...this.requests.values()].map(record => record.work));
        this.requests.clear();
        for (const upload of this.uploads.values()) await rm(upload.file, { force: true });
        this.uploads.clear();this.sessions.clear();
        if (this.targetRef) void this.integration.unregisterProvider({ targetRef: this.targetRef }).catch(() => {});
    }
}
