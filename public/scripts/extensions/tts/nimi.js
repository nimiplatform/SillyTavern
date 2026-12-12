import { synthesizeNimiSpeech } from '../../nimi/media.js';
import { getNimiClient, requireNimiCapability, slotIdForContract, captureNimiScope, assertNimiScope } from '../../nimi/platform.bundle.js';
import { splitRecursive } from '../../utils.js';
import { Popup, POPUP_TYPE } from '../../popup.js';
import { t } from '../../i18n.js';
import { initVoiceMap, saveTtsProviderSettings } from './index.js';

export class NimiTtsProvider {
    separator = ' . ';
    voices = [];
    settings = { voiceMap: {}, language: '', audioFormat: 'mp3', speed: 1 };
    controller = new AbortController();
    audioElement = document.createElement('audio');
    get settingsHtml() {
        return `<label for="nimi-tts-language" data-i18n="Language hint">Language hint</label><input id="nimi-tts-language" class="text_pole" />
            <label for="nimi-tts-speed" data-i18n="Speed">Speed</label><input id="nimi-tts-speed" class="text_pole" type="number" min="0.25" max="4" step="0.05" />
            <label for="nimi-tts-format" data-i18n="Audio format">Audio format</label><select id="nimi-tts-format"><option value="mp3">MP3</option><option value="wav">WAV</option></select>
            <button id="nimi-voice-assets" type="button" class="menu_button" data-i18n="Manage saved voices">Manage saved voices</button>`;
    }
    async loadSettings(settings) {
        this.settings = { ...this.settings, ...settings };
        $('#nimi-tts-language').val(this.settings.language);
        $('#nimi-tts-speed').val(this.settings.speed);
        $('#nimi-tts-format').val(this.settings.audioFormat);
        $('#nimi-tts-language, #nimi-tts-speed, #nimi-tts-format').on('change', () => {
            this.settings.language = String($('#nimi-tts-language').val());
            this.settings.speed = Number($('#nimi-tts-speed').val());
            this.settings.audioFormat = String($('#nimi-tts-format').val());
            saveTtsProviderSettings();
        });
        $('#nimi-voice-assets').on('click', () => this.manageVoiceAssets().catch(error => {
            $('#tts_status').text(error.message);
        }));
    }
    async fetchVoiceAssets(scope) {
        const client = getNimiClient();
        const assets = [];
        let pageToken = '';
        do {
            const page = await client.ai.voiceAssets.list({ pageSize: 100, pageToken });
            assertNimiScope(scope);
            assets.push(...page.assets); pageToken = page.nextPageToken;
        } while (pageToken);
        return assets;
    }
    async fetchTtsVoiceObjects() {
        const scope = captureNimiScope();
        this.voices = [];
        await requireNimiCapability('audio.synthesize');
        assertNimiScope(scope);
        const presets = await getNimiClient().aiConfig.listOptions({ kind: 'preset-voices', slotId: slotIdForContract('audio.synthesize') });
        assertNimiScope(scope);
        const assets = await this.fetchVoiceAssets(scope);
        this.voices = [
            ...presets.options.map(voice => ({ name: voice.name, voice_id: `preset:${voice.voiceId}`, lang: voice.supportedLangs[0] || '' })),
            ...assets.filter(asset => asset.status === 'active').map(asset => ({ name: `Voice asset ${asset.voiceAssetId}`, voice_id: `asset:${asset.voiceAssetId}`, lang: '' })),
        ];
        return this.voices;
    }
    async getVoice(name) {
        if (!this.voices.length) await this.fetchTtsVoiceObjects();
        const voice = this.voices.find(voice => voice.name === name || voice.voice_id === name);
        if (!voice) throw new Error(t`Refresh the list and choose another voice for this character.`);
        return voice;
    }
    async* generateTts(text, voiceId) {
        const signal = this.controller.signal;
        const scope = captureNimiScope();
        // Reuse ST's ordered chunk processing rather than keeping a whole long
        // narration in one remote request. Every completed chunk keeps its Job
        // and audio, and a failed chunk is never automatically resubmitted.
        for (const chunk of splitRecursive(text, 500)) {
            signal.throwIfAborted(); assertNimiScope(scope);
            const record = await synthesizeNimiSpeech(chunk, voiceId, this.settings, signal);
            assertNimiScope(scope);
            const asset = record.assets.find(asset => asset.mimeType.startsWith('audio/'));
            if (!asset) throw new Error(t`No playable speech was returned.`);
            const response = await fetch(asset.url, { signal });
            if (!response.ok) throw new Error(t`The saved recording could not be opened.`);
            yield Object.assign(response, { nimiMedia: record });
        }
    }
    async previewTtsVoice(voiceId) {
        const scope = captureNimiScope();
        const record = await synthesizeNimiSpeech(t`This is how the character will sound.`, voiceId, this.settings, this.controller.signal);
        assertNimiScope(scope);
        const asset = record.assets.find(asset => asset.mimeType.startsWith('audio/'));
        if (!asset) throw new Error(t`No voice preview audio was returned.`);
        this.audioElement.src = asset.url;
        await this.audioElement.play();
    }
    cancel() { this.controller.abort(); this.controller = new AbortController(); this.audioElement.pause(); }
    dispose() { this.cancel(); }
    async manageVoiceAssets() {
        const scope = captureNimiScope();
        const assets = await this.fetchVoiceAssets(scope);
        const container = document.createElement('div');
        const heading = document.createElement('h3');
        heading.textContent = t`Saved voices`;
        container.append(heading);
        if (!assets.length) container.append(t`No saved voices yet.`);
        for (const asset of assets) {
            const row = document.createElement('div');
            const label = document.createElement('span');
            label.textContent = `${asset.voiceAssetId} · ${asset.status}`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'menu_button';
            remove.textContent = t`Delete`;
            remove.disabled = asset.status === 'deleted';
            remove.addEventListener('click', async () => {
                const prompt = document.createElement('p');
                prompt.textContent = t`Delete voice ${asset.voiceAssetId}? Saved audio files will still play.`;
                if (!await new Popup(prompt, POPUP_TYPE.CONFIRM).show()) return;
                remove.disabled = true;
                try {
                    assertNimiScope(scope);
                    await getNimiClient().ai.voiceAssets.delete(asset.voiceAssetId);
                } catch (error) {
                    remove.disabled = false;
                    window.toastr.error(error.message, t`Voice deletion failed`);
                    return;
                }
                label.textContent = t`Deleted`;
                this.voices = this.voices.filter(voice => voice.voice_id !== `asset:${asset.voiceAssetId}`);
                await initVoiceMap();
            });
            row.append(label, remove);
            container.append(row);
        }
        await new Popup(container, POPUP_TYPE.TEXT, '', { allowVerticalScrolling: true }).show();
    }
}
