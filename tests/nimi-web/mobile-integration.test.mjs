import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { createNimiLocalAppAIConfigClient, createNimiLocalAppAIConsumptionClient } from '@nimiplatform/sdk/app';
import { SILLYTAVERN_MANIFEST_TUNNEL_ROUTES } from '../../src/electron/tunnel-routes.mjs';
import { matchesSillyTunnelRoute } from '../../public/scripts/nimi/web-runtime.js';

// Exercise the actual iframe DC2 tunnel fetch & SDK input bridge against the
// installed SDK's realm checks. The in-memory shell is a unit fixture, not Runtime proof.
test('mobile DC2 tunnel fetch routes allowed APIs across iframe realm, blocks forbidden routes, and cleans up on abort', async () => {
    const controller = new AbortController();
    const tunnelCalls = [];
    const baseCalls = [];

    const tunnel = {
        async fetch(url, init) {
            // Verify cross-realm invariants: plain string URL, parent-realm headers & Uint8Array body.
            assert.equal(typeof url, 'string');
            if (init?.body !== undefined) {
                assert.equal(init.body instanceof Uint8Array, true, 'body must be a parent-realm Uint8Array');
            }
            if (init?.headers !== undefined) {
                assert.equal(Object.getPrototypeOf(init.headers), Object.prototype);
            }
            tunnelCalls.push({ url, method: init?.method, bodyText: init?.body ? new TextDecoder().decode(init.body) : '' });
            if (url === '/version') {
                return new Response(JSON.stringify({ pkgVersion: '1.19.9' }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url === '/api/users/me') {
                return new Response(JSON.stringify({ handle: 'default-user' }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (url === '/api/chats/save') {
                return new Response(JSON.stringify({ saved: true }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response('Not Found', { status: 404 });
        },
    };

    const baseFetch = async (input) => {
        baseCalls.push(String(input));
        return new Response('static-ok', { status: 200 });
    };

    const scope = {
        signal: controller.signal,
        viewKey: 'mobile-conn-1',
        client: { tunnel, primary: { bindingId: 'pc-binding-1' } },
    };

    const context = createContext({
        scope, routes: SILLYTAVERN_MANIFEST_TUNNEL_ROUTES, fetch: baseFetch,
        Request, Response, Headers, URL, Uint8Array, structuredClone, crypto, TextEncoder,
        setTimeout, clearTimeout, Event, CustomEvent, window: new EventTarget(),
        location: { origin: 'https://localhost' },
        document: { getElementById: id => ['nimi-mobile-workspace', 'nimi-web-config'].includes(id) ? {} : null },
    });

    const bundle = buildSync({
        stdin: {
            contents: `export { bindSillyWebScope, getSillyWebScope, installSillyMobileTunnelFetch, inspectSillyTunnelWorkspace } from './public/scripts/nimi/web-runtime.js'; export { bindMobileWorkspace } from './public/scripts/nimi/mobile-bridge.js';`,
            resolveDir: process.cwd(),
        },
        bundle: true,
        format: 'iife',
        globalName: 'workspace',
        write: false,
    });
    runInContext(bundle.outputFiles[0].text, context);

    try {
        const inspectResult = await runInContext(`(async () => {
            workspace.bindMobileWorkspace({ sdkInput: value => structuredClone(value) }, scope.signal);
            workspace.bindSillyWebScope(scope);
            workspace.installSillyMobileTunnelFetch(scope, routes);
            return workspace.inspectSillyTunnelWorkspace();
        })()`, context);
        assert.deepEqual({ ...inspectResult }, { ready: true, loginRequired: false, userHandle: 'default-user' });

        const saveRes = await runInContext(`fetch('/api/chats/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msg: 'hello' }) })`, context);
        assert.equal(saveRes.status, 200);
        assert.deepEqual(await saveRes.json(), { saved: true });
        assert.equal(tunnelCalls[2].bodyText, '{"msg":"hello"}');

        // Forbidden SSRF / OS git / secrets routes must be rejected fail-closed with 403 without reaching tunnel or baseFetch.
        for (const forbiddenPath of ['/api/search/visit', '/api/tokenizers/remote/kobold/count', '/api/extensions/version', '/api/secrets/read']) {
            const blocked = await runInContext(`fetch(${JSON.stringify(forbiddenPath)}, { method: 'POST', body: '{}' })`, context);
            assert.equal(blocked.status, 403, `expected 403 for ${forbiddenPath}`);
        }
        assert.equal(tunnelCalls.length, 3);

        // Static non-workspace assets pass through to Capacitor local baseFetch.
        const staticRes = await runInContext(`fetch('/nimi-login-template.html')`, context);
        assert.equal(await staticRes.text(), 'static-ok');
        assert.deepEqual(baseCalls, ['/nimi-login-template.html']);

        assert.throws(() => runInContext('workspace.bindSillyWebScope({ signal: scope.signal, viewKey: "other", client: scope.client })', context), /Reload SillyTavern/);

        controller.abort();
        assert.throws(() => runInContext('workspace.getSillyWebScope()', context), /connection ended/);
        assert.equal(context.fetch, baseFetch);
    } finally {
        controller.abort();
    }
});

test('mobile configuration and scenario data pass SDK checks while original abort controls stay live', async () => {
    const controller = new AbortController();
    const reached = new Error('unit shell reached');
    const signals = [];
    const unexpected = async () => assert.fail('Unexpected operation on the test shell');
    const aiConfig = createNimiLocalAppAIConfigClient({
        get: unexpected,
        listOptions: async query => { assert.equal(query.kind, 'local-loadouts'); throw reached; },
        overwrite: async input => { assert.equal(input.capabilities[0].route.oneofKind, 'local'); throw reached; },
    });
    const ai = createNimiLocalAppAIConsumptionClient({
        text: { streamTurn: unexpected },
        scenario: { execute: async (_spec, options) => {
            assert.ok(options?.signal);
            signals.push(options.signal);
            return new Promise(() => {});
        } },
        scenarioJobs: {
            submit: async (_spec, options) => { assert.equal(options?.clientSubmissionId, 'submission-test'); throw reached; },
            get: unexpected, subscribe: unexpected, cancel: unexpected,
        },
        artifacts: {
            read: unexpected, upload: unexpected,
            uploadStream: async (mimeType, chunks, signal) => {
                assert.equal(mimeType, 'audio/wav');
                assert.equal(signal, controller.signal);
                const bytes = [];
                for await (const chunk of chunks) bytes.push(...chunk);
                assert.deepEqual(bytes, [0, 128, 255]);
                throw reached;
            },
        },
        voiceAssets: { delete: unexpected, list: unexpected },
    });
    const context = createContext({ ai, aiConfig, structuredClone, signal: controller.signal,
        document: { getElementById: () => ({}) } });
    const bundle = buildSync({ entryPoints: ['public/scripts/nimi/mobile-bridge.js'], bundle: true, format: 'iife', globalName: 'bridge', write: false });
    runInContext(bundle.outputFiles[0].text, context);
    runInContext('bridge.bindMobileWorkspace({ sdkInput: value => structuredClone(value) }, signal)', context);
    await assert.rejects(runInContext("aiConfig.listOptions(bridge.toSdkInput({ kind: 'local-loadouts', capabilityContract: 'text.generate', search: '' }))", context), error => error === reached);
    await assert.rejects(runInContext("aiConfig.overwrite(bridge.toSdkInput({ expectedRevision: '1', capabilities: [{ capabilityContract: 'text.generate', requiredFeatures: [], route: { oneofKind: 'local', local: {} } }] }))", context), error => error === reached);
    await assert.rejects(runInContext("ai.scenarioJobs.submit(bridge.toSdkInput({ type: 'speech-transcribe', mimeType: 'audio/wav', language: 'en', prompt: '', responseFormat: '', inputs: [{ role: 'source', ref: { artifactId: 'artifact-1' }, mediaKind: 'audio' }] }), bridge.toSdkInput({ clientSubmissionId: 'submission-test', selection: { slotId: 'transcribe' } }))", context), error => error === reached);
    assert.equal(runInContext('bridge.toSdkOptions({ signal }).signal === signal', context), true);
    await assert.rejects(runInContext(`
        ai.artifacts.uploadStream(bridge.toSdkOptions({
            ...bridge.toSdkInput({ mimeType: 'audio/wav', body: new Uint8Array([0, 128, 255]) }), signal,
        }))
    `, context), error => error === reached);
    const pending = runInContext("ai.scenario.execute(bridge.toSdkInput({ type: 'text-embed', inputs: ['test'], purpose: 'retrieval-query' }), bridge.toSdkOptions({ signal, timeoutMs: 1000 }))", context);
    const rejected = assert.rejects(pending, { reasonCode: 'OPERATION_ABORTED' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(signals.length, 1);
    controller.abort();
    assert.equal(signals[0].aborted, true);
    await rejected;
});

test('matchesSillyTunnelRoute allows filenames containing consecutive dots while rejecting path traversal segments', () => {
    assert.equal(matchesSillyTunnelRoute(SILLYTAVERN_MANIFEST_TUNNEL_ROUTES, 'GET', '/characters/Portrait..v2.png'), true);
    assert.equal(matchesSillyTunnelRoute(SILLYTAVERN_MANIFEST_TUNNEL_ROUTES, 'GET', '/backgrounds/night..city.jpg'), true);

    const rejectedPaths = [
        '/characters/..',
        '/characters/.',
        '/characters/../secret',
        '/characters/./secret',
        '/characters/%2e%2e',
        '/characters/%2e',
        '/characters/%2e%2e/secret',
        '/characters/.%2e',
        '/characters/..%2fsecret',
        '/characters/%2e%2e%2fsecret',
        '/characters/..%5csecret',
        '/characters/a%2fb.png',
        '/characters/a%5cb.png',
        '/characters/a\\b.png',
        '/characters//Portrait.png',
    ];
    for (const badPath of rejectedPaths) {
        assert.equal(
            matchesSillyTunnelRoute(SILLYTAVERN_MANIFEST_TUNNEL_ROUTES, 'GET', badPath),
            false,
            `expected traversal/separator path to be rejected: ${badPath}`,
        );
    }
});
