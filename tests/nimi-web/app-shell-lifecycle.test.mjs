import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { parseAppManifestV2, projectShellBootstrapFromManifest } from '@nimiplatform/app-tools/vite';
import { MobileWorkspaceState, resolveMobileLifecycleState } from '../../public/scripts/nimi/mobile-state.js';
import { resolveStableViewKey, isSnapshotRevoked, REVOCATION_REASON_CODES } from '../../public/scripts/nimi/web-runtime.js';

function createWebRuntimeContext() {
    const context = createContext({
        Request, Response, Headers, URL, AbortController, Event, CustomEvent,
        crypto, TextEncoder, window: new EventTarget(),
        location: { origin: 'https://sillytavern.nimi.xyz' },
        document: { getElementById: () => ({}) },
    });
    const bundle = buildSync({
        entryPoints: ['public/scripts/nimi/web-runtime.js'],
        bundle: true,
        format: 'iife',
        globalName: 'runtime',
        write: false,
    });
    runInContext(bundle.outputFiles[0].text, context);
    return context.runtime;
}

test('resolveStableViewKey stays consistent across Web transient reconnects and Desktop same-tick scope/state events', () => {
    const webScope1 = { viewKey: 'connection-1', signal: new AbortController().signal };
    const webScope2 = { viewKey: 'connection-2', signal: new AbortController().signal };
    const webSnapshotConnected = {
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'connected', scope: webScope1 },
        webView: { viewKey: 'web-1-1', scope: webScope1 },
        pendingRevocation: false,
        issue: null,
    };
    assert.equal(
        resolveStableViewKey({ scope: webScope1, viewKey: 'web-1-1', retained: false, reason: 'connected' }, webSnapshotConnected, webScope1),
        'web-1-1',
    );
    assert.equal(
        resolveStableViewKey({ snapshot: webSnapshotConnected }, webSnapshotConnected, webScope1),
        'web-1-1',
    );
    const webSnapshotReconnect = {
        ...webSnapshotConnected,
        runtime: { status: 'connected', scope: webScope2 },
        webView: { viewKey: 'web-1-1', scope: webScope2 },
    };
    assert.equal(
        resolveStableViewKey({ scope: webScope2, viewKey: 'web-1-1', retained: false, reason: 'connected' }, webSnapshotReconnect, webScope2),
        'web-1-1',
    );

    // Desktop (`webView === null`): scope-change and same-tick state-change must agree on `connection-1`.
    const desktopScope = { viewKey: 'connection-1', signal: new AbortController().signal };
    const desktopSnapshot = {
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'connected', scope: desktopScope },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };
    const fromScopeChange = resolveStableViewKey(
        { scope: desktopScope, viewKey: 'connection-1', retained: false, reason: 'connected' },
        desktopSnapshot,
        desktopScope,
    );
    const fromStateChange = resolveStableViewKey(
        { snapshot: desktopSnapshot },
        desktopSnapshot,
        desktopScope,
    );
    assert.equal(fromScopeChange, 'connection-1');
    assert.equal(fromStateChange, 'connection-1');
    assert.notEqual(fromStateChange, 'identity-1');
});

