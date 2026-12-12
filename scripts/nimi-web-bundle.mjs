import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const PC_OWNED_PUBLIC_PATHS = [
    'assets',
    'backgrounds',
    'characters',
    'User Avatars',
    'user',
    'scripts/extensions/third-party',
    'css/user.css',
];

const EXCLUDED_PUBLIC_FILES = new Set([
    'index.html',
    'login.html',
    'lib.js',
    'lib.bundle.js',
    'scripts/nimi/platform.bundle.js',
    'scripts/nimi/web-platform.bundle.js',
    'scripts/nimi/platform-core.js',
    'scripts/nimi/mobile.css',
    'scripts/nimi/mobile-entry.bundle.js',
]);

const AUTHORING_ONLY_EXTENSIONS = new Set(['.jsx', '.ts', '.less', '.map', '.md', '']);
const EXECUTABLE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.css', '.wasm']);

export function renderWebIndexHtml(original, { releaseVersion = '', devHeadHtml = '' } = {}) {
    if (!original.includes('<base href="/">')
        || !original.includes('<script type="module" src="script.js"></script>')
        || !original.includes('<script type="module" src="scripts/i18n.js"></script>')
        || !original.includes('href="css/user.css"')) {
        throw new Error('Review the original SillyTavern entry before building Web.');
    }
    const inlineHeightPattern = /<script>\s*window\.addEventListener\('load',\s*\(event\)\s*=>\s*\{[\s\S]*?\}\);\s*<\/script>/u;
    if (!inlineHeightPattern.test(original)) {
        throw new Error('Review the inline documentHeight script in public/index.html before building Web.');
    }
    const assetBase = releaseVersion ? `/_releases/${releaseVersion}` : '';
    let html = original
        .replace(inlineHeightPattern, '')
        .replace('<body', `<body data-nimi-web-ready="false"${assetBase ? ` data-nimi-asset-base="${assetBase}"` : ''}`)
        .replace('<script type="module" src="scripts/i18n.js"></script>', '')
        .replace('<script type="module" src="script.js"></script>', `<script type="module" src="${assetBase}/scripts/nimi/web-entry.bundle.js"></script>`)
        .replace('href="css/user.css"', `href="${assetBase}/nimi-default-user.css"`);
    if (assetBase) {
        html = html.replace(/<link\b([^>]*?)\bhref="([^"]+\.css)"([^>]*)>/gu, (match, before, href, after) => {
            if (href.startsWith('/') || href.startsWith('http:') || href.startsWith('https:')) return match;
            return `<link${before}href="${assetBase}/${href}"${after}>`;
        });
        html = html.replace(/<script\b([^>]*?)\bsrc="(lib\/[^"]+\.js)"([^>]*)><\/script>/gu, (_match, before, src, after) => (
            `<script${before}src="${assetBase}/${src}"${after}></script>`
        ));
    }
    if (devHeadHtml) {
        html = html.replace(/<head(?:\s[^>]*)?>/iu, (match) => `${match}\n    ${devHeadHtml}`);
    }
    return html.replace(
        '</head>',
        `<link rel="stylesheet" href="${assetBase}/scripts/nimi/web.css"></head>`,
    );
}

export function renderWebLoginTemplate(loginHtml) {
    return loginHtml
        .replace(/<script\b[\s\S]*?<\/script>\s*/giu, '')
        .replace(/\sonclick="[^"]*"/giu, '');
}

