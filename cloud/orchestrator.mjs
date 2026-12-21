import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const MAX_OUTPUT=250000;
const CONVERSATION=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function normalizeRepo(value){
  const text=String(value||'').trim();
  const raw=/^[\w.-]+\/[\w.-]+(?:\.git)?$/.test(text)?'https://github.com/'+text:text;
  const u=new URL(raw);
  if(u.origin!=='https://github.com'||u.username||u.password||u.search||u.hash||!/^\/[\w.-]+\/[\w.-]+\/?$/.test(u.pathname))throw Error('Use an HTTPS GitHub repository URL or owner/repo.');
  const [owner,repo]=u.pathname.slice(1).replace(/\/$/,'').split('/');
  if([owner,repo].some(x=>!x||x==='.'||x==='..'))throw Error('Invalid repository.');
  return 'https://github.com/'+owner.toLowerCase()+'/'+repo.replace(/\.git$/i,'').toLowerCase()+'.git';
}
function validBranch(value){const v=String(value||'').trim();if(v&&(!/^[\w./-]+$/.test(v)||v.startsWith('-')||v.includes('..')||v.length>200))throw Error('Invalid branch name.');return v;}
function safeText(value,max=12000){if(typeof value!=='string'||!value.trim()||value.length>max)throw Error('Enter a valid command or value.');return value;}
function trim(value,max=150000){return String(value||'').slice(0,max);}
export class Orchestrator {
  constructor({provider,store,allowedRepos=[],maxActive=3,idleMs=600000}) {
    this.provider=provider;this.store=store;this.allowedRepos=allowedRepos.map(normalizeRepo);this.maxActive=maxActive;this.idleMs=idleMs;
    this.sessions=new Map();this.handles=new Map();this.jobs=new Map();this.locks=new Map();this.queue=Promise.resolve();
  }
  async init(){
    await fs.mkdir(path.dirname(this.store),{recursive:true});
    try{for(const s of JSON.parse(await fs.readFile(this.store,'utf8'))){if(['running','provisioning','pausing','resuming'].includes(s.state))s.state='unknown';this.sessions.set(s.id,s);}}
    catch(e){if(e.code!=='ENOENT')throw e;}
    await this.save();
  }
  save(){const snapshot=JSON.stringify([...this.sessions.values()],null,2);this.queue=this.queue.catch(()=>{}).then(async()=>{await fs.writeFile(this.store+'.tmp',snapshot,{mode:0o600});await fs.rename(this.store+'.tmp',this.store);});return this.queue;}
  lookup(id){const s=this.sessions.get(id);if(!s)throw Error('Conversation environment not found.');return s;}
  audit(s,event,detail=''){s.audit??=[];s.audit.push({at:new Date().toISOString(),event,detail:trim(detail,500)});s.audit=s.audit.slice(-200);}
  public(s){return {id:s.id,repo:s.repo,branch:s.branch,base:s.base,provider:'e2b',sandboxId:s.sandboxId||null,state:s.state,lastActive:s.lastActive,error:s.error||'',audit:s.audit||[]};}
  count(){return [...this.sessions.values()].filter(s=>['running','provisioning','resuming','unknown','pausing'].includes(s.state)).length;}
  async lock(id,fn){
    if(this.locks.has(id))throw Error('Environment operation already in progress. Try again.');
    this.locks.set(id,true);try{return await fn();}finally{this.locks.delete(id);}
  }
  async provision({id,repo,base}){
    if(!CONVERSATION.test(id))throw Error('Invalid conversation ID.');
    return this.lock(id,async()=>{
      if(this.sessions.has(id))return this.public(this.lookup(id));
      if(this.count()>=this.maxActive)throw Error('Active environment quota reached. Pause another conversation first.');
      const url=normalizeRepo(repo);
      if(!this.allowedRepos.includes(url))throw Error('Repository is not on the control plane allowlist.');
      const s={id,repo:url,base:validBranch(base),branch:'adaptai/'+id,state:'provisioning',lastActive:Date.now(),audit:[]};
      this.sessions.set(id,s);this.audit(s,'provision-start');await this.save();
      let sbx;
      try{
        sbx=await this.provider.create(s);s.sandboxId=sbx.sandboxId;await this.save();
        await this.provider.checkout(sbx,s);this.handles.set(id,sbx);s.state='running';this.audit(s,'provisioned');s.lastActive=Date.now();await this.save();
      }catch(e){s.state='error';s.error=sbx?'Repository checkout or initialization failed.':'Sandbox provisioning failed.';if(sbx)try{await this.provider.kill(s.sandboxId);s.sandboxId=null;}catch{s.state='unknown';}this.audit(s,'provision-failed',s.error);await this.save();if(s.state==='unknown')s.error+=' Check provider console before creating another sandbox.';}
      return this.public(s);
    });
  }
  async resume(id){
    return this.lock(id,async()=>{
      const s=this.lookup(id);
      if(s.state==='running'&&this.handles.has(id))return this.public(s);
      if(!s.sandboxId||!['paused','unknown','running'].includes(s.state))throw Error('This environment cannot be resumed.');
      if(s.state==='paused'&&this.count()>=this.maxActive)throw Error('Active environment quota reached.');
      s.state='resuming';await this.save();
      try{this.handles.set(id,await this.provider.connect(s.sandboxId));s.state='running';s.error='';s.lastActive=Date.now();this.audit(s,'resumed');}
      catch{ s.state='unknown';s.error='Resume not confirmed. Check the sandbox ID in the provider console.'; }
      await this.save();return this.public(s);
    });
  }
  busy(id){return [...this.jobs.values()].some(j=>j.session===id&&!j.done);}
  async pause(id){
    return this.lock(id,async()=>{
      const s=this.lookup(id);
      if(s.state==='paused')return this.public(s);
      if(this.busy(id))throw Error('Stop the active command before pausing.');
      const sbx=this.handles.get(id);if(s.state!=='running'||!sbx)throw Error('Resume the environment before requesting a verified pause.');
      s.state='pausing';await this.save();
      try{await this.provider.pause(sbx);this.handles.delete(id);s.state='paused';this.audit(s,'paused');}
      catch{s.state='unknown';s.error='Pause not confirmed; check provider console.';}
      await this.save();return this.public(s);
    });
  }
  async terminate(id){
    return this.lock(id,async()=>{
      const s=this.lookup(id);
      if(this.busy(id))throw Error('Stop the active command first.');
      if(s.sandboxId){try{await this.provider.kill(s.sandboxId);}catch{s.state='unknown';s.error='Termination not confirmed. Check provider console.';await this.save();return this.public(s);}}
      this.handles.delete(id);s.state='terminated';s.sandboxId=null;this.audit(s,'terminated');await this.save();return this.public(s);
    });
  }
  async use(id,fn){
    return this.lock(id,async()=>{
      const s=this.lookup(id),sbx=this.handles.get(id);
      if(s.state!=='running'||!sbx)throw Error('Environment is not running. Resume it first.');
      s.lastActive=Date.now();await this.save();
      try{
        if(typeof sbx.setTimeout==='function')await sbx.setTimeout(this.idleMs+120000);
        return await fn(sbx,s);
      }catch(e){throw Error(String(e.message||e).slice(0,3000));}
      finally{s.lastActive=Date.now();await this.save();}
    });
  }
  async files(id,op,args){
    if(!['list','read','write','create','mkdir','find'].includes(op))throw Error('Unknown file action.');
    return this.use(id,async(sbx,s)=>{const result=await this.provider.files(sbx,op,args);this.audit(s,'files:'+op,String(args.path||args.query||''));return result;});
  }
  async git(id,action,arg){
    return this.use(id,async(sbx,s)=>{
      const run=args=>this.provider.git(sbx,args);
      if(action==='status'){
        const [status,branches,diff,staged]=await Promise.all([run(['status','--short','--branch']),run(['branch','--format=%(refname:short)']),run(['diff','--no-ext-diff']),run(['diff','--cached','--no-ext-diff'])]);
        return {status,branches:branches.split('\n').filter(Boolean),diff:trim(diff),staged:trim(staged)};
      }
      let args;
      if(action==='stage')args=['add','--all'];
      else if(action==='unstage')args=['reset'];
      else if(action==='commit')args=['-c','user.name=AdaptAI','-c','user.email=adaptai@localhost','commit','-m',safeText(String(arg),500)];
      else if(action==='branch')args=['switch','-c',validBranch(arg)];
      else if(action==='switch')args=['switch',validBranch(arg)];
      else throw Error('Unsupported cloud Git action.');
      if(args.some(x=>!x))throw Error('Missing Git argument.');
      const value=await run(args);this.audit(s,'git:'+action,String(arg||''));return value;
    });
  }
  async run(id,command){
    safeText(command);
    return this.use(id,async(sbx,s)=>{
      if(this.busy(id))throw Error('A command is already running for this conversation.');
      if(this.jobs.size>=100){const old=[...this.jobs.values()].find(j=>j.done);if(old)this.jobs.delete(old.id);else throw Error('Job queue full.');}
      const j={id:randomUUID(),session:id,events:[],seq:0,bytes:0,done:false,exitCode:null,error:''};
      this.jobs.set(j.id,j);this.audit(s,'command-start','Command submitted; details retained in desktop conversation.');
      const append=(kind,value)=>{const text=String(value);if(j.bytes<MAX_OUTPUT){const chunk=text.slice(0,MAX_OUTPUT-j.bytes);j.events.push({seq:++j.seq,kind,text:chunk});j.bytes+=chunk.length;}};
      try{
        j.handle=await this.provider.run(sbx,command,{stdout:v=>append('stdout',v),stderr:v=>append('stderr',v)});
        Promise.resolve(this.provider.wait(j.handle)).then(result=>{j.exitCode=result.exitCode??0;}).catch(e=>{j.error=String(e.message||e);j.exitCode=null;})
          .finally(async()=>{j.done=true;s.lastActive=Date.now();this.audit(s,'command-finished',j.exitCode===null?'Result unknown':'Exit '+j.exitCode);await this.save().catch(()=>{});});
      }catch(e){j.done=true;j.error=String(e.message||e);this.audit(s,'command-start-failed');throw Error(j.error);}
      return {jobId:j.id};
    });
  }
  job(id,jobId){const j=this.jobs.get(jobId);if(!j||j.session!==id)throw Error('Command result unavailable; it may have expired after control plane restart.');return j;}
  poll(id,jobId,after=0){const j=this.job(id,jobId);return {events:j.events.filter(e=>e.seq>after),done:j.done,exitCode:j.exitCode,error:j.error,truncated:j.bytes>=MAX_OUTPUT};}
  async stop(id,jid){const j=this.job(id,jid);if(!j.done&&j.handle)await this.provider.stop(j.handle);return true;}
  async input(id,jid,data){const j=this.job(id,jid);if(j.done||!j.handle)throw Error('Command is not running.');await this.provider.input(j.handle,String(data).slice(0,12000));return true;}
  async sweep(){for(const s of this.sessions.values())if(s.state==='running'&&!this.busy(s.id)&&!this.locks.has(s.id)&&Date.now()-s.lastActive>this.idleMs)await this.pause(s.id).catch(()=>{});}
}
