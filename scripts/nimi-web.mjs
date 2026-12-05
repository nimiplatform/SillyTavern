import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { build } from 'esbuild';
import { parse } from 'yaml';
import { createNimiLocalWebDevServer, nimiWebViteConfig } from '@nimiplatform/app-tools/web';
import { packHostedWeb } from '@nimiplatform/app-tools/web/release';
import { buildHostedWebStaticDir } from './nimi-web-bundle.mjs';

const root = path.resolve(import.meta.dirname, '..');
const mode = process.argv[2];
if (!['dev', 'build', 'release'].includes(mode)) throw new Error('Expected dev, build or release.');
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
    const hosted = nimiWebViteConfig({ root, env: process.env, serve: false, release: true, credentialMode: 'same-origin-cookie' });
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
    const siteDir = path.join(root, mode === 'build' ? '.nimi/local/web-build' : '.nimi/local/web-dev-site');
    const local = mode === 'dev' ? await createNimiLocalWebDevServer({ root, publicDir: siteDir }) : undefined;
    const config = local?.config ?? JSON.parse(nimiWebViteConfig({
        root, env: process.env, serve: false, release: true, credentialMode: 'same-origin-cookie',
    }).define.__NIMI_APP_WEB_CONFIG__);
    const devBundleInfo = {
        format: 'nimi.web-bundle/v1',
        app_id: manifest.app_id,
        slug: manifest.public_slug || 'sillytavern',
        version: manifest.version,
        client_id: config.clientId,
        origin: new URL(config.redirectUri).origin,
        redirect_uri: config.redirectUri,
        official_web_url: config.officialWebBaseUrl,
        realm_environment_id: config.realmEnvironmentId,
        entry: 'index.html',
        app_access: manifest.app_access,
        capability_contract_refs: manifest.capability_contract_refs ?? [],
    };
    await buildHostedWebStaticDir({
        root,
        outDir: siteDir,
        releaseVersion: manifest.version,
        config,
        bundleInfo: devBundleInfo,
    });
    if (mode === 'build') {
        console.log('Built the static SillyTavern Web bundle. Deployment still owns HTTPS source admission and bounded coordination.');
    } else {
        const indexHtml = await fs.readFile(path.join(siteDir, 'index.html'), 'utf8');
        const app = express();
        app.disable('x-powered-by');
        app.use(local.middleware);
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
        const server = http.createServer(app);
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(local.port, local.host, resolve);
        });
        console.log('SillyTavern Web:', new URL(config.redirectUri).origin);
        for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
    }
}
