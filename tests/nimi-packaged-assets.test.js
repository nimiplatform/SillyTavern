import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import getWebpackServeMiddleware from '../src/middleware/webpack-serve.js';
import { serverDirectory } from '../src/server-directory.js';

describe('installed App static assets', () => {
    const originalPackaged = process.env.ST_NIMI_PACKAGED;
    const originalDataRoot = globalThis.DATA_ROOT;

    beforeEach(() => {
        process.env.ST_NIMI_PACKAGED = '1';
        globalThis.DATA_ROOT = serverDirectory;
        const createHash = crypto.createHash.bind(crypto);
        // Electron's crypto implementation does not offer this development
        // cache digest. Static serving must not ask for it in an installed App.
        jest.spyOn(crypto, 'createHash').mockImplementation((algorithm, options) => {
            if (algorithm === 'shake256') throw new Error('Digest method not supported');
            return createHash(algorithm, options);
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        if (originalPackaged === undefined) delete process.env.ST_NIMI_PACKAGED;
        else process.env.ST_NIMI_PACKAGED = originalPackaged;
        if (originalDataRoot === undefined) Reflect.deleteProperty(globalThis, 'DATA_ROOT');
        else globalThis.DATA_ROOT = originalDataRoot;
    });

    function request(url) {
        const req = Object.assign(Object.create(express.request), { method: 'GET', url });
        const response = Object.assign(Object.create(express.response), { sendFile: jest.fn() });
        const next = jest.fn();
        getWebpackServeMiddleware()(req, response, next);
        return { response, next };
    }

    test.each(['/style.css', '/script.js', '/scripts/nimi/platform.bundle.js'])('serves %s without evaluating the development cache', assetPath => {
        const { response, next } = request(assetPath);
        expect(next).toHaveBeenCalledTimes(1);
        expect(response.sendFile).not.toHaveBeenCalled();
        expect(crypto.createHash).not.toHaveBeenCalled();
    });

    test('maps the public library URL to the packaged build', () => {
        const { response, next } = request('/lib.js');
        expect(response.sendFile).toHaveBeenCalledWith('lib.bundle.js', { root: path.join(serverDirectory, 'public') });
        expect(next).not.toHaveBeenCalled();
        expect(crypto.createHash).not.toHaveBeenCalled();
    });
});
