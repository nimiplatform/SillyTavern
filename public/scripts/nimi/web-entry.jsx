import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createWebNimiAppSession } from '@nimiplatform/kit/auth/app/web';
import { NimiAppAccessGate, NimiAppSessionProvider } from '@nimiplatform/kit/auth/app';
import { AppModelConfigSurface } from '@nimiplatform/kit/features/model-config';
import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import { bindSillyWebScope, openSillyWebData, installSillyWebData, applySillyWebUserCss } from './web-runtime.js';

const updateDocumentHeight = () => {
    document.documentElement.style.setProperty('--doc-height', `${window.innerHeight}px`);
};
window.addEventListener('resize', updateDocumentHeight);
window.addEventListener('load', updateDocumentHeight);
updateDocumentHeight();

const assetBase = document.body.dataset.nimiAssetBase || '';
const config = JSON.parse(document.getElementById('nimi-web-config').textContent);
const callback = new URL(location.href);
const returnKey = 'sillytavern.web.return-path';
const isCallback = url => ['code', 'state', 'error'].some(key => url.searchParams.has(key));
if (!isCallback(callback))  sessionStorage.setItem(returnKey,callback.pathname+callback.search);
const session = createWebNimiAppSession(config);
const language = (localStorage.getItem('language') || navigator.language).startsWith('zh') ? 'zh' : 'en';
const copy = (en, zh) => language === 'zh' ? zh : en;
document.body.dataset.nimiWebSession = 'true';
const container = document.createElement('div');
container.id = 'nimi-web-access'; container.dataset.nimiAccent = 'nimi-accent';
const dark = matchMedia('(prefers-color-scheme: dark)');

document.body.append(container);
let boot;
let originalStarted = false;
let intendedBodyClass = document.body.className;
let loginNodes = [];
let originalNodes;
function mask() { document.body.dataset.nimiWebReady = 'false'; document.body.append(container); container.classList.remove('nimi-web-inline'); }

