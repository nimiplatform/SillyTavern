/** @typedef {Extract<import('@nimiplatform/sdk/app').NimiLocalAppScenarioJobSpec, { type: 'image-generate' }>} NimiImageGenerateSpec */
/** @typedef {import('@nimiplatform/sdk/ai').NimiAIConfigEffectiveSelection} NimiEffectiveSelection */
/** @typedef {'png' | 'jpeg' | 'webp' | 'gif' | 'svg'} NimiImageOutputFormat */

const IMAGE_OUTPUT_FORMATS = new Set(['png', 'jpeg', 'webp', 'gif', 'svg']);

/**
 * @param {string} value
 * @returns {value is NimiImageOutputFormat}
 */
function isImageOutputFormat(value) {
    return IMAGE_OUTPUT_FORMATS.has(value);
}

/**
 * @param {string} value
 * @returns {{ width: number, height: number } | null}
 */
function parsePixelSize(value) {
    const match = /^(\d+)\s*[xX]\s*(\d+)$/.exec(value.trim());
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
    return { width, height };
}

/**
 * @param {string} value
 * @returns {{ w: number, h: number } | null}
 */
function parseAspectRatio(value) {
    const match = /^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/.exec(value.trim());
    if (!match) return null;
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return { w, h };
}

/**
 * @param {{ w: number, h: number }} aspect
 * @returns {string}
 */
function aspectRatioToAlignedSize(aspect) {
    /** @param {number} value */
    const align64 = value => Math.min(4096, Math.max(64, Math.round(value / 64) * 64));
    if (aspect.w >= aspect.h) {
        const width = 1024;
        const height = align64((width * aspect.h) / aspect.w);
        return `${width}x${height}`;
    }
    const height = 1024;
    const width = align64((height * aspect.w) / aspect.h);
    return `${width}x${height}`;
}

/**
 * @param {number} targetRatio
 * @param {readonly string[]} supportedSizes
 * @returns {string | null}
 */
function selectClosestPixelSize(targetRatio, supportedSizes) {
    /** @type {{ value: string, ratioDiff: number, sizeDiff: number } | null} */
    let best = null;
    for (const raw of supportedSizes) {
        const parsed = parsePixelSize(raw);
        if (!parsed) continue;
        const ratioDiff = Math.abs(Math.log((parsed.width / parsed.height) / targetRatio));
        const sizeDiff = Math.abs(Math.max(parsed.width, parsed.height) - 1024);
        if (!best || ratioDiff < best.ratioDiff - 1e-9 || (Math.abs(ratioDiff - best.ratioDiff) <= 1e-9 && sizeDiff < best.sizeDiff)) {
            best = { value: raw, ratioDiff, sizeDiff };
        }
    }
    return best ? best.value : null;
}

/**
 * @param {string} requestedSize
 * @param {readonly string[]} supportedSizes
 * @returns {string}
 */
function resolveRequestedSize(requestedSize, supportedSizes) {
    if (!requestedSize) return '';
    if (supportedSizes.length === 0 || supportedSizes.includes(requestedSize)) return requestedSize;
    const parsed = parsePixelSize(requestedSize);
    if (!parsed) return '';
    return selectClosestPixelSize(parsed.width / parsed.height, supportedSizes) ?? '';
}

/**
 * @param {NimiEffectiveSelection | undefined} selection
 */
function getCapabilityProfile(selection) {
    if (!selection) return undefined;
    if (selection.capabilityProfile) return selection.capabilityProfile;
    const resource = selection.resource;
    if (!resource) return undefined;
    if (resource.oneofKind === 'local') return resource.local.capabilityProfile;
    if (resource.oneofKind === 'cloud') return resource.cloud.target.capabilityProfile;
    if (resource.oneofKind === 'external') return resource.external.target.capabilityProfile;
    return undefined;
}

/**
 * Build a raw Nimi image-generate spec from SillyTavern SD settings.
 * @param {string} prompt
 * @param {string} negativePrompt
 * @param {Record<string, any>} settings
 * @param {string} [referenceImageArtifactId]
 * @param {boolean} [hasReference]
 * @returns {NimiImageGenerateSpec}
 */
