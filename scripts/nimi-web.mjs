import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { build } from 'esbuild';
import { parse } from 'yaml';
import { readWebDevelopment, webOriginGuard, isWebCoordinationPath, nimiWebViteConfig } from '@nimiplatform/app-tools/web';
import { packHostedWeb } from '@nimiplatform/app-tools/web/release';
import { buildHostedWebStaticDir } from './nimi-web-bundle.mjs';

const root = path.resolve(import.meta.dirname, '..');
const mode = process.argv[2];
if (!['dev', 'build', 'release'].includes(mode)) throw new Error('Expected dev, build or release.');
if (mode !== 'release' && existsSync(path.join(root, '.env.web.local'))) {
    process.loadEnvFile(path.join(root, '.env.web.local'));
}

await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/nimi-build-renderer.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('The original renderer build failed.')));
});
await build({
    entryPoints: [path.join(root, 'public/scripts/nimi/web-entry.jsx')],
    outfile: path.join(root, 'public/scripts/nimi/web-entry.bundle.js'),
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'chrome130',
    minify: true,
    external: ['./web-runtime.js', '/script.js', '/scripts/i18n.js', '/scripts/login.js'],
});

if (mode === 'release') {
    const hosted = nimiWebViteConfig({ root, env: process.env, serve: false, release: true });
    const config = JSON.parse(hosted.define.__NIMI_APP_WEB_CONFIG__);
    let bundleInfo;
    hosted.plugins[0].generateBundle.call({
        emitFile(file) {
            if (file.fileName === 'nimi-web-bundle.json') bundleInfo = JSON.parse(file.source);
        },
    });
    if (!bundleInfo) throw new Error('App Tools did not emit nimi-web-bundle.json.');
    const outDir = path.join(root, 'dist-web');
    await buildHostedWebStaticDir({ root, outDir, releaseVersion: bundleInfo.version, config, bundleInfo });
    if (process.env.NIMI_WEB_ARCHIVE) {
        const archivePath = path.resolve(root, process.env.NIMI_WEB_ARCHIVE);
        await fs.rm(archivePath, { force: true });
        await packHostedWeb(outDir, archivePath);
        console.log(`Built hosted SillyTavern Web release ${bundleInfo.version}: ${archivePath}`);
    } else {
        console.log(`Built hosted SillyTavern Web release ${bundleInfo.version}: ${outDir}`);
    }
} else {
    const manifest = parse(readFileSync(path.join(root, 'nimi.app.yaml'), 'utf8'));
    const realmFlag = process.argv.indexOf('--realm');
    const source = readWebDevelopment(manifest, {
        realm: realmFlag < 0 ? undefined : process.argv[realmFlag + 1],
    });
    const devBundleInfo = {
        format: 'nimi.web-bundle/v1',
        app_id: manifest.app_id,
        slug: manifest.public_slug || 'sillytavern',
        version: manifest.version,
        client_id: source.config.clientId,
        origin: source.site.origin,
        redirect_uri: source.config.redirectUri,
        official_web_url: source.config.officialWebBaseUrl,
        realm_environment_id: source.config.realmEnvironmentId,
        entry: 'index.html',
        app_access: manifest.app_access,
        capability_contract_refs: manifest.capability_contract_refs ?? [],
    };
    const siteDir = path.join(root, mode === 'build' ? '.nimi/local/web-build' : '.nimi/local/web-dev-site');
    await buildHostedWebStaticDir({
        root,
        outDir: siteDir,
        releaseVersion: manifest.version,
        config: source.config,
        bundleInfo: devBundleInfo,
    });
    if (mode === 'build') {
        console.log('Built the static SillyTavern Web bundle. Deployment still owns HTTPS source admission and bounded coordination.');
    } else {
        const indexHtml = await fs.readFile(path.join(siteDir, 'index.html'), 'utf8');
        const app = express();
        app.disable('x-powered-by');
        app.use(webOriginGuard(source.site));
        app.use(async (req, res, next) => {
            if (!isWebCoordinationPath(req.method, req.originalUrl)) return next();
            const origin = req.headers.origin;
            if (origin && origin !== source.site.origin) return res.status(403).end();
            const headers = {};
            for (const name of ['accept', 'authorization', 'content-type', 'origin']) {
                if (typeof req.headers[name] === 'string') headers[name] = req.headers[name];
            }
            try {
                const response = await fetch(new URL(req.originalUrl, source.realm), {
                    method: req.method,
                    headers,
                    redirect: 'manual',
                    body: req.method === 'POST' ? req : undefined,
                    duplex: 'half',
                });
                if (response.status >= 300 && response.status < 400) {
                    await response.body?.cancel();
                    return res.status(502).end('Unexpected coordination redirect.');
                }
                res.status(response.status);
                res.setHeader('Cache-Control', 'no-store');
                for (const name of ['content-type', 'retry-after']) {
                    const value = response.headers.get(name);
                    if (value) res.setHeader(name, value);
                }
                if (response.body) {
                    for await (const chunk of response.body) res.write(chunk);
                }
                res.end();
            } catch {
                res.status(502).end('Nimi coordination is unavailable.');
            }
        });
        app.use((req, res, next) => {
            if (req.path === '/nimi-web-bundle.json') return res.status(404).end();
            if (/^\/(?:api\/|csrf-token$|version$|thumbnail$|css\/user\.css$|backgrounds\/|characters\/|User%20Avatars\/|assets\/|user\/(?:images|files)\/|scripts\/extensions\/third-party\/)/.test(req.path)) {
                return res.status(403).send('Use this item from the connected SillyTavern workspace.');
            }
            next();
        });
        app.get(['/', '/login'], (_req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            res.type('html').send(indexHtml);
        });
        app.use(express.static(siteDir, { dotfiles: 'deny', index: false }));
        const server = https.createServer({ key: readFileSync(required('NIMI_WEB_TLS_KEY')), cert: readFileSync(required('NIMI_WEB_TLS_CERT')) }, app);
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(Number(source.site.port), '127.0.0.1', resolve);
        });
        console.log(`SillyTavern Web: ${source.site.origin}`);
        for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
    }
}

function required(key) {
    if (!process.env[key]) throw new Error(`Set ${key} to the existing trusted certificate file.`);
    return path.resolve(root, process.env[key]);
}
