import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { build } from 'esbuild';
import { parse } from 'yaml';
import { readWebDevelopment, webOriginGuard, isWebCoordinationPath } from '@nimiplatform/app-tools/web';

const root = path.resolve(import.meta.dirname, '..');
if (existsSync(path.join(root, '.env.web.local')))process.loadEnvFile(path.join(root, '.env.web.local'));
const mode = process.argv[2];if (!['dev', 'build'].includes(mode)) throw new Error('Expected dev or build.');
const realmFlag = process.argv.indexOf('--realm');
const source = readWebDevelopment(parse(readFileSync(path.join(root, 'nimi.app.yaml'), 'utf8')), { realm: realmFlag < 0 ? undefined : process.argv[realmFlag + 1] });
await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/nimi-build-renderer.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);child.once('exit', code => code === 0 ? resolve() : reject(new Error('The original renderer build failed.')));
});
await build({ entryPoints: [path.join(root, 'public/scripts/nimi/web-entry.jsx')], outfile: path.join(root, 'public/scripts/nimi/web-entry.bundle.js'), bundle: true, platform: 'browser', format: 'esm', target: 'chrome130', minify: true,
    external: ['./web-runtime.js', '/script.js', '/scripts/i18n.js', '/scripts/login.js'] });
const original = await fs.readFile(path.join(root, 'public/index.html'), 'utf8');
if (!original.includes('<script type="module" src="script.js"></script>') || !original.includes('<script type="module" src="scripts/i18n.js"></script>')) throw new Error('Review the original SillyTavern entry before building Web.');
const html = original
    .replace('<body', '<body data-nimi-web-ready="false"')
    .replace('<script type="module" src="scripts/i18n.js"></script>', '')
    .replace('<script type="module" src="script.js"></script>', '<script type="module" src="/scripts/nimi/web-entry.bundle.js"></script>')
    .replace('href="css/user.css"', 'href="/nimi-default-user.css"')
    .replace('</head>', `<script id="nimi-web-config" type="application/json">${JSON.stringify(source.config).replaceAll('<', '\\u003c')}</script><link rel="stylesheet" href="/scripts/nimi/web.css"></head>`);
if (mode === 'build') {
    await fs.mkdir(path.join(root, '.nimi/local/web-build'), { recursive: true });
    await fs.writeFile(path.join(root, '.nimi/local/web-build/index.html'), html);
    console.log('Built the original SillyTavern Web renderer. Deployment still owns HTTPS source admission and bounded coordination.');
} else {
    const app = express();app.disable('x-powered-by');
    app.use(webOriginGuard(source.site));
    app.use(async (req, res, next) => {
        if (!isWebCoordinationPath(req.method, req.originalUrl)) return next();
        const origin = req.headers.origin;if (origin && origin !== source.site.origin) return res.status(403).end();
        const headers = {};for (const name of ['accept', 'authorization', 'content-type', 'origin']) if (typeof req.headers[name] === 'string')headers[name] = req.headers[name];
        try {
            const response = await fetch(new URL(req.originalUrl, source.realm), { method: req.method, headers, redirect: 'manual', body: req.method === 'POST' ? req : undefined, duplex: 'half' });
            if (response.status >= 300 && response.status < 400) { await response.body?.cancel();return res.status(502).end('Unexpected coordination redirect.'); }
            res.status(response.status);res.setHeader('Cache-Control', 'no-store');
            for (const name of ['content-type', 'retry-after']) { const value = response.headers.get(name);if (value)res.setHeader(name, value); }
            if (response.body) for await (const chunk of response.body)res.write(chunk);res.end();
        } catch { res.status(502).end('Nimi coordination is unavailable.'); }
    });
    app.get(['/', '/login'], (_req, res) => { res.setHeader('Cache-Control', 'no-store');res.type('html').send(html); });
    app.get('/nimi-login-template', (_req, res) => res.sendFile(path.join(root, 'public/login.html')));
    app.get('/nimi-default-user.css', (_req, res) => res.type('css').send('/* Account CSS loads only after the PC workspace is bound. */'));
    app.get('/lib.js', (_req, res) => res.sendFile(path.join(root, 'public/lib.bundle.js')));
    app.use((req, res, next) => {
        if (/^\/(?:api\/|csrf-token$|version$|thumbnail$|css\/user\.css$|backgrounds\/|characters\/|User%20Avatars\/|assets\/|user\/(?:images|files)\/|scripts\/extensions\/third-party\/)/.test(req.path)) return res.status(403).send('Use this item from the connected SillyTavern workspace.');
        next();
    });
    app.use(express.static(path.join(root, 'public'), { dotfiles: 'deny', index: false }));
    const server = https.createServer({ key: readFileSync(required('NIMI_WEB_TLS_KEY')), cert: readFileSync(required('NIMI_WEB_TLS_CERT')) }, app);
    await new Promise((resolve, reject) => { server.once('error', reject);server.listen(Number(source.site.port), '127.0.0.1', resolve); });
    console.log(`SillyTavern Web: ${source.site.origin}`);
    for (const signal of ['SIGINT', 'SIGTERM'])process.once(signal, () => server.close(() => process.exit(0)));
}
function required(key) { if (!process.env[key]) throw new Error(`Set ${key} to the existing trusted certificate file.`);return path.resolve(root, process.env[key]); }
