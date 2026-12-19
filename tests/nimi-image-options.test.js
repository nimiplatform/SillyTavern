import { buildNimiImageSpec, resolveNimiImageSpec } from '../public/scripts/nimi/image-options.js';

/**
 * @param {Partial<import('@nimiplatform/sdk/ai').NimiImageCapabilityProfile>} image
 * @param {'local' | 'cloud'} [kind]
 * @returns {import('@nimiplatform/sdk/ai').NimiAIConfigEffectiveSelection}
 */
function imageSelection(image, kind = 'local') {
    const capabilityProfile = {
        wireDialect: kind === 'local' ? 'stable-diffusion' : 'gemini.images',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: /** @type {const} */ ({
            oneofKind: 'image',
            image: {
                supportedBackgrounds: [],
                supportedControlTypes: [],
                supportedOutputFormats: [],
                supportedSizes: [],
                supportedAspectRatios: [],
                supportsNegativePrompt: true,
                supportsSeed: true,
                supportsStrength: true,
                supportedScales: [],
                ...image,
            },
        }),
    };
    const resource = kind === 'local'
        ? /** @type {const} */ ({
            oneofKind: 'local',
            local: {
                loadoutRef: 'qwen-image-21-q4',
                label: 'Qwen Image 21 Local · Q4',
                capabilityContract: 'image.generate',
                implementation: { implementationId: 'sdcpp', driverId: 'stable-diffusion', driverDialect: 'sdcpp' },
                implementationSupportedFeatures: [],
                configuredFeatures: [],
                state: 'ready',
                reasons: [],
                capabilityProfile,
            },
        })
        : /** @type {const} */ ({
            oneofKind: 'cloud',
            cloud: {
                connector: { connectorRef: 'gemini', label: 'Gemini', provider: 'google', state: 'ready', reasons: [] },
                target: {
                    connectorRef: 'gemini',
                    label: 'gemini-nano-banana-3',
                    capabilityContract: 'image.generate',
                    target: { provider: 'google', modelId: 'gemini-nano-banana-3', wireDialect: 'gemini.images', targetSource: 'catalog' },
                    supportedFeatures: [],
                    state: 'ready',
                    reasons: [],
                    capabilityProfile,
                },
            },
        });
    return {
        capabilityContract: 'image.generate',
        state: 'ready',
        resource,
        reasons: [],
        capabilityProfile,
    };
}

const localSdSelection = imageSelection({
    supportedSizes: [],
    supportedAspectRatios: [],
    supportedOutputFormats: ['png'],
    supportsNegativePrompt: true,
    supportsSeed: true,
    supportsStrength: true,
}, 'local');

const geminiCloudSelection = imageSelection({
    supportedSizes: ['1K', '2K', '4K', '8K'],
    supportedAspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
    supportedOutputFormats: ['png', 'jpeg', 'svg'],
    supportsNegativePrompt: false,
    supportsSeed: true,
    supportsStrength: false,
}, 'cloud');

test('default call omits aspectRatio, style, quality, and outputFormat', () => {
    const spec = buildNimiImageSpec('a sunlit valley', '', { nimi_image_overrides: { size: false } });
    const resolved = resolveNimiImageSpec(spec, localSdSelection);
    expect(resolved).toEqual({
        type: 'image-generate',
        prompt: 'a sunlit valley',
        negativePrompt: '',
        size: '',
        aspectRatio: '',
        quality: '',
        style: '',
    });
    expect('outputFormat' in resolved).toBe(false);
});

test('local SD preserves explicit pixel size and negativePrompt when supportedSizes is empty', () => {
    const spec = buildNimiImageSpec('a portrait', 'blurry, lowres', { width: 512, height: 512, seed: 42 });
    const resolved = resolveNimiImageSpec(spec, localSdSelection);
    expect(resolved).toEqual({
        type: 'image-generate',
        prompt: 'a portrait',
        negativePrompt: 'blurry, lowres',
        size: '512x512',
        aspectRatio: '',
        quality: '',
        style: '',
        seed: 42,
    });
});

test('local SD translates explicit aspectRatio to 64-aligned size and strips quality/style/unsupported format', () => {
    const cases = [
        ['1:1', '1024x1024'],
        ['16:9', '1024x576'],
        ['9:16', '576x1024'],
        ['4:3', '1024x768'],
        ['3:4', '768x1024'],
    ];
    for (const [ratio, expectedSize] of cases) {
        const raw = {
            ...buildNimiImageSpec('a landscape', 'blurry', { width: 512, height: 512, nimi_aspect_ratio: ratio }),
            quality: 'hd',
            style: 'vivid',
            outputFormat: /** @type {'webp'} */ ('webp'),
        };
        const resolved = resolveNimiImageSpec(raw, localSdSelection);
        expect(resolved).toMatchObject({
            aspectRatio: '',
            size: expectedSize,
            quality: '',
            style: '',
            outputFormat: 'png',
            negativePrompt: 'blurry',
        });
    }
});

test('cloud connector preserves supported aspectRatio, omits negativePrompt when unsupported, and falls back outputFormat', () => {
    const raw = {
        ...buildNimiImageSpec('a lighthouse', 'lowres, bad hands', { width: 512, height: 512, nimi_aspect_ratio: '16:9', strength: 0.7 }, 'ref-1', true),
        quality: 'high',
        style: 'natural',
        outputFormat: /** @type {'webp'} */ ('webp'),
    };
    const resolved = resolveNimiImageSpec(raw, geminiCloudSelection);
    expect(resolved).toEqual({
        type: 'image-generate',
        prompt: 'a lighthouse',
        negativePrompt: '',
        size: '',
        aspectRatio: '16:9',
        quality: 'high',
        style: 'natural',
        outputFormat: 'png',
        inputs: [{ role: 'reference', ref: { artifactId: 'ref-1' }, mediaKind: 'image' }],
    });
    expect('strength' in resolved).toBe(false);

    const supported = resolveNimiImageSpec({
        type: 'image-generate',
        prompt: 'a lighthouse',
        negativePrompt: 'ignored',
        size: '2K',
        aspectRatio: '9:16',
        quality: '',
        style: '',
        outputFormat: 'jpeg',
    }, geminiCloudSelection);
    expect(supported).toMatchObject({
        negativePrompt: '',
        size: '2K',
        aspectRatio: '9:16',
        outputFormat: 'jpeg',
    });
});

test('enumerated WxH supportedSizes selects closest dimensions when aspectRatio is unsupported', () => {
    const openaiCloudSelection = imageSelection({
        supportedSizes: ['1024x1024', '1536x1024', '1024x1536'],
        supportedAspectRatios: [],
        supportedOutputFormats: ['png', 'jpeg', 'webp'],
        supportsNegativePrompt: false,
    }, 'cloud');
    const resolved = resolveNimiImageSpec({
        type: 'image-generate',
        prompt: 'a poster',
        negativePrompt: 'text',
        size: '',
        aspectRatio: '3:2',
        quality: 'high',
        style: 'vivid',
        outputFormat: 'webp',
    }, openaiCloudSelection);
    expect(resolved).toEqual({
        type: 'image-generate',
        prompt: 'a poster',
        negativePrompt: '',
        size: '1536x1024',
        aspectRatio: '',
        quality: 'high',
        style: 'vivid',
        outputFormat: 'webp',
    });
});
