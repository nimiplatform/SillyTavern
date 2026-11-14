let services;
let scopeSignal;
let restoringView = false;
export const isMobileViewRestoring = () => restoringView || Boolean(scopeSignal?.aborted);
export function setMobileViewRestoring(value) { restoringView = value; }
export const isNimiMobile = () => typeof document !== 'undefined' && Boolean(document.getElementById('nimi-mobile-workspace'));
export function bindMobileWorkspace(value, signal) {
    if (services) throw new Error('This SillyTavern document cannot be rebound.');
    services = value; scopeSignal = signal;
}
export function mobileServices() {
    if (!services || scopeSignal.aborted) throw new Error('This SillyTavern connection ended. Reconnect and inspect the saved result.');
    return services;
}
export async function saveMobileFile(blob, name) { return mobileServices().saveFile(blob, name); }
// SDK validation uses the client's JavaScript realm for typed binary inputs.
// This copies only input data; the original public SDK call remains direct.
export function toSdkInput(value) { return isNimiMobile() ? mobileServices().sdkInput(value) : value; }
// Call controls are not serializable business data. A null-prototype envelope
// crosses realms while preserving the original signal and callback references.
export function toSdkOptions(value) { return isNimiMobile() && value ? Object.assign(Object.create(null), value) : value; }