export function rewriteReleaseModuleSpecifiers(code, filename, releaseVersion) {
    const assetBase = `/_releases/${releaseVersion}`;
    const sourceFile = ts.createSourceFile(filename, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const edits = [];
    const recordLiteral = node => {
        if (!node || !ts.isStringLiteral(node)) return;
        const value = node.text;
        if (value.startsWith(assetBase + '/') || value.startsWith('/scripts/extensions/third-party/')) return;
        if (value === '/script.js' || value === '/lib.js' || value.startsWith('/scripts/')) {
            edits.push({ start: node.getStart(sourceFile) + 1, end: node.getEnd() - 1, replacement: assetBase + value });
        }
    };
    const visit = node => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
            recordLiteral(node.moduleSpecifier);
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1) {
            recordLiteral(node.arguments[0]);
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    if (edits.length === 0) return code;
    edits.sort((a, b) => b.start - a.start);
    let output = code;
    for (const edit of edits) {
        output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
    }
    return output;
}

function shouldPlaceUnderRelease(relativePath, ext) {
    if (EXECUTABLE_EXTENSIONS.has(ext)) return true;
    if (relativePath.startsWith('webfonts/') || relativePath.startsWith('css/images/')) return true;
    if (relativePath.startsWith('scripts/extensions/gallery/') && ext === '.png') return true;
    return false;
}

export function collectHostedWebBundle(config) {
    const assets = [];
    config.plugins[0].generateBundle.call({
        emitFile(file) { assets.push(file); },
    });
    const index = assets.findIndex(file => file.fileName === 'nimi-web-bundle.json');
    if (index === -1) throw new Error('App Tools did not emit nimi-web-bundle.json.');
    const [manifest] = assets.splice(index, 1);
    return { bundleInfo: JSON.parse(manifest.source), assets };
}

export async function buildHostedWebStaticDir({ root, outDir, releaseVersion, bundleInfo, assets, devHeadHtml = '' }) {
    const publicDir = path.join(root, 'public');
    const releasePrefix = path.join(outDir, '_releases', releaseVersion);
    await fs.rm(outDir, { recursive: true, force: true });
    await fs.mkdir(releasePrefix, { recursive: true });

    const originalHtml = await fs.readFile(path.join(publicDir, 'index.html'), 'utf8');
    const loginHtml = await fs.readFile(path.join(publicDir, 'login.html'), 'utf8');
    await fs.writeFile(path.join(outDir, 'index.html'), renderWebIndexHtml(originalHtml, { releaseVersion, devHeadHtml }));
    await fs.writeFile(path.join(outDir, 'nimi-login-template.html'), renderWebLoginTemplate(loginHtml));
    await fs.writeFile(path.join(outDir, 'nimi-web-bundle.json'), JSON.stringify(bundleInfo, null, 2) + '\n');
    await fs.writeFile(path.join(releasePrefix, 'nimi-default-user.css'), '/* Account CSS loads only after the PC workspace is bound. */\n');
    await fs.copyFile(path.join(publicDir, 'lib.bundle.js'), path.join(releasePrefix, 'lib.js'));
    const webPlatformDest = path.join(releasePrefix, 'scripts/nimi/platform.bundle.js');
    await fs.mkdir(path.dirname(webPlatformDest), { recursive: true });
    const webPlatformRaw = await fs.readFile(path.join(root, '.nimi/local/web-platform.bundle.js'), 'utf8');
    const webPlatformRewritten = webPlatformRaw.includes("'/") || webPlatformRaw.includes('"/') || webPlatformRaw.includes('`/script')
        ? rewriteReleaseModuleSpecifiers(webPlatformRaw, 'scripts/nimi/platform.bundle.js', releaseVersion)
        : webPlatformRaw;
    await fs.writeFile(webPlatformDest, webPlatformRewritten);

    async function walk(relativeDir) {
        const currentDir = relativeDir ? path.join(publicDir, relativeDir) : publicDir;
        const entries = await fs.readdir(currentDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const rel = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
            if (PC_OWNED_PUBLIC_PATHS.some(item => rel === item || rel.startsWith(item + '/'))) continue;
            if (EXCLUDED_PUBLIC_FILES.has(rel)) continue;
            const fullPath = path.join(publicDir, rel);
            if (entry.isDirectory()) {
                await walk(rel);
                continue;
            }
            if (!entry.isFile()) continue;
            const ext = path.extname(entry.name).toLowerCase();
            if (AUTHORING_ONLY_EXTENSIONS.has(ext)) continue;
            const destination = shouldPlaceUnderRelease(rel, ext)
                ? path.join(releasePrefix, rel)
                : path.join(outDir, rel);
            await fs.mkdir(path.dirname(destination), { recursive: true });
            if (ext === '.js' || ext === '.mjs') {
                const raw = await fs.readFile(fullPath, 'utf8');
                // Vendor minified bundles without root-relative imports are preserved unless AST finds a match.
                const rewritten = raw.includes("'/") || raw.includes('"/') || raw.includes('`/script')
                    ? rewriteReleaseModuleSpecifiers(raw, rel, releaseVersion)
                    : raw;
                await fs.writeFile(destination, rewritten);
            } else {
                await fs.copyFile(fullPath, destination);
            }
        }
    }
    await walk('');
    for (const { fileName, source } of assets) {
        const destination = path.join(outDir, fileName);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, source, { flag: 'wx' });
    }
}
