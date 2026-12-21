import https from 'node:https';
import { randomBytes, timingSafeEqual } from 'node:crypto';
const TOKEN='__Host-adaptai_preview';
const random=()=>randomBytes(24).toString('hex');
const equal=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&timingSafeEqual(x,y)};
const safeDomain=x=>/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(x);
const denied=new Set(['host','connection','upgrade','transfer-encoding','te','trailer','proxy-authorization','proxy-authenticate','keep-alive','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto','e2b-traffic-access-token','x-access-token','referer']);
function reply(res,status,msg){res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(msg)}
export class PreviewBroker{
  constructor({domain='',appOrigin='',ports=[3000,4173,5173,8000,8080],ttlMs=1800000,isRunning=()=>false}={}){
    this.domain=String(domain).trim().toLowerCase();this.appOrigin=appOrigin;this.ports=new Set(ports);this.ttlMs=ttlMs;this.isRunning=isRunning;this.grants=new Map();
    if(this.domain){const u=new URL(appOrigin);if(!safeDomain(this.domain)||u.protocol!=='https:'||u.origin!==appOrigin||u.hostname===this.domain||u.hostname.endsWith('.'+this.domain))throw Error('Set ADAPTAI_PREVIEW_DOMAIN and a separate HTTPS ADAPTAI_APP_ORIGIN.');}
  }
  enabled(){return !!this.domain}
  matches(host){return this.enabled()&&String(host||'').toLowerCase().split(':')[0].endsWith('.'+this.domain)}
  sweep(){for(const [host,g] of this.grants)if(g.expires<Date.now()||!this.isRunning(g.session))this.grants.delete(host)}
  revoke(session){for(const [host,g] of this.grants)if(g.session===session)this.grants.delete(host)}
  issue(sbx,port,session){
    if(!this.enabled())throw Error('Private app previews are not configured. Set ADAPTAI_PREVIEW_DOMAIN and ADAPTAI_APP_ORIGIN on the gateway.');
    if(!Number.isInteger(port)||!this.ports.has(port)||[49983,49999,50005].includes(port))throw Error('Port is not on the approved app preview list.');
    if(!sbx.trafficAccessToken||typeof sbx.getHost!=='function')throw Error('Private E2B traffic credentials unavailable; recreate the workspace with private traffic enabled.');
    const upstream=String(sbx.getHost(port)).toLowerCase();
    if(!safeDomain(upstream)||!upstream.startsWith(port+'-'+String(sbx.sandboxId).toLowerCase()+'.')||!upstream.endsWith('.e2b.app'))throw Error('Unexpected E2B app host.');
    this.sweep();if(this.grants.size>=100)throw Error('Too many active previews. Close old previews or wait for expiry.');
    const host=random()+'.'+this.domain,ticket=random(),cookie=random(),expires=Date.now()+this.ttlMs;
    this.grants.set(host,{session,upstream,traffic:sbx.trafficAccessToken,ticket,cookie,expires});
    return {url:'https://'+host+'/?__adaptai_ticket='+ticket,origin:'https://'+host,expires,port};
  }
  serve(req,res){
    const host=String(req.headers.host||'').toLowerCase().split(':')[0];const g=this.grants.get(host);
    if(!g||g.expires<Date.now()||!this.isRunning(g.session)){this.grants.delete(host);return reply(res,404,'This preview has expired or the workspace has stopped. Open a new preview in AdaptAI.');}
    const origin='https://'+host;let u;try{u=new URL(req.url,origin);if(u.origin!==origin)throw Error('invalid URL');}catch{return reply(res,400,'Invalid preview path.')}
    const ticket=u.searchParams.get('__adaptai_ticket');
    if(ticket){if(req.method!=='GET'||!g.ticket||!equal(ticket,g.ticket))return reply(res,401,'Preview ticket is invalid or already used. Open a new preview in AdaptAI.');g.ticket='';u.searchParams.delete('__adaptai_ticket');res.writeHead(303,{'Location':u.pathname+u.search,'Set-Cookie':TOKEN+'='+g.cookie+'; Secure; HttpOnly; SameSite=None; Path=/; Max-Age='+Math.max(1,Math.floor((g.expires-Date.now())/1000)),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end();}
    const cookies=String(req.headers.cookie||'').split(';').map(x=>x.trim());const grantCookie=cookies.find(x=>x.startsWith(TOKEN+'='))?.slice(TOKEN.length+1);
    if(!equal(grantCookie,g.cookie))return reply(res,401,'Preview authentication required. Third-party cookies may be blocked; open a new preview in a separate tab.');
    if(!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method))return reply(res,405,'Method not permitted.');
    if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin!==origin)return reply(res,403,'Cross-origin write blocked.');
    if(Number(req.headers['content-length']||0)>10*1024*1024)return reply(res,413,'Preview request too large.');
    const headers={};for(const [k,v] of Object.entries(req.headers))if(!denied.has(k)&&k!=='cookie')headers[k]=v;
    const appCookies=cookies.filter(x=>x&&!x.startsWith(TOKEN+'='));if(appCookies.length)headers.cookie=appCookies.join('; ');
    headers.host=g.upstream;headers['e2b-traffic-access-token']=g.traffic;
    const upstream=https.request({hostname:g.upstream,port:443,path:u.pathname+u.search,method:req.method,headers,timeout:60000},incoming=>{
      const out={};for(const [k,v] of Object.entries(incoming.headers))if(!denied.has(k)&&k!=='set-cookie'&&k!=='location'&&k!=='cache-control')out[k]=v;
      const setCookies=(incoming.headers['set-cookie']||[]).filter(x=>!x.toLowerCase().startsWith(TOKEN.toLowerCase()+'=')).map(x=>x.replace(/;\s*Domain=[^;]*/gi,''));
      if(setCookies.length)out['set-cookie']=setCookies;
      if(incoming.headers.location){try{const loc=new URL(incoming.headers.location,'https://'+g.upstream);out.location=loc.hostname===g.upstream?loc.pathname+loc.search+loc.hash:loc.href}catch{out.location='/'}}
      out['cache-control']='no-store';out['referrer-policy']='no-referrer';out['x-content-type-options']='nosniff';
      const policy="frame-ancestors "+this.appOrigin;
      out['content-security-policy']=incoming.headers['content-security-policy']?[incoming.headers['content-security-policy'],policy]:policy;
      res.writeHead(incoming.statusCode||502,out);incoming.pipe(res);
    });
    upstream.on('timeout',()=>upstream.destroy());upstream.on('error',()=>{if(!res.headersSent)reply(res,502,'Could not reach the app port. Start the development server and check the selected port.');else res.destroy()});
    let size=0;req.on('data',c=>{size+=c.length;if(size>10*1024*1024){upstream.destroy();req.destroy()}});req.on('aborted',()=>upstream.destroy());req.pipe(upstream);
  }
}
