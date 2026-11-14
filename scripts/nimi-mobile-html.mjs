/** Keep the original product document, deferring its scripts to the scoped entry. */
export function renderMobileWorkspace(original) {
    if (!original.includes('<base href="/">') || !original.includes('<script type="module" src="script.js"></script>') || !original.includes('<script type="module" src="scripts/i18n.js"></script>'))
        throw new Error('Review the original SillyTavern entry before building Android.');
    return original
        // Fragment-only jQuery UI tabs must resolve to this iframe document.
        .replace('<base href="/">', '<base href="/workspace.html">')
        .replace('<body', '<body data-nimi-web-ready="false"')
        .replace('<script type="module" src="scripts/i18n.js"></script>', '')
        .replace('<script type="module" src="script.js"></script>', '<script type="module" src="/scripts/nimi/mobile-workspace.js"></script>')
        .replace('href="css/user.css"', 'href="/nimi-default-user.css"')
        .replace('</head>', '<script id="nimi-web-config" type="application/json">{"carrier":"android"}</script><script id="nimi-mobile-workspace" type="application/json">{}</script><link rel="stylesheet" href="/scripts/nimi/web.css"></head>')
        .replace('</body>', '<div id="nimi-web-access" role="status"><section class="nimi-web-card"><h1>SillyTavern</h1><p>Opening your original PC workspace…</p></section></div></body>');
}
