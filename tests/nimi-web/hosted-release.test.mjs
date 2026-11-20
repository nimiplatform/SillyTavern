import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build, buildSync } from 'esbuild';
import ts from 'typescript';
import { nimiWebViteConfig } from '@nimiplatform/app-tools/web';
import { packHostedWeb } from '@nimiplatform/app-tools/web/release';
import { renderWebIndexHtml, renderWebLoginTemplate, rewriteReleaseModuleSpecifiers, buildHostedWebStaticDir } from '../../scripts/nimi-web-bundle.mjs';

test('hosted Web HTML and module rewrites version all executable assets and remove inline scripts', async () => {
    const root = process.cwd();
    const original = await readFile(path.join(root, 'public/index.html'), 'utf8');
    const loginHtml = await readFile(path.join(root, 'public/login.html'), 'utf8');
    const hosted = nimiWebViteConfig({ root, env: { NIMI_WEB_VERSION: '1.19.8' }, serve: false, release: true });
    const config = JSON.parse(hosted.define.__NIMI_APP_WEB_CONFIG__);
    let bundleInfo;
    hosted.plugins[0].generateBundle.call({
        emitFile(file) {
            if (file.fileName === 'nimi-web-bundle.json') bundleInfo = JSON.parse(file.source);
        },
    });
    assert.deepEqual(bundleInfo, {
        format: 'nimi.web-bundle/v1',
        app_id: 'org.nimiplatform.sillytavern',
        slug: 'sillytavern',
        version: '1.19.8',
        client_id: 'org.nimiplatform.sillytavern.web',
        origin: 'https://sillytavern.nimi.xyz',
        redirect_uri: 'https://sillytavern.nimi.xyz/',
        official_web_url: 'https://nimi.ai',
        realm_environment_id: 'production',
        entry: 'index.html',
        app_access: ['runtime.consume', 'integration.consume', 'integration.provide'],
        capability_contract_refs: ['text.generate', 'text.embed', 'image.generate', 'audio.synthesize', 'audio.transcribe', 'text.decide'],
    });

    const html = renderWebIndexHtml(original, config, { releaseVersion: '1.19.8' });
    assert.ok(html.includes('<base href="/">'));
    assert.ok(html.includes('data-nimi-asset-base="/_releases/1.19.8"'));
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>/giu)].map(match => match[1]);
    assert.ok(scriptTags.length >= 18);
    for (const attrs of scriptTags) {
        if (attrs.includes('type="application/json"')) continue;
        const src = /\bsrc="([^"]+)"/u.exec(attrs)?.[1];
        assert.ok(src?.startsWith('/_releases/1.19.8/'), `unversioned or inline script: ${attrs}`);
    }
    for (const match of html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/giu)) {
        assert.ok(match[1].startsWith('/_releases/1.19.8/'), `unversioned stylesheet: ${match[1]}`);
    }

    const sanitizedLogin = renderWebLoginTemplate(loginHtml);
    assert.equal(/<script\b/iu.test(sanitizedLogin), false);
    assert.equal(/\sonclick=/iu.test(sanitizedLogin), false);

    const sampleCode = [
        "import { chat } from '/script.js';",
        "import { gzip } from '/lib.js';",
        "import { t } from '/scripts/i18n.js';",
        "const keep = '/script.js stays literal text';",
        "async function boot() { await import('/scripts/login.js'); await import('/scripts/extensions/third-party/custom/index.js'); }",
    ].join('\n');
    const rewritten = rewriteReleaseModuleSpecifiers(sampleCode, 'sample.js', '1.19.8');
    assert.ok(rewritten.includes("from '/_releases/1.19.8/script.js'"));
    assert.ok(rewritten.includes("from '/_releases/1.19.8/lib.js'"));
    assert.ok(rewritten.includes("from '/_releases/1.19.8/scripts/i18n.js'"));
    assert.ok(rewritten.includes("const keep = '/script.js stays literal text';"));
    assert.ok(rewritten.includes("import('/_releases/1.19.8/scripts/login.js')"));
    assert.ok(rewritten.includes("import('/scripts/extensions/third-party/custom/index.js')"));

    if (!existsSync(path.join(root, 'public/lib.bundle.js'))
        || !existsSync(path.join(root, 'public/css/nimi-kit.css'))
        || !existsSync(path.join(root, 'public/scripts/nimi/platform.bundle.js'))) {
        await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [path.join(root, 'scripts/nimi-build-renderer.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
            child.once('error', reject);
            child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Renderer build failed (${code})`)));
        });
    }
    if (!existsSync(path.join(root, 'public/scripts/nimi/web-entry.bundle.js'))) {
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
    }
    const temp = await mkdtemp(path.join(tmpdir(), 'silly-hosted-pack-'));
    try {
        const archive = path.join(temp, 'out.zip');
        const dir = path.join(temp, 'site');
        await buildHostedWebStaticDir({ root, outDir: dir, releaseVersion: '1.19.8', config, bundleInfo });
        await packHostedWeb(dir, archive);
        const { readdir } = await import('node:fs/promises');
        const files = new Set();
        const collect = async rel => {
            for (const item of await readdir(rel ? path.join(dir, rel) : dir, { withFileTypes: true })) {
                const name = rel ? `${rel}/${item.name}` : item.name;
                if (item.isDirectory()) await collect(name);
                else files.add(name);
            }
        };
        await collect('');
        for (const name of files) {
            if (name.startsWith('_releases/') || /\.(?:[cm]?js|css|wasm)$/iu.test(name)) {
                assert.ok(name.startsWith('_releases/1.19.8/'), `unversioned executable asset: ${name}`);
            }
        }
        for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/giu)) {
            assert.ok(files.has(match[1].slice(1)), `missing HTML script entry: ${match[1]}`);
        }
        for (const name of files) {
            if (!/\.(?:js|mjs)$/iu.test(name) || name.endsWith('.min.js') || name.endsWith('kokoro.web.js')) continue;
            const code = await readFile(path.join(dir, name), 'utf8');
            const sf = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
            const checkSpec = spec => {
                if (!spec.startsWith('/') && !spec.startsWith('./') && !spec.startsWith('../')) return;
                if (spec.startsWith('/scripts/extensions/third-party/')) return;
                const resolved = spec.startsWith('/')
                    ? spec.slice(1)
                    : path.posix.normalize(path.posix.join(path.posix.dirname(name), spec));
                assert.ok(files.has(resolved), `broken module import in ${name}: ${spec} -> ${resolved}`);
            };
            const visit = node => {
                if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
                    checkSpec(node.moduleSpecifier.text);
                } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
                    checkSpec(node.arguments[0].text);
                }
                ts.forEachChild(node, visit);
            };
            visit(sf);
        }
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test('in-page hosted Web fetch forwards workspace routes, chunks large bodies, and bypasses coordination routes', async () => {
    const calls = [];
    const binding = {
        scope: { signal: new AbortController().signal },
        route(method, reqPath) {
            if (method === 'GET' && reqPath === '/csrf-token') return { operation: 'accounts.write', route: 'GET /csrf-token', parameters: [], query: '' };
            if (method === 'POST' && reqPath === '/api/chats/save') return { operation: 'conversation.write', route: 'POST /api/chats/save', parameters: [], query: '' };
            throw new Error(`Unexpected route ${method} ${reqPath}`);
        },
        async invoke(operation, input) {
            calls.push({ operation, input });
            if (operation === 'upload') {
                if (input.action === 'begin') return { id: 'up-1' };
                if (input.action === 'append') return { received: input.offset + Buffer.from(input.data, 'base64').length };
                if (input.action === 'finish') return { id: 'up-1' };
            }
            if (operation === 'accounts.write') return { id: input.requestId };
            if (operation === 'conversation.write') return { id: input.requestId };
            if (operation === 'request.read') {
                const payload = Buffer.from(JSON.stringify({ ok: true }));
                if (input.offset === 0) {
                    return { offset: 0, nextOffset: payload.length, data: payload.toString('base64'), status: 200, headers: { 'content-type': 'application/json' }, state: 'running' };
                }
                return { offset: payload.length, nextOffset: payload.length, data: '', status: 200, headers: { 'content-type': 'application/json' }, state: 'completed' };
            }
            if (operation === 'request.release') return { released: true };
            throw new Error(`Unexpected operation ${operation}`);
        },
    };
    const coordinated = [];
    const baseFetch = async (input) => {
        coordinated.push(String(input));
        return new Response('{"coord":true}', { status: 200 });
    };
    const context = createContext({
        binding, baseFetch, Request, Response, Headers, ReadableStream, URL, AbortController,
        crypto, TextEncoder, btoa, atob, setTimeout, clearTimeout, setInterval, clearInterval,
        location: { origin: 'https://sillytavern.nimi.xyz' },
        document: { getElementById: () => ({}) },
    });
    const bundle = buildSync({
        entryPoints: ['public/scripts/nimi/web-runtime.js'],
        bundle: true,
        format: 'iife',
        globalName: 'runtime',
        write: false,
    });
    runInContext(bundle.outputFiles[0].text, context);

    const coordRes = await runInContext("runtime.executeSillyWebFetch(binding, 'https://sillytavern.nimi.xyz/api/runtime-access/context', undefined, baseFetch)", context);
    assert.equal(await coordRes.text(), '{"coord":true}');
    assert.deepEqual(coordinated, ['https://sillytavern.nimi.xyz/api/runtime-access/context']);

    const largeBody = new Uint8Array(70000).fill(65);
    context.largeBody = largeBody;
    const saveRes = await runInContext("runtime.executeSillyWebFetch(binding, 'https://sillytavern.nimi.xyz/api/chats/save', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-csrf-token': 't1' }, body: largeBody }, baseFetch)", context);
    assert.equal(saveRes.status, 200);
    assert.deepEqual(await saveRes.json(), { ok: true });
    assert.deepEqual(
        calls.map(c => c.operation),
        ['upload', 'upload', 'upload', 'upload', 'conversation.write', 'request.read', 'request.read', 'request.release'],
    );
});
