import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
import { createContext, runInContext } from 'node:vm';
import { createToolEffects, assertToolEffectMayRun, effectInvocation } from '../../public/scripts/nimi/tool-effects.js';

async function declarations(filePath, names) {
    const source = ts.createSourceFile(filePath, await fs.readFile(filePath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    return source.statements
        .filter((node) => (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && names.includes(node.name?.text))
        .map((node) => node.getText(source).replace(/^export\s+/u, ''))
        .join('\n');
}

const sdCode = await declarations('public/scripts/extensions/stable-diffusion/index.js', [
    'refinePrompt',
    'generatePicture',
    'sendGenerationRequest',
    'sendMessage',
    'getVisibilityByInitiator',
    'isValidState',
    'sdMessageButton',
    'generateMediaSwipe',
    'registerFunctionTool',
]);

const toolCode = await declarations('public/scripts/tool-calling.js', [
    'isJson',
    'tryParse',
    'ToolDefinition',
    'ToolManager',
]);

/**
 * @param {{
 *   generateNimiImage?: (prompt: string, neg: string, settings: any, signal: AbortSignal) => Promise<any>,
 *   popupInput?: () => Promise<string | null>,
 *   refineMode?: boolean,
 * }} [options]
 */
function createSdHarness({
    generateNimiImage,
    popupInput = async () => null,
    refineMode = false,
} = {}) {
    /** @type {any[]} */
    const chat = [
        { name: 'User', is_user: true, mes: 'Hello from the harbor.' },
        { name: 'Keeper', is_user: false, mes: 'Lantern light across the pier.' },
    ];
    /** @type {any[]} */
    const addedMessages = [];
    /** @type {string[]} */
    const saves = [];
    /** @type {Array<{ level: string, message: string }>} */
    const toasts = [];
    /** @type {Array<{ onStop?: () => void }>} */
    const loaders = [];
    /** @type {Record<string, any>} */
    const registeredTools = {};
    let currentScopeKey = 'chat-1';

    const ctx = createContext({
        console: { log() {}, warn() {}, error() {}, trace() {} },
        DOMException,
        AbortController,
        AbortSignal,
        WeakMap,
        Map,
        Set,
        Promise,
        setTimeout,
        clearTimeout,
        encodeURI,
        MODULE_NAME: 'sd',
        initiators: { command: 'command', action: 'action', interactive: 'interactive', wand: 'wand', swipe: 'swipe', tool: 'tool' },
        generationMode: {
            TOOL: -2, MESSAGE: -1, CHARACTER: 0, USER: 1, SCENARIO: 2, RAW_LAST: 3, NOW: 4, FACE: 5,
            FREE: 6, BACKGROUND: 7, CHARACTER_MULTIMODAL: 8, USER_MULTIMODAL: 9, FACE_MULTIMODAL: 10, FREE_EXTENDED: 11,
        },
        promptTemplates: { [-2]: 'tool prompt', [-1]: '[{{char}} sends a picture that contains: {{prompt}}].' },
        MEDIA_TYPE: { IMAGE: 'image', VIDEO: 'video' },
        MEDIA_SOURCE: { GENERATED: 'generated' },
        MEDIA_DISPLAY: { GALLERY: 'gallery' },
        SCROLL_BEHAVIOR: { KEEP: 'keep' },
        debounce_timeout: { short: 1 },
        systemUserName: 'System',
        this_chid: 0,
        selected_group: null,
        extension_settings: {
            sd: {
                source: 'nimi',
                width: 512,
                height: 512,
                seed: -1,
                prompt_prefix: '',
                negative_prompt: '',
                refine_mode: refineMode,
                function_tool: true,
                prompts: { [-2]: 'tool prompt', [-1]: '[{{char}} sends a picture that contains: {{prompt}}].' },
                wand_visible: true,
                command_visible: true,
                interactive_visible: true,
                tool_visible: true,
            },
        },
        buttonAbortControllers: new WeakMap(),
        ActionLoaderHandle: { EMPTY: { hide: async () => {} } },
        loader: {
            show(opts) {
                loaders.push(opts);
                return { hide: async () => {} };
            },
        },
        Popup: { show: { input: popupInput } },
        t: (strings, ...values) => String.raw({ raw: strings }, ...values),
        isTrueBoolean: (v) => v === true || v === 'true',
        isFalseBoolean: (v) => v === false || v === 'false',
        isVideo: () => false,
        substituteParams: (v) => v,
        substituteParamsExtended: (tpl, vars) => tpl.replace('{{char}}', vars.char).replace('{{prompt}}', vars.prompt),
        combinePrefixes: (...parts) => parts.filter(Boolean).join(', '),
        getCharacterPrefix: () => '',
        getCharacterNegativePrefix: () => '',
        getGenerationType: () => 6,
        getQuietPrompt: () => '',
        setTypeSpecificDimensions: () => ({ width: 512, height: 512 }),
        restoreOriginalDimensions: () => {},
        getPrompt: async (_type, _msg, trigger) => ctx.refinePrompt(trigger),
        getMessageTimeStamp: () => '2026-01-01',
        event_types: {
            SD_PROMPT_PROCESSING: 'sd_prompt_processing',
            MESSAGE_RECEIVED: 'message_received',
            CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
            FORCE_SET_BACKGROUND: 'force_set_background',
        },
        eventSource: { emit: async () => {} },
        getNimiSelection: () => ({ state: 'ready' }),
        captureNimiScope: () => ({ key: currentScopeKey }),
        assertNimiScope: (scope) => {
            if (scope.key !== currentScopeKey) throw new DOMException('Scope changed', 'AbortError');
        },
        generateNimiImage: generateNimiImage || (async (_prompt, _neg, _settings, signal) => {
            signal?.throwIfAborted();
            return { assets: [{ mimeType: 'image/png', url: '/user/images/keeper/out.png' }] };
        }),
        appendMediaToMessage: () => {},
        jQuery: () => ({ toggleClass() {} }),
        getContext: () => ({
            groupId: null,
            characterId: 0,
            characters: [{ name: 'Keeper' }],
            groups: [],
            name2: 'Keeper',
            chat,
            addOneMessage(msg) { addedMessages.push(msg); },
            saveChat: async () => { saves.push('save'); },
            scrollOnMediaLoad: () => {},
        }),
        toastr: {
            info(message) { toasts.push({ level: 'info', message }); },
            error(message) { toasts.push({ level: 'error', message }); },
            warning(message) { toasts.push({ level: 'warning', message }); },
        },
        window: {
            toastr: {
                warning(message) { toasts.push({ level: 'warning', message }); },
            },
        },
        ToolManager: {
            registerFunctionTool(def) { registeredTools[def.name] = def; },
            unregisterFunctionTool(name) { delete registeredTools[name]; },
        },
    });

    runInContext(sdCode, ctx);
    return {
        ctx,
        chat,
        addedMessages,
        saves,
        toasts,
        loaders,
        registeredTools,
        setScopeKey(key) { currentScopeKey = key; },
    };
}

test('canceling active illustration generation via Stop emits zero messages and leaves chat untouched', async () => {
    /** @type {AbortSignal | undefined} */
    let receivedSignal;
    const pending = Promise.withResolvers();
    const harness = createSdHarness({
        generateNimiImage: (_prompt, _neg, _settings, signal) => {
            receivedSignal = signal;
            signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true });
            return pending.promise;
        },
    });
    const before = structuredClone(harness.chat);

    const work = harness.ctx.generatePicture('wand', {}, 'lighthouse at dusk');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(harness.loaders.length, 1);
    harness.loaders[0].onStop?.();
    const result = await work;

    assert.equal(result, undefined);
    assert.equal(receivedSignal?.aborted, true);
    assert.equal(receivedSignal?.reason instanceof DOMException, true);
    assert.equal(receivedSignal?.reason?.name, 'AbortError');
    assert.deepEqual(harness.chat, before);
    assert.equal(harness.addedMessages.length, 0);
    assert.equal(harness.saves.length, 0);
    assert.equal(harness.toasts.some((entry) => entry.level === 'error'), false);
    assert.equal(harness.toasts.some((entry) => entry.level === 'info'), true);
});

test('canceling refinePrompt modal aborts cleanly without error toast or fake chat message', async () => {
    const harness = createSdHarness({
        refineMode: true,
        popupInput: async () => null,
    });
    const before = structuredClone(harness.chat);

    const result = await harness.ctx.generatePicture('command', {}, 'misty harbor');
    assert.equal(result, undefined);
    assert.deepEqual(harness.chat, before);
    assert.equal(harness.addedMessages.length, 0);
    assert.equal(harness.saves.length, 0);
    assert.equal(harness.toasts.some((entry) => entry.level === 'error'), false);
    assert.equal(harness.toasts.some((entry) => entry.level === 'info'), true);
});

test('sendGenerationRequest never emits a chat message if signal aborts before delivery', async () => {
    const controller = new AbortController();
    const harness = createSdHarness({
        generateNimiImage: async () => {
            controller.abort(new DOMException('Image generation aborted by user.', 'AbortError'));
            return { assets: [{ mimeType: 'image/png', url: '/user/images/keeper/late.png' }] };
        },
    });
    const before = structuredClone(harness.chat);

    await assert.rejects(
        harness.ctx.sendGenerationRequest(6, 'late image', '', 'Keeper', undefined, 'wand', controller.signal),
        (/** @type {any} */ err) => err?.name === 'AbortError',
    );
    assert.deepEqual(harness.chat, before);
    assert.equal(harness.addedMessages.length, 0);
    assert.equal(harness.saves.length, 0);
});

test('canceling GenerateImage tool call rejects with AbortError instead of returning "undefined" or continuing turn', async () => {
    const pending = Promise.withResolvers();
    const sdHarness = createSdHarness({
        generateNimiImage: (_prompt, _neg, _settings, signal) => {
            signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true });
            return pending.promise;
        },
    });
    sdHarness.ctx.registerFunctionTool();
    const generateImageTool = sdHarness.registeredTools.GenerateImage;
    assert.ok(generateImageTool, 'GenerateImage tool should be registered');

    /** @type {any[]} */
    const toolChat = [{ name: 'User', is_user: true, mes: 'Draw me a lantern.' }];
    const persistedPlans = [];
    const toolCtx = createContext({
        console: { log() {}, warn() {}, error() {} },
        DOMException,
        Map,
        Set,
        JSON,
        Object,
        Array,
        Promise,
        structuredClone,
        chat: toolChat,
        characters: [{ name: 'Keeper', avatar: 'Keeper.png' }],
        this_chid: 0,
        selected_group: null,
        systemUserName: 'System',
        system_avatar: 'sys.png',
        getCurrentChatId: () => 'harbor-chat',
        getGeneratingApi: () => 'openai',
        getGeneratingModel: () => 'nimi',
        getRequestHeaders: () => ({}),
        addOneMessage: () => {},
        saveChatConditional: async () => {},
        fetch: async (url, init) => {
            if (url === '/api/chats/tool-effects') {
                persistedPlans.push(structuredClone(JSON.parse(init.body).plan));
                return { ok: true, json: async () => ({ ok: true }) };
            }
            return { ok: true, json: async () => ({}) };
        },
        toastr: { info: () => 'toast-1', clear: () => {} },
        createToolEffects,
        assertToolEffectMayRun,
        effectInvocation,
        assertNimiScope: () => {},
        requireNimiToolTerminal: (env) => env,
        oai_settings: { chat_completion_source: 'nimi' },
        chat_completion_sources: { NIMI: 'nimi' },
        custom_prompt_post_processing_types: { NONE: 0, MERGE_TOOLS: 1, SEMI_TOOLS: 2, STRICT_TOOLS: 3 },
        getChatCompletionModel: () => 'nimi',
        eventSource: { emit: async () => {} },
        event_types: {},
        tryParse: (v) => v,
    });
    runInContext(`${toolCode}\nglobalThis.ToolManager = ToolManager;`, toolCtx);

    let secondToolInvoked = false;
    toolCtx.ToolManager.registerFunctionTool({
        name: 'GenerateImage',
        displayName: 'Generate Image',
        description: 'Generate an image',
        parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] },
        action: generateImageTool.action,
    });
    toolCtx.ToolManager.registerFunctionTool({
        name: 'FollowUpTool',
        displayName: 'Follow Up Tool',
        description: 'Should not execute after cancel',
        parameters: { type: 'object', properties: {} },
        action: async () => {
            secondToolInvoked = true;
            return 'unexpected';
        },
    });

    const calls = [
        { id: 'call-1', type: 'function', function: { name: 'GenerateImage', arguments: JSON.stringify({ prompt: 'amber lantern' }) } },
        { id: 'call-2', type: 'function', function: { name: 'FollowUpTool', arguments: '{}' } },
    ];
    const receipt = {
        id: 'turn-1',
        status: 'completed',
        scope: { key: 'chat-1' },
        outputItems: [
            { type: 'tool-call', toolCall: { id: 'call-1', name: 'GenerateImage', arguments: { prompt: 'amber lantern' } } },
            { type: 'tool-call', toolCall: { id: 'call-2', name: 'FollowUpTool', arguments: {} } },
        ],
        turnItems: [],
    };

    const invocationPromise = toolCtx.ToolManager.invokeFunctionTools(calls, { nimiEnvelope: receipt });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(sdHarness.loaders.length, 1);
    sdHarness.loaders[0].onStop?.();

    await assert.rejects(invocationPromise, (/** @type {any} */ err) => err?.name === 'AbortError');
    assert.equal(secondToolInvoked, false);
    const finalPlan = persistedPlans.at(-1);
    assert.equal(finalPlan.effects[0].status, 'failed');
    assert.equal(finalPlan.effects[0].result, undefined);
    assert.equal(finalPlan.effects[1].status, 'not-executed');
    assert.equal(sdHarness.addedMessages.length, 0);
});

