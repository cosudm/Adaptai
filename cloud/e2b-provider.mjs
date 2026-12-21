import { randomUUID } from 'node:crypto';
const WORK='/home/user/adaptai-workspace';
const quote=value=>"'"+String(value).replaceAll("'","'\\''")+"'";
const FS_SCRIPT=String.raw`import os,sys,json,pathlib
args=json.load(open(sys.argv[1])); os.unlink(sys.argv[1])
root=pathlib.Path(sys.argv[2]).resolve()
def target(rel,create=False):
    if not isinstance(rel,str) or pathlib.Path(rel).is_absolute() or '\x00' in rel: raise ValueError('Use a project-relative path')
    p=(root/rel).resolve(strict=False)
    if p!=root and root not in p.parents: raise ValueError('Path leaves project')
    return p
def entry(p):
    return {'name':p.name,'path':p.relative_to(root).as_posix(),'kind':'directory' if p.is_dir() else 'file'}
ignored={'.git','node_modules','dist','.next','.venv','coverage'}
def listed(p):
    return sorted([x for x in p.iterdir() if x.name not in ignored and not x.is_symlink()],key=lambda x:(not x.is_dir(),x.name.lower()))[:1500]
def read(p):
    if not p.is_file() or p.stat().st_size>2097152: raise ValueError('Only text files under 2 MB are supported')
    b=p.read_bytes()
    if b'\0' in b: raise ValueError('Binary file')
    return b.decode('utf-8')
op=args['op']; p=target(args.get('path',''))
if op=='list': value=[entry(x) for x in listed(p)]
elif op=='read': value=read(p)
elif op=='write':
    c=args['content']
    if not isinstance(c,str) or len(c.encode())>2097152: raise ValueError('File too large')
    if 'expected' in args and isinstance(args['expected'],str) and read(p)!=args['expected']: raise ValueError('File changed on disk. Reopen before saving')
    p.write_text(c,encoding='utf-8'); value={'path':args['path'],'bytes':len(c.encode())}
elif op=='create':
    with p.open('x'): pass
    value={'path':args['path']}
elif op=='mkdir': p.mkdir(); value=True
elif op=='find':
    q=str(args['query']).lower(); value=[]; count=0; stack=[root]
    while stack and len(value)<250 and count<10000:
        for x in listed(stack.pop()):
            count+=1
            if q in x.relative_to(root).as_posix().lower(): value.append(entry(x))
            if x.is_dir(): stack.append(x)
            if len(value)>=250 or count>=10000: break
else: raise ValueError('Unknown file operation')
print(json.dumps(value))
`;
function result(e){return {exitCode:Number.isInteger(e.exitCode)?e.exitCode:1,stdout:String(e.stdout||''),stderr:String(e.stderr||e.message||'')};}
export class E2BProvider {
  constructor({template='base',token='',idleMs=600000,network=false,allowOut=[],retentionSeconds=604800}={}){
    this.template=template; this.githubToken=token;this.idleMs=idleMs;this.network=network;this.allowOut=allowOut;this.retentionSeconds=retentionSeconds;
  }
  async sdk(){return (await import('e2b')).Sandbox;}
  async create(session){
    if(!this.network)throw Error('Provisioning requires ADAPTAI_ALLOW_NETWORK=1 and explicit egress policy.');
    const Sandbox=await this.sdk();
    return Sandbox.create(this.template,{timeoutMs:this.idleMs+120000,lifecycle:{onTimeout:'pause',autoResume:false,pausedRetentionMs:this.retentionSeconds*1000},secure:true,allowInternetAccess:true,
      network:{allowPublicTraffic:false,...(this.allowOut.length?{allowOut:this.allowOut}:{})},metadata:{app:'adaptai',conversation:session.id}});
  }
  async connect(id){const Sandbox=await this.sdk();return Sandbox.connect(id,{timeoutMs:this.idleMs+120000});}
  async pause(sbx){await sbx.pause({mode:'filesystem'});}
  async kill(id){const Sandbox=await this.sdk();await Sandbox.kill(id);}
  async checkout(sbx,session){
    const envs={GIT_TERMINAL_PROMPT:'0'};
    // Credential is scoped to this clone invocation; the stored origin URL contains no token.
    if(this.githubToken){
      envs.GIT_CONFIG_COUNT='1';envs.GIT_CONFIG_KEY_0='http.https://github.com/.extraheader';
      envs.GIT_CONFIG_VALUE_0='Authorization: Basic '+Buffer.from('x-access-token:'+this.githubToken).toString('base64');
    }
    const base=session.base?(' --branch '+quote(session.base)):'';
    await sbx.commands.run('git clone --single-branch'+base+' -- '+quote(session.repo)+' '+quote(WORK),{timeoutMs:180000,envs});
    await sbx.commands.run('git switch -c '+quote(session.branch),{cwd:WORK,timeoutMs:30000});
    // Verify expected tools before presenting a running environment.
    await sbx.commands.run('git --version && python3 --version',{cwd:WORK,timeoutMs:15000});
  }
  async files(sbx,op,args){
    const tmp='/tmp/adaptai-'+randomUUID()+'.json';
    await sbx.files.write(tmp,JSON.stringify({op,...args}));
    let out;
    try {out=await sbx.commands.run('python3 -c '+quote(FS_SCRIPT)+' '+quote(tmp)+' '+quote(WORK),{cwd:WORK,timeoutMs:30000});}
    catch(e){throw Error(String(e.stderr||e.message).slice(-3000));}
    return JSON.parse(out.stdout);
  }
  async git(sbx,args){
    if(!Array.isArray(args)||args.some(v=>typeof v!=='string'))throw Error('Invalid git arguments.');
    try{return (await sbx.commands.run('git --no-pager '+args.map(quote).join(' '),{cwd:WORK,timeoutMs:30000})).stdout.trimEnd();}
    catch(e){throw Error(String(e.stderr||e.message).slice(-3000));}
  }
  async run(sbx,command,callbacks={}){
    return sbx.commands.run(command,{cwd:WORK,timeoutMs:300000,background:true,stdin:true,onStdout:callbacks.stdout,onStderr:callbacks.stderr});
  }
  async wait(handle){try{return await handle.wait();}catch(e){return result(e);}}
  async stop(handle){await handle.kill();}
  async input(handle,data){await handle.sendStdin(data);}
}
