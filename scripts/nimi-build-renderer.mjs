import { build } from 'esbuild';
import webpack from 'webpack';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { parseAppManifestV2, projectShellBootstrapFromManifest } from '@nimiplatform/app-tools/vite';
import getPublicLibConfig from '../webpack.config.js';

const manifest = parseAppManifestV2(readFileSync('nimi.app.yaml', 'utf8'));
const desktopBootstrap = projectShellBootstrapFromManifest(manifest, { carrier: 'native' });
const webBootstrap = projectShellBootstrapFromManifest(manifest, { carrier: 'hosted-web' });

await build({
    entryPoints: ['public/scripts/nimi/platform.jsx'],
    outfile: 'public/scripts/nimi/platform.bundle.js',
    bundle: true,
    external: ['./web-runtime.js', './mobile-bridge.js'],
    platform: 'browser',
    target: 'chrome130',
    format: 'esm',
    minify: true,
    define: {
        __NIMI_APP_SHELL_BOOTSTRAP__: JSON.stringify(desktopBootstrap),
    },
});
await fs.mkdir('.nimi/local', { recursive: true });
await build({
    entryPoints: ['public/scripts/nimi/platform.web.jsx'],
    outfile: '.nimi/local/web-platform.bundle.js',
    bundle: true,
    external: ['./web-runtime.js', './mobile-bridge.js'],
    platform: 'browser',
    target: 'chrome130',
    format: 'esm',
    minify: true,
    define: {
        __NIMI_APP_SHELL_BOOTSTRAP__: JSON.stringify(webBootstrap),
    },
});
await new Promise((resolve, reject) => {
    const child = spawn(process.platform === 'win32' ? 'corepack.cmd' : 'corepack', ['pnpm', 'exec', 'tailwindcss', '-i', 'public/scripts/nimi/config.css', '-o', 'public/css/nimi-kit.css', '--minify'], { stdio: 'inherit', shell: process.platform === 'win32', windowsHide: true });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(undefined) : reject(new Error(`Kit CSS build failed (${code}).`)));
});
const config = getPublicLibConfig({ forceDist: true });
const compiler = webpack(config);
await new Promise((resolve, reject) => compiler.run((error, stats) => {
    compiler.close(() => {});
    if (error) reject(error);
    else if (!stats || stats.hasErrors()) reject(new Error(stats?.toString('errors-only') || 'Renderer build returned no output.'));
    else resolve(undefined);
}));
await fs.copyFile(`${compiler.outputPath}/lib.js`, 'public/lib.bundle.js');
