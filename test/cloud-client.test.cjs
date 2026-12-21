const test=require('node:test');
const assert=require('node:assert/strict');
const {CloudClient,normalizeEndpoint}=require('../src/cloud-client.cjs');
test('cloud endpoint validation allows TLS and loopback development, rejects credentials and redirects',async()=>{
  assert.equal(normalizeEndpoint('https://cloud.example.com/'),'https://cloud.example.com');
  assert.equal(normalizeEndpoint('http://localhost:8787'),'http://localhost:8787');
  assert.throws(()=>normalizeEndpoint('http://remote.example.com'));
  assert.throws(()=>normalizeEndpoint('https://user:key@cloud.example.com'));
  const client=new CloudClient('https://cloud.example.com','x'.repeat(32),async(url,options)=>{
    assert.equal(url,'https://cloud.example.com/v1/sessions/abc/actions');
    assert.equal(options.headers.Authorization,'Bearer '+'x'.repeat(32));
    assert.equal(options.redirect,'error');
    assert.equal(JSON.parse(options.body).action,'status');
    return {ok:true,json:async()=>({data:{state:'running'}})};
  });
  assert.deepEqual(await client.action('abc','status'),{state:'running'});
});
