import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MobileWorkspaceState } from '../../public/scripts/nimi/mobile-state.js';
import { runInNewContext } from 'node:vm';
import { serializeNimi, restoreTurnItems } from '../../public/scripts/nimi/history.js';
import { workspaceCacheNamespace } from '../../public/scripts/nimi/web-runtime.js';

const intent = { key: 'chat-a:import', label: 'Import chat', accept: '.jsonl', multiple: false };
test('only the same verified account and PC restores chat UI selection, with old callbacks fenced', () => {
    const identity = new AbortController(), first = new AbortController(), next = new AbortController();
    const state = new MobileWorkspaceState(identity.signal, () => {});
    const bind = (target, namespace, view, signal = next.signal) => state.bind({ target, namespace, view, signal, deliver: () => {} });
    bind('pc-a', 'consumer-account-a', 'old', first.signal);
    assert.equal(state.chatSnapshot(), undefined);
    state.selectChat({ kind: 'character', id: 'Assistant.png', file: 'saved-original' }, 'old');
    first.abort(); bind('pc-a', 'consumer-account-a', 'new');
    state.selectChat(null, 'old');
    assert.equal(state.chatSnapshot().file, 'saved-original');
    state.selectChat(null, 'new');
    assert.equal(state.chatSnapshot(), null); // Explicit welcome/Recent Chats is retained too.
    state.selectChat({ kind: 'character', id: 'Assistant.png', file: 'saved-original' }, 'new');
    bind('pc-b', 'consumer-account-a', 'other-pc');
    assert.equal(state.chatSnapshot(), undefined);
    state.selectChat({ kind: 'character', id: 'Assistant.png', file: 'saved-other' }, 'other-pc');
    bind('pc-b', 'consumer-account-b', 'other-account');
    assert.equal(state.chatSnapshot(), undefined);
    state.selectChat({ kind: 'character', id: 'Assistant.png', file: 'saved-account-b' }, 'other-account');
    identity.abort(); state.selectChat({ file: 'late' }, 'other-account');
    assert.equal(state.chatSnapshot(), undefined);
});
test('the same verified business namespace stays stable on reconnect and separates two PC targets', async () => {
    const verified = 'a'.repeat(64);
    const first = await workspaceCacheNamespace(verified, 'pc-a');
    assert.equal(first, await workspaceCacheNamespace(verified, 'pc-a'));
    assert.notEqual(first, await workspaceCacheNamespace(verified, 'pc-b'));
    assert.notEqual(first, await workspaceCacheNamespace('b'.repeat(64), 'pc-a'));
});
test('opaque receipt bytes from another frame preserve their original JSON format and replay bytes', () => {
    const payload = runInNewContext('new Uint8Array([0, 255, 19, 128])');
    assert.equal(payload instanceof Uint8Array, false);
    const saved = serializeNimi([{ type: 'output', output: { type: 'reasoning-continuity', carrier: { payload } } }]);
    assert.deepEqual(saved[0].output.carrier.payload, [0, 255, 19, 128]);
    assert.deepEqual(restoreTurnItems(saved)[0].output.carrier.payload, new Uint8Array([0, 255, 19, 128]));
});
test('a real selected File survives scope replacement and needs explicit delivery to a matching account and PC', async () => {
    const identity = new AbortController(), first = new AbortController(), next = new AbortController();
    let opened = 0, deliveries = 0;
    const state = new MobileWorkspaceState(identity.signal, () => opened++);
    state.bind({ target: 'pc-a', namespace: 'account-a', view: 'old', signal: first.signal, deliver: () => { throw new Error('Old document must not receive a file'); } });
    state.choose(intent, 'old'); first.abort(); state.selected([new File(['original bytes'], 'chat.jsonl')]);
    assert.equal(opened, 1); assert.equal(state.canDeliver(), false);
    state.bind({ target: 'pc-b', namespace: 'account-a', view: 'wrong-pc', signal: next.signal, deliver: () => deliveries++ }); state.inputs([intent.key], 'wrong-pc');
    assert.equal(state.canDeliver(), false);
    state.bind({ target: 'pc-a', namespace: 'account-b', view: 'wrong-account', signal: next.signal, deliver: () => deliveries++ }); state.inputs([intent.key], 'wrong-account');
    assert.equal(state.canDeliver(), false);
    state.bind({ target: 'pc-a', namespace: 'account-a', view: 'new', signal: next.signal, deliver: async (_key, files) => { assert.equal(await files[0].text(), 'original bytes'); deliveries++; } });
    state.inputs([intent.key], 'old'); assert.equal(state.canDeliver(), false);
    state.inputs([intent.key], 'new'); assert.equal(state.canDeliver(), true); assert.equal(deliveries, 0);
    state.deliver(); await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(deliveries, 1); assert.equal(state.selection, undefined); identity.abort();
});
test('unconfirmed delivery is not replayed and identity end clears session handles and UI drafts', async () => {
    const identity = new AbortController(), first = new AbortController(), next = new AbortController();
    const state = new MobileWorkspaceState(identity.signal, () => {}); let deliveries = 0;
    state.rememberSession({ targetRef: 'pc', id: 'opaque-public-object', routes: [] }, first.signal);
    state.bind({ target: 'pc', namespace: 'account', view: 'first', signal: first.signal, deliver: () => { deliveries++; return new Promise(() => {}); } });
    state.draft({ text: 'Unsent message' }, 'first'); state.choose(intent, 'first'); state.selected([new File(['x'], 'chat.jsonl')]); state.inputs([intent.key], 'first'); state.deliver();
    await Promise.resolve(); first.abort();
    state.bind({ target: 'pc', namespace: 'account', view: 'next', signal: next.signal, deliver: () => deliveries++ }); state.inputs([intent.key], 'next');
    assert.equal(state.canDeliver(), false); assert.equal(state.selection.state, 'unconfirmed'); assert.equal(deliveries, 1);
    identity.abort(); assert.equal(state.resume, undefined); assert.equal(state.selection, undefined); assert.equal(state.snapshot('account'), undefined);
});
