import { isNimiWeb, getSillyWebScope } from './web-runtime.js';
import { toSdkInput } from './mobile-bridge.js';
import { createNimiLocalAppTextModel } from '@nimiplatform/sdk/ai';
import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app';
import { observeNimiRuntimeScenarioJob } from '@nimiplatform/sdk/runtime';
import { ScenarioType } from '@nimiplatform/sdk/runtime/generated';
import { getNimiShell } from '@nimiplatform/app-shell';
import { planAppAiChatReplay } from '@nimiplatform/kit/features/chat/runtime';

export const APP_ID = 'org.nimiplatform.sillytavern';
export const CAPABILITIES = ['text.generate', 'text.embed', 'image.generate', 'audio.synthesize', 'audio.transcribe', 'text.decide'];
export const SLOT_BY_CONTRACT = Object.freeze({
    'text.generate': 'main',
    'text.embed': 'embed',
    'image.generate': 'image',
    'audio.synthesize': 'speech',
    'audio.transcribe': 'transcribe',
    'text.decide': 'decide',
});
export const DECLARED_AI_SLOTS = Object.freeze([
    { slotId: 'main', capabilityContract: 'text.generate', label: 'Chat Model', description: 'Primary model for character chat, continuations, tool calling, and media captions.', required: true },
    { slotId: 'embed', capabilityContract: 'text.embed', label: 'Retrieval Embeddings', description: 'Optional embedding model for RAG vector memory and world book retrieval.', required: false },
    { slotId: 'image', capabilityContract: 'image.generate', label: 'Image Generation', description: 'Optional model for generating or editing character and scene images.', required: false },
    { slotId: 'speech', capabilityContract: 'audio.synthesize', label: 'Text-to-Speech', description: 'Optional speech synthesis model and voice for reading character replies aloud.', required: false },
    { slotId: 'transcribe', capabilityContract: 'audio.transcribe', label: 'Speech-to-Text', description: 'Optional speech recognition model for voice input and audio recordings.', required: false },
    { slotId: 'decide', capabilityContract: 'text.decide', label: 'Expression Classifier', description: 'Optional classifier model for choosing character sprite expressions.', required: false },
]);

const SHELL_PILLS_HTML = `
<div class="nimi-shell-slot-list">
  <nimi-status-pill variant="pill"></nimi-status-pill>
  <nimi-model-pill slot-id="main"></nimi-model-pill>
  <nimi-model-pill slot-id="embed"></nimi-model-pill>
  <nimi-model-pill slot-id="image"></nimi-model-pill>
  <nimi-model-pill slot-id="speech"></nimi-model-pill>
  <nimi-model-pill slot-id="transcribe"></nimi-model-pill>
  <nimi-model-pill slot-id="decide"></nimi-model-pill>
</div>
`;

