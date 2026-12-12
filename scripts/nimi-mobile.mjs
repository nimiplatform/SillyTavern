import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { parseAppManifestV2, projectShellBootstrapFromManifest } from '@nimiplatform/app-tools/vite';
import { mobileAccess } from '../capacitor.config.ts';
import { renderMobileWorkspace } from './nimi-mobile-html.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifest = parseAppManifestV2(readFileSync(path.join(root, 'nimi.app.yaml'), 'utf8'));
const mobileBootstrap = projectShellBootstrapFromManifest(manifest, { carrier: 'mobile' });
const out = path.resolve(root, 'dist-mobile');
const source = path.join(root, 'public');
if (path.dirname(out) !== root || path.basename(out) !== 'dist-mobile') throw new Error('Invalid generated mobile directory.');
await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/nimi-build-renderer.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve(undefined) : reject(new Error('The original renderer build failed.')));
});
await fs.rm(out, { recursive: true, force: true });
// These paths remain PC business resources, served over the DC2 pc-app-tunnel allowlist.
const pcPaths = ['assets', 'backgrounds', 'characters', 'User Avatars', 'user', 'scripts/extensions/third-party', 'css/user.css'];
const excludedMobileFiles = new Set([
    'scripts/nimi/platform.bundle.js',
    'scripts/nimi/web-platform.bundle.js',
    'scripts/nimi/platform-core.js',
    'scripts/nimi/web-entry.bundle.js',
]);
await fs.cp(source, out, { recursive: true, filter: input => {
    const relative = path.relative(source, input).split(path.sep).join('/');
    if (relative.endsWith('.jsx')) return false;
    if (excludedMobileFiles.has(relative)) return false;
    return !pcPaths.some(item => relative === item || relative.startsWith(item + '/'));
} });
await fs.copyFile(path.join(root, '.nimi/local/web-platform.bundle.js'), path.join(out, 'scripts/nimi/platform.bundle.js'));
await fs.copyFile(path.join(source, 'lib.bundle.js'), path.join(out, 'lib.js'));
await fs.copyFile(path.join(source, 'login.html'), path.join(out, 'nimi-login-template.html'));
await fs.writeFile(path.join(out, 'nimi-default-user.css'), '/* PC user CSS loads after the verified business session. */\n');
const original = await fs.readFile(path.join(source, 'index.html'), 'utf8');
const workspace = renderMobileWorkspace(original);
await fs.writeFile(path.join(out, 'workspace.html'), workspace);
await fs.writeFile(path.join(out, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>SillyTavern</title><link rel="stylesheet" href="/css/nimi-kit.css"><link rel="stylesheet" href="/scripts/nimi/mobile.css"></head><body data-nimi-scheme="dark"><div id="root"></div><script type="module" src="/scripts/nimi/mobile-entry.bundle.js"></script></body></html>');
await build({
    entryPoints: [path.join(source, 'scripts/nimi/mobile-entry.jsx')],
    outfile: path.join(out, 'scripts/nimi/mobile-entry.bundle.js'),
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'chrome120',
    minify: true,
    define: {
        __NIMI_APP_MOBILE_CONFIG__: JSON.stringify(mobileAccess),
        __NIMI_APP_SHELL_BOOTSTRAP__: JSON.stringify(mobileBootstrap),
    },
});
console.log('Built the original SillyTavern workspace and official mobile identity carrier.');
