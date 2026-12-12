// Model credentials belong to Nimi Center. Preserve the search providers used
// by /api/search, non-model translation services and extension-defined keys.
export function businessSecretFilter(keys) {
    const reserved = new Set(Object.values(keys));
    for (const key of [
        keys.SERPAPI, keys.TAVILY, keys.SERPER, keys.ZAI,
        keys.DEEPL, keys.LIBRE, keys.LIBRE_URL, keys.LINGVA_URL, keys.ONERING_URL, keys.DEEPLX_URL,
    ]) reserved.delete(key);
    return key => typeof key === 'string' && key.length > 0 && !reserved.has(key);
}
