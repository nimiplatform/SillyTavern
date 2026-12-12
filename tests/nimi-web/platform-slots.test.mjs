import assert from 'node:assert/strict';
import { businessSecretFilter } from '../../public/scripts/nimi/business-secrets.js';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { configureNimiReceiptResolver, resolveNimiReceipt } from '../../public/scripts/nimi/history.js';
import { parseAppManifestV2, projectShellBootstrapFromManifest } from '@nimiplatform/app-tools/vite';

const manifest = parseAppManifestV2(readFileSync(new URL('../../nimi.app.yaml', import.meta.url), 'utf8'));
Object.defineProperty(globalThis, '__NIMI_APP_SHELL_BOOTSTRAP__', {
    configurable: true,
    value: projectShellBootstrapFromManifest(manifest, { carrier: 'native' }),
});
const { createNimiPlatform } = await import('../../public/scripts/nimi/platform-core.js');
Reflect.deleteProperty(globalThis, '__NIMI_APP_SHELL_BOOTSTRAP__');

function platform(t, get) {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
    t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
    const client = { aiConfig: { get } };
    return createNimiPlatform({ getDesktopClient: () => client });
}

test('changing the model on one connector invalidates pending chat and replay exactly once', async (t) => {
    let modelId = 'first';
    const app = platform(t, async ({ slotId }) => ({
        effectiveSelections: slotId === 'main' ? [{
            capabilityContract: 'text.generate', state: 'ready',
            resource: { oneofKind: 'cloud', cloud: {
                connector: { connectorRef: 'shared' },
                target: { label: 'Chat', target: { modelId }, supportedFeatures: [] },
            } },
        }] : [],
    }));
    let clears = 0;
    window.addEventListener('nimi-model-context-change', () => clears++);
    await app.refreshNimiConfig();
    const operation = app.beginNimiOperation();
    modelId = 'second';
    await app.refreshNimiConfig();
    await app.refreshNimiConfig();
    assert.equal(operation.signal.aborted, true);
    assert.equal(clears, 1);
});

test('external model attachments follow the selected target and the named media slot owns its own state', async (t) => {
    const calls = [];
    const app = platform(t, async ({ slotId }) => {
        calls.push(slotId);
        if (slotId === 'image') throw new Error('Image selection unavailable');
        if (slotId !== 'main') return { effectiveSelections: [] };
        return { effectiveSelections: [
            { capabilityContract: 'text.generate', state: 'ready', resource: {
                oneofKind: 'external', external: { executor: { executorRef: 'executor' }, target: {
                    targetRef: 'target', supportedFeatures: ['input.image', 'input.audio'],
                } },
            } },
            { capabilityContract: 'image.generate', state: 'ready' },
        ] };
    });
    await app.refreshNimiConfig();
    assert.equal(app.nimiSupports('input.image'), true);
    assert.equal(app.nimiSupports('input.audio'), true);
    assert.equal(app.nimiSupports('input.video'), false);
    assert.equal(app.getNimiSelection('image.generate'), undefined);
    calls.length = 0;
    await assert.rejects(app.requireNimiCapability('image.generate'), /Image selection unavailable/);
    assert.deepEqual(calls, ['image']);
});

test('imported chat messages without receipt IDs never match an unrelated swipe', (t) => {
    const previous = { id: 'receipt-id' };
    configureNimiReceiptResolver(() => previous);
    t.after(() => configureNimiReceiptResolver(() => null));
    assert.equal(resolveNimiReceipt({ mes: 'Imported line' }), null);
    assert.equal(resolveNimiReceipt({ nimiReceiptId: previous.id }), previous);
});

test('missing speech selection points to the declared voice control at the window edge', async t => {
    const app = platform(t, async () => ({ effectiveSelections: [] }));
    await assert.rejects(app.requireNimiCapability('audio.synthesize'), /Text-to-Speech.+Nimi button/);
});

test('a late full refresh cannot revert a newer chat selection or invalidate its work', async t => {
    const late = Promise.withResolvers();
    let mainReads = 0;
    const chat = id => ({
        effectiveSelections: [{ capabilityContract: 'text.generate', state: 'ready', resource: {
            oneofKind: 'local', local: { loadoutRef: id, label: id },
        } }],
    });
    const app = platform(t, ({ slotId }) => {
        if (slotId !== 'main') return Promise.resolve({ effectiveSelections: [], slotId });
        return ++mainReads === 1 ? late.promise : Promise.resolve(chat('new'));
    });
    let clears = 0;
    window.addEventListener('nimi-model-context-change', () => clears++);
    const pending = app.refreshNimiConfig();
    await app.refreshNimiConfig('text.generate');
    const work = app.beginNimiOperation();
    late.resolve(chat('old'));
    await pending;
    assert.equal(app.getNimiModelLabel(), 'new');
    assert.equal(app.getNimiSnapshot('audio.transcribe').slotId, 'transcribe');
    assert.equal(work.signal.aborted, false);
    assert.equal(clears, 0);
});

test('only business credentials are available to search and extension commands', () => {
    const accepts = businessSecretFilter({ OPENAI: 'chat', VERTEXAI_SERVICE_ACCOUNT: 'auth', TAVILY: 'search', ZAI: 'article-search' });
    assert.equal(accepts('chat'), false);
    assert.equal(accepts('auth'), false);
    assert.equal(accepts('search'), true);
    assert.equal(accepts('article-search'), true);
    assert.equal(accepts('third-party-extension'), true);
    assert.equal(accepts(['chat']), false);
});
