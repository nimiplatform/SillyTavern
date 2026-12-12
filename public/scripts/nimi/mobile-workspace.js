import {
    bindSillyWebScope,
    applySillyWebUserCss,
    inspectSillyTunnelWorkspace,
    installSillyMobileTunnelFetch,
    installSillyWebAssetHydration,
    setSillyWebNamespace,
    workspaceCacheNamespace,
} from './web-runtime.js';
import { bindMobileWorkspace, setMobileViewRestoring } from './mobile-bridge.js';
import { currentMobileChat, restoreMobileChat } from './mobile-chat.js';
import { installMobileFiles } from './mobile-files.js';
import { installMobileDownloads } from './mobile-downloads.js';

let attached = false;
export function acceptSillyMobileScope(scope, services) {
    if (attached) throw new Error('This SillyTavern document already has its scope.');
    const statusNode = document.getElementById('nimi-web-access');
    if (!statusNode) throw new Error('The mobile workspace is missing its status panel.');
    attached = true;
    bindSillyWebScope(scope);
    bindMobileWorkspace(services, scope.signal);
    const ended = event => { if (!scope.signal.aborted) services.failed(event.detail || 'The original PC connection ended.'); };
    window.addEventListener('nimi-web-ended', ended);
    window.addEventListener('pagehide', () => services.documentEnded(), { once: true });
    void (async () => {
        installSillyMobileTunnelFetch(scope, services.routes);
        let status = await inspectSillyTunnelWorkspace();
        if (!status.ready) throw new Error('Keep the original SillyTavern App open on the PC.');
        if (status.loginRequired) {
            const original = [...document.body.childNodes].filter(node => node !== statusNode);
            const bodyClass = document.body.className;
            original.forEach(node => node.remove());
            const response = await fetch('/nimi-login-template.html');
            if (!response.ok) throw new Error('The original business login page could not be loaded.');
            const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
            parsed.querySelectorAll('script').forEach(node => node.remove());
            parsed.querySelectorAll('[onclick]').forEach(node => node.removeAttribute('onclick'));
            const login = [...parsed.body.childNodes];
            login.forEach(node => document.body.insertBefore(node, statusNode));
            document.body.className = 'login';
            document.body.dataset.nimiBusinessLogin = 'true';
            document.body.dataset.nimiWebReady = 'login';
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = '/css/login.css';
            document.head.append(css);
            const success = new Promise(resolve => window.addEventListener('nimi-business-login', resolve, { once: true }));
            await import('/scripts/login.js');
            await success;
            status = await inspectSillyTunnelWorkspace();
            if (!status.ready || status.loginRequired) throw new Error('SillyTavern did not confirm the business account.');
            login.forEach(node => node.remove());
            original.forEach(node => document.body.insertBefore(node, statusNode));
            css.remove();
            document.body.className = bodyClass;
            delete document.body.dataset.nimiBusinessLogin;
        }
        scope.signal.throwIfAborted();
        const targetRef = scope.client?.primary?.bindingId || scope.viewKey;
        const namespace = await workspaceCacheNamespace(status.userHandle, targetRef);
        setSillyWebNamespace(namespace);
        let deliver;
        const snapshot = services.ready({ targetRef }, namespace, (key, files) => {
            scope.signal.throwIfAborted();
            if (!deliver) throw new Error('The original file input is not ready.');
            return deliver(key, files);
        });
        installSillyWebAssetHydration({ interceptDownloads: false });
        // Only a prior view of this verified account/PC resumes. A first launch
        // retains SillyTavern's original startup preference and commands.
        setMobileViewRestoring(snapshot.chat !== undefined);
        document.body.inert = true;
        document.body.dataset.nimiWebReady = 'true';
        const appReady = new Promise(resolve => window.addEventListener('nimi-app-ready', resolve, { once: true }));
        await import('/scripts/i18n.js');
        const app = await import('/script.js');
        await appReady;
        const groups = await import('/scripts/group-chats.js');
        const context = () => {
            const avatar = app.this_chid === undefined ? null : app.characters[app.this_chid]?.avatar;
            return JSON.stringify([groups.selected_group, avatar || null, app.getCurrentChatId()]);
        };
        try {
            await restoreMobileChat(snapshot.chat, app, groups, scope.signal);
        } catch (error) {
            if (!scope.signal.aborted) services.selectedChat(null);
            throw error;
        } finally { setMobileViewRestoring(false); }
        const selected = () => { if (!scope.signal.aborted) services.selectedChat(currentMobileChat(app, groups)); };
        app.eventSource.on(app.event_types.CHAT_CHANGED, selected);
        selected();
        scope.signal.addEventListener('abort', () => app.eventSource.removeListener(app.event_types.CHAT_CHANGED, selected), { once: true });
        deliver = installMobileFiles({ signal: scope.signal, context, draft: snapshot.draft });
        installMobileDownloads(scope.signal);
        await applySillyWebUserCss();
        statusNode.remove();
        document.body.inert = false;
    })().catch(error => {
        if (!scope.signal.aborted) {
            statusNode.textContent = String(error.message || error);
            services.failed(String(error.message || error));
        }
    });
}
window.acceptSillyMobileScope = acceptSillyMobileScope;
parent.postMessage('sillytavern-mobile-ready', location.origin);
