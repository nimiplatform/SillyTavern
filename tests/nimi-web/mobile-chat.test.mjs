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
const groupCode = await declarations('public/scripts/group-chats.js', ['openGroupById', 'getGroupChat', 'loadGroupChat', 'renameGroupMember']);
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

test('a group header never becomes a message, and a headerless chat keeps its first message', async () => {
    const group = { kind: 'group', id: 'group-a', file: 'saved-group' };
    for (const rows of [[header], [{ mes: 'first' }]]) {
        const { ctx, writes } = owner(rows);
        await restoreMobileChat(group, ctx, ctx, new AbortController().signal);
        assert.deepEqual(Array.from(ctx.chat, row => row.mes), rows[0] === header ? [] : ['first']);
        assert.deepEqual(writes, []);
    }
    const missing = owner([]);
    await assert.rejects(restoreMobileChat(group, missing.ctx, missing.ctx, new AbortController().signal), /no longer available/);
    assert.deepEqual(missing.writes, []);
});

test('renaming a member keeps the group header, other messages and extension edits in the saved file', async () => {
    const user = { mes: 'hello', is_user: true, force_avatar: 'old.png' };
    const { ctx, requests } = owner([header, user, { name: 'Old', force_avatar: 'old.png', mes: 'reply' }]);
    ctx.groups[0].members = ['old.png'];
    ctx.editGroup = async () => {};
    ctx.compressRequest = async input => input;
    ctx.event_types.CHARACTER_RENAMED_IN_PAST_CHAT = 'renamed';
    ctx.eventSource.emit = async (event, rows) => {
        if (event === 'renamed') rows[2].extra = { edited: true };
    };
    await ctx.renameGroupMember('old.png', 'new.png', 'New');
    assert.deepEqual(requests.at(-1), {
        url: '/api/chats/group/save',
        input: {
            id: 'saved-group',
            chat: [header, user, { name: 'New', force_avatar: 'new.png', original_avatar: 'new.png', mes: 'reply', extra: { edited: true } }],
        },
    });
});

test('raw generation keeps prompt edits and the Nimi receipt, and refuses retired providers before dispatch', async () => {
    const calls = [], receipt = { id: 'test-receipt' };
    const ctx = createContext({
        AbortController, main_api: 'openai', name1: 'User', name2: 'Character',
        power_user: { instruct: { enabled: false } }, substituteParams: text => text,
        event_types: { GENERATION_STOPPED: 'stop', CHAT_COMPLETION_PROMPT_READY: 'ready', CHAT_COMPLETION_SETTINGS_READY: 'settings' },
        eventSource: {
            on() {}, removeListener() {},
            async emit(event, data) {
                if (event === 'ready') data.chat = [...data.chat, { role: 'user', content: 'edited' }];
            },
        },
        TempResponseLength: { setupEventHook() {} },
        getNimiModelLabel: () => 'Configured', oai_settings: { stream_openai: true },
        nimiRequestParameters: () => ({}), getCustomStoppingStrings: () => [],
        ToolManager: { canPerformToolCalls: () => false },
        async sendNimiText(type, data) {
            calls.push({ type, stream: data.stream, messages: data.messages });
            return { nimi: receipt };
        },
    });
    const generation = await declarations('public/script.js', ['generateRawData', 'createRawPrompt']);
    const completion = await declarations('public/scripts/openai.js', ['sendOpenAIRequest', 'createGenerationParameters']);
    runInContext(generation + '\n' + completion, ctx);
    let observed;
    await ctx.generateRawData({ prompt: 'draft', onNimiResult: value => { observed = value; } });
    assert.equal(observed, receipt);
    await assert.rejects(ctx.generateRawData({ prompt: 'draft', api: 'novel' }), /retired/);
    await assert.rejects(ctx.generateRawData({ prompt: 'draft', prefill: 'unsupported' }), /prefill/);
    assert.deepEqual(structuredClone(calls), [{
        type: 'quiet', stream: false,
        messages: [{ role: 'user', content: 'draft' }, { role: 'user', content: 'edited' }],
    }]);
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
