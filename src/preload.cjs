const { contextBridge, ipcRenderer } = require('electron');
const methods = {
  projects: ['list','add','patch','remove','reveal'],
  files: ['list','read','write','create','find','mkdir'],
  git: ['status','action'],
  terminal: ['run','input','stop'],
  browser: ['open','show','action','close'],
  settings: ['get','save'],
  cloud: ['config','configure','health','create','action'],
  router: ['catalog','endpoints'],
  ai: ['complete','tool']
};
const api={};
for (const [group,names] of Object.entries(methods)) {
  api[group]={};
  for (const name of names) api[group][name]=(...args)=>ipcRenderer.invoke(group+':'+name,...args);
}
api.on=(event,callback)=>{
  if (!['browser:update','browser:popup','terminal:data','terminal:exit','shortcut','notice'].includes(event)) throw Error('Unknown event');
  const handler=(_event,data)=>callback(data);
  ipcRenderer.on(event,handler);
  return ()=>ipcRenderer.removeListener(event,handler);
};
contextBridge.exposeInMainWorld('adaptai',api);
