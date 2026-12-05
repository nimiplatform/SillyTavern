import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import cookieSession from 'cookie-session';
import { csrfSync } from 'csrf-sync';
import { SillyTavernDataProvider } from '../../src/electron/web-provider.mjs';
import { sillyRoutes, selectSillyRoute } from '../../src/electron/web-policy.mjs';

async function fixture(t, options = {}) {
    const saved=[];
    const app=express();
    app.use(cookieSession({name:'test-silly-session',secret:'unit-fixture-secret-not-an-app-credential',httpOnly:true}));
    const csrf=csrfSync({getTokenFromState:req=>req.session.csrfToken,storeTokenInState:(req,token)=>{req.session.csrfToken=token;},getTokenFromRequest:req=>req.headers['x-csrf-token']});
    app.get('/csrf-token',(req,res)=>res.json({token:csrf.generateToken(req)}));
    app.get('/',(_req,res)=>res.type('html').send('Original workspace'));
    app.get('/api/users/me',(req,res)=>res.json({handle:req.session.handle||'default-user'}));
    app.use(csrf.csrfSynchronisedProtection);
    app.use(express.raw({type:()=>true,limit:'10mb'}));
    app.post('/api/users/login',(req,res)=>{req.session.handle='signed-in-user';res.json({handle:'signed-in-user'});});
    app.post('/api/chats/save',(req,res)=>{saved.push(Buffer.from(req.body));res.json({saved:true});});
    app.post('/api/chats/get',(_req,res)=>res.type('text/plain').send('原始资料\n'.repeat(400000)));
    app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
    const server=createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const root=await mkdtemp(path.join(tmpdir(),'silly-web-data-'));
    const provider=new SillyTavernDataProvider({registerProvider:async()=>({targetRef:'test-target'}),pollProvider:()=>new Promise(()=>{}),unregisterProvider:async()=>({removed:true})},`http://127.0.0.1:${server.address().port}`,root,options);
    const open=async owner=>(await provider.dispatch(owner,'workspace.open',{})).id;
    const request=async(owner,sessionId,routeId,headers={},body={})=>{
        const route=sillyRoutes.find(row=>row.id===routeId);assert.ok(route,routeId);
        const id=randomUUID();await provider.dispatch(owner,route.operation,{sessionId,requestId:id,route:routeId,parameters:[],query:'',headers,...body});return id;
    };
    const read=async(owner,sessionId,id)=>{
        let offset=0;const chunks=[];
        for(let i=0;i<1000;i++){
            const result=await provider.dispatch(owner,'request.read',{sessionId,id,offset});
            assert.notEqual(result.state,'failed',result.error);
            if(result.data){const chunk=Buffer.from(result.data,'base64');assert.ok(chunk.length<=128*1024);assert.equal(result.nextOffset,offset+chunk.length);offset+=chunk.length;chunks.push(chunk);continue;}
            if(result.state==='completed')return {status:result.status,headers:result.headers,bytes:Buffer.concat(chunks)};
            await new Promise(resolve=>setTimeout(resolve,2));
        }
        throw new Error('Original HTTP response did not finish.');
    };
    t.after(async()=>{await provider.close();await new Promise(resolve=>server.close(resolve));assert.deepEqual(await readdir(root),[]);await rmdir(root);});
    return {provider,open,request,read,saved,root};
}

test('read access counts prompt tokens without opening preference or statistics writes', () => {
    const count = selectSillyRoute('preferences.read', 'POST /api/tokenizers/openai/count', [], 'model=gpt-4o');
    assert.equal(count.path, '/api/tokenizers/openai/count?model=gpt-4o');
    for (const id of ['POST /api/settings/save', 'POST /api/stats/update']) {
        assert.throws(() => selectSillyRoute('preferences.read', id, [], ''), /PC-only/);
        assert.equal(selectSillyRoute('preferences.write', id, [], '').id, id);
    }
});

