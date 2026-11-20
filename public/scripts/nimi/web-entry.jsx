import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createWebNimiAppSession } from '@nimiplatform/kit/auth/app/web';
import { NimiAppAccessGate, NimiAppSessionProvider, NimiAccountControl } from '@nimiplatform/kit/auth/app';
import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import { bindSillyWebScope, openSillyWebData, installSillyWebData, hasSillyWebDataSession, applySillyWebUserCss } from './web-runtime.js';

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
if(!callback.searchParams.has('code')) sessionStorage.setItem(returnKey,callback.pathname+callback.search);
const session = createWebNimiAppSession(config);
const container = document.createElement('div');
container.id = 'nimi-web-access'; container.dataset.nimiScheme = 'dark'; container.dataset.nimiAccent = 'nimi-accent';
document.body.append(container);
let boot;
let originalStarted = false;
let intendedBodyClass = document.body.className;
let loginNodes = [];
let originalNodes;
function mask() { document.body.dataset.nimiWebReady = 'false'; document.body.append(container); container.classList.remove('nimi-web-inline'); }
function AccountControl() { return <div className="nimi-web-account"><NimiAccountControl language="en"/></div>; }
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
async function startOriginalApp(scope) {
    bindSillyWebScope(scope);
    const saved=sessionStorage.getItem(returnKey);
    if(saved){const url=new URL(saved,location.origin);if(url.origin===location.origin&&['/','/login'].includes(url.pathname))history.replaceState(null,'',url.pathname+url.search);sessionStorage.removeItem(returnKey);}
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
    const configuration=document.getElementById('nimi-ai-config');
    if(configuration){configuration.before(container);container.classList.add('nimi-web-inline');}
    await applySillyWebUserCss();
}
function Workspace({scope}) {
    const [error,setError]=useState('');
    const [started,setStarted]=useState(false);
    const [attempt,setAttempt]=useState(0);
    const [businessLogin,setBusinessLogin]=useState(false);
    useEffect(()=>{const show=()=>setBusinessLogin(true);window.addEventListener('nimi-business-login-required',show);return()=>window.removeEventListener('nimi-business-login-required',show);},[]);
    useEffect(()=>{
        let active=true;
        boot ??= startOriginalApp(scope);
        void boot.then(()=>{if(active)setStarted(true);},failure=>{if(active){console.error(failure instanceof Error ? failure.stack : String(failure));setBusinessLogin(false);mask();setError(String(failure.message||failure));}});
        return()=>{active=false;};
    },[scope,attempt]);
    if(started||businessLogin)return <AccountControl/>;
    return <section className="nimi-web-card"><h1>SillyTavern</h1><p>Connect to the original characters, chats and files on your PC.</p><p>Keep SillyTavern open in Nimi Home and allow this Web source to use SillyTavern PC data in Integrations.</p>
        {error?<><p role="alert">{error}</p><button onClick={()=>{if(hasSillyWebDataSession()){location.reload();return;}boot=undefined;setError('');setAttempt(n=>n+1);}}>{hasSillyWebDataSession()?'Reload to reconnect':'Try again'}</button></>:<p role="status">Opening your PC workspace…</p>}<AccountControl/></section>;
}
function App(){
    const [ended,setEnded]=useState(false);
    useEffect(()=>{const stop=()=>{mask();setEnded(true);};window.addEventListener('nimi-web-ended',stop);return()=>window.removeEventListener('nimi-web-ended',stop);},[]);
    return <NimiThemeProvider accentPack="nimi-accent"><TooltipProvider><NimiAppSessionProvider session={session}>
        {ended?<section className="nimi-web-card"><h1>Connection ended</h1><p>This document cannot switch to another account or Runtime scope. Saved characters and chats remain on your PC; unsaved edits will be lost when reloading.</p><button onClick={()=>location.reload()}>Reload SillyTavern</button><AccountControl/></section>
            :<NimiAppAccessGate title="SillyTavern" language="en">{scope=><Workspace key={scope.viewKey} scope={scope}/>}</NimiAppAccessGate>}
    </NimiAppSessionProvider></TooltipProvider></NimiThemeProvider>;
}
createRoot(container).render(<App/>);
void session.start();