test('web-runtime checks pendingRevocation & revocation reason codes FIRST and clears latch & private state on state-change-only explicit signed-out', () => {
    const rt = createWebRuntimeContext();
    const firstAbort = new AbortController();
    const scope1 = { viewKey: 'connection-1', signal: firstAbort.signal };
    /** @type {any} */
    const shell = {
        scope: scope1,
        snapshot: {
            identity: { status: 'signed-in', viewKey: 'identity-1' },
            runtime: { status: 'connected', scope: scope1 },
            webView: { viewKey: 'web-1-1', scope: scope1 },
            pendingRevocation: false,
            issue: null,
        },
    };

    assert.equal(rt.bindHostedView(shell, { scope: scope1, viewKey: 'web-1-1', retained: false, reason: 'connected' }).scope, scope1);
    rt.setSillyWebNamespace('ns-account-1');
    assert.equal(rt.getSillyWebNamespace(), 'ns-account-1');
    assert.equal(rt.isSillyWebRevocationLocked(), false);

    // Revocation via issue.reasonCode while identity is still signed-in must latch immediately & clear private state.
    firstAbort.abort();
    shell.scope = null;
    shell.snapshot = {
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'unavailable' },
        webView: null,
        pendingRevocation: false,
        issue: { area: 'runtime', reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED', message: 'Paused' },
    };
    assert.equal(rt.bindHostedView(shell, { snapshot: shell.snapshot }), null);
    assert.equal(rt.isSillyWebRevocationLocked(), true);
    assert.equal(rt.getSillyWebNamespace(), '');
    assert.throws(() => rt.getSillyWebScope(), /connection ended/);

    // State-change with runtime.reason='signed-out' while pendingRevocation is STILL true must keep latch!
    shell.snapshot = {
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        webView: null,
        pendingRevocation: true,
        issue: null,
    };
    assert.equal(rt.bindHostedView(shell, { snapshot: shell.snapshot }), null);
    assert.equal(rt.isSillyWebRevocationLocked(), true);

    // State-change-only unexpected sign-out (no runtime.reason='signed-out') must keep latch!
    shell.snapshot = {
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };
    assert.equal(rt.bindHostedView(shell, { snapshot: shell.snapshot }), null);
    assert.equal(rt.isSillyWebRevocationLocked(), true);

    // State-change-only explicit signed-out (pendingRevocation=false, no revocation reason) MUST clear latch & private state!
    shell.snapshot = {
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };
    assert.equal(rt.bindHostedView(shell, { snapshot: shell.snapshot }), null);
    assert.equal(rt.isSillyWebRevocationLocked(), false);
    assert.equal(rt.getSillyWebNamespace(), '');
});

test('web-runtime handles manual-disconnect followed by state-change-only explicit signed-out', () => {
    const rt = createWebRuntimeContext();
    const firstAbort = new AbortController();
    const scope1 = { viewKey: 'connection-1', signal: firstAbort.signal };
    /** @type {any} */
    const shell = {
        scope: scope1,
        snapshot: {
            identity: { status: 'signed-in', viewKey: 'identity-1' },
            runtime: { status: 'connected', scope: scope1 },
            webView: { viewKey: 'web-1-1', scope: scope1 },
            pendingRevocation: false,
            issue: null,
        },
    };
    assert.equal(rt.bindHostedView(shell, { scope: scope1, viewKey: 'web-1-1', retained: false, reason: 'connected' }).scope, scope1);
    rt.setSillyWebNamespace('ns-account-2');

    // Manual disconnect clears scope & private state and retires workspace.
    firstAbort.abort();
    shell.scope = null;
    shell.snapshot = {
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'disconnected', reason: 'manual-disconnect' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };
    assert.equal(rt.bindHostedView(shell, { scope: null, viewKey: null, retained: false, reason: 'manual-disconnect' }), null);
    assert.equal(rt.getSillyWebNamespace(), '');

    // Subsequent state-change-only explicit signed-out clears revocation latch and stays clean.
    shell.snapshot = {
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };
    assert.equal(rt.bindHostedView(shell, { snapshot: shell.snapshot }), null);
    assert.equal(rt.isSillyWebRevocationLocked(), false);
    assert.equal(rt.getSillyWebNamespace(), '');
});

