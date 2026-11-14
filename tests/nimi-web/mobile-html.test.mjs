import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { renderMobileWorkspace } from '../../scripts/nimi-mobile-html.mjs';

const original = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const vendor = readFileSync(new URL('../../public/lib/jquery-ui.min.js', import.meta.url), 'utf8');
const start = vendor.indexOf('_isLocal:') + '_isLocal:'.length;
const end = vendor.indexOf(',_create:', start);
assert.ok(start >= '_isLocal:'.length && end > start, 'Review the vendored jQuery UI local-tab predicate after updating it.');
// Execute the actual vendored predicate, not a reimplementation of its rule.
const isLocal = runInNewContext(vendor.slice(start, end), { location: { href: 'https://localhost/workspace.html' } });
const base = html => new URL(html.match(/<base href="([^"]+)"/)[1], 'https://localhost/workspace.html');

test('the generated workspace keeps original fragment tabs local to the scope document', () => {
    const generated = renderMobileWorkspace(original);
    const fragments = [...original.matchAll(/<a\b[^>]*href="(#[^"]+)"/g)].map(match => match[1]);
    assert.ok(fragments.includes('#bg_global_tab') && fragments.includes('#bg_chat_tab'));
    assert.equal(isLocal(new URL('#bg_global_tab', base(original))), false, 'The old root base must reproduce the remote-tab classification.');
    for (const fragment of fragments) {
        const anchor = new URL(fragment, base(generated));
        assert.equal(isLocal(anchor), true, fragment);
        assert.equal(anchor.pathname, '/workspace.html');
    }
});

test('the mobile document base preserves original asset, template and business URL resolution', () => {
    const generated = renderMobileWorkspace(original);
    const paths = [...original.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1])
        .filter(value => !value.startsWith('#') && value !== '/');
    paths.push('api/ping', '/api/tokenizers/openai/count?model=gpt-3.5-turbo', '/scripts/templates/promptManagerHeader.html');
    assert.ok(paths.length > 30);
    for (const path of paths) assert.equal(new URL(path, base(generated)).href, new URL(path, base(original)).href, path);
});
