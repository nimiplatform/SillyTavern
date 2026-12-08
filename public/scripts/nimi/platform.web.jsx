import { getNimiShell } from '@nimiplatform/app-shell';
import { getSillyWebScope } from './web-runtime.js';
import {
    CAPABILITIES,
    SLOT_BY_CONTRACT,
    DECLARED_AI_SLOTS,
    slotIdForContract,
    createNimiLocalAppTextModel,
    planAppAiChatReplay,
    createNimiPlatform,
} from './platform-core.js';

// Hosted Web & Android platform entry: consumes only `@nimiplatform/app-shell`
// (never `@nimiplatform/app-shell/runtime`, which is host-injected for Web and
// mobile-registered for Android).
const platform = createNimiPlatform({
    initDesktopShell() {
        return getNimiShell();
    },
    getDesktopClient() {
        const shellScope = getNimiShell()?.scope;
        if (shellScope?.client) return shellScope.client;
        return getSillyWebScope().client;
    },
    disposeDesktopShell() {},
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
