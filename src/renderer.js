'use strict';
const api=window.adaptai;
const $=id=>document.getElementById(id);
const el=(tag,className,text)=>{const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e;};
const button=(text,fn,title)=>{const b=el('button','',text);b.type='button';b.addEventListener('click',()=>safe(fn));if(title)b.title=title;return b;};
const uid=()=>crypto.randomUUID();
const getStored=(key,fallback)=>{try {return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
function setStored(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch(e){notify('Unable to persist local state: '+e.message,true);}}
let projects=[],projectId=getStored('adaptai.project',null),chats=getStored('adaptai.chats',[]),chatId=getStored('adaptai.chat',null),showArchive=false;
let pane='browser',provider={},busy=false,attachments=[],editorSets=new Map(),treeCache=new Map(),expanded=new Set(),gitData=null,searchToken=0;
let browserTabs=[{id:uid(),label:'New tab',url:'',ready:false}],activeBrowser=browserTabs[0].id,modal=false;
let terminals=new Map(),activeTerm=null,termHistory=[],historyIndex=0;
let toastTimer;
function notify(text,error=false){$('statusText').textContent=String(text);const t=$('toast');t.textContent=String(text);t.classList.toggle('error',error);t.classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.add('hidden'),3600);}
function errText(e){return String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error: /,'');}
async function safe(fn){try{return await fn();}catch(e){notify(errText(e),true);}}
function activeProject(){return projects.find(p=>p.id===projectId)||null;}
function activeChat(){return chats.find(c=>c.id===chatId)||null;}
function persistChats(){setStored('adaptai.chats',chats);setStored('adaptai.chat',chatId);setStored('adaptai.project',projectId);}
function editorSet(){const key=projectId||'none';if(!editorSets.has(key))editorSets.set(key,{docs:new Map(),active:null});return editorSets.get(key);}
function selectedDoc(){const set=editorSet();return set.docs.get(set.active);}
function activeTab(){return browserTabs.find(t=>t.id===activeBrowser);}
function currentTerm(){if(!projectId)return null;if(!terminals.has(projectId))terminals.set(projectId,{text:'AdaptAI shell ready.\n',id:null,history:[]});return terminals.get(projectId);}
function renderHeader(){
  const p=activeProject();
  $('workspaceTitle').textContent=p?p.name:'Personal workspace';
  $('workspaceSub').textContent=p?p.root:'Local environment';
  $('workspaceSub').title=p?.root||'';
  $('dockProject').textContent=p?p.name:'No project';
  $('contextChip').replaceChildren(el('span','dot '+(p?'green':'')),document.createTextNode(p?p.name:' No project selected'));
  $('terminalRoot').textContent=p?p.root:'Select a project';
  $('termCommand').disabled=!p;
  $('runCommand').disabled=!p||!!currentTerm()?.id;
  $('agentToggle').disabled=!p||busy;
}
function renderProjects(){
  const container=$('projectList');container.replaceChildren();
  if(!projects.length)container.append(el('div','empty-small','No projects yet. Open a folder to get started.'));
  for(const p of [...projects].sort((a,b)=>Number(b.pinned)-Number(a.pinned)||a.name.localeCompare(b.name))){
    const row=el('div','project-line'+(p.id===projectId?' selected':''));
    const select=button('',()=>switchProject(p.id),p.root);select.className='project-button';
    const name=el('b','');name.append(el('span','side-icon',p.pinned?'◆':'▱'),document.createTextNode(p.name));
    select.append(name,el('small','',p.root));
    const actions=el('div','row-actions');
    actions.append(button(p.pinned?'◇':'♧',async()=>{const changed=await api.projects.patch(p.id,{pinned:!p.pinned});projects=projects.map(v=>v.id===p.id?changed:v);renderProjects();},p.pinned?'Unpin project':'Pin project'),
      button('⋯',()=>projectOptions(p),'Project options'));
    row.append(select,actions);container.append(row);
  }
}
async function projectOptions(p){
  const action=await ask('Project options','Enter rename, reveal, or remove. Removing a project only removes it from AdaptAI.','rename');
  if(!action)return;
  if(action==='rename'){const name=await ask('Rename project','Choose a display name.',p.name);if(name){const updated=await api.projects.patch(p.id,{name});projects=projects.map(v=>v.id===p.id?updated:v);renderProjects();renderHeader();}}
  else if(action==='reveal')await api.projects.reveal(p.id);
  else if(action==='remove'){if(await ask('Remove project?','Type REMOVE to confirm. Files and conversations remain on disk.','')!=='REMOVE')return;await api.projects.remove(p.id);projects=projects.filter(x=>x.id!==p.id);if(projectId===p.id)await switchProject(null);renderProjects();}
  else notify('Choose rename, reveal, or remove.',true);
}
function renderChats(){
  const list=$('chatList');list.replaceChildren();
  $('archiveToggle').textContent=showArchive?'Active':'Archive';
  const query=$('chatSearch').value.toLowerCase().trim();
  const filtered=chats.filter(c=>!!c.archived===showArchive&&(!query||(c.title+' '+c.messages.map(m=>m.content||'').join(' ')).toLowerCase().includes(query))).sort((a,b)=>b.updated-a.updated);
  if(!filtered.length)list.append(el('div','empty-small',showArchive?'No archived conversations.':'Start a conversation to add it here.'));
  for(const c of filtered){
    const row=el('div','chat-line'+(c.id===chatId?' selected':''));
    const select=button('',()=>selectChat(c.id),c.title);select.className='chat-button';
    const name=el('b','');name.append(el('span','side-icon','◌'),document.createTextNode(c.title));
    select.append(name,el('small','',projects.find(p=>p.id===c.projectId)?.name||'Personal'));
    const actions=el('div','row-actions');
    actions.append(button(c.archived?'↶':'⋯',async()=>{if(c.archived){c.archived=false;persistChats();renderChats();return;}const action=await ask('Conversation actions','Enter rename, archive, or delete.','rename');if(action==='rename'){const name=await ask('Rename conversation','Choose a title.',c.title);if(name)c.title=name;}else if(action==='archive')c.archived=true;else if(action==='delete'){if(await ask('Delete conversation','Type DELETE to confirm.','')!=='DELETE')return;chats=chats.filter(x=>x.id!==c.id);if(chatId===c.id)chatId=null;}else return;persistChats();renderChats();renderMessages();},'Conversation actions'));
    row.append(select,actions);list.append(row);
  }
}
const welcome=$('welcome');
function renderMessages(){
  const c=activeChat();$('chatTitle').textContent=c?.title||'New conversation';
  const container=$('messages');container.replaceChildren();
  if(!c||c.messages.length===0)container.append(welcome);
  else{
    for(const m of c.messages){
      const type=m.role;
      if(type==='assistant'&&!m.content&&!m.tool_calls)continue;
      if(type==='tool'){
        const box=el('details','message tool');box.append(el('summary','',m.toolName||'Tool result'),el('pre','',m.content||''));container.append(box);continue;
      }
      const box=el('article','message '+type);
      const heading=el('div','message-header');heading.append(el('span','avatar',type==='user'?'U':type==='error'?'!':'◆'),document.createTextNode(type==='user'?'You':type==='error'?'Provider error':'AdaptAI'));
      box.append(heading);
      if(m.content)box.append(el('div','message-content',m.content));
      if(m.tool_calls)for(const call of m.tool_calls){const detail=el('details','message tool');detail.append(el('summary','','Requested action: '+call.function.name.replaceAll('_',' ')),el('pre','',call.function.arguments));box.append(detail);}
      container.append(box);
    }
  }
  if(busy&&c?.id===busyChat)container.append(el('div','message tool','AdaptAI is working…'));
  container.scrollTop=container.scrollHeight;
}
async function addProject(){const p=await api.projects.add();if(!p)return;projects=await api.projects.list();await switchProject(p.id);notify('Opened '+p.name);}
async function switchProject(id,{keepChat=false}={}){
  if(id&&!projects.some(p=>p.id===id))id=null;
  if(id===projectId){renderHeader();renderProjects();return;}
  projectId=id;treeCache.clear();expanded.clear();gitData=null;attachments=[];renderAttachments();$('fileSearch').value='';
  if(!keepChat)chatId=null;
  persistChats();renderHeader();renderProjects();renderChats();renderMessages();
  renderEditor();renderTerminal();renderGit();
  if(pane==='files')await refreshTree();if(pane==='git')await refreshGit(); 
}
async function selectChat(id){
  const c=chats.find(x=>x.id===id);if(!c)return;
  chatId=id;await switchProject(c.projectId,{keepChat:true});attachments=[];renderAttachments();persistChats();renderChats();renderMessages();
}
function newChat(){chatId=null;attachments=[];renderAttachments();persistChats();renderChats();renderMessages();$('promptInput').focus();}
function getOrCreateChat(prompt){
  let c=activeChat();
  if(!c){c={id:uid(),projectId,title:prompt.trim().slice(0,65)||'New conversation',messages:[],updated:Date.now(),archived:false};chats.push(c);chatId=c.id;}
  return c;
}
function renderAttachments(){const box=$('attachments');box.replaceChildren();for(const a of attachments){const tag=el('div','attach-pill',a.path+' ');tag.append(button('×',()=>{attachments=attachments.filter(v=>v!==a);renderAttachments();},'Remove attachment'));box.append(tag);}}
function attachFile(){const doc=selectedDoc();if(!doc){notify('Open a file in the editor first.',true);return;}attachments=attachments.filter(a=>a.path!==doc.path);attachments.push({path:doc.path,text:doc.text.slice(0,40000)});renderAttachments();notify('File context added to the next message.');}
let busyChat=null;
function setBusy(value,id=null){busy=value;busyChat=id;$('sendBtn').disabled=value;$('agentToggle').disabled=value||!projectId;$('promptInput').disabled=value;renderMessages();}
function usableMessage(m){
  if(m.role==='error')return null;
  if(m.role==='tool')return {role:'tool',tool_call_id:m.tool_call_id,content:m.content};
  return {role:m.role,content:m.content||'',...(m.tool_calls?{tool_calls:m.tool_calls}:{})};
}
async function sendPrompt(text){
  if(busy||!text.trim())return;
  const prompt=text.trim(),c=getOrCreateChat(prompt),pid=c.projectId,agent=$('agentToggle').checked&&!!pid;
  const extra=attachments.map(a=>'\n\nAttached project file: '+a.path+'\n'+a.text).join('');
  c.messages.push({role:'user',content:prompt+extra});c.updated=Date.now();
  attachments=[];renderAttachments();$('promptInput').value='';showArchive=false;persistChats();renderChats();setBusy(true,c.id);
  try{
    for(let step=0;step<6;step++){
      const messages=c.messages.map(usableMessage).filter(Boolean);
      const answer=await api.ai.complete({messages,project:pid&&projects.some(p=>p.id===pid)?pid:null,agent});
      c.messages.push(answer);c.updated=Date.now();persistChats();if(chatId===c.id)renderMessages();
      if(!answer.tool_calls?.length)break;
      if(!agent){for(const call of answer.tool_calls)c.messages.push({role:'tool',tool_call_id:call.id,toolName:'Action blocked',content:'Agent tools are disabled.'});break;}
      for(const call of answer.tool_calls){
        let result;
        try{const args=JSON.parse(call.function.arguments);result=await api.ai.tool(pid,call.function.name,args);}
        catch(e){result={error:errText(e)};}
        const content=typeof result==='string'?result:JSON.stringify(result,null,2);
        c.messages.push({role:'tool',tool_call_id:call.id,toolName:call.function.name.replaceAll('_',' '),content:(content||'No output').slice(0,60000)});
        persistChats();if(chatId===c.id)renderMessages();
        if(call.function.name==='write_file'&&(!result||!result.error)&&projectId===pid){treeCache.clear();if(pane==='files')await refreshTree();}
      }
      if(step===5)c.messages.push({role:'assistant',content:'Tool-step limit reached. Review the results and send another message to continue.'});
    }
  }catch(e){c.messages.push({role:'error',content:errText(e)});notify(errText(e),true);}
  finally{c.updated=Date.now();persistChats();setBusy(false);renderChats();}
}
async function openSettings(){
  provider=await api.settings.get();$('providerUrl').value=provider.endpoint;$('providerModel').value=provider.model;$('providerKey').value='';$('clearKey').checked=false;
  $('themeSelect').value=document.documentElement.dataset.theme||'dark';
  $('keyStatus').textContent=(provider.hasKey?'API key configured. ':'No stored API key. ')+(provider.encrypted?'System encryption available.':'Secure storage unavailable: new keys stay in memory only.');
  await openDialog($('settingsDialog'));
}
function applyProvider(){ $('modelLabel').textContent=provider.model||'Configure model';$('providerState').textContent=provider.hasKey?'API key configured':provider.endpoint?.includes('localhost')?'Local provider':'No API key configured'; }
async function openDialog(d){modal=true;await api.browser.show(null,{});d.showModal();}
function closeDialog(d){if(d.open)d.close();}
async function ask(title,description,value){
  const d=$('inputDialog');$('inputTitle').textContent=title;$('inputDescription').textContent=description;$('inputValue').value=value||'';
  await openDialog(d);$('inputValue').focus();$('inputValue').select();
  return new Promise(resolve=>{
    let result=null;
    const submit=e=>{e.preventDefault();result=$('inputValue').value.trim();d.close();};
    const closed=()=>{$('inputForm').removeEventListener('submit',submit);resolve(result);};
    $('inputForm').addEventListener('submit',submit);d.addEventListener('close',closed,{once:true});
  });
}
for(const d of document.querySelectorAll('dialog'))d.addEventListener('close',()=>{modal=false;syncBrowser();});
for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>closeDialog($(b.dataset.close)));
function paneVisible(){return !$('layout').classList.contains('dock-hidden');}
function syncBrowser(){
  const tab=activeTab();
  if(pane!=='browser'||!paneVisible()||modal||!tab?.ready){api.browser.show(null,{}).catch(()=>{});return;}
  const rect=$('browserHost').getBoundingClientRect();
  if(rect.width>0&&rect.height>0)api.browser.show(tab.id,{x:rect.x,y:rect.y,width:rect.width,height:rect.height}).catch(e=>notify(errText(e),true));
}
async function setPane(next){
  pane=next;
  $('layout').classList.remove('dock-hidden');
  for(const b of document.querySelectorAll('[data-pane]'))b.classList.toggle('active',b.dataset.pane===pane);
  for(const name of ['browser','files','terminal','git'])$(name+'Pane').classList.toggle('hidden',name!==pane);
  requestAnimationFrame(syncBrowser);
  if(pane==='files')await refreshTree();
  if(pane==='git')await refreshGit();
  if(pane==='terminal')renderTerminal();
}
function renderBrowser(){
  const root=$('browserTabs');root.replaceChildren();
  for(const t of browserTabs){
    const row=el('div','browser-tab'+(t.id===activeBrowser?' active':''));
    row.append(button((t.loading?'◌ ':t.ready?'◉ ':'＋ ')+(t.label||'New tab'),()=>{activeBrowser=t.id;renderBrowser();syncBrowser();},t.url||'New tab'),
      button('×',()=>closeBrowserTab(t.id),'Close tab'));root.append(row);
  }
  const t=activeTab();if(document.activeElement!==$('address'))$('address').value=t?.url==='about:blank'?'':t?.url||'';
  $('browserHome').classList.toggle('hidden',!!t?.ready);
  $('backBtn').disabled=!t?.back;$('forwardBtn').disabled=!t?.forward;$('reloadBtn').disabled=!t?.ready;$('externalBtn').disabled=!t?.ready;
  $('reloadBtn').textContent=t?.loading?'×':'⟳';$('reloadBtn').title=t?.loading?'Stop loading':'Reload';
  $('browserStatus').textContent=t?.error|| (t?.loading?'Loading…':t?.url||'Browser ready');
}
async function addBrowserTab(url=''){
  const t={id:uid(),label:'New tab',url:'',ready:false};browserTabs.push(t);activeBrowser=t.id;
  await setPane('browser');renderBrowser();syncBrowser();if(url)await navigate(url);else $('address').focus();
}
async function closeBrowserTab(id){
  await api.browser.close(id);browserTabs=browserTabs.filter(t=>t.id!==id);
  if(!browserTabs.length)browserTabs.push({id:uid(),label:'New tab',url:'',ready:false});
  if(activeBrowser===id)activeBrowser=browserTabs.at(-1).id;renderBrowser();syncBrowser();
}
async function navigate(value){
  if(!value.trim())return;
  const t=activeTab();if(!t)return;
  t.error='';const url=await api.browser.open(t.id,value);t.ready=true;t.url=url;t.label=url==='about:blank'?'Blank page':new URL(url).hostname;t.loading=true;
  $('address').blur();renderBrowser();syncBrowser();
}
api.on('browser:update',data=>{const t=browserTabs.find(t=>t.id===data.id);if(!t)return;t.url=data.url||t.url;t.label=data.title||t.label;t.loading=data.loading;t.back=data.back;t.forward=data.forward;if(data.error)t.error=data.error;else if(data.loading)t.error='';if(t.id===activeBrowser){renderBrowser();syncBrowser();}else renderBrowser();});
api.on('browser:popup',url=>safe(()=>addBrowserTab(url)));
api.on('notice',text=>notify(text));
new ResizeObserver(()=>requestAnimationFrame(syncBrowser)).observe($('browserHost'));
window.addEventListener('resize',()=>requestAnimationFrame(syncBrowser));
async function getEntries(relative){if(!treeCache.has(relative))treeCache.set(relative,await api.files.list(projectId,relative));return treeCache.get(relative);}
async function refreshTree(){if(!projectId){$('fileTree').replaceChildren(el('div','empty-small','Open a project to browse files.'));return;}const pid=projectId;treeCache.clear();try{await getEntries('');if(pid===projectId)await renderTree();}catch(e){$('fileTree').replaceChildren(el('div','empty-small',errText(e)));}}
async function renderTree(){
  const container=$('fileTree'),pid=projectId;const q=$('fileSearch').value.trim();const token=++searchToken;
  if(!pid){container.replaceChildren(el('div','empty-small','Open a project to browse files.'));return;}
  const fragment=document.createDocumentFragment();
  const row=(item,depth=0)=>{
    const isDir=item.kind==='directory';const b=button('',async()=>{if(isDir){$('fileSearch').value='';if(expanded.has(item.path))expanded.delete(item.path);else {expanded.add(item.path);await getEntries(item.path);}await renderTree();}else await openFile(item.path);},item.path);
    b.className='file-entry'+(editorSet().active===item.path?' active':'');b.append(document.createTextNode('\u00a0\u00a0'.repeat(depth)),el('span','',isDir?(expanded.has(item.path)?'⌄':'›'):'·'),document.createTextNode(q?item.path:item.name));fragment.append(b);
  };
  if(q){for(const item of await api.files.find(pid,q))row(item);}
  else{
    async function walk(relative,depth){for(const item of await getEntries(relative)){row(item,depth);if(item.kind==='directory'&&expanded.has(item.path))await walk(item.path,depth+1);}}
    await walk('',0);
  }
  if(token!==searchToken||pid!==projectId)return;
  if(!fragment.childNodes.length)fragment.append(el('div','empty-small',q?'No matching files.':'Folder is empty.'));
  container.replaceChildren(fragment);
}
async function openFile(file){
  if(!projectId)return;const pid=projectId,set=editorSet();
  if(!set.docs.has(file)){const text=await api.files.read(pid,file);set.docs.set(file,{path:file,text,saved:text});}
  if(projectId!==pid)return;set.active=file;renderEditor();await renderTree();
}
function renderEditor(){
  const set=editorSet(),container=$('editorTabs');container.replaceChildren();
  for(const d of set.docs.values()){
    const row=el('div','editor-tab'+(set.active===d.path?' active':''));
    row.append(button((d.text!==d.saved?'● ':'')+d.path.split('/').at(-1),()=>{set.active=d.path;renderEditor();safe(renderTree);},d.path),button('×',async()=>{if(d.text!==d.saved&&await ask('Discard unsaved edits?','Type DISCARD to close without saving.','')!=='DISCARD')return;set.docs.delete(d.path);if(set.active===d.path)set.active=[...set.docs.keys()].at(-1)||null;renderEditor();await renderTree();},'Close file'));container.append(row);
  }
  const d=selectedDoc();$('editorPath').textContent=d?.path||'No file selected';$('editorEmpty').classList.toggle('hidden',!!d);$('editorText').classList.toggle('hidden',!d);$('saveFile').disabled=!d||d.text===d.saved;
  if(d&&$('editorText').value!==d.text)$('editorText').value=d.text;
  $('editorStatus').textContent=d?(d.text!==d.saved?'Unsaved changes':'Saved · '+d.text.split('\n').length+' lines'):'Text editor';
}
async function saveFile(){const d=selectedDoc();if(!d)return;const pid=projectId;const text=d.text;await api.files.write(pid,d.path,text,d.saved);d.saved=text;renderEditor();notify('Saved '+d.path);}
function renderTerminal(){
  const t=currentTerm();$('terminalOutput').textContent=t?.text||'AdaptAI local terminal\nOpen a project to run commands in its directory.\n';$('terminalOutput').scrollTop=$('terminalOutput').scrollHeight;
  $('termCommand').disabled=!t||!!t.id;$('runCommand').disabled=!t||!!t.id;$('stopTerm').disabled=!t?.id;$('termInputForm').classList.toggle('hidden',!t?.id);
  $('termStatus').textContent=t?.id?'Command running · stdin available':'One command at a time · command history with ↑ / ↓';
}
function appendTerminal(t,text){t.text=(t.text+text).slice(-200000);if(t===currentTerm()){const output=$('terminalOutput');output.textContent=t.text;output.scrollTop=output.scrollHeight;}}
async function runTerminal(command){
  const t=currentTerm();if(!t||t.id||!command.trim())return;
  const pid=projectId,id=uid();t.id=id;t.history.push(command);historyIndex=t.history.length;$('termCommand').value='';appendTerminal(t,'\n$ '+command+'\n');renderTerminal();
  try{await api.terminal.run(pid,id,command);}catch(e){t.id=null;appendTerminal(t,errText(e)+'\n');renderTerminal();}
}
api.on('terminal:data',({id,text})=>{for(const t of terminals.values())if(t.id===id){appendTerminal(t,text);break;}});
api.on('terminal:exit',({id,code})=>{for(const t of terminals.values())if(t.id===id){t.id=null;appendTerminal(t,'\n[Process exited '+(code??'after interruption')+']\n');if(t===currentTerm())renderTerminal();break;}});
function renderGit(){
  const d=gitData;
  $('gitBranch').textContent=d?.status?.split('\n')[0]||'No Git repository loaded';
  $('gitStatus').textContent=d?.status||'Open a local Git repository.';
  $('gitDiff').textContent=d?((d.staged?'STAGED CHANGES\n'+d.staged+'\n\n':'')+(d.diff||'No unstaged tracked changes.')):'No diff loaded.';
  const select=$('branchSelect');select.replaceChildren(el('option','','Switch branch…'));select.firstChild.value='';
  for(const b of d?.branches||[]){const o=el('option','',b);o.value=b;select.append(o);}
  for(const id of ['newBranch','branchSelect','stageAll','unstageAll','reviewDiff'])$(id).disabled=!d;
  $('initGit').disabled=!projectId;
}
async function refreshGit(){
  if(!projectId){gitData=null;renderGit();return;}
  const pid=projectId;
  try{const data=await api.git.status(pid);if(projectId===pid){gitData=data;renderGit();}}
  catch(e){if(projectId===pid){gitData=null;renderGit();$('gitStatus').textContent=errText(e)+'\nInitialize if this is a new repository.';}}
}
async function gitAction(action,arg){if(!projectId)throw Error('Open a project first.');const result=await api.git.action(projectId,action,arg);notify(result||'Git action completed.');await refreshGit();if(action==='switch'||action==='branch'){treeCache.clear();if(pane==='files')await refreshTree();}}
function bind(id,fn){$(id).addEventListener('click',()=>safe(fn));}
function submit(id,fn){$(id).addEventListener('submit',e=>{e.preventDefault();safe(fn);});}
for(const id of ['addProject','openProjectTop'])bind(id,addProject);
for(const id of ['settingsBtn','footerSettings','modelLabel'])bind(id,openSettings);
bind('newChat',newChat);
bind('renameChat',async()=>{const c=activeChat();if(!c)return;const title=await ask('Rename conversation','Enter a new title.',c.title);if(title){c.title=title;persistChats();renderChats();renderMessages();}});
bind('archiveToggle',()=>{showArchive=!showArchive;renderChats();});
$('chatSearch').addEventListener('input',renderChats);
bind('toggleDock',()=>{$('layout').classList.toggle('dock-hidden');requestAnimationFrame(syncBrowser);});
for(const b of document.querySelectorAll('[data-pane]'))b.addEventListener('click',()=>safe(()=>setPane(b.dataset.pane)));
for(const b of document.querySelectorAll('[data-prompt]'))b.addEventListener('click',()=>{$('promptInput').value=b.dataset.prompt;$('promptInput').focus();});
for(const b of document.querySelectorAll('[data-url]'))b.addEventListener('click',()=>safe(()=>navigate(b.dataset.url)));
bind('attachFile',attachFile);
submit('composer',()=>sendPrompt($('promptInput').value));
$('promptInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();safe(()=>sendPrompt($('promptInput').value));}});
submit('settingsForm',async()=>{provider=await api.settings.save({endpoint:$('providerUrl').value,model:$('providerModel').value,key:$('providerKey').value,clearKey:$('clearKey').checked});const theme=$('themeSelect').value;document.documentElement.dataset.theme=theme;setStored('adaptai.theme',theme);applyProvider();$('providerKey').value='';closeDialog($('settingsDialog'));notify('Preferences saved.');});
bind('addTab',()=>addBrowserTab());
submit('addressForm',()=>navigate($('address').value));
submit('homeSearch',()=>navigate($('homeAddress').value));
for(const [id,action] of [['backBtn','back'],['forwardBtn','forward'],['externalBtn','external']])bind(id,()=>api.browser.action(activeBrowser,action));
bind('reloadBtn',()=>api.browser.action(activeBrowser,activeTab()?.loading?'stop':'reload'));
bind('refreshFiles',refreshTree);
let searchTimer;$('fileSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>safe(renderTree),200);});
bind('newFile',async()=>{if(!projectId)throw Error('Open a project first.');const name=await ask('Create file','Enter its path relative to the project folder.','untitled.txt');if(name){await api.files.create(projectId,name);await refreshTree();await openFile(name);notify('Created '+name);}});
bind('newFolder',async()=>{if(!projectId)throw Error('Open a project first.');const name=await ask('Create folder','Enter a folder path relative to the project.','');if(name){await api.files.mkdir(projectId,name);await refreshTree();notify('Created '+name);}});
$('editorText').addEventListener('input',()=>{const doc=selectedDoc();if(doc){doc.text=$('editorText').value;renderEditor();}});
$('editorText').addEventListener('keydown',e=>{if(e.key==='Tab'){e.preventDefault();const x=$('editorText');x.setRangeText('  ',x.selectionStart,x.selectionEnd,'end');x.dispatchEvent(new Event('input'));}});
bind('saveFile',saveFile);
submit('termForm',()=>runTerminal($('termCommand').value));
bind('stopTerm',()=>api.terminal.stop(currentTerm()?.id));
bind('clearTerm',()=>{const t=currentTerm();if(t)t.text='';renderTerminal();});
submit('termInputForm',async()=>{const t=currentTerm();if(t?.id){await api.terminal.input(t.id,$('termInput').value+'\n');$('termInput').value='';}});
$('termCommand').addEventListener('keydown',e=>{const t=currentTerm();if(!t)return;if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();historyIndex=Math.max(0,Math.min(t.history.length,historyIndex+(e.key==='ArrowUp'?-1:1)));$('termCommand').value=t.history[historyIndex]||'';}});
bind('refreshGit',refreshGit);bind('initGit',()=>gitAction('init'));bind('stageAll',()=>gitAction('stage'));bind('unstageAll',()=>gitAction('unstage'));
bind('newBranch',async()=>{const name=await ask('Create branch','Create and switch to a new Git branch.','feature/');if(name)await gitAction('branch',name);});
$('branchSelect').addEventListener('change',()=>safe(async()=>{const name=$('branchSelect').value;if(name)await gitAction('switch',name);}));
submit('commitForm',async()=>{const message=$('commitMessage').value.trim();if(!message)throw Error('Enter a commit message.');await gitAction('commit',message);$('commitMessage').value='';});
bind('reviewDiff',()=>{if(!gitData)throw Error('Load a repository first.');const diff=(gitData.staged+'\n'+gitData.diff).trim();if(!diff){notify('No tracked changes to review.');return;}attachments=attachments.filter(a=>a.path!=='Git diff');attachments.push({path:'Git diff',text:diff.slice(0,50000)});renderAttachments();$('promptInput').value='Review these changes for bugs, security risks, and maintainability issues.';$('promptInput').focus();});
api.on('shortcut',action=>safe(()=>action==='new-chat'?newChat():addProject()));
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();safe(saveFile);}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='l'&&pane==='browser'&&paneVisible()){e.preventDefault();$('address').focus();$('address').select();}});
window.addEventListener('beforeunload',e=>{
  if([...editorSets.values()].some(set=>[...set.docs.values()].some(d=>d.text!==d.saved))){e.preventDefault();e.returnValue='';}
});
async function init(){
  document.documentElement.dataset.theme=getStored('adaptai.theme','dark');
  projects=await api.projects.list();
  if(!projects.some(p=>p.id===projectId))projectId=null;
  if(!chats.some(c=>c.id===chatId))chatId=null;
  if(chatId){const c=activeChat();projectId=projects.some(p=>p.id===c.projectId)?c.projectId:null;}
  provider=await api.settings.get();applyProvider();renderHeader();renderProjects();renderChats();renderMessages();renderAttachments();renderBrowser();renderEditor();renderTerminal();renderGit();
  $('clock').textContent=new Date().toLocaleDateString(undefined,{month:'short',day:'numeric'});notify('Workspace ready');
}
safe(init);
