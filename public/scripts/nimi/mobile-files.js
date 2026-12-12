import { mobileServices } from './mobile-bridge.js';

const fieldIds = ['send_textarea', 'character_name_pole', 'description_textarea', 'personality_textarea', 'firstmessage_textarea', 'scenario_pole', 'mes_example_textarea'];
const labels = { character_import_file: 'Import character', character_replace_file: 'Replace character', chat_import_file: 'Import chat', world_import_file: 'Import world book', file_form_input: 'Attach file', embed_file_input: 'Embed file', avatar_upload_file: 'Persona image', add_avatar_button: 'Character image', add_bg_button: 'Background' };

/** The original DOM inputs and their original handlers still own the import. */
export function installMobileFiles({ signal, context, draft }) {
    const ids = new WeakMap(); let sequence = 0;
    const keyFor = input => {
        let id = input.id ? `id:${input.id}` : input.dataset.presetManagerFile ? `preset:${input.dataset.presetManagerFile}` : ids.get(input);
        if (!id) { id = `document-input:${++sequence}`; ids.set(input, id); }
        return context() + '\0' + id;
    };
    const inputs = () => Array.from(document.getElementsByTagName('input'))
        .filter(input => input.type === 'file' && !input.disabled);
    let restored = false, edited = false;
    const restoreDraft = () => {
        if (restored || edited || draft?.context !== context()) return;
        for (const [id, value] of Object.entries(draft.fields || {})) {
            const input = fieldIds.includes(id) && document.getElementById(id);
            if (input && 'value' in input && typeof value === 'string') input.value = value;
        }
        restored = true;
    };
    const report = () => { if (!signal.aborted) { restoreDraft(); mobileServices().inputs(inputs().map(keyFor)); } };
    const captureDraft = () => ({ context: context(), fields: Object.fromEntries(fieldIds.flatMap(id => {
        const input = document.getElementById(id);
        return input && 'value' in input ? [[id, input.value]] : [];
    })) });
    const click = event => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.disabled || signal.aborted) return;
        event.preventDefault(); event.stopImmediatePropagation();
        const service = mobileServices(); service.draft(captureDraft());
        service.pick({ key: keyFor(input), accept: input.accept, multiple: input.multiple, label: labels[input.id] || input.getAttribute('aria-label') || 'the upload action you opened' });
    };
    const changed = event => { if (!signal.aborted && fieldIds.includes(event.target?.id)) { if (event.isTrusted) edited = true; mobileServices().draft(captureDraft()); } };
    document.addEventListener('click', click, true); document.addEventListener('input', changed);
    const observer = new MutationObserver(report);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    const timer = setInterval(report, 1000); report();
    signal.addEventListener('abort', () => { observer.disconnect(); clearInterval(timer); document.removeEventListener('click', click, true); document.removeEventListener('input', changed); }, { once: true });
    return (key, files) => {
        signal.throwIfAborted();
        const input = inputs().find(element => keyFor(element) === key);
        if (!input) throw new Error('Reopen the original upload action before continuing.');
        const transfer = new DataTransfer(); for (const file of files) transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
}
