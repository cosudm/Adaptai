'use strict';
function normalizeEndpoint(value){
  const s=String(value||'').trim(),u=new URL(s);
  if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('Use HTTPS, or HTTP on localhost for development.');
  return u.href.replace(/\/+$/,'');
}
class CloudClient {
  constructor(endpoint,token,fetcher=fetch){this.endpoint=normalizeEndpoint(endpoint);this.token=String(token||'');this.fetcher=fetcher;if(this.token.length<32)throw Error('Configure the control plane access token.');}
  async request(url,method='GET',body){
    const response=await this.fetcher(this.endpoint+url,{method,headers:{Authorization:'Bearer '+this.token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(240000),redirect:'error'});
    let result;try{result=await response.json();}catch{throw Error('Control plane returned an invalid response ('+response.status+').');}
    if(!response.ok)throw Error(String(result.error||'Control plane request failed').slice(0,3000));
    return result;
  }
  health(){return this.request('/v1/health');}
  create(args){return this.request('/v1/sessions','POST',args);}
  async action(id,action,body={}){return (await this.request('/v1/sessions/'+encodeURIComponent(id)+'/actions','POST',{...body,action})).data;}
}
module.exports={CloudClient,normalizeEndpoint};
