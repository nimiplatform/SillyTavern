import { mobileServices } from './mobile-bridge.js';

/** Covers original dynamic attachment/card/backup anchors without rewriting vendor code. */
export function installMobileDownloads(signal) {
    const originalClick = HTMLAnchorElement.prototype.click;
    const intercept = event => {
        const anchor = event.target?.closest?.('a[download]');
        if (!anchor || event.defaultPrevented || signal.aborted) return;
        event.preventDefault();
        void (async () => {
            const response = await fetch(anchor.href, { signal });
            const { body } = response;
            if (!response.ok || !body) throw new Error(`File download failed (${response.status}).`);
            const length = response.headers.get('content-length');
            const size = length !== null && /^\d+$/.test(length) ? Number(length) : undefined;
            const chunks = async function* () {
                const reader = body.getReader();
                try { while (true) { signal.throwIfAborted(); const result = await reader.read(); if (result.done) return; yield result.value; } } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
            };
            await mobileServices().saveStream(chunks(), anchor.download || 'SillyTavern-export', response.headers.get('content-type'), size);
        })().catch(error => { if (!signal.aborted) window.toastr?.error(String(error.message || error)); });
    };
    HTMLAnchorElement.prototype.click = function () {
        // Listen after the anchor's original handlers so its final URL/name and cancellation win.
        this.addEventListener('click', intercept, { once: true });
        return originalClick.call(this);
    };
    document.addEventListener('click', intercept);
    signal.addEventListener('abort', () => { HTMLAnchorElement.prototype.click = originalClick; document.removeEventListener('click', intercept); }, { once: true });
}