test('Desktop platform-core keeps same-tick scope-change + state-change consistent and handles revocation/explicit signed-out', async (t) => {
    const manifest = parseAppManifestV2(readFileSync(new URL('../../nimi.app.yaml', import.meta.url), 'utf8'));
    Object.defineProperty(globalThis, '__NIMI_APP_SHELL_BOOTSTRAP__', {
        configurable: true,
        value: projectShellBootstrapFromManifest(manifest, { carrier: 'native' }),
    });
    const { createNimiPlatform } = await import('../../public/scripts/nimi/platform-core.js');
    Reflect.deleteProperty(globalThis, '__NIMI_APP_SHELL_BOOTSTRAP__');

    Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
    t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });

    const client = {
        aiConfig: {
            get: async ({ slotId }) => ({
                effectiveSelections: slotId === 'main' ? [{
                    capabilityContract: 'text.generate',
                    state: 'ready',
                    resource: { oneofKind: 'local', local: { loadoutRef: 'local-1', label: 'Local Chat' } },
                }] : [],
            }),
        },
    };
    const app = createNimiPlatform({ getDesktopClient: () => client });
    await app.refreshNimiConfig('text.generate');

    const scope1 = { viewKey: 'connection-1', signal: new AbortController().signal, client };
    const desktopSnapshot = {
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'connected', scope: scope1 },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };

    // Scope-change then same-tick state-change with webView === null must NOT cancel in-flight work or wipe slots.
    app.handleDesktopShellLifecycle('nimi:scope-change', { scope: scope1, viewKey: 'connection-1', retained: false, reason: 'connected' }, desktopSnapshot, scope1);
    const operation = app.beginNimiOperation();
    app.handleDesktopShellLifecycle('nimi:state-change', { snapshot: desktopSnapshot }, desktopSnapshot, scope1);
    assert.equal(operation.signal.aborted, false);
    assert.equal(app.getNimiModelLabel(), 'Local Chat');
    assert.deepEqual(app.getDesktopLifecycleState(), { viewKey: 'connection-1', revocationLocked: false });

    // Revocation aborts in-flight work, clears cached slots, and latches revocation.
    const revokedSnapshot = {
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'unavailable' },
        webView: null,
        pendingRevocation: false,
        issue: { area: 'runtime', reasonCode: 'RUNTIME_CLIENT_NOT_ADMITTED', message: 'Revoked' },
    };
    app.handleDesktopShellLifecycle('nimi:state-change', { snapshot: revokedSnapshot }, revokedSnapshot, null);
    assert.equal(operation.signal.aborted, true);
    assert.equal(app.getNimiSelection('text.generate'), undefined);
    assert.deepEqual(app.getDesktopLifecycleState(), { viewKey: null, revocationLocked: true });

    // State-change-only explicit signed-out clears revocation latch.
    const signedOutSnapshot = {
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    };
    app.handleDesktopShellLifecycle('nimi:state-change', { snapshot: signedOutSnapshot }, signedOutSnapshot, null);
    assert.deepEqual(app.getDesktopLifecycleState(), { viewKey: null, revocationLocked: false });
});

