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
let cloudBusy=false,cloudConfig={},cloudPolling=false;
let catalog=[],catalogState=null,catalogLoading=false,catalogError='',routeDraft=null,draftRoute=null,endpointRequest=0;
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
  $('terminalName').textContent=p?.kind==='cloud'?'Cloud shell · Linux':'Local shell';
  $('workspaceIcon').textContent=p?.kind==='cloud'?'☁':'◫';renderCloudControls();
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
    const name=el('b','');name.append(el('span','side-icon',p.kind==='cloud'?'☁':p.pinned?'◆':'▱'),document.createTextNode(p.name));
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
  renderRouteSummary();renderUsageMeter();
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
      if(type==='assistant'&&m.usage)box.append(usageLine(m));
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
  if(!keepChat){chatId=null;draftRoute=null;if(activeProject()?.kind==='cloud')ensureCloudChat(activeProject());}
  persistChats();renderHeader();renderProjects();renderChats();renderMessages();
  renderEditor();renderTerminal();renderGit();
  if(pane==='files')await refreshTree();if(pane==='git')await refreshGit(); 
}
async function selectChat(id){
  const c=chats.find(x=>x.id===id);if(!c)return;
  chatId=id;await switchProject(c.projectId,{keepChat:true});attachments=[];renderAttachments();persistChats();renderChats();renderMessages();
}
function newChat(){if(activeProject()?.kind==='cloud'){safe(()=>openCloudLaunch(activeProject()));return;}chatId=null;draftRoute=null;attachments=[];renderAttachments();persistChats();renderChats();renderMessages();$('promptInput').focus();}
function getOrCreateChat(prompt){
  let c=activeChat();
  if(!c&&activeProject()?.kind==='cloud'){ensureCloudChat(activeProject());c=activeChat();}
  if(!c){c={id:uid(),projectId,title:prompt.trim().slice(0,65)||'New conversation',messages:[],routing:effectiveRoute(),updated:Date.now(),archived:false};chats.push(c);chatId=c.id;}
  return c;
}
function renderAttachments(){const box=$('attachments');box.replaceChildren();for(const a of attachments){const tag=el('div','attach-pill',a.path+' ');tag.append(button('×',()=>{attachments=attachments.filter(v=>v!==a);renderAttachments();},'Remove attachment'));box.append(tag);}}
function attachFile(){const doc=selectedDoc();if(!doc){notify('Open a file in the editor first.',true);return;}attachments=attachments.filter(a=>a.path!==doc.path);attachments.push({path:doc.path,text:doc.text.slice(0,40000)});renderAttachments();notify('File context added to the next message.');}
let busyChat=null;
function setBusy(value,id=null){busy=value;busyChat=id;$('sendBtn').disabled=value;$('agentToggle').disabled=value||!projectId;$('promptInput').disabled=value;$('modelLabel').disabled=value;renderMessages();}
function usableMessage(m,route){
  if(m.role==='error')return null;
  if(m.role==='tool')return {role:'tool',tool_call_id:m.tool_call_id,content:m.content};
  return {role:m.role,content:m.content||'',...(m.tool_calls?{tool_calls:m.tool_calls}:{}),...(isRouter()&&m.gateway===route.gateway&&m.requestedModel===route.model&&Array.isArray(m.reasoning_details)?{reasoning_details:m.reasoning_details}:{})};
}
async function sendPrompt(text){
  if(busy||!text.trim())return;
  const routing=effectiveRoute(),agent=$('agentToggle').checked&&!!projectId;
  if(agent&&isRouter()){
    const unsupported=[routing.model,...routing.fallbacks].filter(id=>modelInfo(id)?.tools===false);
    if(unsupported.length)throw Error('Choose tool-capable models or disable Agent tools: '+unsupported.join(', '));
  }
  const prompt=text.trim(),c=getOrCreateChat(prompt),pid=c.projectId;
  c.routing=routing;
  const extra=attachments.map(a=>'\n\nAttached project file: '+a.path+'\n'+a.text).join('');
  c.messages.push({role:'user',content:prompt+extra});c.updated=Date.now();
  attachments=[];renderAttachments();$('promptInput').value='';showArchive=false;persistChats();renderChats();setBusy(true,c.id);
  try{
    for(let step=0;step<6;step++){
      const messages=c.messages.map(m=>usableMessage(m,routing)).filter(Boolean);
      const answer=await api.ai.complete({messages,project:pid&&projects.some(p=>p.id===pid)?pid:null,agent,route:routing});
      answer.at=Date.now();c.messages.push(answer);c.updated=Date.now();persistChats();if(chatId===c.id)renderMessages();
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
  if(busy)throw Error('Wait for the active request to finish before changing gateway settings.');
  provider=await api.settings.get();$('providerUrl').value=provider.endpoint;$('providerModel').value=provider.model;$('providerKey').value='';$('clearKey').checked=false;
  $('themeSelect').value=document.documentElement.dataset.theme||'dark';
  $('keyStatus').textContent=(provider.hasKey?'API key configured. ':'No stored API key. ')+(provider.encrypted?'System encryption available.':'Secure storage unavailable: new keys stay in memory only.');
  await openDialog($('settingsDialog'));
}
function isRouter(){
  try{const u=new URL(provider.endpoint);return u.origin==='https://openrouter.ai'&&u.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')==='/api/v1';}catch{return false;}
}
function effectiveRoute(){
  const candidate=activeChat()?.routing||draftRoute;
  const route=candidate?.gateway===provider.endpoint?candidate:{model:provider.model||'openrouter/auto',fallbacks:[],provider:'',strict:false,gateway:provider.endpoint};
  return {model:route.model,fallbacks:isRouter()?[...(route.fallbacks||[])]:[],provider:isRouter()?route.provider||'':'',strict:isRouter()&&!!route.strict,gateway:provider.endpoint};
}
function modelInfo(model){return catalog.find(m=>m.id===model);}
function toolsText(value){return value===true?'Tool calling supported':value===false?'No tool calling':'Tool support unknown';}
function costText(cost){if(cost==null||!Number.isFinite(cost))return 'Not reported';return cost===0?'$0.00':'$'+cost.toFixed(cost<0.01?6:4);}
function tokenText(tokens){return tokens==null?'—':Number(tokens).toLocaleString();}
function priceText(m){
  if(m.free)return 'Free text rates';
  if(m.prompt==null||m.completion==null)return 'Dynamic or unavailable pricing';
  return '$'+(m.prompt*1000000).toLocaleString(undefined,{maximumFractionDigits:5})+' in / $'+(m.completion*1000000).toLocaleString(undefined,{maximumFractionDigits:5})+' out per 1M';
}
function renderRouteSummary(){
  const route=effectiveRoute(),m=modelInfo(route.model);
  $('modelLabel').textContent=(isRouter()?'OpenRouter · ':'')+(m?.name||route.model)+(route.fallbacks.length?' +'+route.fallbacks.length:'');
  $('modelLabel').title=route.model+' · '+(route.provider||'Automatic provider')+' · '+toolsText(m?.tools)+(route.fallbacks.length?' · Fallbacks: '+route.fallbacks.join(', '):'');
  $('providerState').textContent=isRouter()?(provider.hasKey?'OpenRouter connected':'OpenRouter · add API key'):(provider.hasKey?'API key configured':provider.endpoint?.includes('localhost')?'Local provider':'No API key configured');
}
function applyProvider(){renderRouteSummary();if(isRouter())loadCatalog(false);}
async function loadCatalog(force=false){
  if(catalogLoading)return;
  catalogLoading=true;catalogError='';if(routeDraft)renderCatalog();
  try{catalogState=await api.router.catalog(force);catalog=catalogState.data;}
  catch(e){catalogError=errText(e);}
  finally{catalogLoading=false;if(routeDraft)renderCatalog();renderRouteSummary();}
}
function updateCapability(){
  if(!routeDraft)return;
  const m=modelInfo(routeDraft.model);
  const details=m?[toolsText(m.tools),m.context?tokenText(m.context)+' context tokens':'',priceText(m)].filter(Boolean).join(' · '):'Manual model ID · capability and price not verified';
  $('routeCapability').textContent=isRouter()?details:'Manual model ID for your configured gateway';
}
function renderCatalog(){
  if(!routeDraft)return;
  $('refreshCatalog').disabled=catalogLoading;
  const q=$('modelSearch').value.toLowerCase().trim(),free=$('freeModels').checked,tools=$('toolsModels').checked;
  const matches=catalog.filter(m=>(!q||(m.name+' '+m.id+' '+m.author).toLowerCase().includes(q))&&(!free||m.free)&&(!tools||m.tools===true));
  const ordered=matches.slice().sort((a,b)=>Number(b.id===routeDraft.model)-Number(a.id===routeDraft.model)||a.name.localeCompare(b.name));
  $('catalogCount').textContent=matches.length.toLocaleString()+' matches'+(matches.length>250?' · first 250':'');
  $('catalogList').replaceChildren();
  for(const m of ordered.slice(0,250)){
    const row=el('div','catalog-row'+(routeDraft.model===m.id?' selected':''));
    const pick=button('',()=>choosePrimary(m.id),'Use '+m.id+' as primary model');pick.className='catalog-model';
    pick.append(el('b','',m.name),el('span','',m.id+' · '+toolsText(m.tools)+(m.context?' · '+tokenText(m.context)+' context':'')),el('span','model-rate',priceText(m)));
    const add=button('+ Fallback',()=>addFallback(m.id),'Add to ordered fallback list');add.className='catalog-add';add.disabled=routeDraft.fallbacks.includes(m.id)||routeDraft.model===m.id||routeDraft.fallbacks.length>=3;
    row.append(pick,add);$('catalogList').append(row);
  }
  if(!matches.length)$('catalogList').append(el('div','empty-small',catalogLoading?'Discovering models…':catalogError?'Catalog unavailable. Enter a model ID manually.':'No matching models.'));
  $('catalogStatus').textContent=catalogLoading?'Discovering models…':catalogError?catalogError:catalogState?.stale?'Cached catalog — refresh failed. Prices may have changed.':catalogState?'Live catalog updated '+new Date(catalogState.fetchedAt).toLocaleTimeString():'Model discovery pending';
  updateCapability();
}
function renderFallbacks(){
  const box=$('fallbackList');box.replaceChildren();
  if(!routeDraft.fallbacks.length)box.append(el('span','model-caption','No backup models selected.'));
  for(const [index,model] of routeDraft.fallbacks.entries()){
    const row=el('div','fallback-item');
    const text=el('span','',(index+1)+'. '+(modelInfo(model)?.name||model));text.title=model+' · '+toolsText(modelInfo(model)?.tools);
    const up=button('↑',()=>{[routeDraft.fallbacks[index-1],routeDraft.fallbacks[index]]=[model,routeDraft.fallbacks[index-1]];renderFallbacks();},'Move earlier');up.disabled=index===0;
    const down=button('↓',()=>{[routeDraft.fallbacks[index+1],routeDraft.fallbacks[index]]=[model,routeDraft.fallbacks[index+1]];renderFallbacks();},'Move later');down.disabled=index===routeDraft.fallbacks.length-1;
    row.append(text,up,down,button('×',()=>{routeDraft.fallbacks.splice(index,1);renderFallbacks();renderCatalog();},'Remove fallback'));box.append(row);
  }
}
function addFallback(value){
  const model=String(value||'').trim();
  if(!model||/\s/.test(model)||model.length>200)throw Error('Enter a valid model identifier.');
  if(model===routeDraft.model||routeDraft.fallbacks.includes(model))return;
  if(routeDraft.fallbacks.length>=3)throw Error('Maximum three fallback models.');
  routeDraft.fallbacks.push(model);$('fallbackInput').value='';renderFallbacks();renderCatalog();
}
function choosePrimary(model){
  if(!routeDraft)return;
  if(routeDraft.model!==model){routeDraft.model=model;routeDraft.provider='';routeDraft.strict=false;}
  routeDraft.fallbacks=routeDraft.fallbacks.filter(x=>x!==model);
  $('routeModel').value=model;renderFallbacks();renderCatalog();loadEndpoints();
}
async function loadEndpoints(){
  if(!routeDraft||!isRouter())return;
  const request=++endpointRequest,model=routeDraft.model,select=$('routeProvider'),preferred=routeDraft.provider;
  select.replaceChildren(el('option','','Automatic routing'));select.firstChild.value='';
  if(preferred){const o=el('option','',preferred);o.value=preferred;select.append(o);select.value=preferred;}
  $('strictProvider').checked=routeDraft.strict;$('strictProvider').disabled=!preferred;
  if(!model||model==='openrouter/auto'||model.startsWith('~')){$('endpointsStatus').textContent='Automatic model routing determines the upstream provider.';return;}
  $('endpointsStatus').textContent='Discovering upstream endpoints…';
  try{
    const result=await api.router.endpoints(model,false);
    if(!routeDraft||request!==endpointRequest||model!==routeDraft.model)return;
    select.replaceChildren(el('option','','Automatic routing'));select.firstChild.value='';
    for(const endpoint of result.data){
      const option=el('option','',endpoint.name+' · '+endpoint.tag+(endpoint.tools===true?' · tools':endpoint.tools===false?' · no tools':''));
      option.value=endpoint.tag;select.append(option);
    }
    if(preferred&&!result.data.some(e=>e.tag===preferred)){const option=el('option','',preferred+' · not in current catalog');option.value=preferred;select.append(option);}
    select.value=preferred;
    $('endpointsStatus').textContent=result.data.length+' available endpoint'+(result.data.length===1?'':'s')+(result.stale?' · cached':'')+'. Restricting a provider also restricts fallbacks.';
  }catch(e){if(routeDraft&&request===endpointRequest)$('endpointsStatus').textContent='Endpoint discovery unavailable. Automatic provider routing is still available.';}
}
async function openRouting(){
  if(busy)throw Error('Wait for the active request to finish.');
  routeDraft=effectiveRoute();
  $('routeGateway').textContent=isRouter()?'OpenRouter · '+(provider.hasKey?'API key configured':'API key required'):(provider.endpoint||'Custom gateway');
  $('routerCatalog').classList.toggle('hidden',!isRouter());
  $('routeModel').value=routeDraft.model;$('modelSearch').value='';$('freeModels').checked=false;$('toolsModels').checked=false;$('fallbackInput').value='';
  updateCapability();renderFallbacks();renderCatalog();
  await openDialog($('routeDialog'));
  if(isRouter()){loadCatalog(false);loadEndpoints();}
}
const usageRecords=chatList=>chatList.flatMap(c=>c.messages.filter(m=>m.role==='assistant'&&m.usage).map(m=>({...m.usage,at:m.at,requested:m.requestedModel,gateway:m.gateway,chat:c.title})));
function summarize(records){
  const totals={tokens:0,prompt:0,completion:0,cost:0,knownTokens:0,knownPrompt:0,knownCompletion:0,knownCost:0,requests:records.length};
  for(const u of records){if(u.total!=null){totals.tokens+=u.total;totals.knownTokens++;}if(u.prompt!=null){totals.prompt+=u.prompt;totals.knownPrompt++;}if(u.completion!=null){totals.completion+=u.completion;totals.knownCompletion++;}if(u.cost!=null){totals.cost+=u.cost;totals.knownCost++;}}
  return totals;
}
function renderUsageMeter(){
  const c=activeChat(),t=summarize(usageRecords(c?[c]:[]));
  $('usageMeter').textContent=t.requests?(t.knownTokens?tokenText(t.tokens)+' tokens':'Usage')+' · '+(t.knownCost?costText(t.cost):'Cost n/a'):'Usage';
  $('usageMeter').title='View token and API-reported cost totals';
}
function usageLine(message){
  const u=message.usage,box=el('div','message-metadata');
  box.append(el('strong','',u.model||message.requestedModel||'Model unknown'));
  if(u.provider)box.append(el('span','',u.provider));
  if(message.requestedModel&&u.model&&message.requestedModel!==u.model)box.append(el('span','','Requested '+message.requestedModel));
  box.append(el('span','',u.total===null?'Tokens not reported':tokenText(u.total)+' tokens'),el('span','',u.cost===null?'Cost not reported':costText(u.cost)));
  return box;
}
async function openUsage(){
  const c=activeChat(),records=usageRecords(c?[c]:[]),all=usageRecords(chats);
  const summary=$('usageSummary');summary.replaceChildren();
  for(const [label,items] of [['This conversation',records],['All saved conversations',all]]){
    const t=summarize(items),card=el('article','');
    card.append(el('h3','',label),el('div','usage-value',t.knownCost?costText(t.cost):'—'),el('small','','API-reported cost · '+t.knownCost+' / '+t.requests+' recorded requests'),el('small','',t.knownTokens?tokenText(t.tokens)+' tokens · '+tokenText(t.knownPrompt?t.prompt:null)+' input / '+tokenText(t.knownCompletion?t.completion:null)+' output':'No reported token usage'),el('small','',t.knownTokens+' / '+t.requests+' requests report tokens'));
    summary.append(card);
  }
  const list=$('usageHistory');list.replaceChildren();$('usageCount').textContent=records.length+' requests';
  for(const u of records.slice().reverse()){
    const row=el('div','usage-row'),left=el('div',''),right=el('div','usage-cost');
    left.append(el('b','',u.model||u.requested||'Unknown model'),el('small','',(u.provider||'Provider not reported')+(u.at?' · '+new Date(u.at).toLocaleString():'')),el('small','','Requested: '+(u.requested||'Unknown')+' · '+tokenText(u.prompt)+' input / '+tokenText(u.completion)+' output'));
    right.append(el('span','',costText(u.cost)),el('small','',tokenText(u.total)+' tokens'));row.append(left,right);list.append(row);
  }
  if(!records.length)list.append(el('div','empty-small','Send an AI message to collect usage.'));
  await openDialog($('usageDialog'));
}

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

let layoutDragging=false;
let panelPrefs=getStored('adaptai.layout.v1',{})||{};
let leftWidth=Number.isFinite(panelPrefs.leftWidth)?panelPrefs.leftWidth:244;
let rightWidth=Number.isFinite(panelPrefs.rightWidth)?panelPrefs.rightWidth:null;
let leftClosed=!!panelPrefs.leftClosed,rightClosed=!!panelPrefs.rightClosed,focusWorkbench=!!panelPrefs.focusWorkbench;
function persistLayout(){setStored('adaptai.layout.v1',{leftWidth,rightWidth,leftClosed,rightClosed,focusWorkbench});}
function panelLimits(){
  const w=$('layout').clientWidth||window.innerWidth;
  const gaps=(leftClosed?0:6)+(rightClosed?0:6),available=Math.max(0,w-gaps);
  const minLeft=leftClosed?0:Math.min(165,available*.23),minRight=rightClosed?0:Math.min(280,available*.34);
  const minCenter=Math.min(300,available*.38);
  return {available,minLeft,minRight,minCenter};
}
function applyLayout(persist=false){
  const grid=$('layout'),lim=panelLimits();
  let l=leftClosed?0:Math.max(lim.minLeft,Math.min(leftWidth,lim.available-lim.minRight-lim.minCenter));
  let r=rightClosed?0:Math.max(lim.minRight,Math.min(rightWidth??Math.max(370,(lim.available-l)*.54),lim.available-lim.minCenter-l));
  grid.classList.toggle('sidebar-hidden',leftClosed);grid.classList.toggle('dock-hidden',rightClosed);grid.classList.toggle('focus-workbench',focusWorkbench);
  grid.style.setProperty('--sidebar-width',l+'px');grid.style.setProperty('--dock-width',r+'px');
  $('toggleSidebar').setAttribute('aria-pressed',String(!leftClosed&&!focusWorkbench));$('toggleDock').setAttribute('aria-pressed',String(!rightClosed||focusWorkbench));
  $('focusDock').setAttribute('aria-pressed',String(focusWorkbench));$('focusDock').title=focusWorkbench?'Restore previous layout':'Expand workbench to full width';$('focusDock').setAttribute('aria-label',$('focusDock').title);
  $('leftDivider').setAttribute('aria-valuenow',String(Math.round(l)));$('rightDivider').setAttribute('aria-valuenow',String(Math.round(r)));
  if(persist)persistLayout();requestAnimationFrame(syncBrowser);
}
function togglePanel(side){
  if(focusWorkbench){focusWorkbench=false;if(side==='left')leftClosed=false;else rightClosed=false;}
  else if(side==='left')leftClosed=!leftClosed;else rightClosed=!rightClosed;
  applyLayout(true);
}
function showWorkbench(){if(rightClosed){rightClosed=false;applyLayout(true);}}
function resizePanel(side,value){
  const lim=panelLimits(),other=side==='left'?$('dock').getBoundingClientRect().width:$('projectsSidebar').getBoundingClientRect().width;
  const min=side==='left'?lim.minLeft:lim.minRight;
  const next=Math.max(min,Math.min(value,lim.available-lim.minCenter-other));
  if(side==='left')leftWidth=next;else rightWidth=next;
  applyLayout();
}
function attachDivider(divider,side){
  let start=0,startWidth=0,wasDragged=false,pointer=null;
  const finish=()=>{if(pointer===null)return;pointer=null;layoutDragging=false;divider.classList.remove('dragging');$('layout').classList.remove('resizing');applyLayout(true);};
  divider.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();start=e.clientX;startWidth=(side==='left'?$('projectsSidebar'):$('dock')).getBoundingClientRect().width;wasDragged=false;pointer=e.pointerId;divider.setPointerCapture(pointer);layoutDragging=true;divider.classList.add('dragging');$('layout').classList.add('resizing');api.browser.show(null,{}).catch(()=>{});});
  divider.addEventListener('pointermove',e=>{if(pointer!==e.pointerId)return;const dx=e.clientX-start;if(Math.abs(dx)>2)wasDragged=true;if(wasDragged)resizePanel(side,startWidth+(side==='left'?dx:-dx));});
  divider.addEventListener('pointerup',finish);divider.addEventListener('pointercancel',finish);divider.addEventListener('lostpointercapture',finish);
  divider.addEventListener('dblclick',()=>{if(!wasDragged)togglePanel(side);});
  divider.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();togglePanel(side);return;}if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const current=(side==='left'?$('projectsSidebar'):$('dock')).getBoundingClientRect().width;const delta=(e.key==='ArrowRight'?1:-1)*(side==='left'?1:-1)*(e.shiftKey?50:20);resizePanel(side,current+delta);persistLayout();});
}
attachDivider($('leftDivider'),'left');attachDivider($('rightDivider'),'right');
window.addEventListener('resize',()=>applyLayout());

