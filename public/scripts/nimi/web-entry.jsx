import { waitForNimiShell } from '@nimiplatform/app-shell';
import {
    bindHostedView,
    clearSillyWebPrivateState,
    isSillyWebRevocationLocked,
    isSnapshotRevoked,
    applySillyWebUserCss,
    inspectSillyTunnelWorkspace,
    installSillyWebAssetHydration,
    setSillyWebNamespace,
    workspaceCacheNamespace,
} from './web-runtime.js';

const updateDocumentHeight = () => {
    document.documentElement.style.setProperty('--doc-height', `${window.innerHeight}px`);
};
window.addEventListener('resize', updateDocumentHeight);
window.addEventListener('load', updateDocumentHeight);
updateDocumentHeight();

const assetBase = document.body.dataset.nimiAssetBase || '';
const callback = new URL(location.href);
const returnKey = 'sillytavern.web.return-path';
const isCallback = url => ['code', 'state', 'error'].some(key => url.searchParams.has(key));
if (!isCallback(callback)) sessionStorage.setItem(returnKey, callback.pathname + callback.search);

const language = (localStorage.getItem('language') || navigator.language).startsWith('zh') ? 'zh' : 'en';
const copy = (en, zh) => (language === 'zh' ? zh : en);
document.documentElement.lang = localStorage.getItem('language') || navigator.language;
document.body.dataset.nimiWebSession = 'true';

const container = document.createElement('div');
container.id = 'nimi-web-access';
document.body.append(container);

let bootPromise;
let originalStarted = false;
let activeViewKey = null;
const intendedBodyClass = document.body.className;
let loginNodes = [];
let originalNodes;

function mask() {
    document.body.dataset.nimiWebReady = 'false';
    const shellNode = document.querySelector('body > nimi-shell');
    if (shellNode) document.body.insertBefore(container, shellNode);
    else document.body.append(container);
    container.classList.remove('nimi-web-inline');
}

function renderStatusCard(message, retryHandler) {
    mask();
    container.replaceChildren();
    const card = document.createElement('section');
    card.className = 'nimi-web-card';
    const title = document.createElement('h1');
    title.textContent = 'SillyTavern';
    const status = document.createElement('p');
    status.setAttribute('role', retryHandler ? 'alert' : 'status');
    status.textContent = message;
    card.append(title, status);
    if (retryHandler) {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.textContent = copy('Retry connection', '重试连接');
        retryBtn.addEventListener('click', retryHandler);
        card.append(retryBtn);
    }
    container.append(card);
}

async function inspectTunnelWorkspace() {
    const status = await inspectSillyTunnelWorkspace();
    if (!status.ready) {
        throw new Error(copy(
            'Keep SillyTavern open on your PC to connect to your character library.',
            '请保持电脑上的 SillyTavern 处于打开状态以连接角色库。',
        ));
    }
    return status;
}

