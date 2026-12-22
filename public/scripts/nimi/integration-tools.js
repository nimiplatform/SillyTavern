import { ToolManager } from '../tool-calling.js';
import { getNimiClient, beginNimiOperation } from './platform.bundle.js';
import { extension_settings } from '../extensions.js';
import { saveSettingsDebounced } from '../../script.js';
import { invokeIntegrationCall } from './integration-call.js';
export function mountNimiIntegrationTools(container) {
    const selected = new Set(extension_settings.nimi_tool_operations || []);
    const registered = new Set();
    const title = document.createElement('h4'); title.textContent = 'Chat tools';
    const help = document.createElement('p'); help.textContent = 'Select the tools you want characters to use. Manage permissions in Nimi Home.';
    const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'menu_button'; refresh.textContent = 'Show available tools';
    const list = document.createElement('div'); list.setAttribute('role', 'status');
    refresh.addEventListener('click', async () => {
        refresh.disabled = true;
        for (const name of registered) ToolManager.unregisterFunctionTool(name);
        registered.clear();
        list.replaceChildren();
        list.textContent = 'Loading tools…';
        try {
            const targets = await getNimiClient().integration.listConnections();
            list.replaceChildren();
            if (!targets.length) list.textContent = 'Allow access to a tool in Nimi Home, then check again.';
            let prunedSelection = false;
            for (const target of targets) for (const operation of target.operations) {
                const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([target.targetRef, operation.name])));
                const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 32);
                const name = `nimi_${hash}`;
                const label = document.createElement('label'); const enable = document.createElement('input'); enable.type = 'checkbox';
                const isPermitted = () => Boolean(target.available && target.permittedOperations.includes(operation.name));
                enable.disabled = !isPermitted();
                if (enable.disabled && selected.delete(name)) prunedSelection = true;
                enable.checked = selected.has(name);
                label.append(enable, `${target.displayName} · ${operation.name} (${operation.effect})`);
                const issue = document.createElement('span');
                issue.setAttribute('role', 'alert');
                label.append(issue);
                const update = () => {
                    issue.textContent = '';
                    if (!enable.checked || !isPermitted()) { selected.delete(name); registered.delete(name); ToolManager.unregisterFunctionTool(name); return; }
                    try {
                        ToolManager.registerFunctionTool({ name, displayName: `${target.displayName}: ${operation.name}`, description: operation.description,
                            parameters: JSON.parse(operation.inputSchemaJson), action: (input, context) => {
                                if (!enable.checked || !selected.has(name) || !isPermitted()) {
                                    throw Object.assign(
                                        new Error(`Tool "${target.displayName}: ${operation.name}" is not explicitly selected or permitted.`),
                                        { confirmedFailure: true, unconfirmed: false },
                                    );
                                }
                                return invokeIntegrationCall(
                                    getNimiClient().integration, { targetRef: target.targetRef, operation: operation.name, inputJson: JSON.stringify(input) },
                                    beginNimiOperation(), context?.onIssued,
                                );
                            },
                            shouldRegister: () => enable.checked && selected.has(name) && isPermitted(), stealth: false });
                        selected.add(name); registered.add(name);
                    } catch (error) { enable.checked = false; issue.textContent = `Tool could not be enabled: ${error.message}`; }
                };
                enable.addEventListener('change', () => {
                    update();
                    extension_settings.nimi_tool_operations = [...selected];
                    saveSettingsDebounced();
                });
                if (enable.checked) update();
                list.append(label);
            }
            if (prunedSelection) {
                extension_settings.nimi_tool_operations = [...selected];
                saveSettingsDebounced();
            }
        } catch (error) { list.textContent = error.message; } finally { refresh.disabled = false; }
    });
    container.append(title, help, refresh, list);
    if (selected.size) refresh.click();
}