test('mobile lifecycle preserves session-changed background suspend while immediately retiring on manual-disconnect, signed-out, revoked, or snapshot.issue', () => {
    const identityController = new AbortController();
    const state = new MobileWorkspaceState(identityController.signal, () => {});
    const scopeController = new AbortController();
    const scope1 = { viewKey: 'connection-1', signal: scopeController.signal };

    state.bind({ target: 'pc-1', namespace: 'acct-1', view: 'v1', signal: scopeController.signal, deliver: () => {} });
    state.draft({ text: 'Unsent harbor draft' }, 'v1');
    state.selectChat({ kind: 'character', id: 'Keeper.png', file: 'harbor-chat' }, 'v1');

    // 1. Connected
    let lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'connected', scope: scope1 },
        webView: null,
        pendingRevocation: false,
        issue: null,
    });
    assert.equal(lifecycle.mode, 'connected');
    assert.equal(lifecycle.shouldRetire, false);
    assert.equal(lifecycle.workspaceViewKey, 'connection-1');

    // 2. Android background suspend (`session-changed`, signed-in, disconnected with NO manual reason & NO issue) -> PRESERVE!
    scopeController.abort();
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'disconnected', displayName: 'Home PC' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    }, lifecycle, { scope: null, viewKey: null, retained: false, reason: 'session-changed' });
    assert.equal(lifecycle.mode, 'suspended');
    assert.equal(lifecycle.shouldRetire, false);
    assert.deepEqual(state.snapshot('acct-1'), { text: 'Unsent harbor draft' });
    assert.equal(state.chatSnapshot()?.file, 'harbor-chat');

    // 3. `manual-disconnect` -> IMMEDIATELY RETIRE!
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'disconnected', reason: 'manual-disconnect', displayName: 'Home PC' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    }, lifecycle, { scope: null, viewKey: null, retained: false, reason: 'manual-disconnect' });
    assert.equal(lifecycle.mode, 'manual-disconnect');
    assert.equal(lifecycle.shouldRetire, true);
    state.retire();
    assert.equal(state.snapshot('acct-1'), undefined);
    assert.equal(state.chatSnapshot(), undefined);

    // 4. `snapshot.issue` (non-revocation runtime error) -> IMMEDIATELY RETIRE!
    const scope2Controller = new AbortController();
    state.bind({ target: 'pc-1', namespace: 'acct-1', view: 'v2', signal: scope2Controller.signal, deliver: () => {} });
    state.draft({ text: 'Draft before issue' }, 'v2');
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'unavailable' },
        webView: null,
        pendingRevocation: false,
        issue: { area: 'runtime', reasonCode: 'DIRECT_CONNECTION_UNAVAILABLE', message: 'Offline' },
    }, lifecycle);
    assert.equal(lifecycle.mode, 'issue');
    assert.equal(lifecycle.shouldRetire, true);
    state.retire();
    assert.equal(state.snapshot('acct-1'), undefined);

    // 4b. `runtime.status === 'unavailable'` with `issue: null` -> IMMEDIATELY RETIRE!
    state.bind({ target: 'pc-1', namespace: 'acct-1', view: 'v2b', signal: scope2Controller.signal, deliver: () => {} });
    state.draft({ text: 'Draft before unavailable' }, 'v2b');
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'unavailable' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    }, lifecycle);
    assert.equal(lifecycle.mode, 'unavailable');
    assert.equal(lifecycle.shouldRetire, true);
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'unavailable' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    }, lifecycle, { scope: null, viewKey: null, retained: false, reason: 'session-changed' });
    assert.equal(lifecycle.mode, 'unavailable');
    assert.equal(lifecycle.shouldRetire, true);
    state.retire();
    assert.equal(state.snapshot('acct-1'), undefined);

    // 5. Revocation (`pendingRevocation` / revocation reasonCode) checked FIRST, cleared only on explicit signed-out!
    for (const code of REVOCATION_REASON_CODES) {
        assert.equal(isSnapshotRevoked({ pendingRevocation: false, issue: { reasonCode: code } }), true);
    }
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-in', viewKey: 'identity-1' },
        runtime: { status: 'unavailable' },
        webView: null,
        pendingRevocation: false,
        issue: { area: 'runtime', reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED', message: 'Paused' },
    }, lifecycle);
    assert.equal(lifecycle.mode, 'revoked');
    assert.equal(lifecycle.shouldRetire, true);
    assert.equal(lifecycle.revocationLocked, true);

    // Still locked if pendingRevocation is true during signed-out!
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        webView: null,
        pendingRevocation: true,
        issue: null,
    }, lifecycle);
    assert.equal(lifecycle.mode, 'revoked');
    assert.equal(lifecycle.revocationLocked, true);

    // Cleared once pendingRevocation is false and explicit signed-out completes!
    lifecycle = resolveMobileLifecycleState({
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        webView: null,
        pendingRevocation: false,
        issue: null,
    }, lifecycle);
    assert.equal(lifecycle.mode, 'signed-out');
    assert.equal(lifecycle.shouldRetire, true);
    assert.equal(lifecycle.revocationLocked, false);
});