mask();
async function showBusinessLogin(binding) {
    originalNodes ??= [...document.body.childNodes].filter(node=>node!==container);
    for(const node of originalNodes)node.remove();
    const response=await fetch('/nimi-login-template.html');
    if(!response.ok)throw new Error('The SillyTavern login page could not be loaded.');
    const parsed=new DOMParser().parseFromString(await response.text(),'text/html');
    parsed.querySelectorAll('script').forEach(node=>node.remove());
    parsed.querySelectorAll('[onclick]').forEach(node=>node.removeAttribute('onclick'));
    loginNodes=[...parsed.body.childNodes];
    for(const node of loginNodes)document.body.insertBefore(node,container);
    document.getElementById('recoverPassword')?.addEventListener('click',event=>event.preventDefault());
    document.body.className='login'; document.body.dataset.nimiBusinessLogin='true';
    const css=document.createElement('link');css.rel='stylesheet';css.href=`${assetBase}/css/login.css`;css.id='nimi-login-css';document.head.append(css);
    document.body.dataset.nimiWebReady='login';container.classList.add('nimi-web-inline');
    window.dispatchEvent(new Event('nimi-business-login-required'));
    const confirmed = new Promise((resolve,reject)=>{
        const success=async()=>{try{const status=await binding.inspect();if(!status.ready||status.loginRequired)throw new Error('SillyTavern has not confirmed the business account.');window.removeEventListener('nimi-business-login',success);resolve();}catch(error){reject(error);}};
        window.addEventListener('nimi-business-login',success);
    });
    await import('/scripts/login.js');
    await confirmed;
    for(const node of loginNodes)node.remove();
    for(const node of originalNodes)document.body.insertBefore(node,container);
    document.getElementById('nimi-login-css')?.remove();
    document.body.className=intendedBodyClass;delete document.body.dataset.nimiBusinessLogin;
    mask();
}
async function startOriginalApp() {
    const saved=sessionStorage.getItem(returnKey);
    if(saved){const url=new URL(saved,location.origin);if(!isCallback(url)&&url.origin===location.origin&&['/','/login'].includes(url.pathname))history.replaceState(null,'',url.pathname+url.search);sessionStorage.removeItem(returnKey);}
    const binding=await openSillyWebData();
    await installSillyWebData(binding);
    const status=await binding.inspect();
    if(!status.ready)throw new Error('Keep the original SillyTavern App open on your PC.');
    if(status.loginRequired)await showBusinessLogin(binding);
    if(originalStarted)return;
    originalStarted=true;
    // Authorization is complete; retain the original loading/error UI while
    // its own bootstrap runs instead of masking an App failure indefinitely.
    document.body.dataset.nimiWebReady='true';container.classList.add('nimi-web-inline');
    const appReady=new Promise(resolve=>window.addEventListener('nimi-ui-ready',resolve,{once:true}));
    await import('/scripts/i18n.js');
    await import('/script.js');
    await appReady;
    document.body.dataset.nimiWebReady='true';
    container.classList.add('nimi-web-inline');
    await applySillyWebUserCss();
}
function Workspace({ view }) {
    const [error, setError] = useState('');
    const [started, setStarted] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [businessLogin, setBusinessLogin] = useState(false);
    const { scope } = view;
    useEffect(() => {
        const show = () => setBusinessLogin(true);
        const leaveBusinessIdentity = () => { void session.account.signOut(); };
        window.addEventListener('nimi-web-ended', leaveBusinessIdentity);
        window.addEventListener('nimi-business-login-required', show);
        return () => {
            window.removeEventListener('nimi-web-ended', leaveBusinessIdentity);
            window.removeEventListener('nimi-business-login-required', show);
            mask();
            // SillyTavern owns document-wide listeners and account-specific stores.
            // Discard the document when the signed-in identity leaves the gate.
            if (boot) {
                bindSillyWebScope(null);
                for (const node of document.body.children) {
                    if (node !== container) node.setAttribute('inert', '');
                }
                const reload = () => {
                    if (session.getSnapshot().busy === 'sign-out') return;
                    unsubscribe();
                    location.replace(location.pathname);
                };
                const unsubscribe = session.subscribe(reload);
                queueMicrotask(reload);
            }
        };
    }, [view.viewKey]);
    useEffect(() => {
        bindSillyWebScope(scope);
        document.body.dataset.nimiDisconnected = String(!scope);
        const send = document.getElementById('send_but');
        if (send) send.inert = !scope;
        if (!scope) return;
        let active = true;
        boot ??= startOriginalApp();
        void boot.then(() => {
            if (active) { setStarted(true); setError(''); }
        }, failure => {
            boot = undefined;
            if (active && !scope.signal.aborted) setError(failure.message);
        });
        return () => { active = false; };
    }, [scope, attempt]);
    if (started) {
        const panel = document.getElementById('nimi-ai-config');
        return scope && panel ? createPortal(<div onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()}>
            <AppModelConfigSurface scope={scope} appId={config.appId} language={language}
                capabilityContracts={['text.generate','text.embed','image.generate','audio.synthesize','audio.transcribe','text.decide']}/>
        </div>, panel) : null;
    }
    if (businessLogin) return null;
    return <section className="nimi-web-card"><h1>SillyTavern</h1>
        <p>{copy('Open SillyTavern on your PC and allow this Web app to use the character library in Home’s Integrations settings.', '请在电脑上打开 SillyTavern，并在 Nimi Home 的集成设置中允许此网页应用访问角色库。')}</p>
        {error ? <><p role="alert">{error}</p><button disabled={!scope} onClick={() => setAttempt(n => n + 1)}>{copy('Open character library','打开角色库')}</button></>
            : <p role="status">{copy('Opening your character library…', '正在打开角色库…')}</p>}</section>;
}
function App() {
    const [scheme, setScheme] = useState(dark.matches ? 'dark' : 'light');
    useEffect(() => {
        container.dataset.nimiScheme = scheme;
        const change = event => setScheme(event.matches ? 'dark' : 'light');
        dark.addEventListener('change', change);
        return () => dark.removeEventListener('change', change);
    }, [scheme]);
    return <NimiThemeProvider scheme={scheme} accentPack="nimi-accent"><TooltipProvider><NimiAppSessionProvider session={session}>
        <NimiAppAccessGate title="SillyTavern" language={language} retainWebView webApp={{
            iconUrl: '/img/apple-icon-512x512.png',
            description: copy('Chat with characters from your PC library using your Nimi models.', '连接电脑上的角色库，使用 Nimi 模型与角色交谈。'),
            introductionUrl: '/apps/sillytavern',
        }}>{view => <Workspace key={view.viewKey} view={view}/>}</NimiAppAccessGate>
    </NimiAppSessionProvider></TooltipProvider></NimiThemeProvider>;
}
createRoot(container).render(<App/>);
void session.start();
