import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { build } from 'esbuild';
import {
    DEV_SHELL_JS_PATH,
    DEV_SHELL_PRELOAD_PATH,
    buildDevInjectedHeadHtml,
    createNimiLocalWebDevServer,
    resolveAppShellBrowserDir,
} from '@nimiplatform/app-tools/web';
import { hostedWebViteConfig, packHostedWeb } from '@nimiplatform/app-tools/web/release';
import { buildHostedWebStaticDir } from './nimi-web-bundle.mjs';

const root = path.resolve(import.meta.dirname, '..');
const mode = process.argv[2];
if (!['dev', 'build', 'release'].includes(mode)) throw new Error('Expected dev, build or release.');
await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/nimi-build-renderer.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => (code === 0 ? resolve() : reject(new Error('The original renderer build failed.'))));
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

const manifestYaml = readFileSync(path.join(root, 'nimi.app.yaml'), 'utf8');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
// Release mode passes `{ root }` so app-tools enforces `assertPublishedNimiDependencies`.
// Dev/build modes pass `{ version }` so local `.tgz` overrides work while preserving the exact bundle schema.
const hosted = hostedWebViteConfig(
    manifestYaml,
    process.env,
    'same-origin-cookie',
    mode === 'release' ? { root } : { version: pkg.version, production: false },
);
let bundleInfo;
hosted.plugins[0].generateBundle.call({
    emitFile(file) {
        if (file.fileName === 'nimi-web-bundle.json') bundleInfo = JSON.parse(file.source);
    },
});
if (!bundleInfo) throw new Error('App Tools did not emit nimi-web-bundle.json.');

if (mode === 'release') {
    const outDir = path.join(root, 'dist-web');
    await buildHostedWebStaticDir({ root, outDir, releaseVersion: bundleInfo.version, bundleInfo });
    if (process.env.NIMI_WEB_ARCHIVE) {
        const archivePath = path.resolve(root, process.env.NIMI_WEB_ARCHIVE);
        await fs.rm(archivePath, { force: true });
        await packHostedWeb(outDir, archivePath, { root });
        console.log(`Built hosted SillyTavern Web release ${bundleInfo.version}: ${archivePath}`);
    } else {
        console.log(`Built hosted SillyTavern Web release ${bundleInfo.version}: ${outDir}`);
    }
} else if (mode === 'build') {
    const outDir = path.join(root, 'dist-web');
    await buildHostedWebStaticDir({
        root,
        outDir,
        releaseVersion: bundleInfo.version,
        bundleInfo,
    });
    console.log(`Built the static SillyTavern Web bundle (${bundleInfo.version}): ${outDir}`);
} else {
    const siteDir = path.join(root, '.nimi/local/web-dev-site');
    const local = await createNimiLocalWebDevServer({ root, publicDir: siteDir });
    const devBootstrap = {
        ...bundleInfo.shell_bootstrap,
        clientId: local.config.clientId,
        realmBaseUrl: local.config.realmBaseUrl,
        officialWebBaseUrl: local.config.officialWebBaseUrl,
        realmEnvironmentId: local.config.realmEnvironmentId,
        redirectUri: local.config.redirectUri,
        credentialMode: 'same-origin-cookie',
        localDev: true,
        carrier: 'hosted-web',
    };
    const devHeadHtml = buildDevInjectedHeadHtml(devBootstrap, { includeShellModule: true });
    const devBundleInfo = {
        ...bundleInfo,
        client_id: local.config.clientId,
        origin: new URL(local.config.redirectUri).origin,
        redirect_uri: local.config.redirectUri,
        official_web_url: local.config.officialWebBaseUrl,
        realm_environment_id: local.config.realmEnvironmentId,
        shell_bootstrap: devBootstrap,
    };
    await buildHostedWebStaticDir({
        root,
        outDir: siteDir,
        releaseVersion: bundleInfo.version,
        bundleInfo: devBundleInfo,
        devHeadHtml,
    });
    const indexHtml = await fs.readFile(path.join(siteDir, 'index.html'), 'utf8');
    const shellDir = resolveAppShellBrowserDir(root);
    const app = express();
    app.disable('x-powered-by');
    app.use((req, res, next) => {
        if (!req.path.startsWith('/__nimi/') && req.path !== '/__nimi') return next();
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
            return res.end();
        }
        const targetFile = req.path === DEV_SHELL_JS_PATH
            ? 'shell.js'
            : req.path === DEV_SHELL_PRELOAD_PATH
                ? 'shell-preload.js'
                : null;
        if (!targetFile || !shellDir || !existsSync(path.join(shellDir, targetFile))) {
            res.writeHead(404, { 'Cache-Control': 'no-store' });
            return res.end();
        }
        const body = readFileSync(path.join(shellDir, targetFile));
        res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Length': String(body.byteLength),
        });
        return res.end(req.method === 'HEAD' ? undefined : body);
    });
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
    console.log('SillyTavern Web:', new URL(local.config.redirectUri).origin);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
}