test('canceling paintbrush button leaves message.extra untouched and allows retrying on next click', async () => {
    let callCount = 0;
    const firstPending = Promise.withResolvers();
    const harness = createSdHarness({
        generateNimiImage: (_prompt, _neg, _settings, signal) => {
            callCount += 1;
            if (callCount === 1) {
                signal.addEventListener('abort', () => firstPending.reject(signal.reason), { once: true });
                return firstPending.promise;
            }
            signal?.throwIfAborted();
            return Promise.resolve({ assets: [{ mimeType: 'image/png', url: '/user/images/keeper/second.png' }] });
        },
    });

    const classes = new Set(['fa-paintbrush']);
    const nativeBtn = {};
    const icon = {
        get: () => nativeBtn,
        hasClass: (name) => classes.has(name),
        toggleClass: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
        closest: () => ({ attr: () => '1', find: () => ({ find: () => ({ toggleClass() {} }) }) }),
    };

    // First click starts generation, second click cancels while busy.
    const firstRun = harness.ctx.sdMessageButton(icon);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(classes.has('fa-hourglass'), true);
    await harness.ctx.sdMessageButton(icon);
    await firstRun;

    assert.equal(classes.has('fa-paintbrush'), true);
    assert.equal(classes.has('fa-hourglass'), false);
    assert.equal(harness.chat[1].extra, undefined, 'canceled paintbrush must not dirty message.extra');
    assert.equal(harness.saves.length, 0);

    // Next click must obtain a fresh non-aborted AbortController and succeed.
    await harness.ctx.sdMessageButton(icon);
    assert.equal(callCount, 2);
    assert.equal(harness.chat[1].extra.media.length, 1);
    assert.equal(harness.chat[1].extra.media[0].url, '/user/images/keeper/second.png');
    assert.equal(harness.saves.length, 1);
});

