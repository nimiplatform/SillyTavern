import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

// This list follows setupPrivateEndpoints; provider credentials and machine/plugin
// installation remain PC controls. Generated entries are a closed transport view
// of these existing App routers, not a second API owner.
const routers = {
  users: ['users-public', 'users-private', 'users-admin'],
  'moving-ui': ['moving-ui'], images: ['images'], 'quick-replies': ['quick-replies'],
  avatars: ['avatars'], themes: ['themes'], tokenizers: ['tokenizers'], presets: ['presets'],
  extensions: ['extensions'], assets: ['assets'], files: ['files'], characters: ['characters'],
  chats: ['chats'], groups: ['groups'], worldinfo: ['worldinfo'], stats: ['stats'],
  backgrounds: ['backgrounds'], sprites: ['sprites'], content: ['content-manager'],
  settings: ['settings'], vector: ['vectors'], 'nimi-media': ['nimi-media'], search: ['search'],
  'data-maid': ['data-maid'], backups: ['backups'], 'image-metadata': ['image-metadata'], secrets: ['secrets'],
};
const readActions = new Set(['all','get','list','read','settings','get-settings','getall','exists','verify','search','query','export','chats','status','version','get-state','get-schema','peek']);
const domainFor = name => ['characters','chats','groups','worldinfo'].includes(name) ? 'conversation'
  : ['images','avatars','assets','files','backgrounds','sprites','nimi-media','image-metadata'].includes(name) ? 'media'
  : name === 'users' ? 'accounts' : ['vector','search'].includes(name) ? 'retrieval' : 'preferences';
const routes = [
  { method:'GET', template:'/', operation:'accounts.read' },
  { method:'GET', template:'/csrf-token', operation:'accounts.write' },
  { method:'GET', template:'/css/user.css', operation:'media.read' },
  { method:'GET', template:'/version', operation:'preferences.read' },
  { method:'POST', template:'/api/ping', operation:'accounts.write' },
];
for (const [prefix, files] of Object.entries(routers)) for (const filename of files) {
  const file = `src/endpoints/${filename}.js`;
  const source = ts.createSourceFile(file, await fs.readFile(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'router') {
      const method = node.expression.name.text;
      if (['get','post','put','patch','delete'].includes(method)) {
        const argument = node.arguments[0];
        if (!argument || !ts.isStringLiteralLike(argument)) throw new Error(`Review the non-literal route in ${file}`);
        const route = argument.text;
        if (prefix === 'secrets' && !['/read','/settings'].includes(route)) return;
        if (prefix === 'extensions' && !['/list','/discover','/version','/manifest'].includes(route)) return;
        const countsPromptTokens = prefix === 'tokenizers' && method === 'post' && route === '/openai/count';
        const effect = method === 'get' || readActions.has(route.slice(1)) || countsPromptTokens ? 'read' : 'write';
        routes.push({ method:method.toUpperCase(), template:`/api/${prefix}${route === '/' ? '' : route}`, operation:`${domainFor(prefix)}.${effect}` });
      }
    }
    ts.forEachChild(node,visit);
  };
  visit(source);
}
// These are the authenticated static routes declared in src/users.js.
for (const template of ['/backgrounds/*','/characters/*','/User%20Avatars/*','/assets/*','/user/images/*','/user/files/*','/scripts/extensions/third-party/*']) {
  for (const method of ['GET','HEAD']) routes.push({method,template,operation:'media.read'});
}
for (const method of ['GET','HEAD']) routes.push({method,template:'/thumbnail',operation:'media.read'});
const seen = new Set();
const output = routes.filter(route => { const key = `${route.method} ${route.template}`; if(seen.has(key))return false;seen.add(key);return true; }).map(route=>({...route,id:`${route.method} ${route.template}`}));
output.sort((a,b)=>Number(/[:*]/.test(a.template))-Number(/[:*]/.test(b.template)) || b.template.length-a.template.length || a.id.localeCompare(b.id));
await fs.mkdir('.nimi/local',{recursive:true});
await fs.writeFile('.nimi/local/web-routes.json',JSON.stringify(output,null,2)+'\n');
console.log(`Prepared ${output.length} closed SillyTavern data routes.`);
