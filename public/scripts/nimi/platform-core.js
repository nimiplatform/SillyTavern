/* global __NIMI_APP_SHELL_BOOTSTRAP__ */
import { isNimiWeb, getSillyWebScope, isSnapshotRevoked, resolveStableViewKey } from './web-runtime.js';
import { toSdkInput } from './mobile-bridge.js';
import { createNimiLocalAppTextModel } from '@nimiplatform/sdk/ai';
import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app';
import { observeNimiRuntimeScenarioJob } from '@nimiplatform/sdk/runtime';
import { ScenarioType } from '@nimiplatform/sdk/runtime/generated';
import { getNimiShell, isNimiConnectionRequiredResult } from '@nimiplatform/app-shell';
import { planAppAiChatReplay } from '@nimiplatform/kit/features/chat/runtime';

/** @type {import('@nimiplatform/app-shell').NimiShellBootstrap | undefined} */
const SHELL_BOOTSTRAP = typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined' ? __NIMI_APP_SHELL_BOOTSTRAP__ : undefined;
export const APP_ID = SHELL_BOOTSTRAP?.appId ?? '';
const DECLARED_AI_SLOTS = SHELL_BOOTSTRAP?.aiSlots ?? [];

function slotForContract(contract) {
    const slot = DECLARED_AI_SLOTS.find(item => item.capabilityContract === contract);
    if (!slot) throw new Error(`No model slot is declared for ${contract}.`);
    return slot;
}

export function slotIdForContract(contract = 'text.generate') {
    return slotForContract(contract).slotId;
}

export { createNimiLocalAppTextModel, planAppAiChatReplay };

