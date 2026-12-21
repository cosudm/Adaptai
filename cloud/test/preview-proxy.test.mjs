import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PreviewBroker } from '../preview-proxy.mjs';
const options={domain:'preview.example.net',appOrigin:'https://work.example.com',isRunning:()=>true};
const sandbox={sandboxId:'abc123',trafficAccessToken:'server-private',getHost:p=>p+'-abc123.e2b.app'};
test('requires a separate configured preview domain, approved port and private E2B token',()=>{
  assert.throws(()=>new PreviewBroker({domain:'example.com',appOrigin:'https://work.example.com'}));
  const b=new PreviewBroker(options);
  assert.throws(()=>b.issue(sandbox,49983,'s'),/Port/);
  assert.throws(()=>b.issue({...sandbox,trafficAccessToken:''},3000,'s'),/credentials/);
  assert.throws(()=>b.issue({...sandbox,getHost:()=> 'attacker.example.net'},3000,'s'),/Unexpected/);
});
test('issues unique preview origins and revokes all previews for destroyed sessions',()=>{
  const b=new PreviewBroker(options),a=b.issue(sandbox,3000,'s'),c=b.issue(sandbox,3000,'s');
  assert.notEqual(a.origin,c.origin);assert.equal(a.port,3000);assert.ok(a.url.startsWith(a.origin+'/?__adaptai_ticket='));
  assert.ok(!a.url.includes(sandbox.trafficAccessToken));assert.equal(b.matches(new URL(a.origin).host),true);
  b.revoke('s');assert.equal(b.grants.size,0);
});
test('single-use ticket exchanges into scoped HttpOnly cookie',()=>{
  const b=new PreviewBroker(options),a=b.issue(sandbox,3000,'s'),u=new URL(a.url),req={method:'GET',url:u.pathname+u.search,headers:{host:u.host}};
  const response=()=>({writeHead(status,headers){this.status=status;this.headers=headers},end(value){this.body=value}});
  const first=response();b.serve(req,first);assert.equal(first.status,303);assert.equal(first.headers.Location,'/');assert.match(first.headers['Set-Cookie'],/HttpOnly/);assert.match(first.headers['Set-Cookie'],/Secure/);
  const repeat=response();b.serve(req,repeat);assert.equal(repeat.status,401);
});