import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createMobileNimiAppSession } from '@nimiplatform/kit/auth/app/mobile';
import { NimiAppSessionProvider, NimiAppAccessGate, NimiAccountControl, useNimiAppSession } from '@nimiplatform/kit/auth/app';
import { NimiThemeProvider, TooltipProvider, Popover, PopoverTrigger, PopoverContent, Button } from '@nimiplatform/kit/ui';
import { MobileWorkspaceState } from './mobile-state.js';
import { saveAndroidFile, saveAndroidStream, savedFileMessage } from './mobile-save.js';

const session = createMobileNimiAppSession(__NIMI_APP_MOBILE_CONFIG__);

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
            // A public, already-scoped client is passed once to this same-origin document.
            // No SDK method multiplexer, credentials, or mutable global client is introduced.
            child.acceptSillyMobileScope(scope, {
                resume: state.resume,
                opened: descriptor => { if (live()) state.rememberSession(descriptor, scope.signal); },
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
            <Button onClick={() => void reconnect(false)}>Reconnect PC workspace</Button>
            <Button tone="secondary" onClick={() => void reconnect(true)}>Open new PC session</Button>
        </div><p>Saved characters and chats remain on the PC. An uncertain action is never repeated automatically.</p></section>}
        <iframe ref={frame} src="/workspace.html" title="SillyTavern workspace" allow="microphone" inert={!!error}/>
    </>;
}

function IdentityWorkspace({ identity }) {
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
    return <>
        <input ref={input} type="file" hidden aria-label="Choose a file on Android" onChange={event => {
            const files = Array.from(event.currentTarget.files || []); event.currentTarget.value = ''; state.selected(files);
        }}/>
        {selection && <section className="silly-mobile-notice" aria-live="polite"><strong>{selection.files.map(file => file.name).join(', ')}</strong>
            <p>{selection.state === 'unconfirmed' ? 'Delivery was not confirmed. Inspect the PC result before discarding and choosing again; the action will not be replayed.' : `Your selection is retained for ${selection.intent.label}. Reconnect the original PC/account and reopen that upload action if needed, then continue explicitly.`}</p>
            <div><Button disabled={!state.canDeliver()} onClick={() => state.deliver()}>Continue with selected files</Button>
                <Button tone="secondary" disabled={selection.state === 'delivering'} onClick={() => state.discard()}>Discard selection</Button></div>
        </section>}
        {saved && <p className="silly-mobile-notice" role="status">{saved}</p>}
        <NimiAppAccessGate title="SillyTavern" language="en">{scope => <Workspace key={scope.viewKey} scope={scope} state={state} saveFile={saveFile}/>}</NimiAppAccessGate>
    </>;
}
function App() {
    const { snapshot } = useNimiAppSession();
    const identity = snapshot.identity.status === 'signed-in' ? snapshot.identity : null;
    return <div className="silly-mobile-shell"><header><strong>SillyTavern</strong>{identity && <Popover><PopoverTrigger asChild><Button tone="secondary" size="sm">{identity.user?.displayName || 'Nimi'}</Button></PopoverTrigger><PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-4"><NimiAccountControl language="en"/></PopoverContent></Popover>}</header>
        <details className="silly-mobile-about"><summary>PC workspace</summary><p>Keep SillyTavern running on your PC. Characters, chats, business accounts and original files stay there. This App uses Nimi's configured resources and saves exports to this device.</p></details>
        <NimiAppAccessGate title="SillyTavern" language="en" requireRuntime={false}>{identity && <IdentityWorkspace key={identity.viewKey} identity={identity}/>}</NimiAppAccessGate>
    </div>;
}
createRoot(document.getElementById('root')).render(<NimiThemeProvider accentPack="nimi-accent"><TooltipProvider><NimiAppSessionProvider session={session}><App/></NimiAppSessionProvider></TooltipProvider></NimiThemeProvider>);
void session.start();