test('the closed data surface retains original routes and excludes secret exposure and arbitrary URL selection',()=>{
    assert.ok(sillyRoutes.some(route=>route.id==='POST /api/characters/import'));
    assert.ok(sillyRoutes.some(route=>route.id==='POST /api/worldinfo/get'));
    assert.ok(!sillyRoutes.some(route=>route.id==='POST /api/secrets/view'));
    assert.ok(!sillyRoutes.some(route=>route.id==='POST /api/extensions/install'));
    assert.throws(()=>selectSillyRoute('conversation.read','POST /api/chats/save',[],''),/PC-only/);
    assert.equal(selectSillyRoute('media.write','POST /api/images/list/:folder?',[''],'').path,'/api/images/list');
    assert.equal(selectSillyRoute('media.write','POST /api/images/list/:folder?',['a/b'],'').path,'/api/images/list/a%2Fb');
    assert.throws(()=>selectSillyRoute('media.read','GET /characters/*',['../config.yaml'],''),/Invalid/);
    assert.equal(selectSillyRoute('media.read','GET /characters/*',['图书管理员.png'],'').path,'/characters/%E5%9B%BE%E4%B9%A6%E7%AE%A1%E7%90%86%E5%91%98.png');
});

test('real cookie-session and CSRF validation remain on the PC and credentials are never spooled',async t=>{
    const h=await fixture(t),a=await h.open('caller-a'),b=await h.open('caller-b');
    const csrf=await h.read('caller-a',a,await h.request('caller-a',a,'GET /csrf-token'));
    const token=JSON.parse(csrf.bytes).token;assert.ok(token);assert.equal(csrf.headers['set-cookie'],undefined);
    const unauthorized=await h.read('caller-b',b,await h.request('caller-b',b,'POST /api/chats/save',{'x-csrf-token':token,'content-type':'application/json'},{bodyBase64:Buffer.from('{}').toString('base64')}));
    assert.equal(unauthorized.status,403);assert.equal(h.saved.length,0);
    const login=await h.read('caller-a',a,await h.request('caller-a',a,'POST /api/users/login',{'x-csrf-token':token,'content-type':'application/json'},{bodyBase64:Buffer.from(JSON.stringify({handle:'signed-in-user',password:'synthetic-login-only'})).toString('base64')}));
    assert.equal(login.status,200);assert.equal(login.headers['set-cookie'],undefined);assert.deepEqual(await readdir(h.root),[]);
    assert.notEqual((await h.provider.dispatch('caller-a','workspace.inspect',{sessionId:a})).namespace,(await h.provider.dispatch('caller-b','workspace.inspect',{sessionId:b})).namespace);
});

test('a workspace proof permits only its own session and keeps the PC CSRF token private',async t=>{
    const h=await fixture(t);
    const first=await h.provider.dispatch('first','workspace.open',{});
    const other=await h.provider.dispatch('other','workspace.open',{});
    const read=async (who,session,proof) => h.read(who,session.id,await h.request(who,session.id,'POST /api/chats/save',
        {'x-csrf-token':proof,'content-type':'application/json'},{bodyBase64:Buffer.from('{}').toString('base64')}));
    assert.equal((await read('other',other,first.requestProof)).status,403);
    const csrf=await h.read('first',first.id,await h.request('first',first.id,'GET /csrf-token'));
    assert.notEqual(first.requestProof,JSON.parse(csrf.bytes).token);
    assert.equal((await read('first',first,first.requestProof)).status,200);
});

test('ordered uploads and backpressured responses preserve large original bytes without resubmitting writes',async t=>{
    const h=await fixture(t),sessionId=await h.open('reader');
    const token=JSON.parse((await h.read('reader',sessionId,await h.request('reader',sessionId,'GET /csrf-token'))).bytes).token;
    const original=Buffer.from('角色原始记录 · 中文\r\n'.repeat(20000));
    const {id:bodyId}=await h.provider.dispatch('reader','upload',{sessionId,action:'begin',size:original.length});
    const other=await h.open('other');
    await assert.rejects(h.provider.dispatch('other','upload',{sessionId:other,action:'append',id:bodyId,offset:0,data:'YQ=='}),/Unknown/);
    for(let offset=0;offset<original.length;offset+=65536)await h.provider.dispatch('reader','upload',{sessionId,action:'append',id:bodyId,offset,data:original.subarray(offset,offset+65536).toString('base64')});
    await h.provider.dispatch('reader','upload',{sessionId,action:'finish',id:bodyId});
    const headers={'x-csrf-token':token,'content-type':'application/octet-stream'};
    const id=await h.request('reader',sessionId,'POST /api/chats/save',headers,{bodyId});
    assert.equal((await h.read('reader',sessionId,id)).status,200);assert.deepEqual(h.saved,[original]);
    await assert.rejects(h.provider.dispatch('reader','conversation.write',{sessionId,requestId:id,route:'POST /api/chats/save',parameters:[],query:'',headers}),/original request/);
    const large=await h.read('reader',sessionId,await h.request('reader',sessionId,'POST /api/chats/get',headers));
    assert.deepEqual(large.bytes,Buffer.from('原始资料\n'.repeat(400000)));assert.equal(h.saved.length,1);
});