export function createNimiPlatform({
    initDesktopShell = () => getNimiShell(),
    getDesktopClient = () => {
        const shellScope = getNimiShell()?.scope;
        if (shellScope?.client) return shellScope.client;
        return getSillyWebScope().client;
    },
    disposeDesktopShell = () => {},
} = {}) {
    const slotSnapshots = new Map();
    const slotReads = new Map();
    let scopeReader = () => '';
    let epoch = 0;
    let desktopViewKey = null;
    let desktopRevocationLocked = false;
    const operations = new Set();

    function initNimiDesktopShell() {
        if (isNimiWeb() || typeof document === 'undefined') return getNimiShell();
        return initDesktopShell();
    }

    function getNimiClient() {
        if (isNimiWeb()) return getSillyWebScope().client;
        initNimiDesktopShell();
        return getDesktopClient();
    }

    async function observeNimiMediaJob(job, signal, slotId) {
        const scenarioType = {
            'image-generate': ScenarioType.IMAGE_GENERATE,
            'speech-synthesize': ScenarioType.SPEECH_SYNTHESIZE,
            'speech-transcribe': ScenarioType.SPEECH_TRANSCRIBE,
        }[job.scenarioType];
        if (scenarioType === undefined) throw new Error('Unsupported SillyTavern media Job.');
        await observeNimiRuntimeScenarioJob({
            ai: createNimiLocalAppRuntimeScenarioJobClient(
                getNimiClient().ai,
                { selection: { slotId } },
            ),
            jobId: job.jobId,
            scenarioType,
            signal,
            cancelSignal: signal,
            abortReason: 'sillytavern-user-canceled',
        });
        // Retain the complete Local App Get projection for durable media records,
        // including result fields that are not part of the Job snapshot.
        return getNimiClient().ai.scenarioJobs.get(job.jobId);
    }

    function configureScopeReader(reader) { scopeReader = reader; }

    function cancelNimiWork(reason = 'SillyTavern work stopped') {
        epoch++;
        for (const operation of operations) operation.abort(new DOMException(reason, 'AbortError'));
        operations.clear();
        window.dispatchEvent(new CustomEvent('nimi-work-invalidated', { detail: reason }));
    }

    function captureNimiScope() { return { epoch, key: scopeReader() }; }

    function assertNimiScope(scope) {
        if (!scope || scope.epoch !== epoch || scope.key !== scopeReader()) {
            throw new DOMException('This SillyTavern operation is no longer current.', 'AbortError');
        }
    }

    function beginNimiOperation(signal) {
        const controller = new AbortController();
        const scope = captureNimiScope();
        operations.add(controller);
        const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        return {
            scope,
            signal: combined,
            guard() { combined.throwIfAborted(); assertNimiScope(scope); },
            end() { operations.delete(controller); },
        };
    }

    function getNimiSnapshot(contract = 'text.generate') {
        return slotSnapshots.get(slotIdForContract(contract));
    }

    function getNimiSelection(contract = 'text.generate') {
        return getNimiSnapshot(contract)?.effectiveSelections.find(item => item.capabilityContract === contract);
    }

    function getNimiModelLabel() {
        const selection = getNimiSelection();
        const resource = selection?.resource;
        if (resource?.oneofKind === 'cloud') return resource.cloud.target.label;
        if (resource?.oneofKind === 'local') return resource.local.label;
        if (resource?.oneofKind === 'external') return resource.external.target.displayName || resource.external.target.modelName;
        return 'Nimi';
    }

    function getNimiResourceIdentity(selection = getNimiSelection()) {
        const resource = selection?.resource;
        if (!resource) return '';
        if (resource.oneofKind === 'local') {
            return JSON.stringify(['local', resource.local.loadoutRef, resource.local.implementation]);
        }
        if (resource.oneofKind === 'external') {
            return JSON.stringify(['external', resource.external.executor.executorRef, resource.external.target.targetRef]);
        }
        const target = resource.cloud.target.target;
        return JSON.stringify(['cloud', resource.cloud.connector.connectorRef, target.provider, target.modelId, target.wireDialect, target.providerBindingId]);
    }

    function nimiSupports(feature, contract = 'text.generate') {
        const selection = getNimiSelection(contract);
        if (selection?.state !== 'ready') return false;
        const resource = selection.resource;
        const features = resource.oneofKind === 'local'
            ? resource.local.configuredFeatures
            : resource[resource.oneofKind].target.supportedFeatures;
        return features.includes(feature);
    }

    async function refreshNimiConfig(contract) {
        const activeClient = getNimiClient();
        const required = slotIdForContract(contract);
        const slots = contract ? [required] : DECLARED_AI_SLOTS.map(slot => slot.slotId);
        const read = { finished: false };
        for (const slotId of slots) slotReads.set(slotId, read);
        if (!isNimiWeb() && activeClient.auth?.status) {
            const auth = await activeClient.auth.status();
            if (getNimiClient() !== activeClient) throw new DOMException('The active workspace changed.', 'AbortError');
            if (!auth.sessionBound) {
                slotSnapshots.clear();
                slotReads.clear();
                cancelNimiWork(auth.reasonCode);
                throw Object.assign(
                    new Error(`Nimi access unavailable: ${auth.reasonCode}`),
                    { reasonCode: auth.reasonCode, actionHint: auth.actionHint },
                );
            }
        }
        const results = await Promise.allSettled(
            slots.map(slotId => activeClient.aiConfig.get(toSdkInput({ slotId }))),
        );
        if (getNimiClient() !== activeClient) throw new DOMException('The active workspace changed.', 'AbortError');

        read.finished = true;
        const previousIdentity = getNimiResourceIdentity();
        for (const [index, result] of results.entries()) {
            if (slotReads.get(slots[index]) !== read) continue;
            if (result.status === 'fulfilled') slotSnapshots.set(slots[index], result.value);
            else slotSnapshots.delete(slots[index]);
        }
        if (previousIdentity && previousIdentity !== getNimiResourceIdentity()) {
            cancelNimiWork('Text resource changed');
            window.dispatchEvent(new Event('nimi-model-context-change'));
        }
        if (slotReads.get(required) !== read) {
            if (slotReads.get(required)?.finished && slotSnapshots.has(required)) return slotSnapshots.get(required);
            throw new DOMException('The model selection changed.', 'AbortError');
        }
        const result = results[slots.indexOf(required)];
        if (result.status === 'rejected') throw result.reason;
        return result.value;
    }

    function resolveActiveShell() {
        if (typeof document === 'undefined') return null;
        const localShell = getNimiShell(document);
        if (localShell) return localShell;
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
            try {
                return getNimiShell(window.parent.document);
            } catch {
                return null;
            }
        }
        return null;
    }

    async function requireNimiCapability(contract, { prompt = false } = {}) {
        const slot = slotForContract(contract);
        const shell = prompt ? resolveActiveShell() : null;
        if (shell && !shell.scope) {
            const gate = shell.requireRuntime({ feature: slot.label, action: 'ai', slotId: slot.slotId });
            if (isNimiConnectionRequiredResult(gate)) {
                const message = globalThis.document?.documentElement.lang.startsWith('zh')
                    ? `请先通过 Nimi 中心连接后再使用「${slot.label}」。`
                    : `Connect through Nimi Center to use ${slot.label}.`;
                throw Object.assign(new Error(message), { reasonCode: gate.reasonCode, prompted: gate.prompted });
            }
        }
        await refreshNimiConfig(contract);
        const selection = getNimiSelection(contract);
        if (selection?.state !== 'ready') {
            if (shell) {
                const gate = shell.requireRuntime({ feature: slot.label, action: 'ai', slotId: slot.slotId });
                if (isNimiConnectionRequiredResult(gate) && !gate.prompted && gate.reason !== 'unavailable') {
                    shell.openCenter({ section: 'models', slotId: slot.slotId, prompt: { feature: slot.label, action: 'ai', slotId: slot.slotId } });
                }
            }
            const message = globalThis.document?.documentElement.lang.startsWith('zh')
                ? `请点击窗口边缘的 Nimi 按钮，为「${slot.label}」选择可用模型。`
                : `Choose a model for ${slot.label} with the Nimi button at the edge of the window.`;
            throw new Error(message, { cause: selection?.reasons });
        }
        return selection;
    }

    function handleDesktopShellLifecycle(type, detail, snapshot, liveScope) {
        const revoked = type === 'nimi:revoked'
            || detail?.reason === 'revoked'
            || isSnapshotRevoked(snapshot);
        if (revoked) {
            desktopRevocationLocked = true;
            desktopViewKey = null;
            slotSnapshots.clear();
            slotReads.clear();
            cancelNimiWork('Nimi session revoked');
            return;
        }
        const explicitSignedOut = detail?.reason === 'signed-out'
            || snapshot?.runtime?.reason === 'signed-out'
            || (!desktopRevocationLocked && snapshot?.identity?.status === 'signed-out');
        if (explicitSignedOut) {
            desktopRevocationLocked = false;
            desktopViewKey = null;
            slotSnapshots.clear();
            slotReads.clear();
            cancelNimiWork('Nimi session signed out');
            return;
        }
        const nextScope = detail && 'scope' in detail ? detail.scope : (liveScope ?? null);
        const nextViewKey = resolveStableViewKey(detail, snapshot, nextScope);
        if (!nextScope || detail?.reason === 'manual-disconnect' || snapshot?.runtime?.reason === 'manual-disconnect') {
            slotReads.clear();
            if (!detail?.retained) {
                slotSnapshots.clear();
                desktopViewKey = null;
            }
            cancelNimiWork('Nimi connection changed');
            return;
        }
        if (desktopViewKey && nextViewKey && desktopViewKey !== nextViewKey) {
            slotSnapshots.clear();
            slotReads.clear();
            cancelNimiWork('Nimi session changed');
        }
        desktopRevocationLocked = false;
        desktopViewKey = nextViewKey;
    }

    if (typeof window !== 'undefined') {
        const onDesktopScopeChange = (event) => {
            const shell = getNimiShell(document);
            handleDesktopShellLifecycle('nimi:scope-change', event.detail ?? null, shell?.snapshot, shell?.scope ?? null);
        };
        const onDesktopStateChange = (event) => {
            const shell = getNimiShell(document);
            handleDesktopShellLifecycle('nimi:state-change', event.detail ?? null, event.detail?.snapshot ?? shell?.snapshot, shell?.scope ?? null);
        };
        const onDesktopRevoked = (event) => {
            const shell = getNimiShell(document);
            handleDesktopShellLifecycle('nimi:revoked', event.detail ?? null, shell?.snapshot, null);
        };
        if (!isNimiWeb() && typeof document !== 'undefined') {
            document.addEventListener('nimi:scope-change', onDesktopScopeChange);
            document.addEventListener('nimi:state-change', onDesktopStateChange);
            document.addEventListener('nimi:revoked', onDesktopRevoked);
        }
        window.addEventListener('pagehide', () => {
            if (!isNimiWeb() && typeof document !== 'undefined') {
                document.removeEventListener('nimi:scope-change', onDesktopScopeChange);
                document.removeEventListener('nimi:state-change', onDesktopStateChange);
                document.removeEventListener('nimi:revoked', onDesktopRevoked);
            }
            cancelNimiWork('Window closed or refreshed');
            if (!isNimiWeb()) disposeDesktopShell();
        });
        window.addEventListener('nimi-web-scope-changed', () => {
            slotReads.clear();
            cancelNimiWork('The PC connection changed');
        });
        window.addEventListener('nimi-web-ended', () => cancelNimiWork('The original Web Runtime scope ended'));
    }

    return {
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
        handleDesktopShellLifecycle,
        getDesktopLifecycleState: () => ({ viewKey: desktopViewKey, revocationLocked: desktopRevocationLocked }),
    };
}
