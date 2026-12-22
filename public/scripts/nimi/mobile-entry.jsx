/* global __NIMI_APP_MOBILE_CONFIG__, __NIMI_APP_SHELL_BOOTSTRAP__ */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createMobileNimiAppSession, ensureNimiShellMounted, installNimiShellPreload } from '@nimiplatform/app-shell/mobile';
import { MobileWorkspaceState, resolveMobileLifecycleState } from './mobile-state.js';
import { saveAndroidFile, saveAndroidStream, savedFileMessage } from './mobile-save.js';

const MOBILE_REMOTE_ACCESS = __NIMI_APP_SHELL_BOOTSTRAP__?.remoteAccess;
const MOBILE_TUNNEL_ROUTES = MOBILE_REMOTE_ACCESS?.mode === 'pc-app-tunnel'
    ? (MOBILE_REMOTE_ACCESS.routes ?? [])
    : [];

const currentLanguage = () => (localStorage.getItem('language') || navigator.language).toLowerCase();
document.documentElement.lang = currentLanguage();
const copy = (en, zh) => document.documentElement.lang.startsWith('zh') ? zh : en;
const bootstrap = document.createElement('script');
bootstrap.id = 'nimi-shell-bootstrap';
bootstrap.type = 'application/json';
bootstrap.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
document.head.append(bootstrap);
installNimiShellPreload(window, { bootstrap: __NIMI_APP_SHELL_BOOTSTRAP__ });
const shell = ensureNimiShellMounted(document);
if (!shell) throw new Error('Unable to open the mobile workspace.');
const session = createMobileNimiAppSession({
    ...__NIMI_APP_MOBILE_CONFIG__,
    enableTunnel: true,
    remoteAccess: MOBILE_REMOTE_ACCESS,
});

function useMobileSessionSnapshot() {
    return useSyncExternalStore(
        (listener) => session.subscribe(listener),
        () => session.getSnapshot(),
    );
}

function Workspace({ scope, state, saveFile }) {
    const frame = useRef(null);
    const [error, setError] = useState('');
    useEffect(() => {
        const view = scope.viewKey + ':' + crypto.randomUUID();
        let attached = false;
        const ready = event => {
            if (attached || scope.signal.aborted || event.origin !== location.origin || event.source !== frame.current?.contentWindow || event.data !== 'sillytavern-mobile-ready') return;
            attached = true;
            const child = event.source;
            const live = () => !scope.signal.aborted && frame.current?.contentWindow === child;
            // A public, already-scoped client (with DC2 tunnel) is passed once to this same-origin document.
            // No SDK method multiplexer, credentials, or mutable global client is introduced.
            child.acceptSillyMobileScope(scope, {
                routes: MOBILE_TUNNEL_ROUTES,
                openChatModels: () => {
                    if (live()) shell.openCenter({ section: 'models', slotId: 'main' });
                },
                ready: (descriptor, namespace, deliver) => {
                    if (!live()) throw new Error('The original document ended.');
                    state.bind({ target: descriptor.targetRef, namespace, view, signal: scope.signal, deliver });
                    return { draft: state.snapshot(namespace), chat: state.chatSnapshot() };
                },
                selectedChat: value => { if (live()) state.selectChat(value, view); },
                inputs: keys => { if (live()) state.inputs(keys, view); },
                draft: value => { if (live()) state.draft(value, view); },
                pick: intent => { if (live()) { try { state.choose(intent, view); } catch (cause) { setError(String(cause.message || cause)); } } },
                saveFile: (blob, name) => { if (!live()) throw new Error('Reconnect before saving a file.'); return saveFile(blob, name, scope.signal); },
                saveStream: (body, name, mimeType, size) => { if (!live()) throw new Error('Reconnect before saving a file.'); return saveFile(body, name, scope.signal, { mimeType, size }); },
                sdkInput: value => { if (!live()) throw new Error('The original document ended.'); return structuredClone(value); },
                failed: message => { if (live()) setError(message); },
                documentEnded: () => { if (live()) session.disconnectRuntime(); },
            });
        };
        window.addEventListener('message', ready);
        return () => window.removeEventListener('message', ready);
    }, [scope, state, saveFile]);
    const reconnect = async fresh => {
        if (fresh) {
            state.retire();
        }
        session.disconnectRuntime();
        await session.connectRuntime();
    };
    return <>
        {error && <section className="silly-mobile-notice" role="alert"><p>{error}</p><div>
            <button type="button" onClick={() => void reconnect(false)}>{copy('Reconnect PC workspace', '重新连接电脑工作区')}</button>
            <button type="button" onClick={() => void reconnect(true)}>{copy('Open new PC session', '开启新的电脑会话')}</button>
        </div><p>{copy('Saved characters and chats remain on the PC. An uncertain action is never repeated automatically.', '已保存的角色和对话仍在电脑上。上次结果未确认的操作不会自动重试。')}</p></section>}
        <iframe ref={frame} src="/workspace.html" title={copy('SillyTavern workspace', 'SillyTavern 工作区')} allow="microphone" inert={!!error}/>
    </>;
}

