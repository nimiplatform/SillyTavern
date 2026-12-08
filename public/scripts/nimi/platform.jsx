/* global __NIMI_APP_SHELL_BOOTSTRAP__ */
import { createNimiClient } from '@nimiplatform/sdk';
import {
    createNimiLocalAppStandardShellSurface,
    ensureNimiShellMounted,
    getNimiShell,
} from '@nimiplatform/app-shell/runtime';
import {
    CAPABILITIES,
    SLOT_BY_CONTRACT,
    DECLARED_AI_SLOTS,
    slotIdForContract,
    createNimiLocalAppTextModel,
    planAppAiChatReplay,
    createNimiPlatform,
} from './platform-core.js';

let desktopShellReady = false;
let client;

const platform = createNimiPlatform({
    initDesktopShell() {
        if (desktopShellReady || typeof document === 'undefined') return getNimiShell();
        desktopShellReady = true;
        if (!document.getElementById('nimi-shell-bootstrap') && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined') {
            const script = document.createElement('script');
            script.id = 'nimi-shell-bootstrap';
            script.type = 'application/json';
            script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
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