export function buildNimiImageSpec(prompt, negativePrompt, settings, referenceImageArtifactId = '', hasReference = false) {
    const overrides = settings?.nimi_image_overrides || {};
    const width = Number(settings?.width);
    const height = Number(settings?.height);
    const hasPixelSize = overrides.size !== false && Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
    const seed = Number(settings?.seed);
    return {
        type: 'image-generate',
        prompt,
        negativePrompt: overrides.negative !== false ? (negativePrompt || '') : '',
        size: hasPixelSize ? `${width}x${height}` : '',
        aspectRatio: typeof settings?.nimi_aspect_ratio === 'string' ? settings.nimi_aspect_ratio.trim() : '',
        quality: '',
        style: '',
        ...(referenceImageArtifactId
            ? { inputs: [{ role: 'reference', ref: { artifactId: referenceImageArtifactId }, mediaKind: 'image' }] }
            : {}),
        ...(overrides.seed !== false && Number.isFinite(seed) && seed >= 0 ? { seed } : {}),
        ...(hasReference && Number.isFinite(settings?.strength) ? { strength: Number(settings.strength) } : {}),
    };
}

/**
 * Normalize an image-generate spec against the active Nimi route and capability profile.
 * @param {NimiImageGenerateSpec} spec
 * @param {NimiEffectiveSelection} [selection]
 * @returns {NimiImageGenerateSpec}
 */
export function resolveNimiImageSpec(spec, selection) {
    const isLocalRoute = selection?.resource?.oneofKind === 'local';
    const imageProfile = getCapabilityProfile(selection)?.detail?.image;
    const supportedSizes = imageProfile?.supportedSizes ?? [];
    const supportedAspectRatios = imageProfile?.supportedAspectRatios ?? [];
    const supportedOutputFormats = imageProfile?.supportedOutputFormats ?? [];

    const rawAspect = (spec.aspectRatio || '').trim();
    const requestedAspect = rawAspect.toLowerCase() === 'auto' ? '' : rawAspect;
    const requestedSize = (spec.size || '').trim();

    let aspectRatio = '';
    let size = resolveRequestedSize(requestedSize, supportedSizes);

    if (requestedAspect) {
        const aspectSupported = imageProfile
            ? supportedAspectRatios.includes(requestedAspect)
            : !isLocalRoute;
        if (aspectSupported) {
            aspectRatio = requestedAspect;
        } else {
            const parsedAspect = parseAspectRatio(requestedAspect);
            if (parsedAspect) {
                const closest = selectClosestPixelSize(parsedAspect.w / parsedAspect.h, supportedSizes);
                if (closest) {
                    size = closest;
                } else if (supportedSizes.length === 0) {
                    size = aspectRatioToAlignedSize(parsedAspect);
                }
            }
        }
    }

    const negativePrompt = imageProfile?.supportsNegativePrompt === false ? '' : (spec.negativePrompt || '').trim();
    const quality = isLocalRoute ? '' : (spec.quality || '').trim();
    const style = isLocalRoute ? '' : (spec.style || '').trim();

    const requestedFormat = (spec.outputFormat || '').trim().toLowerCase();
    /** @type {NimiImageOutputFormat | undefined} */
    let outputFormat;
    if (requestedFormat) {
        if (supportedOutputFormats.length > 0) {
            if (supportedOutputFormats.includes(requestedFormat) && isImageOutputFormat(requestedFormat)) {
                outputFormat = requestedFormat;
            } else {
                const fallback = supportedOutputFormats.includes('png')
                    ? 'png'
                    : supportedOutputFormats.find(isImageOutputFormat);
                if (fallback) outputFormat = fallback;
            }
        } else if (isLocalRoute && requestedFormat !== 'png') {
            outputFormat = 'png';
        } else if (isImageOutputFormat(requestedFormat)) {
            outputFormat = requestedFormat;
        }
    }

    const seed = typeof spec.seed === 'number' && imageProfile?.supportsSeed !== false ? spec.seed : undefined;
    const strength = typeof spec.strength === 'number' && imageProfile?.supportsStrength !== false ? spec.strength : undefined;

    /** @type {Record<string, any>} */
    const result = {
        ...spec,
        negativePrompt,
        size,
        aspectRatio,
        quality,
        style,
    };
    if (outputFormat) result.outputFormat = outputFormat;
    else delete result.outputFormat;
    if (seed !== undefined) result.seed = seed;
    else delete result.seed;
    if (strength !== undefined) result.strength = strength;
    else delete result.strength;
    return /** @type {NimiImageGenerateSpec} */ (result);
}
