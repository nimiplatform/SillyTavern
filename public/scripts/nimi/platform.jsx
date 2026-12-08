import { createNimiClient } from '@nimiplatform/sdk';
import {
    createNimiLocalAppStandardShellSurface,
    ensureNimiShellMounted,
    getNimiShell,
} from '@nimiplatform/app-shell/runtime';
import {
    APP_ID,
    CAPABILITIES,
    SLOT_BY_CONTRACT,
    DECLARED_AI_SLOTS,
    slotIdForContract,
    createNimiLocalAppTextModel,
    planAppAiChatReplay,
    createNimiPlatform,
} from './platform-core.js';

const DESKTOP_SHELL_BOOTSTRAP = Object.freeze({
    appId: APP_ID,
    slug: 'sillytavern',
    displayName: 'SillyTavern',
    surfaceTone: 'dark',
    accessMode: 'auth-required',
    carrier: 'native',
    aiSlots: DECLARED_AI_SLOTS,
});

let desktopShellReady = false;
let client;

const platform = createNimiPlatform({
    initDesktopShell() {
        if (desktopShellReady || typeof document === 'undefined') return getNimiShell();
        desktopShellReady = true;
        if (!document.getElementById('nimi-shell-bootstrap')) {
            const script = document.createElement('script');
            script.id = 'nimi-shell-bootstrap';
            script.type = 'application/json';
            script.textContent = JSON.stringify(DESKTOP_SHELL_BOOTSTRAP);
            (document.head ?? document.documentElement).appendChild(script);
        }
        return ensureNimiShellMounted(document);
    },
    getDesktopClient() {
        const shellScope = getNimiShell()?.scope;
        if (shellScope?.client) return shellScope.client;
        client ??= createNimiClient({ localApp: { standardShell: createNimiLocalAppStandardShellSurface() } });
        return client;
    },
    disposeDesktopShell() {
        getNimiShell()?.session?.dispose();
    },
});

export {
    CAPABILITIES,
    SLOT_BY_CONTRACT,
    DECLARED_AI_SLOTS,
    slotIdForContract,
    createNimiLocalAppTextModel,
    planAppAiChatReplay,
};

export const {
    initNimiDesktopShell,
    getNimiClient,
    observeNimiMediaJob,
    configureScopeReader,
    cancelNimiWork,
    captureNimiScope,
    assertNimiScope,
    beginNimiOperation,
    getNimiSnapshot,
    getNimiSelection,
    getNimiModelLabel,
    getNimiResourceIdentity,
    nimiSupports,
    refreshNimiConfig,
    requireNimiCapability,
    mountNimiConfiguration,
} = platform;