test('tool handoff executes only explicitly selected and enabled tools, rejecting unselected or disabled tools without invocation', async () => {
    /** @type {any[]} */
    const toolChat = [{ name: 'User', is_user: true, mes: 'Run only the selected tool.' }];
    const persistedPlans = [];
    const executed = [];
    const toolCtx = createContext({
        console: { log() {}, warn() {}, error() {} },
        DOMException,
        Map,
        Set,
        JSON,
        Object,
        Array,
        Promise,
        structuredClone,
        chat: toolChat,
        characters: [{ name: 'Keeper', avatar: 'Keeper.png' }],
        this_chid: 0,
        selected_group: null,
        systemUserName: 'System',
        system_avatar: 'sys.png',
        getCurrentChatId: () => 'harbor-chat',
        getGeneratingApi: () => 'openai',
        getGeneratingModel: () => 'nimi',
        getRequestHeaders: () => ({}),
        addOneMessage: () => {},
        saveChatConditional: async () => {},
        fetch: async (url, init) => {
            if (url === '/api/chats/tool-effects') {
                persistedPlans.push(structuredClone(JSON.parse(init.body).plan));
                return { ok: true, json: async () => ({ ok: true }) };
            }
            return { ok: true, json: async () => ({}) };
        },
        toastr: { info: () => 'toast-1', clear: () => {} },
        createToolEffects,
        assertToolEffectMayRun,
        effectInvocation,
        assertNimiScope: () => {},
        requireNimiToolTerminal: (env) => env,
        oai_settings: { chat_completion_source: 'nimi' },
        chat_completion_sources: { NIMI: 'nimi' },
        custom_prompt_post_processing_types: { NONE: 0, MERGE_TOOLS: 1, SEMI_TOOLS: 2, STRICT_TOOLS: 3 },
        getChatCompletionModel: () => 'nimi',
        eventSource: { emit: async () => {} },
        event_types: {},
        tryParse: (v) => v,
    });
    runInContext(`${toolCode}\nglobalThis.ToolManager = ToolManager;`, toolCtx);

    let disabledFlag = false;
    toolCtx.ToolManager.registerFunctionTool({
        name: 'SelectedTool',
        displayName: 'Selected Tool',
        description: 'Explicitly enabled tool',
        parameters: { type: 'object', properties: {} },
        shouldRegister: () => true,
        action: async () => {
            executed.push('SelectedTool');
            return 'selected-ok';
        },
    });
    toolCtx.ToolManager.registerFunctionTool({
        name: 'UnselectedHistoricalTool',
        displayName: 'Unselected Historical Tool',
        description: 'Historical tool from prior turn, not selected on this turn',
        parameters: { type: 'object', properties: {} },
        shouldRegister: () => true,
        action: async () => {
            executed.push('UnselectedHistoricalTool');
            return 'should-not-run';
        },
    });
    toolCtx.ToolManager.registerFunctionTool({
        name: 'DisabledTool',
        displayName: 'Disabled Tool',
        description: 'Registered tool toggled off before invocation',
        parameters: { type: 'object', properties: {} },
        shouldRegister: () => disabledFlag,
        action: async () => {
            executed.push('DisabledTool');
            return 'should-not-run';
        },
    });

    const calls = [
        { id: 'call-1', type: 'function', function: { name: 'UnselectedHistoricalTool', arguments: '{}' } },
        { id: 'call-2', type: 'function', function: { name: 'DisabledTool', arguments: '{}' } },
        { id: 'call-3', type: 'function', function: { name: 'SelectedTool', arguments: '{}' } },
    ];
    const receipt = {
        id: 'turn-selection-check',
        status: 'completed',
        scope: { key: 'chat-1' },
        activeTools: ['DisabledTool', 'SelectedTool'],
        outputItems: [
            { type: 'tool-call', toolCall: { id: 'call-1', name: 'UnselectedHistoricalTool', arguments: {} } },
            { type: 'tool-call', toolCall: { id: 'call-2', name: 'DisabledTool', arguments: {} } },
            { type: 'tool-call', toolCall: { id: 'call-3', name: 'SelectedTool', arguments: {} } },
        ],
        turnItems: [],
    };

    const outcome = await toolCtx.ToolManager.invokeFunctionTools(calls, { nimiEnvelope: receipt });
    assert.deepEqual(executed, ['SelectedTool']);
    assert.equal(outcome.errors.length, 2);
    const finalPlan = persistedPlans.at(-1);
    assert.equal(finalPlan.effects[0].status, 'failed');
    assert.match(finalPlan.effects[0].error, /not explicitly selected/);
    assert.equal(finalPlan.effects[1].status, 'failed');
    assert.match(finalPlan.effects[1].error, /not enabled/);
    assert.equal(finalPlan.effects[2].status, 'completed');
    assert.equal(finalPlan.effects[2].result, 'selected-ok');
});