export function slotIdForContract(contract = 'text.generate') {
    return SLOT_BY_CONTRACT[contract] || 'main';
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
    let snapshot = null;
    const slotSnapshots = new Map();
    let configRefresh;
    let scopeReader = () => '';
    let epoch = 0;
    const operations = new Set();
    const listeners = new Set();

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
            'voice-create': ScenarioType.VOICE_CREATE,
        }[job.scenarioType];
        if (scenarioType === undefined) throw new Error('Unsupported SillyTavern media Job.');
        await observeNimiRuntimeScenarioJob({
            ai: createNimiLocalAppRuntimeScenarioJobClient(
                getNimiClient().ai,
                slotId ? { selection: { slotId } } : undefined,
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
        const slotId = slotIdForContract(contract);
        return slotSnapshots.get(slotId) ?? snapshot;
    }

    function getNimiSelection(contract = 'text.generate') {
        const slotId = slotIdForContract(contract);
        const slotSnap = slotSnapshots.get(slotId);
        return slotSnap?.effectiveSelections?.find(item => item.capabilityContract === contract)
            ?? snapshot?.effectiveSelections?.find(item => item.capabilityContract === contract);
    }

    function getNimiModelLabel() {
        const selection = getNimiSelection();
        const resource = selection?.resource;
        if (resource?.oneofKind === 'cloud') return resource.cloud.target.label;
        if (resource?.oneofKind === 'local') return resource.local.label;
        if (resource?.oneofKind === 'external') return resource.external.target.label;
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
        return JSON.stringify(['cloud', resource.cloud.connector.connectorRef, resource.cloud.target.implementation, resource.cloud.target.providerModelTarget]);
    }

    function nimiSupports(feature, contract = 'text.generate') {
        const resource = getNimiSelection(contract)?.resource;
        const features = resource?.oneofKind === 'local'
            ? resource.local.configuredFeatures
            : resource?.oneofKind === 'cloud'
                ? resource.cloud.target.supportedFeatures
                : [];
        return features?.includes(feature) ?? false;
    }

    async function readNimiConfig() {
        if (isNimiWeb()) {
            getSillyWebScope();
        } else {
            initNimiDesktopShell();
            const activeClient = getNimiClient();
            if (activeClient.auth?.status) {
                const auth = await activeClient.auth.status();
                if (!auth.sessionBound) {
                    snapshot = null;
                    slotSnapshots.clear();
                    cancelNimiWork(auth.reasonCode);
                    throw Object.assign(
                        new Error(`Nimi access unavailable: ${auth.reasonCode}`),
                        { reasonCode: auth.reasonCode, actionHint: auth.actionHint },
                    );
                }
            }
        }
        const previousIdentity = getNimiResourceIdentity();
        const activeClient = getNimiClient();
        const results = await Promise.allSettled(
            DECLARED_AI_SLOTS.map(async (slot) => [slot.slotId, await activeClient.aiConfig.get(toSdkInput({ slotId: slot.slotId }))]),
        );
        const nextBySlot = new Map();
        for (const entry of results) {
            if (entry.status === 'fulfilled') {
                nextBySlot.set(entry.value[0], entry.value[1]);
            }
        }
        const mainSnapshot = nextBySlot.get('main') ?? await activeClient.aiConfig.get(toSdkInput({ slotId: 'main' }));
        nextBySlot.set('main', mainSnapshot);

        const serializedBefore = JSON.stringify(Object.fromEntries(slotSnapshots));
        const serializedAfter = JSON.stringify(Object.fromEntries(nextBySlot));
        if (serializedBefore === serializedAfter && snapshot) return snapshot;

        slotSnapshots.clear();
        for (const [key, value] of nextBySlot) slotSnapshots.set(key, value);
        snapshot = mainSnapshot;

        if (previousIdentity && getNimiResourceIdentity() && previousIdentity !== getNimiResourceIdentity()) {
            cancelNimiWork('Text resource changed');
            window.dispatchEvent(new Event('nimi-model-context-change'));
        }
        for (const listener of listeners) listener(snapshot);
        return snapshot;
    }

    function refreshNimiConfig() {
        configRefresh ??= readNimiConfig().finally(() => { configRefresh = undefined; });
        return configRefresh;
    }

    async function requireNimiCapability(contract) {
        await refreshNimiConfig();
        const selection = getNimiSelection(contract);
        if (selection?.state !== 'ready') {
            throw new Error(`${contract}: ${selection?.reasons?.join(', ') || 'Configure this capability in Nimi AI settings.'}`);
        }
        return selection;
    }

    function mountNimiConfiguration(element, onChanged) {
        if (!isNimiWeb()) initNimiDesktopShell();
        const wrapper = document.createElement('div');
        wrapper.innerHTML = SHELL_PILLS_HTML;
        const stopPropagation = (event) => event.stopPropagation();
        wrapper.addEventListener('mousedown', stopPropagation);
        wrapper.addEventListener('touchstart', stopPropagation);
        element.replaceChildren(wrapper);

        const handleSlotOrScopeChange = () => {
            const before = getNimiResourceIdentity();
            void refreshNimiConfig().then(() => {
                const changed = before !== getNimiResourceIdentity();
                if (changed) cancelNimiWork('AI configuration changed');
                onChanged?.(changed);
            }).catch(() => {});
        };

        document.addEventListener('nimi:slot-change', handleSlotOrScopeChange);
        document.addEventListener('nimi:scope-change', handleSlotOrScopeChange);
        return () => {
            wrapper.removeEventListener('mousedown', stopPropagation);
            wrapper.removeEventListener('touchstart', stopPropagation);
            document.removeEventListener('nimi:slot-change', handleSlotOrScopeChange);
            document.removeEventListener('nimi:scope-change', handleSlotOrScopeChange);
            element.replaceChildren();
        };
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => {
            cancelNimiWork('Window closed or refreshed');
            if (!isNimiWeb()) disposeDesktopShell();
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
        mountNimiConfiguration,
    };
}
