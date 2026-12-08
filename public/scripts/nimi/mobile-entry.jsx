/* global __NIMI_APP_MOBILE_CONFIG__, __NIMI_APP_SHELL_BOOTSTRAP__ */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createMobileNimiAppSession } from '@nimiplatform/app-shell/mobile';
import { MobileWorkspaceState } from './mobile-state.js';
import { saveAndroidFile, saveAndroidStream, savedFileMessage } from './mobile-save.js';

const MOBILE_REMOTE_ACCESS = __NIMI_APP_SHELL_BOOTSTRAP__?.remoteAccess;
const MOBILE_TUNNEL_ROUTES = MOBILE_REMOTE_ACCESS?.mode === 'pc-app-tunnel'
    ? (MOBILE_REMOTE_ACCESS.routes ?? [])
    : [];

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
        if (fresh) state.clearSession();
        session.disconnectRuntime();
        await session.connectRuntime();
    };
    return <>
        {error && <section className="silly-mobile-notice" role="alert"><p>{error}</p><div>
            <button type="button" onClick={() => void reconnect(false)}>Reconnect PC workspace</button>
            <button type="button" onClick={() => void reconnect(true)}>Open new PC session</button>
        </div><p>Saved characters and chats remain on the PC. An uncertain action is never repeated automatically.</p></section>}
        <iframe ref={frame} src="/workspace.html" title="SillyTavern workspace" allow="microphone" inert={!!error}/>
    </>;
}

function IdentityWorkspace({ identity, snapshot }) {
    const input = useRef(null);
    const [state] = useState(() => new MobileWorkspaceState(identity.signal, intent => {
        const element = input.current;
        if (!element) throw new Error('File selection is unavailable.');
        element.accept = intent.accept; element.multiple = intent.multiple; element.click();
    }));
    const [saved, setSaved] = useState('');
    const [saveFile] = useState(() => async (blob, name, signal, stream) => {
        setSaved(`Saving ${name} to this device…`);
        try {
            const result = await (stream ? saveAndroidStream(blob, name, stream.mimeType, stream.size, signal) : saveAndroidFile(blob, name, signal));
            if (!identity.signal.aborted) setSaved(savedFileMessage(result));
            return result;
        } catch (error) { if (!identity.signal.aborted) setSaved(String(error.message || error)); throw error; }
    });
    useSyncExternalStore(state.subscribe, state.getRevision);
    useEffect(() => {
        const element = input.current, cancel = () => state.canceled();
        element?.addEventListener('cancel', cancel); return () => element?.removeEventListener('cancel', cancel);
    }, [state]);
    const selection = state.selection;
    const scope = snapshot.runtime.status === 'connected' ? snapshot.runtime.scope : null;
    return <>
        <input ref={input} type="file" hidden aria-label="Choose a file on Android" onChange={event => {
            const files = Array.from(event.currentTarget.files || []); event.currentTarget.value = ''; state.selected(files);
        }}/>
        {selection && <section className="silly-mobile-notice" aria-live="polite"><strong>{selection.files.map(file => file.name).join(', ')}</strong>
            <p>{selection.state === 'unconfirmed' ? 'Delivery was not confirmed. Inspect the PC result before discarding and choosing again; the action will not be replayed.' : `Your selection is retained for ${selection.intent.label}. Reconnect the original PC/account and reopen that upload action if needed, then continue explicitly.`}</p>
            <div><button type="button" disabled={!state.canDeliver()} onClick={() => state.deliver()}>Continue with selected files</button>
                <button type="button" disabled={selection.state === 'delivering'} onClick={() => state.discard()}>Discard selection</button></div>
        </section>}
        {saved && <p className="silly-mobile-notice" role="status">{saved}</p>}
        {scope
            ? <Workspace key={scope.viewKey} scope={scope} state={state} saveFile={saveFile}/>
            : <section className="silly-mobile-notice" role="status">
                <p>{snapshot.issue?.message || (snapshot.runtime.status === 'connecting' ? 'Connecting to your PC runtime…' : 'Connect to your PC runtime to open SillyTavern.')}</p>
                <button type="button" onClick={() => void session.connectRuntime()}>Connect PC</button>
            </section>}
    </>;
}

function App() {
    const snapshot = useMobileSessionSnapshot();
    const identity = snapshot.identity.status === 'signed-in' ? snapshot.identity : null;
    const [accountMenuOpen, setAccountMenuOpen] = useState(false);

    return <div className="silly-mobile-shell">
        <header>
            <strong>SillyTavern</strong>
            {identity && (
                <div>
                    <button type="button" onClick={() => setAccountMenuOpen(open => !open)}>
                        {identity.user?.displayName || 'Nimi'}
                    </button>
                    {accountMenuOpen && (
                        <div className="silly-mobile-notice">
                            <p>{identity.user?.displayName || identity.user?.handle || 'Signed in'}</p>
                            {session.account.kind === 'app-session' && (
                                <button type="button" disabled={snapshot.busy !== 'none'} onClick={() => void session.account.signOut()}>
                                    Sign out
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </header>
        <details className="silly-mobile-about">
            <summary>PC workspace</summary>
            <p>Keep SillyTavern running on your PC. Characters, chats, business accounts and original files stay there. This App uses Nimi's configured resources and saves exports to this device.</p>
        </details>
        {identity
            ? <IdentityWorkspace key={identity.viewKey} identity={identity} snapshot={snapshot}/>
            : <section className="silly-mobile-notice" role="status">
                <p>{snapshot.issue?.message || (snapshot.identity.status === 'checking' ? 'Checking Nimi account…' : 'Sign in with Nimi to connect to your PC workspace.')}</p>
                {session.account.kind === 'app-session' && snapshot.identity.status !== 'checking' && (
                    <button type="button" disabled={snapshot.busy !== 'none'} onClick={() => void session.account.signIn()}>
                        Sign in with Nimi
                    </button>
                )}
            </section>}
    </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
void session.start();
