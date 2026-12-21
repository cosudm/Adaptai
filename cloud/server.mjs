import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { Orchestrator } from './orchestrator.mjs';
import { E2BProvider } from './e2b-provider.mjs';
import { PreviewBroker } from './preview-proxy.mjs';
const env=process.env;
const secret=env.ADAPTAI_CONTROL_TOKEN||'';
if(secret.length<32)throw Error('Set ADAPTAI_CONTROL_TOKEN to a distinct random token of at least 32 characters.');
if(!env.E2B_API_KEY)throw Error('Set E2B_API_KEY on the control plane.');
const allowlist=(env.ADAPTAI_ALLOWED_REPOS||'').split(',').map(x=>x.trim()).filter(Boolean);
if(!allowlist.length)throw Error('Set ADAPTAI_ALLOWED_REPOS to approved GitHub repositories.');
const integer=(v,d,min,max)=>Math.min(max,Math.max(min,Number.isFinite(Number(v))&&v!==undefined?Math.floor(Number(v)):d));
const idleMs=integer(env.ADAPTAI_IDLE_MINUTES,10,5,30)*60000;
const provider=new E2BProvider({template:env.ADAPTAI_E2B_TEMPLATE||'base',token:env.ADAPTAI_GITHUB_TOKEN||'',idleMs,network:env.ADAPTAI_ALLOW_NETWORK==='1',allowOut:(env.ADAPTAI_ALLOW_OUT||'').split(',').map(x=>x.trim()).filter(Boolean),retentionSeconds:integer(env.ADAPTAI_RETENTION_DAYS,7,1,365)*86400});
const orchestration=new Orchestrator({provider,store:path.resolve(env.ADAPTAI_STATE_FILE||'data/sessions.json'),allowedRepos:allowlist,maxActive:integer(env.ADAPTAI_MAX_ACTIVE,3,1,20),idleMs});
await orchestration.init();
const preview=new PreviewBroker({domain:env.ADAPTAI_PREVIEW_DOMAIN||'',appOrigin:env.ADAPTAI_APP_ORIGIN||'',ports:(env.ADAPTAI_PREVIEW_PORTS||'3000,4173,5173,8000,8080').split(',').map(Number).filter(x=>Number.isInteger(x)&&x>=1024&&x<=65535),isRunning:id=>{try{return orchestration.lookup(id).state==='running'&&orchestration.handles.has(id)}catch{return false}}});
function authorized(req){const expected=Buffer.from('Bearer '+secret),actual=Buffer.from(req.headers.authorization||'');return expected.length===actual.length&&timingSafeEqual(expected,actual);}
function respond(res,status,body){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));}
async function parse(req){
  if(!String(req.headers['content-type']||'').startsWith('application/json'))throw Error('Expected JSON body.');
  let text='';for await(const chunk of req){text+=chunk;if(text.length>5*1024*1024)throw Error('Request body too large.');}
  const result=JSON.parse(text||'{}');if(!result||typeof result!=='object'||Array.isArray(result))throw Error('Expected JSON object.');return result;
}
const workspacePage=await readFile(new URL('../preview/index.html',import.meta.url)).catch(()=>null);
const server=http.createServer(async(req,res)=>{
  if(preview.matches(req.headers.host))return preview.serve(req,res);
  if(workspacePage&&['GET','HEAD'].includes(req.method)&&req.url==='/'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"frame-ancestors 'none'",'Referrer-Policy':'no-referrer','Cross-Origin-Opener-Policy':'same-origin'});
    return res.end(req.method==='HEAD'?undefined:workspacePage);
  }
  if(!authorized(req))return respond(res,401,{error:'Unauthorized'});
  try{
    const url=new URL(req.url,'http://localhost');
    if(req.method==='GET'&&url.pathname==='/v1/health')return respond(res,200,{ok:true,provider:'e2b',maxActive:orchestration.maxActive,idleMinutes:idleMs/60000,networkEnabled:provider.network,previewEnabled:preview.enabled()});
    if(req.method==='POST'&&url.pathname==='/v1/sessions')return respond(res,200,await orchestration.provision(await parse(req)));
    const match=/^\/v1\/sessions\/([0-9a-f-]+)\/actions$/.exec(url.pathname);
    if(req.method!=='POST'||!match)return respond(res,404,{error:'Not found'});
    const id=match[1],body=await parse(req),a=body.action;
    let data;
    if(a==='status')data=orchestration.public(orchestration.lookup(id));
    else if(a==='resume')data=await orchestration.resume(id);
    else if(a==='pause'){data=await orchestration.pause(id);preview.revoke(id);}
    else if(a==='terminate'){data=await orchestration.terminate(id);preview.revoke(id);}
    else if(a==='preview')data=await orchestration.use(id,sbx=>preview.issue(sbx,Number(body.port),id));
    else if(a==='file')data=await orchestration.files(id,body.op,body.args||{});
    else if(a==='git')data=await orchestration.git(id,body.op,body.arg);
    else if(a==='run')data=await orchestration.run(id,body.command);
    else if(a==='poll')data=orchestration.poll(id,body.jobId,Number(body.after)||0);
    else if(a==='stop')data=await orchestration.stop(id,body.jobId);
    else if(a==='input')data=await orchestration.input(id,body.jobId,body.data);
    else return respond(res,400,{error:'Unknown action'});
    return respond(res,200,{data});
  }catch(e){return respond(res,400,{error:String(e.message||e).slice(0,3000)});}
});
server.requestTimeout=300000;server.headersTimeout=30000;
const host=env.ADAPTAI_BIND_HOST||'127.0.0.1',port=integer(env.PORT,8787,1,65535);
server.listen(port,host,()=>console.log('AdaptAI control plane listening on '+host+':'+port+' (single tenant; place behind TLS for remote use)'));
const interval=setInterval(()=>{orchestration.sweep().catch(()=>{}).finally(()=>preview.sweep());},30000);interval.unref();
