import { registerPlugin } from '@capacitor/core';
const files = registerPlugin('SillyTavernFiles');
export async function saveAndroidFile(source, name, signal) {
    // Blob's native brand accepts a same-origin frame's Blob without relying on instanceof across realms.
    const body = Blob.prototype.slice.call(source, 0, source.size, source.type);
    const chunks = async function* () { for (let offset = 0; offset < body.size; offset += 65536) yield new Uint8Array(await body.slice(offset, offset + 65536).arrayBuffer()); };
    return saveAndroidStream(chunks(), name, body.type, body.size, signal);
}
export async function saveAndroidStream(body, name, mimeType, declaredSize, signal) {
    if (declaredSize !== undefined && (!Number.isSafeInteger(declaredSize) || declaredSize < 0)) throw new Error('Invalid file size.');
    signal.throwIfAborted();
    const { id } = await files.beginExport({ name, mimeType: mimeType || 'application/octet-stream', ...(declaredSize === undefined ? {} : { size: declaredSize }) });
    let choosing = false, offset = 0;
    try {
        for await (const part of body) for (let position = 0; position < part.byteLength; position += 65536) {
            signal.throwIfAborted();
            const bytes = part.subarray(position, position + 65536);
            let encoded = ''; for (let index = 0; index < bytes.length; index += 8192) encoded += String.fromCharCode(...bytes.subarray(index, index + 8192));
            const result = await files.appendExport({ id, offset, data: btoa(encoded) });
            if (result.received !== offset + bytes.length) throw new Error('The device file transfer is incomplete.');
            offset += bytes.length;
        }
        if (declaredSize !== undefined && declaredSize !== offset) throw new Error('The PC response ended before the complete file arrived.');
        signal.throwIfAborted(); choosing = true;
        const saved = await files.saveExport({ id, size: offset });
        if (saved.bytesWritten !== offset) throw new Error('The destination did not receive the complete file.');
        return { canceled: false, bytesWritten: saved.bytesWritten, destinationName: saved.destinationName };
    } catch (error) {
        if (!choosing) await files.abortExport({ id }).catch(() => {});
        if (error?.code === 'SILLYTAVERN_EXPORT_CANCELED') return { canceled: true };
        throw error;
    }
}

export function savedFileMessage(result, language = 'en') {
    if (language.startsWith('zh')) {
        if (result.canceled) return '已取消保存，原文件仍保留在电脑上。';
        return result.destinationName ? `已将 ${result.destinationName} 保存到所选位置。` : '已保存到所选位置。';
    }
    if (result.canceled) return 'Saving was canceled. The PC original is retained.';
    return result.destinationName ? `Saved ${result.destinationName} to the selected destination.` : 'Saved to the selected destination.';
}