function paneVisible(){return focusWorkbench||!rightClosed;}
function syncBrowser(){
  const tab=activeTab();
  if(layoutDragging||pane!=='browser'||!paneVisible()||modal||!tab?.ready){api.browser.show(null,{}).catch(()=>{});return;}
  const rect=$('browserHost').getBoundingClientRect();
  if(rect.width>0&&rect.height>0)api.browser.show(tab.id,{x:rect.x,y:rect.y,width:rect.width,height:rect.height}).catch(e=>notify(errText(e),true));
}
async function setPane(next){
  pane=next;
  showWorkbench();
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
function ensureCloudChat(p){
  let c=chats.find(x=>x.id===p.conversationId);
  if(!c){c={id:p.conversationId,projectId:p.id,title:p.repo||p.name,messages:[],routing:effectiveRoute(),updated:Date.now(),archived:false};chats.push(c);}
  chatId=c.id;c.archived=false;persistChats();
}
function renderCloudControls(){
  const p=activeProject(),cloud=p?.kind==='cloud';
  $('cloudControls').classList.toggle('hidden',!cloud);if(!cloud)return;
  const state=p.environment?.state||'unknown';
  $('cloudState').textContent='☁ Cloud Linux · '+state;$('cloudState').dataset.state=state;
  $('cloudBranch').textContent=p.environment?.branch||'Conversation '+p.conversationId;$('cloudBranch').title=p.environment?.error||p.environment?.sandboxId||'';
  $('cloudResume').disabled=cloudBusy||!['paused','unknown'].includes(state);
  $('cloudPause').disabled=cloudBusy||state!=='running';
  $('cloudTerminate').disabled=cloudBusy||state==='terminated';
  $('cloudRefresh').disabled=cloudBusy;
}
async function updateCloud(action,quiet=false){
  const p=activeProject();if(p?.kind!=='cloud'||cloudBusy)return;
  cloudBusy=true;renderCloudControls();
  try{
    p.environment=await api.cloud.action(p.id,action);
    if(!quiet)notify('Environment '+p.environment.state+(p.environment.error?': '+p.environment.error:''),['error','unknown'].includes(p.environment.state));
    if(p.environment.state==='running'&&action==='resume'&&projectId===p.id){treeCache.clear();if(pane==='files')await refreshTree();if(pane==='git')await refreshGit();}
  }catch(e){if(!quiet)throw e;}
  finally{cloudBusy=false;renderCloudControls();}
}
async function openCloudConfig(){
  cloudConfig=await api.cloud.config();
  $('cloudEndpoint').value=cloudConfig.endpoint||'http://localhost:8787';
  $('cloudToken').value='';$('cloudClearKey').checked=false;
  $('cloudConfigStatus').textContent=(cloudConfig.hasKey?'Access token configured. ':'Access token required. ')+(cloudConfig.encrypted?'System encryption available.':'Token stays in process memory if encryption is unavailable.');
  await openDialog($('cloudConfigDialog'));
}
async function openCloudLaunch(p=null){
  if(busy||cloudBusy)throw Error('Wait for the active operation to finish.');
  cloudConfig=await api.cloud.config();
  $('cloudRepo').value=p?.repo||'';$('cloudBase').value=p?.base||'';$('cloudConsent').checked=false;
  $('cloudLaunchStatus').textContent=cloudConfig.hasKey?'Ready to create an isolated conversation.':'Configure the control plane before provisioning.';
  $('cloudProvision').disabled=!cloudConfig.hasKey;
  await openDialog($('cloudLaunchDialog'));
}
async function switchDialog(from,to){
  const d=$(from);const closed=new Promise(resolve=>d.addEventListener('close',resolve,{once:true}));closeDialog(d);await closed;await to();
}
async function provisionCloud(){
  if(cloudBusy||!$('cloudConsent').checked)return;
  const repo=$('cloudRepo').value.trim(),base=$('cloudBase').value.trim(),conversationId=uid();
  if(!repo)throw Error('Enter a repository.');
  cloudBusy=true;$('cloudProvision').disabled=true;$('cloudLaunchStatus').textContent='Provisioning Linux and checking out the dedicated branch…';
  try{
    const p=await api.cloud.create({conversationId,repo,base});
    projects=await api.projects.list();closeDialog($('cloudLaunchDialog'));await switchProject(p.id);
    ensureCloudChat(projects.find(x=>x.id===p.id)||p);renderAllCloud();
    notify('Environment '+(p.environment?.state||'unknown')+(p.environment?.error?': '+p.environment.error:''),p.environment?.state!=='running');
  }finally{cloudBusy=false;$('cloudProvision').disabled=false;renderCloudControls();}
}
function renderAllCloud(){renderHeader();renderProjects();renderChats();renderMessages();}
async function openCloudAudit(){
  const p=activeProject();if(p?.kind!=='cloud')return;
  const list=$('cloudAuditList');list.replaceChildren();
  for(const event of (p.environment?.audit||[]).slice().reverse()){
    const row=el('div','usage-row'),left=el('div','');
    left.append(el('b','',event.event),el('small','',event.detail||''));row.append(left,el('span','model-caption',new Date(event.at).toLocaleString()));list.append(row);
  }
  if(!list.childNodes.length)list.append(el('div','empty-small','No recorded lifecycle events.'));
  await openDialog($('cloudAuditDialog'));
}
setInterval(()=>{if(activeProject()?.kind==='cloud'&&!cloudPolling&&!cloudBusy){cloudPolling=true;updateCloud('status',true).finally(()=>cloudPolling=false);}},30000);

function bind(id,fn){$(id).addEventListener('click',()=>safe(fn));}
function submit(id,fn){$(id).addEventListener('submit',e=>{e.preventDefault();safe(fn);});}
bind('cloudLaunchBtn',()=>openCloudLaunch());
bind('cloudSettings',()=>switchDialog('settingsDialog',openCloudConfig));
bind('cloudLaunchSettings',()=>switchDialog('cloudLaunchDialog',openCloudConfig));
for(const [id,action] of [['cloudRefresh','status'],['cloudResume','resume'],['cloudPause','pause'],['cloudTerminate','terminate']])bind(id,()=>updateCloud(action));
bind('cloudAudit',openCloudAudit);
submit('cloudConfigForm',async()=>{
  cloudConfig=await api.cloud.configure({endpoint:$('cloudEndpoint').value,token:$('cloudToken').value,clearKey:$('cloudClearKey').checked});
  $('cloudToken').value='';
  try{const info=await api.cloud.health();$('cloudConfigStatus').textContent='Connected · '+info.provider+' · '+info.maxActive+' active environments · '+info.idleMinutes+' minute idle pause'+(info.networkEnabled?' · network enabled':' · network disabled');notify('Cloud control plane connected.');}
  catch(e){$('cloudConfigStatus').textContent='Saved, but connection check failed: '+errText(e);notify('Cloud connection not verified.',true);}
});
submit('cloudLaunchForm',provisionCloud);

for(const id of ['addProject','openProjectTop'])bind(id,addProject);
for(const id of ['settingsBtn','footerSettings'])bind(id,openSettings);
bind('modelLabel',openRouting);bind('usageMeter',openUsage);
bind('openRouterPreset',()=>{$('providerUrl').value='https://openrouter.ai/api/v1';$('providerModel').value='openrouter/auto';});
bind('customPreset',()=>{$('providerUrl').value='https://api.openai.com/v1';$('providerModel').value='gpt-4.1-mini';});
bind('openRouterKeys',async()=>{closeDialog($('settingsDialog'));await addBrowserTab('https://openrouter.ai/keys');});
bind('routeSettings',async()=>{const d=$('routeDialog');const closed=new Promise(resolve=>d.addEventListener('close',resolve,{once:true}));closeDialog(d);await closed;await openSettings();});
bind('refreshCatalog',()=>loadCatalog(true));
for(const id of ['modelSearch','freeModels','toolsModels'])$(id).addEventListener('input',renderCatalog);
$('routeModel').addEventListener('change',()=>{if(routeDraft)choosePrimary($('routeModel').value.trim());});
$('routeProvider').addEventListener('change',()=>{if(routeDraft){routeDraft.provider=$('routeProvider').value;routeDraft.strict=false;$('strictProvider').checked=false;$('strictProvider').disabled=!routeDraft.provider;}});
$('strictProvider').addEventListener('change',()=>{if(routeDraft)routeDraft.strict=$('strictProvider').checked;});
bind('addFallback',()=>addFallback($('fallbackInput').value));
$('fallbackInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();safe(()=>addFallback($('fallbackInput').value));}});
submit('routeForm',()=>{
  if(!routeDraft)return;
  const model=$('routeModel').value.trim();
  if(!model||model.length>200||/\s/.test(model))throw Error('Enter a valid model identifier.');
  if(model!==routeDraft.model){routeDraft.model=model;routeDraft.provider='';routeDraft.strict=false;}
  routeDraft.fallbacks=routeDraft.fallbacks.filter(x=>x!==model);
  const next={...routeDraft,gateway:provider.endpoint,fallbacks:[...routeDraft.fallbacks]};
  if(activeChat()){activeChat().routing=next;persistChats();}else draftRoute=next;
  closeDialog($('routeDialog'));renderRouteSummary();notify('Conversation routing updated.');
});
$('routeDialog').addEventListener('close',()=>{routeDraft=null;endpointRequest++;});


bind('newChat',newChat);
bind('renameChat',async()=>{const c=activeChat();if(!c)return;const title=await ask('Rename conversation','Enter a new title.',c.title);if(title){c.title=title;persistChats();renderChats();renderMessages();}});
bind('archiveToggle',()=>{showArchive=!showArchive;renderChats();});
$('chatSearch').addEventListener('input',renderChats);
bind('toggleSidebar',()=>togglePanel('left'));bind('toggleDock',()=>togglePanel('right'));bind('focusDock',()=>{focusWorkbench=!focusWorkbench;applyLayout(true);});
for(const b of document.querySelectorAll('[data-pane]'))b.addEventListener('click',()=>safe(()=>setPane(b.dataset.pane)));
for(const b of document.querySelectorAll('[data-prompt]'))b.addEventListener('click',()=>{$('promptInput').value=b.dataset.prompt;$('promptInput').focus();});
for(const b of document.querySelectorAll('[data-url]'))b.addEventListener('click',()=>safe(()=>navigate(b.dataset.url)));
bind('attachFile',attachFile);
submit('composer',()=>sendPrompt($('promptInput').value));
$('promptInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();safe(()=>sendPrompt($('promptInput').value));}});
submit('settingsForm',async()=>{const previous=provider.endpoint;provider=await api.settings.save({endpoint:$('providerUrl').value,model:$('providerModel').value,key:$('providerKey').value,clearKey:$('clearKey').checked});if(previous!==provider.endpoint)draftRoute=null;const theme=$('themeSelect').value;document.documentElement.dataset.theme=theme;setStored('adaptai.theme',theme);applyProvider();$('providerKey').value='';closeDialog($('settingsDialog'));notify('Preferences saved.');});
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
  applyLayout();
  document.documentElement.dataset.theme=getStored('adaptai.theme','dark');
  projects=await api.projects.list();
  if(!projects.some(p=>p.id===projectId))projectId=null;
  if(!chats.some(c=>c.id===chatId))chatId=null;
  if(chatId){const c=activeChat();projectId=projects.some(p=>p.id===c.projectId)?c.projectId:null;}
  if(activeProject()?.kind==='cloud'&&!activeChat())ensureCloudChat(activeProject());
  provider=await api.settings.get();applyProvider();renderHeader();renderProjects();renderChats();renderMessages();renderAttachments();renderBrowser();renderEditor();renderTerminal();renderGit();
  $('clock').textContent=new Date().toLocaleDateString(undefined,{month:'short',day:'numeric'});notify('Workspace ready');
}
safe(init);
