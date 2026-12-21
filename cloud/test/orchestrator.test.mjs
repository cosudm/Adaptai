import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Orchestrator,normalizeRepo} from '../orchestrator.mjs';
function mockProvider(){
  const sandboxes=new Map();
  return {
    sandboxes,
    async create(s){const sbx={sandboxId:randomUUID(),state:'running',files:new Map(),async setTimeout(){}};sandboxes.set(sbx.sandboxId,sbx);return sbx;},
    async checkout(sbx,s){sbx.files.set('README.md','Initial '+s.repo);sbx.branch=s.branch;},
    async connect(id){const sbx=sandboxes.get(id);if(!sbx||sbx.state==='killed')throw Error('missing');sbx.state='running';return sbx;},
    async pause(sbx){sbx.state='paused';},
    async kill(id){sandboxes.get(id).state='killed';},
    async files(sbx,op,args){if(op==='write'){sbx.files.set(args.path,args.content);return {path:args.path}}if(op==='read')return sbx.files.get(args.path);return [];},
    async git(sbx,args){return args[0]==='status'?'## '+sbx.branch:'';},
    async run(sbx,command,callbacks){callbacks.stdout('remote '+command+'\n');return {async wait(){return {exitCode:0};}};},
    async wait(handle){return handle.wait();},async stop(){},async input(){}
  };
}
test('validates GitHub repository identifiers',()=>{
  assert.equal(normalizeRepo('FreedomOperations/freedomdrive'),'https://github.com/freedomoperations/freedomdrive.git');
  assert.throws(()=>normalizeRepo('https://example.com/owner/repo'));
  assert.throws(()=>normalizeRepo('https://user:token@github.com/owner/repo'));
});
test('isolates conversations, enforces quota and retains workspace state across pause and restart',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'adaptai-cloud-')),store=path.join(dir,'state.json'),provider=mockProvider();
  const create=()=>new Orchestrator({provider,store,allowedRepos:['owner/repo'],maxActive:1,idleMs:100});
  try{
    let control=create();await control.init();
    const a=randomUUID(),b=randomUUID();
    await assert.rejects(control.provision({id:a,repo:'owner/unauthorized'}));
    const initial=await control.provision({id:a,repo:'owner/repo'});assert.equal(initial.state,'running');
    assert.equal(initial.branch,'adaptai/'+a);
    assert.equal((await control.provision({id:a,repo:'owner/repo'})).sandboxId,initial.sandboxId);
    await assert.rejects(control.provision({id:b,repo:'owner/repo'}));
    await control.files(a,'write',{path:'notes.txt',content:'persisted'});
    assert.equal((await control.pause(a)).state,'paused');
    await assert.rejects(control.files(a,'read',{path:'notes.txt'}));
    const other=await control.provision({id:b,repo:'owner/repo'});assert.notEqual(other.sandboxId,initial.sandboxId);
    assert.equal(await control.files(b,'read',{path:'notes.txt'}),undefined);
    await control.terminate(b);
    control=create();await control.init();assert.equal(control.lookup(a).state,'paused');
    assert.equal((await control.resume(a)).state,'running');
    assert.equal(await control.files(a,'read',{path:'notes.txt'}),'persisted');
    const job=await control.run(a,'echo ready');
    await new Promise(r=>setTimeout(r,10));
    const output=control.poll(a,job.jobId,0);assert.equal(output.done,true);assert.equal(output.exitCode,0);assert.equal(output.events[0].text,'remote echo ready\n');
    await assert.rejects(async()=>control.poll(b,job.jobId,0));
    assert.equal((await control.terminate(a)).state,'terminated');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('control plane restart marks previously running sandbox as unknown',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'adaptai-cloud-')),store=path.join(dir,'state.json'),provider=mockProvider(),id=randomUUID();
  try{
    let o=new Orchestrator({provider,store,allowedRepos:['owner/repo']});await o.init();await o.provision({id,repo:'owner/repo'});
    o=new Orchestrator({provider,store,allowedRepos:['owner/repo']});await o.init();assert.equal(o.lookup(id).state,'unknown');assert.equal((await o.resume(id)).state,'running');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
