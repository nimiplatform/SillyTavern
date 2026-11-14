import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';

// Exercise the real transfer/result code with only the native plugin boundary
// replaced. Actual URI metadata and SAF UI are verified on the device separately.
const bundle = await build({ entryPoints: ['public/scripts/nimi/mobile-save.js'], bundle: true, format: 'iife', globalName: 'mobileSave', write: false,
    plugins: [{ name: 'native-save-boundary', setup(build) {
        build.onResolve({ filter: /^@capacitor\/core$/ }, () => ({ path: 'native-save', namespace: 'test' }));
        build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const registerPlugin = () => globalThis.testFiles;' }));
    } }],
});

function transfer(saveExport) {
    const received = [];
    const api = runInNewContext(`${bundle.outputFiles[0].text}; mobileSave`, { Blob, Uint8Array, btoa, testFiles: {
        beginExport: async input => { assert.equal(input.name, 'suggested.txt'); return { id: 'local-save' }; },
        appendExport: async ({ offset, data }) => { assert.equal(offset, received.length); received.push(...Buffer.from(data, 'base64')); return { received: received.length }; },
        saveExport, abortExport: async () => {},
    } });
    return { api, received };
}

test('renamed destination passes through to the actual success message after scope end', async () => {
    const scope = new AbortController();
    const { api, received } = transfer(async () => { scope.abort(); return { bytesWritten: 3, destinationName: '用户改名 (1).txt' }; });
    const result = await api.saveAndroidFile(new Blob(['abc'], { type: 'text/plain' }), 'suggested.txt', scope.signal);
    assert.deepEqual(received, [97, 98, 99]);
    assert.equal(result.bytesWritten, 3);
    assert.equal(api.savedFileMessage(result), 'Saved 用户改名 (1).txt to the selected destination.');
});

test('unavailable destination metadata gives a nameless success, not the suggestion', async () => {
    const { api } = transfer(async () => ({ bytesWritten: 3 }));
    const result = await api.saveAndroidFile(new Blob(['abc']), 'suggested.txt', new AbortController().signal);
    assert.equal(result.destinationName, undefined);
    assert.equal(api.savedFileMessage(result), 'Saved to the selected destination.');
});

test('cancellation and incomplete writes cannot become named successes', async () => {
    const canceled = transfer(async () => { throw Object.assign(new Error('Canceled'), { code: 'SILLYTAVERN_EXPORT_CANCELED' }); }).api;
    const result = await canceled.saveAndroidFile(new Blob(['abc']), 'suggested.txt', new AbortController().signal);
    assert.equal(canceled.savedFileMessage(result), 'Saving was canceled. The PC original is retained.');
    const incomplete = transfer(async () => ({ bytesWritten: 2, destinationName: 'renamed.txt' })).api;
    await assert.rejects(incomplete.saveAndroidFile(new Blob(['abc']), 'suggested.txt', new AbortController().signal), /complete file/);
});