function IdentityWorkspace({ identity, snapshot, lifecycle, retireEpoch }) {
    const input = useRef(null);
    const [state] = useState(() => new MobileWorkspaceState(identity.signal, intent => {
        const element = input.current;
        if (!element) throw new Error('File selection is unavailable.');
        element.accept = intent.accept; element.multiple = intent.multiple; element.click();
    }));
    const [saved, setSaved] = useState('');
    const lastRetiredEpochRef = useRef(0);
    const [saveFile] = useState(() => async (blob, name, signal, stream) => {
        setSaved(copy(`Saving ${name} to this device…`, `正在将 ${name} 保存到此设备…`));
        try {
            const result = await (stream ? saveAndroidStream(blob, name, stream.mimeType, stream.size, signal) : saveAndroidFile(blob, name, signal));
            if (!identity.signal.aborted) setSaved(savedFileMessage(result, document.documentElement.lang));
            return result;
        } catch (error) { if (!identity.signal.aborted) setSaved(String(error.message || error)); throw error; }
    });
    useSyncExternalStore(state.subscribe, state.getRevision);
    useEffect(() => {
        const epochAdvanced = retireEpoch !== lastRetiredEpochRef.current;
        if (lifecycle.shouldRetire || epochAdvanced) {
            lastRetiredEpochRef.current = retireEpoch;
            state.retire();
            setSaved('');
        }
    }, [lifecycle.shouldRetire, lifecycle.mode, retireEpoch, state]);
    useEffect(() => () => state.retire(), [state]);
    useEffect(() => {
        const element = input.current, cancel = () => state.canceled();
        element?.addEventListener('cancel', cancel); return () => element?.removeEventListener('cancel', cancel);
    }, [state]);
    const selection = state.selection;
    const scope = lifecycle.scope;
    const workspaceViewKey = lifecycle.workspaceViewKey;
    return <>
        <input ref={input} type="file" hidden aria-label={copy('Choose a file on Android', '在安卓设备上选择文件')} onChange={event => {
            const files = Array.from(event.currentTarget.files || []); event.currentTarget.value = ''; state.selected(files);
        }}/>
        {selection && <section className="silly-mobile-notice" aria-live="polite"><strong>{selection.files.map(file => file.name).join(', ')}</strong>
            <p>{selection.state === 'unconfirmed' ?
                copy('Delivery was not confirmed. Check the PC result before choosing again. Nothing will be replayed.', '尚未确认文件是否送达，请先到电脑上检查结果。应用不会自动重试。') :
                copy(`Your selection is retained for ${selection.intent.label}. Reconnect the original PC/account and reopen that upload action if needed, then continue explicitly.`, '已保留所选文件。请重新连接原电脑和账号，按需重新打开上传操作，再点击继续。')}</p>
            <div><button type="button" disabled={!state.canDeliver()} onClick={() => state.deliver()}>{copy('Continue with selected files', '继续使用所选文件')}</button>
                <button type="button" disabled={selection.state === 'delivering'} onClick={() => state.discard()}>{copy('Discard selection', '放弃所选文件')}</button></div>
        </section>}
        {saved && <p className="silly-mobile-notice" role="status">{saved}</p>}
        {scope
            ? <Workspace key={workspaceViewKey || scope.viewKey} scope={scope} state={state} saveFile={saveFile}/>
            : <section className="silly-mobile-notice" role="status">
                {snapshot.issue && <p>{snapshot.issue.message}</p>}
                <button type="button" onClick={() => shell.openCenter({ section: 'account' })}>{copy('Connect PC', '连接电脑')}</button>
            </section>}
    </>;
}