test('early CSRF rejection closes staged upload streams and releases their files',async t=>{
    const h=await fixture(t),sessionId=await h.open('caller');
    const bytes=Buffer.alloc(512*1024,65);
    const {id:bodyId}=await h.provider.dispatch('caller','upload',{sessionId,action:'begin',size:bytes.length});
    for(let offset=0;offset<bytes.length;offset+=65536)await h.provider.dispatch('caller','upload',{sessionId,action:'append',id:bodyId,offset,data:bytes.subarray(offset,offset+65536).toString('base64')});
    await h.provider.dispatch('caller','upload',{sessionId,action:'finish',id:bodyId});
    const id=await h.request('caller',sessionId,'POST /api/chats/save',{'x-csrf-token':'wrong','content-type':'application/octet-stream'},{bodyId});
    assert.equal((await h.read('caller',sessionId,id)).status,403);assert.equal(h.saved.length,0);
    await h.provider.dispatch('caller','request.release',{sessionId,id});assert.deepEqual(await readdir(h.root),[]);
});

test('idle sessions release real HTTP backpressure and temporary uploads while two active pages stay independent', async t => {
    const h = await fixture(t, { idleMs: 1000 }), otherTarget = await fixture(t);
    const old = await h.open('caller'), a = await h.open('caller'), b = await h.open('caller');
    const token = JSON.parse((await h.read('caller', old, await h.request('caller', old, 'GET /csrf-token'))).bytes).token;
    const request = await h.request('caller', old, 'POST /api/chats/get', { 'x-csrf-token': token });
    const upload = await h.provider.dispatch('caller', 'upload', { sessionId: old, action: 'begin', size: 4 });
    await h.provider.dispatch('caller', 'upload', { sessionId: old, action: 'append', id: upload.id, offset: 0, data: 'YWJjZA==' });
    const activeToken = JSON.parse((await h.read('caller', a, await h.request('caller', a, 'GET /csrf-token'))).bytes).token;
    const abandoned = await h.request('caller', a, 'POST /api/chats/get', { 'x-csrf-token': activeToken });
    const activeUpload = await h.provider.dispatch('caller', 'upload', { sessionId: a, action: 'begin', size: 4 });
    await h.provider.dispatch('caller', 'upload', { sessionId: a, action: 'append', id: activeUpload.id, offset: 0, data: 'YWJjZA==' });
    assert.equal((await readdir(h.root)).length, 2);
    await assert.rejects(otherTarget.provider.dispatch('caller', 'workspace.inspect', { sessionId: a }), /Unknown/);
    await assert.rejects(h.provider.dispatch('different-caller', 'workspace.inspect', { sessionId: a }), /Unknown/);
    for (let index = 0; index < 16; index++) {
        assert.equal((await h.provider.dispatch('caller', 'workspace.inspect', { sessionId: a })).ready, true);
        assert.equal((await h.provider.dispatch('caller', 'workspace.inspect', { sessionId: b })).ready, true);
        await new Promise(resolve => setTimeout(resolve, 150));
    }
    await assert.rejects(h.provider.dispatch('caller', 'workspace.inspect', { sessionId: old }), /Unknown/);
    assert.equal(h.provider.requests.has(request), false);
    assert.equal(h.provider.uploads.has(upload.id), false);
    assert.equal(h.provider.requests.has(abandoned), false);
    assert.equal(h.provider.uploads.has(activeUpload.id), false);
    assert.deepEqual(await readdir(h.root), []);
    assert.equal(h.provider.sessions.size, 2);
    assert.equal((await h.provider.dispatch('caller', 'workspace.inspect', { sessionId: a })).ready, true);
    assert.equal((await h.provider.dispatch('caller', 'workspace.inspect', { sessionId: b })).ready, true);
});
