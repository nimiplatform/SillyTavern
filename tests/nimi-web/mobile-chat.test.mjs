import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
import { createContext, runInContext } from 'node:vm';
import { restoreMobileChat } from '../../public/scripts/nimi/mobile-chat.js';
import { bindMobileWorkspace, isMobileViewRestoring, setMobileViewRestoring } from '../../public/scripts/nimi/mobile-bridge.js';

// Execute the actual existing owners without booting the entire DOM application.
// UI effects are unit stubs; this does not claim a device or Runtime journey.
async function declarations(path, names) {
    const source = ts.createSourceFile(path, await fs.readFile(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    return source.statements.filter(node => (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && names.includes(node.name?.text)).map(node => node.getText(source).replace(/^export\s+/, '')).join('\n');
}
const characterCode = await declarations('public/script.js', ['selectCharacterById', 'getChat', 'getChatResult']);
const groupCode = await declarations('public/scripts/group-chats.js', ['openGroupById', 'getGroupChat', 'loadGroupChat']);
const autoCode = await declarations('public/scripts/extensions/quick-reply/src/AutoExecuteHandler.js', ['AutoExecuteHandler']);

function owner(data, { ok = true } = {}) {
    const requests = [], writes = [], events = [];
    const ui = () => ({ trigger() { return this; }, empty() {}, find() { return { remove() {} }; } });
    const ctx = createContext({
        console, Response, fetch: async (url, input) => { requests.push({ url, input: JSON.parse(input.body) }); return new Response(JSON.stringify(data), { status: ok ? 200 : 503 }); },
        characters: [{ name: 'Assistant', avatar: 'Assistant.png', chat: 'pc-last-preference' }], this_chid: undefined,
        groups: [{ id: 'group-a', chat_id: 'pc-last-group-preference', chats: ['saved-group'], members: [] }], selected_group: null,
        chat: [], chat_metadata: {}, isChatSaving: false, is_group_generating: false, is_send_press: false,
        name2: '', this_edit_mes_id: undefined, selected_button: '', groupChatQueueOrder: new Map(),
        unshallowCharacter: async () => {}, unshallowGroupMembers: async () => {},
        getRequestHeaders: () => ({}), ensureMessageMediaIsArray: () => {}, uuidv4: () => 'unit-integrity',
        loadItemizedPrompts: async () => {}, printMessages: async () => {}, select_selected_character: () => {}, select_group_chats: () => {},
        getFirstMessage: () => ({ mes: 'original default greeting' }), saveChatConditional: async () => writes.push('save-chat'),
        saveGroupChat: async () => writes.push('save-group'), validateGroup: async () => writes.push('validate-group'),
        clearChat: async () => { ctx.chat.splice(0); }, cancelTtsPlay: () => {},
        setCharacterId: id => { ctx.this_chid = id; }, setCharacterName: name => { ctx.name2 = name; }, setEditedMessageId: () => {},
        resetSelectedGroup: () => { ctx.selected_group = null; }, updateChatMetadata: value => { ctx.chat_metadata = value; },
        getCurrentChatId: () => ctx.selected_group ? ctx.groups.find(g => g.id === ctx.selected_group)?.chat_id : ctx.characters[ctx.this_chid]?.chat,
        eventSource: { emit: async event => events.push(event) }, event_types: { CHAT_CHANGED: 'changed', CHAT_LOADED: 'loaded', CHAT_CREATED: 'created', MESSAGE_RECEIVED: 'received', CHARACTER_MESSAGE_RENDERED: 'rendered' },
        $: ui, chatElement: ui(), delay: () => ({ then() {} }), debounce_timeout: { short: 1 },
    });
    runInContext(characterCode + '\n' + groupCode, ctx);
    return { ctx, requests, writes, events };
}
const selection = { kind: 'character', id: 'Assistant.png', file: 'saved-original' };
const header = { chat_metadata: { integrity: 'original-integrity' } };

test('same-identity restoration reads only the selected saved chat and preserves its messages', async () => {
    const { ctx, requests, writes, events } = owner([header, { mes: 'original response' }]);
    const signal = new AbortController().signal;
    await restoreMobileChat(selection, ctx, ctx, signal);
    assert.deepEqual(requests, [{ url: '/api/chats/get', input: { ch_name: 'Assistant', file_name: 'saved-original', avatar_url: 'Assistant.png' } }]);
    assert.equal(ctx.chat[0].mes, 'original response');
    assert.deepEqual(writes, []);
    assert.equal(events.includes('created'), false);
    assert.equal(events.includes('received'), false);
});

test('missing or failed stored chat is an explicit failure and never creates or saves a greeting', async () => {
    for (const outcome of [owner([]), owner([], { ok: false })]) {
        await assert.rejects(restoreMobileChat(selection, outcome.ctx, outcome.ctx, new AbortController().signal), /no longer available|could not be loaded/);
        assert.deepEqual(outcome.writes, []);
        assert.equal(outcome.ctx.chat.length, 0);
    }
});

test('an existing empty chat stays empty while ordinary user opening keeps its original greeting behavior', async () => {
    const restored = owner([header]);
    await restoreMobileChat(selection, restored.ctx, restored.ctx, new AbortController().signal);
    assert.equal(restored.ctx.chat.length, 0); assert.deepEqual(restored.writes, []);
    const ordinary = owner([]);
    await ordinary.ctx.selectCharacterById(0);
    assert.equal(ordinary.ctx.chat[0].mes, 'original default greeting');
    assert.deepEqual(ordinary.writes, ['save-chat']);
});

test('saved group selection uses the original read route without validation writes or last-chat edits', async () => {
    const { ctx, requests, writes } = owner([header, { mes: 'stored group response' }]);
    await restoreMobileChat({ kind: 'group', id: 'group-a', file: 'saved-group' }, ctx, ctx, new AbortController().signal);
    assert.deepEqual(requests, [{ url: '/api/chats/group/get', input: { id: 'saved-group' } }]);
    assert.deepEqual(writes, []);
    assert.equal(ctx.chat[0].mes, 'stored group response');
    await assert.rejects(restoreMobileChat({ kind: 'group', id: 'group-a', file: 'deleted' }, ctx, ctx, new AbortController().signal), /no longer available/);
    assert.equal(requests.length, 1);
});

test('scope ending during the read cannot apply its late result or report restoration', async () => {
    const { ctx, writes } = owner([header, { mes: 'late response' }]);
    const scope = new AbortController(), fetch = ctx.fetch;
    ctx.fetch = async (...args) => { const response = await fetch(...args); scope.abort(); return response; };
    await assert.rejects(restoreMobileChat(selection, ctx, ctx, scope.signal), { name: 'AbortError' });
    assert.equal(ctx.chat.length, 0); assert.deepEqual(writes, []);
});

test('restoring a view suppresses automatic startup/chat commands without disabling later user behavior', async () => {
    const executions = [];
    const settings = { isEnabled: true, config: { setList: [{ set: { qrList: [{ executeOnStartup: true, executeOnChatChange: true, execute: async value => executions.push(value) }] } }] } };
    const ctx = createContext({ isMobileViewRestoring, warn: () => {} });
    runInContext(autoCode + '\nglobalThis.AutoExecuteHandler = AutoExecuteHandler;', ctx);
    const auto = new ctx.AutoExecuteHandler(settings), scope = new AbortController();
    bindMobileWorkspace({}, scope.signal);
    setMobileViewRestoring(true);
    await auto.handleStartup(); await auto.handleChatChanged();
    assert.equal(executions.length, 0);
    setMobileViewRestoring(false);
    await auto.handleChatChanged();
    assert.equal(executions.length, 1);
    scope.abort(); await auto.handleChatChanged();
    assert.equal(executions.length, 1);
});
