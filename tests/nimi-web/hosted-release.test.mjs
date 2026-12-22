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
import { hostedWebViteConfig, packHostedWeb } from '@nimiplatform/app-tools/web/release';
import { REMOTE_TUNNEL_STREAM_KIND, matchTunnelRoute, sanitizeTunnelRouteRule } from '@nimiplatform/kit/shell/electron/main';
import { SILLYTAVERN_MANIFEST_TUNNEL_ROUTES, SILLYTAVERN_TUNNEL_ROUTES } from '../../src/electron/tunnel-routes.mjs';
import { renderWebIndexHtml, renderWebLoginTemplate, rewriteReleaseModuleSpecifiers, collectHostedWebBundle, buildHostedWebStaticDir } from '../../scripts/nimi-web-bundle.mjs';

const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

test('hosted Web HTML and module rewrites version all executable assets, remove inline scripts, and emit zero /runtime leaks', async () => {
    const root = process.cwd();
    const manifestYaml = await readFile(path.join(root, 'nimi.app.yaml'), 'utf8');
    const original = await readFile(path.join(root, 'public/index.html'), 'utf8');
    const loginHtml = await readFile(path.join(root, 'public/login.html'), 'utf8');
    const hosted = hostedWebViteConfig(
        manifestYaml,
        { NIMI_WEB_VERSION: version },
        'same-origin-cookie',
        { root, production: false },
    );
    const { bundleInfo, assets } = collectHostedWebBundle(hosted);
    assert.equal(bundleInfo.format, 'nimi.web-bundle/v1');
    assert.equal(bundleInfo.app_id, 'org.nimiplatform.sillytavern');
    assert.equal(bundleInfo.slug, 'sillytavern');
    assert.equal(bundleInfo.version, version);
    assert.equal(bundleInfo.client_id, 'org.nimiplatform.sillytavern.web');
    assert.equal(bundleInfo.origin, 'https://sillytavern.nimi.xyz');
    assert.equal(bundleInfo.redirect_uri, 'https://sillytavern.nimi.xyz/');
    assert.equal(bundleInfo.official_web_url, 'https://nimi.ai');
    assert.equal(bundleInfo.realm_environment_id, 'production');
    assert.equal(bundleInfo.entry, 'index.html');
    assert.deepEqual(bundleInfo.carriers, ['native', 'web', 'mobile']);
    assert.equal(bundleInfo.surface_tone, 'dark');
    assert.equal(bundleInfo.access_mode, 'auth-required');
    assert.deepEqual(bundleInfo.app_access, ['runtime.consume', 'remote.tunnel']);
    assert.deepEqual(bundleInfo.capability_contract_refs, ['text.generate', 'text.embed', 'image.generate', 'audio.synthesize', 'audio.transcribe', 'text.decide']);
    assert.equal(bundleInfo.remote_access?.mode, 'pc-app-tunnel');
    assert.ok(Array.isArray(bundleInfo.remote_access?.routes) && bundleInfo.remote_access.routes.length > 0);
    assert.equal(bundleInfo.shell_bootstrap?.appId, 'org.nimiplatform.sillytavern');
    assert.equal(bundleInfo.shell_bootstrap?.accessMode, 'auth-required');
    assert.equal(bundleInfo.shell_bootstrap?.remoteAccess?.mode, 'pc-app-tunnel');
    assert.equal(bundleInfo.shell_bootstrap?.aiSlots?.length, 6);

    const html = renderWebIndexHtml(original, { releaseVersion: version });
    assert.ok(html.includes('<base href="/">'));
    assert.ok(html.includes(`data-nimi-asset-base="/_releases/${version}"`));
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>/giu)].map(match => match[1]);
    assert.ok(scriptTags.length >= 17);
    for (const attrs of scriptTags) {
        if (attrs.includes('type="application/json"')) continue;
        const src = /\bsrc="([^"]+)"/u.exec(attrs)?.[1];
        assert.ok(src?.startsWith(`/_releases/${version}/`), `unversioned or inline script: ${attrs}`);
    }
    for (const match of html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/giu)) {
        assert.ok(match[1].startsWith(`/_releases/${version}/`), `unversioned stylesheet: ${match[1]}`);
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
    const rewritten = rewriteReleaseModuleSpecifiers(sampleCode, 'sample.js', version);
    assert.ok(rewritten.includes(`from '/_releases/${version}/script.js'`));
    assert.ok(rewritten.includes(`from '/_releases/${version}/lib.js'`));
    assert.ok(rewritten.includes(`from '/_releases/${version}/scripts/i18n.js'`));
    assert.ok(rewritten.includes("const keep = '/script.js stays literal text';"));
    assert.ok(rewritten.includes(`import('/_releases/${version}/scripts/login.js')`));
    assert.ok(rewritten.includes("import('/scripts/extensions/third-party/custom/index.js')"));

    if (!existsSync(path.join(root, 'public/lib.bundle.js'))
        || !existsSync(path.join(root, 'public/css/nimi-kit.css'))
        || !existsSync(path.join(root, '.nimi/local/web-platform.bundle.js'))) {
        await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [path.join(root, 'scripts/nimi-build-renderer.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
            child.once('error', reject);
            child.once('exit', code => (code === 0 ? resolve(undefined) : reject(new Error(`Renderer build failed (${code})`))));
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
        await buildHostedWebStaticDir({ root, outDir: dir, releaseVersion: version, bundleInfo, assets });
        await packHostedWeb(dir, archive, { root, production: false });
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
                assert.ok(name.startsWith(`_releases/${version}/`), `unversioned executable asset: ${name}`);
            }
        }
        for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/giu)) {
            assert.ok(files.has(match[1].slice(1)), `missing HTML script entry: ${match[1]}`);
        }
        for (const name of files) {
            if (!/\.(?:js|mjs)$/iu.test(name) || name.endsWith('.min.js') || name.endsWith('kokoro.web.js')) continue;
            const code = await readFile(path.join(dir, name), 'utf8');
            assert.equal(/@nimiplatform\/app-shell\/runtime\b/u.test(code), false, `runtime leak in ${name}`);
            assert.equal(/\bNimiShellCustomElement\b/u.test(code), false, `NimiShellCustomElement leak in ${name}`);
            assert.equal(/\bcustomElements\.define\s*\(\s*['"`]nimi-shell['"`]/u.test(code), false, `nimi-shell define leak in ${name}`);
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

test('web-runtime inspects DC2 tunnel workspace, partitions caches, and exposes zero legacy dataBinding APIs', async () => {
    const context = createContext({
        Request, Response, Headers, URL, AbortController, Event, CustomEvent,
        crypto, TextEncoder, window: new EventTarget(),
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

    assert.equal(runInContext('typeof runtime.getSillyWebSession', context), 'undefined');
    assert.equal(runInContext('typeof runtime.openSillyWebData', context), 'undefined');
    assert.equal(runInContext('typeof runtime.installSillyWebData', context), 'undefined');
    assert.equal(runInContext('typeof runtime.executeSillyWebFetch', context), 'undefined');

    const { bindHostedView, getSillyWebScope } = context.runtime;
    const snapshot = { identity: { status: 'signed-in' }, revoked: false, view: { viewKey: 'same editor', scope: /** @type {{ viewKey: string, signal: AbortSignal } | null} */ (null) } };
    const first = new AbortController();
    /** @type {{ snapshot: typeof snapshot, scope: { viewKey: string, signal: AbortSignal } | null }} */
    const shell = { snapshot, scope: { viewKey: 'connection-1', signal: first.signal } };
    snapshot.view.scope = shell.scope;
    assert.equal(bindHostedView(shell).scope, shell.scope);
    assert.equal(getSillyWebScope(), shell.scope);
    first.abort();
    shell.scope = null;
    snapshot.view.scope = shell.scope;
    assert.equal(bindHostedView(shell).scope, shell.scope);
    assert.throws(getSillyWebScope, /connection ended/);
    shell.scope = { viewKey: 'connection-2', signal: new AbortController().signal };
    snapshot.view.scope = shell.scope;
    assert.equal(bindHostedView(shell).scope, shell.scope);
    assert.equal(getSillyWebScope(), shell.scope);
    snapshot.view = { viewKey: 'other account', scope: shell.scope };
    assert.equal(bindHostedView(shell), null);
    assert.throws(getSillyWebScope, /connection ended/);

    context.mockFetch = async (url) => {
        if (url === '/version') return new Response(JSON.stringify({ pkgVersion: '1.19.9' }), { status: 200 });
        if (url === '/api/users/me') return new Response(JSON.stringify({ handle: 'default-user' }), { status: 200 });
        return new Response('Not Found', { status: 404 });
    };
    const status = await runInContext('runtime.inspectSillyTunnelWorkspace(mockFetch)', context);
    assert.deepEqual({ ...status }, { ready: true, loginRequired: false, userHandle: 'default-user' });

    const partition = await runInContext("runtime.workspaceCacheNamespace('default-user', 'pc-binding-1')", context);
    runInContext(`runtime.setSillyWebNamespace(${JSON.stringify(partition)})`, context);
    assert.equal(runInContext("runtime.webCacheName('SillyTavern_Thumbnails')", context), `SillyTavern_Web_${partition}_SillyTavern_Thumbnails`);
    assert.throws(() => runInContext("runtime.setSillyWebNamespace('different-partition')", context), /business account changed/);
});

test('pc-app-tunnel routes stay 1:1 with manifest, pass Kit sanitization with zero wildcards, and block SSRF/git/admin/secret routes', async () => {
    const root = process.cwd();
    const manifestYaml = await readFile(path.join(root, 'nimi.app.yaml'), 'utf8');
    const hosted = hostedWebViteConfig(
        manifestYaml,
        { NIMI_WEB_VERSION: version },
        'same-origin-cookie',
        { root, production: false },
    );
    const { bundleInfo } = collectHostedWebBundle(hosted);
    assert.deepEqual(bundleInfo.remote_access.routes, SILLYTAVERN_MANIFEST_TUNNEL_ROUTES);
    for (const rule of SILLYTAVERN_TUNNEL_ROUTES) {
        assert.equal(rule.path.includes('*'), false, `wildcard forbidden in tunnel route: ${rule.path}`);
        assert.ok(sanitizeTunnelRouteRule(rule), `Kit rejected tunnel route: ${rule.path}`);
    }
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/chats/save'), true);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/characters/all'), true);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'GET', '/api/nimi-media/records'), true);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'GET', '/characters/keeper.png'), true);
    // Forbidden SSRF, OS git, admin, secret, and system endpoints:
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/search/visit'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/search/serpapi'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/tokenizers/remote/kobold/count'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/tokenizers/remote/textgenerationwebui/encode'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/extensions/version'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/users/promote'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/secrets/read'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'POST', '/api/extensions/install'), false);
    assert.equal(matchTunnelRoute(SILLYTAVERN_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, 'GET', '/api/system/info'), false);
});
