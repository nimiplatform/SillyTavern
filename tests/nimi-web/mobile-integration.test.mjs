import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { createNimiLocalAppIntegrationClient } from '../../node_modules/@nimiplatform/sdk/dist/core/app/local-app-runtime-platform-integration.js';
import { createNimiLocalAppAIConsumptionClient } from '../../node_modules/@nimiplatform/sdk/dist/core/app/local-app-runtime-platform-ai.js';
import { createNimiLocalAppAIConfigClient } from '../../node_modules/@nimiplatform/sdk/dist/core/app/local-app-runtime-platform-ai-config.js';
import { sillyOperations } from '../../src/electron/web-policy.mjs';

// Exercise the actual iframe transport against the installed SDK's input and
// projection checks. The in-memory shell is a unit fixture, not Runtime proof.
test('mobile Integration envelopes cross into the captured SDK realm without changing v1 inputs', async () => {
    const controller = new AbortController();
    const requests = [];
    const targetRef = 'iap-test';
    const result = (operation, status, value) => ({ call: {
        callId: 'call-test', targetRef, operation, status, resultJson: value ? JSON.stringify(value) : '',
        errorCode: '', consumerDisplayName: '', targetDisplayName: '', accountLabel: '', createdAt: null, updatedAt: null,
    } });
    const integration = createNimiLocalAppIntegrationClient({
        listCatalog: async () => ({ targets: [{ targetRef, integrationId: 'org.nimiplatform.sillytavern.data.v1',
            displayName: 'Test workspace', accountLabel: '', kind: 'app', available: true,
            operations: sillyOperations, skill: '', permittedOperations: sillyOperations.map(row => row.name) }] }),
        invoke: async input => {
            requests.push(input);
            if (input.operation === 'workspace.open') {
                assert.equal(input.inputJson, '{}');
                return result(input.operation, 'accepted');
            }
            assert.equal(input.operation, 'workspace.inspect');
            assert.deepEqual(JSON.parse(input.inputJson), { sessionId: 'session-test' });
            return result(input.operation, 'completed', { ready: true, loginRequired: false, namespace: 'a'.repeat(64) });
        },
        getCall: async input => {
            assert.deepEqual(input, { callId: 'call-test' });
            return result('workspace.open', 'completed', { id: 'session-test', routes: [] });
        },
    });
    const scope = { signal: controller.signal, client: { integration } };
    const context = createContext({
        scope, structuredClone, crypto, TextEncoder, URL, setTimeout, clearTimeout, setInterval, clearInterval,
        Event, CustomEvent, window: new EventTarget(), location: { origin: 'https://localhost' },
        document: { getElementById: id => ['nimi-mobile-workspace', 'nimi-web-config'].includes(id) ? {} : null },
    });
    const bundle = buildSync({ stdin: { contents: `export { bindSillyWebScope, openSillyWebData } from './public/scripts/nimi/web-runtime.js'; export { bindMobileWorkspace } from './public/scripts/nimi/mobile-bridge.js';`, resolveDir: process.cwd() }, bundle: true, format: 'iife', globalName: 'workspace', write: false });
    runInContext(bundle.outputFiles[0].text, context);
    try {
        await runInContext(`(async () => {
            workspace.bindMobileWorkspace({ sdkInput: value => structuredClone(value) }, scope.signal);
            workspace.bindSillyWebScope(scope);
            globalThis.binding = await workspace.openSillyWebData();
            return binding.inspect();
        })()`, context);
        assert.deepEqual(requests.map(row => row.operation), ['workspace.open', 'workspace.inspect']);
        assert.equal(requests.every(row => Object.getPrototypeOf(row) === Object.prototype), true);
        assert.throws(() => runInContext('workspace.bindSillyWebScope({ signal: scope.signal, client: scope.client })', context), /Reload SillyTavern/);
        controller.abort();
        await assert.rejects(runInContext('binding.inspect()', context), /connection ended/);
        assert.equal(requests.length, 2);
    } finally { controller.abort(); }
});

test('mobile configuration and scenario data pass SDK checks while original abort controls stay live', async () => {
    const controller = new AbortController();
    const reached = new Error('unit shell reached');
    let carrierSignal;
    const aiConfig = createNimiLocalAppAIConfigClient({
        listOptions: async query => { assert.equal(query.kind, 'local-loadouts'); throw reached; },
        overwrite: async input => { assert.equal(input.capabilities[0].route.oneofKind, 'local'); throw reached; },
    });
    const ai = createNimiLocalAppAIConsumptionClient({
        scenario: { execute: async (_spec, options) => { carrierSignal = options.signal; return new Promise(() => {}); } },
        scenarioJobs: { submit: async (_spec, options) => { assert.equal(options.clientSubmissionId, 'submission-test'); throw reached; } },
    });
    const context = createContext({ ai, aiConfig, structuredClone, signal: controller.signal,
        document: { getElementById: () => ({}) } });
    const bundle = buildSync({ entryPoints: ['public/scripts/nimi/mobile-bridge.js'], bundle: true, format: 'iife', globalName: 'bridge', write: false });
    runInContext(bundle.outputFiles[0].text, context);
    runInContext('bridge.bindMobileWorkspace({ sdkInput: value => structuredClone(value) }, signal)', context);
    await assert.rejects(runInContext("aiConfig.listOptions(bridge.toSdkInput({ kind: 'local-loadouts', capabilityContract: 'text.generate', search: '' }))", context), error => error === reached);
    await assert.rejects(runInContext("aiConfig.overwrite(bridge.toSdkInput({ expectedRevision: '1', capabilities: [{ capabilityContract: 'text.generate', requiredFeatures: [], route: { oneofKind: 'local', local: {} } }] }))", context), error => error === reached);
    await assert.rejects(runInContext("ai.scenarioJobs.submit(bridge.toSdkInput({ type: 'speech-transcribe', mimeType: 'audio/wav', language: 'en', prompt: '', responseFormat: '', audioSource: { type: 'bytes', bytes: new Uint8Array([1, 2]) } }), bridge.toSdkInput({ clientSubmissionId: 'submission-test' }))", context), error => error === reached);
    assert.equal(runInContext('bridge.toSdkOptions({ signal }).signal === signal', context), true);
    const pending = runInContext("ai.scenario.execute(bridge.toSdkInput({ type: 'text-embed', inputs: ['test'], purpose: 'retrieval-query' }), bridge.toSdkOptions({ signal, timeoutMs: 1000 }))", context);
    const rejected = assert.rejects(pending, error => error.reasonCode === 'OPERATION_ABORTED');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(carrierSignal);
    controller.abort();
    assert.equal(carrierSignal.aborted, true);
    await rejected;
});
