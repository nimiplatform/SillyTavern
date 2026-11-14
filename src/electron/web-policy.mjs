import routes from '../../.nimi/local/web-routes.json' with { type: 'json' };

import { SILLY_INTEGRATION_ID, SILLY_UPLOAD_LIMIT, SILLY_CHUNK_BYTES, SILLY_RESULT_BYTES } from '../../public/scripts/nimi/web-contract.js';
export { SILLY_INTEGRATION_ID, SILLY_UPLOAD_LIMIT, SILLY_CHUNK_BYTES, SILLY_RESULT_BYTES };
export const sillyRoutes = routes;
const methods = new Set(['GET','HEAD','POST','PUT','PATCH','DELETE']);
export function selectSillyRoute(operation, id, values, query = '') {
    const route = routes.find(item => item.id === id && item.operation === operation);
    if (!route || !methods.has(route.method)) throw new Error('This SillyTavern action is a PC-only control.');
    let index = 0;
    const path = route.template.replace(/\/:([A-Za-z_][A-Za-z0-9_]*)(\?)?|\/\*/g, (match, _name, optional) => {
        const value = values[index++];
        if (optional && value === '') return '';
        if (typeof value !== 'string' || !value || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)
            || value.startsWith('/') || value.includes('\\') || value.split('/').some(part => part === '.' || part === '..')) throw new Error('Invalid SillyTavern record path.');
        return '/' + (match === '/*' ? value.split('/').map(encodeURIComponent).join('/') : encodeURIComponent(value));
    });
    if (values.length !== index || typeof query !== 'string' || query.length > 16384 || /[\x00-\x1f#]/.test(query) || query.startsWith('?')) throw new Error('Invalid SillyTavern request selection.');
    return { ...route, path: path + (query ? '?' + query : '') };
}
const object = (properties, required = Object.keys(properties)) => ({ type:'object', additionalProperties:false, properties, required });
const id = { type:'string', minLength:1, maxLength:80, pattern:'^[A-Za-z0-9-]+$' };
const integer = { type:'integer', minimum:0, maximum:Number.MAX_SAFE_INTEGER };
const descriptor = (name, effect, input, description) => ({ name, displayName:name.replaceAll('.', ' · '), description, effect,
    supportsCancel:false, retryPolicy:'none', inputSchemaJson:JSON.stringify({ ...input, ...(input.properties?.bodyBase64 ? { not: { required:['bodyId','bodyBase64'] } } : {}) }), outputSchemaJson:JSON.stringify({type:'object',additionalProperties:true}) });
export const sillyOperations = [
    descriptor('workspace.open','write',object({}), 'Open a verified-consumer-bound SillyTavern business session. Existing SillyTavern login rules still apply; no Nimi identity is treated as a SillyTavern login.'),
    descriptor('workspace.inspect','read',object({sessionId:id}), 'Read PC data-server availability and actual SillyTavern business-login state. The opaque cache namespace is not authorization.'),
    descriptor('workspace.close','write',object({sessionId:id}), 'Release this business session and its temporary transfers. Original characters, chats and files remain on the PC.'),
    descriptor('upload','write',object({sessionId:id,action:{type:'string',enum:['begin','append','finish','release']},id,size:{type:'integer',minimum:1,maximum:SILLY_UPLOAD_LIMIT},offset:integer,data:{type:'string',maxLength:87384}},['sessionId','action']), 'Stage an original App request body in ordered 64 KiB chunks. Cookies stay on the PC; CSRF is validated by the original SillyTavern server.'),
    ...[...new Set(routes.map(item=>item.operation))].sort().map(name=>descriptor(name,name.endsWith('.read')?'read':'write',object({sessionId:id,requestId:id,route:{type:'string',enum:routes.filter(item=>item.operation===name).map(item=>item.id)},parameters:{type:'array',maxItems:8,items:{type:'string',maxLength:4096}},query:{type:'string',maxLength:16384},headers:{type:'object',maxProperties:8,additionalProperties:{type:'string',maxLength:2048}},bodyId:id,bodyBase64:{type:'string',maxLength:87384,pattern:'^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$'}},['sessionId','requestId','route','parameters','query','headers']), 'Use only the declared original SillyTavern data routes. AI remains in the consuming renderer through its own formal Nimi SDK scope; this is not a model or SDK proxy.')),
    descriptor('request.read','read',object({sessionId:id,id,offset:integer}), 'Observe the original request and its ordered bytes. The next offset acknowledges previously consumed bytes; reading does not repeat the original action.'),
    descriptor('request.stop','write',object({sessionId:id,id}), 'Stop this HTTP transfer. Do not replay an action whose outcome is uncertain.'),
    descriptor('request.release','write',object({sessionId:id,id}), 'Release a completed or stopped response, without deleting saved App data.'),
];
export const sillyRequestHeaders = new Set(['content-type','x-csrf-token','accept','range','if-none-match','if-modified-since']);
export const sillyResponseHeaders = new Set(['content-type','content-length','content-disposition','content-range','accept-ranges','etag','last-modified','location','content-security-policy','x-content-type-options','x-frame-options','referrer-policy']);
