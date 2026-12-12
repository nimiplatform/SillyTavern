import { chat, characters, this_chid, getCurrentChatId, eventSource, event_types, setOnlineStatus, saveChatConditional, saveSettingsDebounced } from '../../script.js';
import { selected_group } from '../group-chats.js';
import { oai_settings, refreshNimiContextBudget } from '../openai.js';
import { isNimiMobile, mobileServices } from './mobile-bridge.js';
import { initNimiDesktopShell, configureScopeReader, cancelNimiWork, refreshNimiConfig, getNimiSelection, getNimiModelLabel } from './platform.bundle.js';
import { resetNimiReplay, configureNimiReceiptResolver } from './history.js';
import { mountNimiMediaControls } from './media-controls.js';
import { mountNimiIntegrationTools } from './integration-tools.js';
import { mountNimiParameterControls } from './parameter-controls.js';

let initialized = false;
export function initNimiIntegration() {
    if (initialized) return;
    initialized = true;
    configureNimiReceiptResolver(id => {
        for (const message of chat) {
            const current = message.extra?.nimi;
            if (current?.id === id) return current;
            for (const swipe of message.swipe_info || []) {
                const receipt = swipe.extra?.nimi;
                if (receipt?.id === id) return receipt;
            }
        }
        return null;
    });
    configureScopeReader(() => JSON.stringify([selected_group, selected_group ? null : this_chid, selected_group || this_chid === undefined ? null : characters[this_chid]?.avatar, getCurrentChatId()]));
    eventSource.on(event_types.CHAT_CHANGED, () => cancelNimiWork('Chat changed'));
    window.addEventListener('nimi-model-context-change', async () => { resetNimiReplay(chat); await saveChatConditional(); });
    // ST owns the editor's following save; keep this invalidation synchronous.
    eventSource.on(event_types.MESSAGE_EDITED, () => { cancelNimiWork('Message edited'); resetNimiReplay(chat); });
    eventSource.on(event_types.MESSAGE_SWIPED, () => { cancelNimiWork('Swipe selected'); resetNimiReplay(chat); });
    oai_settings.chat_completion_source = 'nimi';
    refreshNimiContextBudget();
    const refreshParameterControls = mountNimiParameterControls(oai_settings, saveSettingsDebounced);
    eventSource.on(event_types.OAI_PRESET_CHANGED_AFTER, refreshParameterControls);
    eventSource.on(event_types.SETTINGS_LOADED_AFTER, refreshParameterControls);
    // Preserve ST's request settings in its original drawer. Provider source
    // filters otherwise hide these controls when the Nimi source is selected.
    for (const id of ['openai_function_calling', 'seed_openai', 'temp_openai', 'top_p_openai', 'freq_pen_openai', 'pres_pen_openai', 'top_k_openai']) {
        const block = document.getElementById(id)?.closest('[data-source]');
        if (!(block instanceof HTMLElement) || !block.dataset.source) continue;
        const sources = block.dataset.source.split(',');
        if (!sources.includes('nimi')) sources.push('nimi');
        block.dataset.source = sources.join(',');
        $(block).data('source', block.dataset.source).show();
    }
    const panel = document.getElementById('rm_api_block');
    if (panel) {
        panel.replaceChildren();
        const zh = document.documentElement.lang.startsWith('zh');
        const content = document.createElement('div');
        content.className = 'scrollableInner';
        const heading = document.createElement('h3');
        heading.textContent = zh ? '聊天连接' : 'Chat connection';
        // The preset editor reads both selectors when applying saved settings.
        const main = document.createElement('select');
        main.id = 'main_api';
        main.append(new Option('Nimi', 'openai'));
        const source = document.createElement('select');
        source.id = 'chat_completion_source';
        source.append(new Option('Nimi', 'nimi'));
        main.hidden = source.hidden = true;
        main.disabled = source.disabled = true;
        const status = document.createElement('p');
        status.id = 'nimi-ai-status';
        status.className = 'online_status_text';
        status.setAttribute('role', 'status');
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'menu_button';
        retry.textContent = zh ? '刷新模型状态' : 'Refresh model status';
        const models = document.createElement('button');
        models.type = 'button';
        models.className = 'menu_button';
        models.textContent = zh ? '选择聊天模型' : 'Choose chat model';
        models.addEventListener('click', () => {
            if (isNimiMobile()) mobileServices().openChatModels();
            else initNimiDesktopShell().openCenter({ section: 'models', slotId: 'main' });
        });
        content.append(heading, main, source, status, models, retry);
        panel.append(content);
        window.dispatchEvent(new Event('nimi-ui-ready'));
        mountNimiMediaControls(content);
        mountNimiIntegrationTools(content);
        let generation = 0;
        async function refresh() {
            const current = ++generation;
            status.textContent = zh ? '正在检查模型设置…' : 'Checking model settings…';
            try {
                await refreshNimiConfig();
                if (current !== generation) return;
                const selection = getNimiSelection();
                const ready = selection?.state === 'ready';
                status.textContent = ready ? getNimiModelLabel()
                    : zh ? '聊天模型尚未就绪。' : 'The chat model isn’t ready.';
                retry.hidden = ready;
                setOnlineStatus(ready ? getNimiModelLabel() : 'no_connection');
            } catch (error) {
                if (current !== generation) return;
                status.textContent = error.message;
                retry.hidden = false;
                setOnlineStatus('no_connection');
            }
        }
        retry.addEventListener('click', refresh);
        const shellDocument = isNimiMobile() ? window.parent.document : document;
        shellDocument.addEventListener('nimi:slot-change', refresh);
        window.addEventListener('pagehide', () => shellDocument.removeEventListener('nimi:slot-change', refresh), { once: true });
        document.addEventListener('nimi:scope-change', refresh);
        if (document.body.dataset.nimiWebSession === 'true') {
            document.getElementById('API-status-top')?.addEventListener('click', refresh);
            window.addEventListener('nimi-web-scope-changed', refresh);
        }
        window.addEventListener('focus', refresh);
        void refresh();
    }
    // Retired foundation controls stay explicit about missing equivalence.
    const unavailable = ['#request_token_probabilities', '#openai_show_thoughts', '#openai_reasoning_effort', '#openai_verbosity', '#openai_enable_web_search', '#openai_request_images', '#character_names_completion', '#continue_prefill'];
    for (const selector of unavailable) {
        const control = document.querySelector(selector);
        if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
            control.disabled = true;
            control.title = 'This option is unavailable for this chat connection.';
        }
    }
}