function App() {
    const snapshot = useMobileSessionSnapshot();
    const lifecycleRef = useRef(resolveMobileLifecycleState(session.getSnapshot()));
    const retireEpochRef = useRef(0);
    const [, setLifecycleTick] = useState(0);
    const [, setLanguage] = useState(currentLanguage);
    useEffect(() => {
        const apply = (nextSnapshot, detail = null) => {
            const nextLifecycle = resolveMobileLifecycleState(nextSnapshot, lifecycleRef.current, detail);
            if (nextLifecycle.shouldRetire) {
                retireEpochRef.current += 1;
            }
            lifecycleRef.current = nextLifecycle;
            setLifecycleTick((tick) => tick + 1);
        };
        const onScopeChange = (event) => apply(shell.snapshot, event.detail ?? null);
        const onStateChange = (event) => apply(event.detail?.snapshot ?? shell.snapshot, null);
        const onRevoked = () => apply(shell.snapshot, { reason: 'revoked', scope: null, viewKey: null, retained: false });
        shell.addEventListener('nimi:scope-change', onScopeChange);
        shell.addEventListener('nimi:state-change', onStateChange);
        shell.addEventListener('nimi:revoked', onRevoked);
        return () => {
            shell.removeEventListener('nimi:scope-change', onScopeChange);
            shell.removeEventListener('nimi:state-change', onStateChange);
            shell.removeEventListener('nimi:revoked', onRevoked);
        };
    }, []);
    useEffect(() => {
        const syncLanguage = event => {
            if (event.key !== 'language' && event.key !== null) return;
            document.documentElement.lang = currentLanguage();
            setLanguage(document.documentElement.lang);
        };
        window.addEventListener('storage', syncLanguage);
        return () => window.removeEventListener('storage', syncLanguage);
    }, []);
    const lifecycle = resolveMobileLifecycleState(snapshot, lifecycleRef.current, null);
    lifecycleRef.current = lifecycle;
    const identity = snapshot.identity.status === 'signed-in' ? snapshot.identity : null;
    if (!identity || lifecycle.mode === 'revoked' || lifecycle.mode === 'signed-out' || lifecycle.mode === 'inactive') return null;

    return <div className="silly-mobile-shell">
        <details className="silly-mobile-about">
            <summary>{copy('PC workspace', '电脑工作区')}</summary>
            <p>{copy("Keep SillyTavern running on your PC. Characters, chats, business accounts and original files stay there. This App uses Nimi's configured resources and saves exports to this device.", '请保持电脑上的 SillyTavern 运行。角色、对话、应用账号和原始文件保存在电脑上，导出的文件保存到本机。')}</p>
        </details>
        <IdentityWorkspace key={identity.viewKey} identity={identity} snapshot={snapshot} lifecycle={lifecycle} retireEpoch={retireEpochRef.current}/>
    </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
shell.attachSession(session, { autoStart: true });
window.addEventListener('pagehide', () => session.dispose(), { once: true });
