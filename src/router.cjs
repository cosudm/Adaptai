'use strict';
const BASE = 'https://openrouter.ai/api/v1';
const TIMEOUT = 20000;
const TTL = 10 * 60 * 1000;
const catalogCache = { value: null, time: 0 };
const endpointsCache = new Map();
function isOpenRouter(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.origin === 'https://openrouter.ai' && u.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') === '/api/v1' && !u.username && !u.password && !u.search && !u.hash;
  } catch { return false; }
}
function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function normalizeModel(model) {
  if (!model || typeof model.id !== 'string' || !model.id.trim()) return null;
  const pricing = model.pricing || {};
  const prompt = numberOrNull(pricing.prompt), completion = numberOrNull(pricing.completion);
  const request = numberOrNull(pricing.request);
  const reasoning = numberOrNull(pricing.internal_reasoning);
  const free = prompt === 0 && completion === 0 && (pricing.request == null || request === 0) && (pricing.internal_reasoning == null || reasoning === 0);
  const params = Array.isArray(model.supported_parameters) ? model.supported_parameters : null;
  return {
    id: model.id, name: typeof model.name === 'string' ? model.name : model.id,
    author: model.id.split('/')[0], context: numberOrNull(model.context_length),
    prompt, completion, request, free,
    tools: params ? params.includes('tools') : null,
    output: Array.isArray(model.architecture?.output_modalities) ? model.architecture.output_modalities : null
  };
}
function normalizeCatalog(data) {
  if (!Array.isArray(data)) throw Error('OpenRouter returned an invalid catalog.');
  const map = new Map();
  for (const m of data) {
    const n = normalizeModel(m);
    if (n && (!n.output || n.output.includes('text'))) map.set(n.id,n);
  }
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
function normalizeEndpoints(payload) {
  const entries = payload?.data?.endpoints;
  if (!Array.isArray(entries)) throw Error('OpenRouter returned invalid provider endpoints.');
  const found = new Map();
  for (const item of entries) {
    if (typeof item.tag !== 'string' || !item.tag.trim()) continue;
    const tag = item.tag.trim();
    found.set(tag,{tag,name:typeof item.provider_name==='string'?item.provider_name:tag,
      tools:Array.isArray(item.supported_parameters)?item.supported_parameters.includes('tools'):null,
      prompt:numberOrNull(item.pricing?.prompt),completion:numberOrNull(item.pricing?.completion)});
  }
  return [...found.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.tag.localeCompare(b.tag));
}
async function getJSON(url, fetcher = fetch) {
  const response = await fetcher(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(TIMEOUT),redirect:'error'});
  if (!response.ok) throw Error('OpenRouter catalog request failed ('+response.status+').');
  return response.json();
}
async function cached(cache, force, loader) {
  if (!force && cache.value && Date.now()-cache.time<TTL) return {data:cache.value,fetchedAt:cache.time,stale:false};
  try {
    cache.value = await loader(); cache.time=Date.now();
    return {data:cache.value,fetchedAt:cache.time,stale:false};
  } catch(e) {
    if(cache.value)return {data:cache.value,fetchedAt:cache.time,stale:true,warning:e.message};
    throw e;
  }
}
async function fetchCatalog(force=false,fetcher=fetch) {
  return cached(catalogCache,force,async()=>normalizeCatalog((await getJSON(BASE+'/models',fetcher)).data));
}
async function fetchEndpoints(id,force=false,fetcher=fetch) {
  const segments=String(id).split('/');
  if(segments.length!==2||segments.some(s=>!s||s==='.'||s==='..'||s.length>200||!/^[-~\w.:]+$/.test(s))) throw Error('Select a valid OpenRouter model ID.');
  if(!endpointsCache.has(id)) {
    if(endpointsCache.size>=64) endpointsCache.delete(endpointsCache.keys().next().value);
    endpointsCache.set(id,{value:null,time:0});
  }
  return cached(endpointsCache.get(id),force,async()=>normalizeEndpoints(await getJSON(BASE+'/models/'+segments.map(encodeURIComponent).join('/')+'/endpoints',fetcher)));
}
function modelID(value) {
  const id=String(value??'').trim();
  if (!id || id.length>200 || /[\s\0]/.test(id)) throw Error('Enter a valid model identifier.');
  return id;
}
function normalizeRoute(input,defaultModel,openRouter) {
  const model=modelID(input?.model||defaultModel);
  if (!openRouter) return {model,fallbacks:[],provider:'',strict:false};
  const list=Array.isArray(input?.fallbacks)?input.fallbacks:[];
  const fallbacks=[...new Set(list.filter(x=>typeof x==='string'&&x.trim()).map(modelID))].filter(x=>x!==model).slice(0,3);
  const provider=typeof input?.provider==='string'?input.provider.trim():'';
  if(provider && (provider.length>200||!/^[-\w./]+$/.test(provider))) throw Error('Invalid provider endpoint tag.');
  return {model,fallbacks,provider,strict:!!input?.strict&&!!provider};
}
function applyRoute(body,route,openRouter,agent) {
  const result={...body};
  if (openRouter && route.fallbacks.length) { delete result.model; result.models=[route.model,...route.fallbacks]; }
  else result.model=route.model;
  if (openRouter) {
    const routing={};
    if(agent)routing.require_parameters=true;
    if(route.provider) {
      routing.order=[route.provider];
      routing.allow_fallbacks=!route.strict;
      if(route.strict)routing.only=[route.provider];
    }
    if(Object.keys(routing).length)result.provider=routing;
  }
  return result;
}
function normalizeUsage(payload) {
  const raw=payload?.usage||{};
  const deferred=raw.deferred_tools_details;
  const prompt=numberOrNull(deferred?.prompt_tokens??raw.prompt_tokens??raw.input_tokens);
  const completion=numberOrNull(deferred?.completion_tokens??raw.completion_tokens??raw.output_tokens);
  const total=numberOrNull(deferred?.total_tokens??raw.total_tokens)??(prompt!==null&&completion!==null?prompt+completion:null);
  return {prompt,completion,total,cost:numberOrNull(raw.cost),model:typeof payload?.model==='string'?payload.model:null,provider:typeof payload?.provider==='string'?payload.provider:null,id:typeof payload?.id==='string'?payload.id:null};
}
module.exports={BASE,isOpenRouter,normalizeModel,normalizeCatalog,normalizeEndpoints,fetchCatalog,fetchEndpoints,normalizeRoute,applyRoute,normalizeUsage};