async function showBusinessLogin(scope) {
    originalNodes ??= [...document.body.childNodes].filter(node => node !== container && node.nodeName !== 'NIMI-SHELL');
    for (const node of originalNodes) node.remove();
    const response = await fetch('/nimi-login-template.html');
    if (!response.ok) throw new Error('The SillyTavern login page could not be loaded.');
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
    parsed.querySelectorAll('script').forEach(node => node.remove());
    parsed.querySelectorAll('[onclick]').forEach(node => node.removeAttribute('onclick'));
    loginNodes = [...parsed.body.childNodes];
    for (const node of loginNodes) document.body.insertBefore(node, container);
    document.getElementById('recoverPassword')?.addEventListener('click', event => event.preventDefault());
    document.body.className = 'login';
    document.body.dataset.nimiBusinessLogin = 'true';
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${assetBase}/css/login.css`;
    css.id = 'nimi-login-css';
    document.head.append(css);
    document.body.dataset.nimiWebReady = 'login';
    container.classList.add('nimi-web-inline');
    container.replaceChildren();
    window.dispatchEvent(new Event('nimi-business-login-required'));
    const confirmed = new Promise((resolve, reject) => {
        const cleanup = () => {
            window.removeEventListener('nimi-business-login', success);
            scope?.signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
            cleanup();
            reject(scope?.signal?.reason ?? new DOMException('The Nimi connection ended.', 'AbortError'));
        };
        const success = async () => {
            try {
                const status = await inspectTunnelWorkspace();
                if (!status.ready || status.loginRequired) {
                    throw new Error('SillyTavern has not confirmed the business account.');
                }
                cleanup();
                resolve(status);
            } catch (error) {
                cleanup();
                reject(error);
            }
        };
        window.addEventListener('nimi-business-login', success);
        scope?.signal?.addEventListener('abort', onAbort, { once: true });
        if (scope?.signal?.aborted) onAbort();
    });
    await import('/scripts/login.js');
    const finalStatus = await confirmed;
    for (const node of loginNodes) node.remove();
    for (const node of originalNodes) document.body.insertBefore(node, container);
    document.getElementById('nimi-login-css')?.remove();
    document.body.className = intendedBodyClass;
    delete document.body.dataset.nimiBusinessLogin;
    mask();
    return finalStatus;
}

async function startOriginalApp(scope) {
    const saved = sessionStorage.getItem(returnKey);
    if (saved) {
        const url = new URL(saved, location.origin);
        if (!isCallback(url) && url.origin === location.origin && ['/', '/login'].includes(url.pathname)) {
            history.replaceState(null, '', url.pathname + url.search);
        }
        sessionStorage.removeItem(returnKey);
    }
    let status = await inspectTunnelWorkspace();
    if (status.loginRequired) {
        status = await showBusinessLogin(scope);
    }
    scope.signal.throwIfAborted();
    const targetRef = scope.client?.primary?.bindingId || activeViewKey;
    const partition = await workspaceCacheNamespace(status.userHandle, targetRef);
    scope.signal.throwIfAborted();
    setSillyWebNamespace(partition);
    if (originalStarted) return;
    originalStarted = true;
    installSillyWebAssetHydration();
    document.body.dataset.nimiWebReady = 'true';
    container.classList.add('nimi-web-inline');
    container.replaceChildren();
    const appReady = new Promise(resolve => window.addEventListener('nimi-ui-ready', resolve, { once: true }));
    await import('/scripts/i18n.js');
    await import('/script.js');
    await appReady;
    document.body.dataset.nimiWebReady = 'true';
    container.classList.add('nimi-web-inline');
    await applySillyWebUserCss();
}

function syncScope(shell, detail = null) {
    const view = bindHostedView(shell, detail);
    if (!view) {
        const snapshot = shell.snapshot;
        const explicitSignedOut = !isSnapshotRevoked(snapshot)
            && (detail?.reason === 'signed-out'
                || snapshot?.runtime?.reason === 'signed-out'
                || (!isSillyWebRevocationLocked() && snapshot?.identity?.status === 'signed-out'));
        closeWorkspace({ signedOut: explicitSignedOut });
        return;
    }
    const { scope, viewKey } = view;
    if (scope) activeViewKey = viewKey;
    document.body.dataset.nimiDisconnected = String(!scope);
    const send = document.getElementById('send_but');
    if (send) send.inert = !scope;
    if (!scope) {
        bootPromise = undefined;
        if (!originalStarted) {
            renderStatusCard(copy('Connect to your Nimi account and PC to open SillyTavern…', '请连接 Nimi 账号与电脑以打开 SillyTavern…'));
        }
        return;
    }
    if (originalStarted) return;
    renderStatusCard(copy('Opening your character library…', '正在打开角色库…'));
    bootPromise ??= startOriginalApp(scope).catch((failure) => {
        bootPromise = undefined;
        if (scope.signal.aborted && shell.scope && shell.scope !== scope) {
            syncScope(shell);
        } else if (!scope.signal.aborted) {
            renderStatusCard(String(failure?.message || failure), () => {
                bootPromise = undefined;
                syncScope(shell);
            });
        }
    });
}

function closeWorkspace({ signedOut = false } = {}) {
    clearSillyWebPrivateState({ resetViewBinding: !originalStarted && signedOut });
    bootPromise = undefined;
    document.body.dataset.nimiDisconnected = 'true';
    const send = document.getElementById('send_but');
    if (send) send.inert = true;
    if (activeViewKey || originalStarted) {
        mask();
        location.replace(location.pathname);
    } else {
        renderStatusCard(copy('Connect to your Nimi account and PC to open SillyTavern…', '请连接 Nimi 账号与电脑以打开 SillyTavern…'));
    }
}

async function bootstrap() {
    mask();
    renderStatusCard(copy('Connecting to Nimi…', '正在连接 Nimi…'));
    const shell = await waitForNimiShell();
    shell.addEventListener('nimi:scope-change', (event) => syncScope(shell, event.detail));
    shell.addEventListener('nimi:state-change', (event) => syncScope(shell, event.detail));
    shell.addEventListener('nimi:revoked', () => syncScope(shell, { reason: 'revoked', scope: null, viewKey: null, retained: false }));
    window.addEventListener('nimi-web-ended', () => closeWorkspace());
    syncScope(shell);
}

void bootstrap().catch((error) => {
    renderStatusCard(String(error?.message || error), () => location.reload());
});
