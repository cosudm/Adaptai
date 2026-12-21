const test=require('node:test');
const assert=require('node:assert/strict');
const router=require('../src/router.cjs');
test('OpenRouter endpoint detection does not match lookalike hosts',()=>{
  assert.equal(router.isOpenRouter('https://openrouter.ai/api/v1/'),true);
  assert.equal(router.isOpenRouter('https://openrouter.ai/api/v1/chat/completions'),true);
  assert.equal(router.isOpenRouter('https://openrouter.ai.example.com/api/v1'),false);
  assert.equal(router.isOpenRouter('http://openrouter.ai/api/v1'),false);
  assert.equal(router.isOpenRouter('https://openrouter.ai/api/v1?other=1'),false);
});
test('catalog distinguishes explicit zero prices, dynamic prices and capability',()=>{
  const models=router.normalizeCatalog([
    {id:'vendor/free',name:'Free',pricing:{prompt:'0',completion:'0',request:'0'},supported_parameters:['tools']},
    {id:'vendor/dynamic',name:'Dynamic',pricing:{prompt:'-1',completion:'-1'}},
    {id:'vendor/paid',name:'Paid',pricing:{prompt:'0.0001',completion:'0.0002'},supported_parameters:[]},
    {id:'vendor/request',name:'Request fee',pricing:{prompt:'0',completion:'0',request:'0.01'}},
    {id:'vendor/image',architecture:{output_modalities:['image']}}
  ]);
  assert.equal(models.length,4);
  const map=Object.fromEntries(models.map(m=>[m.id,m]));
  assert.equal(map['vendor/free'].free,true);
  assert.equal(map['vendor/free'].tools,true);
  assert.equal(map['vendor/dynamic'].prompt,null);
  assert.equal(map['vendor/dynamic'].free,false);
  assert.equal(map['vendor/dynamic'].tools,null);
  assert.equal(map['vendor/paid'].tools,false);
  assert.equal(map['vendor/request'].free,false);
});
test('routes ordered model fallbacks and preferred/strict provider selections',()=>{
  const r=router.normalizeRoute({model:'a/one',fallbacks:['b/two','a/one','b/two','c/three'],provider:'host/variant',strict:true},'openrouter/auto',true);
  assert.deepEqual(r.fallbacks,['b/two','c/three']);
  assert.deepEqual(router.applyRoute({model:'ignored',messages:[]},r,true,true),{
    messages:[],models:['a/one','b/two','c/three'],
    provider:{require_parameters:true,order:['host/variant'],allow_fallbacks:false,only:['host/variant']}
  });
  const prefer=router.normalizeRoute({model:'a/one',provider:'host'},'default',true);
  assert.deepEqual(router.applyRoute({},prefer,true,false),{model:'a/one',provider:{order:['host'],allow_fallbacks:true}});
  assert.deepEqual(router.applyRoute({messages:[]},router.normalizeRoute(r,'default',false),false,true),{messages:[],model:'a/one'});
});
test('normalizes endpoint routing tags and respects unavailable usage',()=>{
  const endpoints=router.normalizeEndpoints({data:{endpoints:[{provider_name:'Vendor',tag:'vendor/fp8',supported_parameters:['tools']},{provider_name:'Unknown'}]}});
  assert.deepEqual(endpoints.map(e=>[e.tag,e.tools]),[['vendor/fp8',true]]);
  assert.deepEqual(router.normalizeUsage({id:'gen_1',model:'a/b',provider:'Vendor',usage:{prompt_tokens:10,completion_tokens:5,cost:0}}),{prompt:10,completion:5,total:15,cost:0,model:'a/b',provider:'Vendor',id:'gen_1'});
  assert.equal(router.normalizeUsage({usage:{prompt_tokens:10}}).total,null);
  assert.equal(router.normalizeUsage({}).cost,null);
  const deferred=router.normalizeUsage({usage:{total_tokens:12,cost:0.012,deferred_tools_details:{prompt_tokens:100,completion_tokens:5,total_tokens:105}}});
  assert.equal(deferred.total,105);
  assert.equal(deferred.cost,0.012);
});
test('model discovery uses the public endpoint and keeps a stale cache after a failed refresh',async()=>{
  let called=0;
  const fetcher=async(url,opts)=>{
    called++;
    assert.equal(url,'https://openrouter.ai/api/v1/models');
    assert.equal(opts.redirect,'error');
    return {ok:true,json:async()=>({data:[{id:'v/test',name:'Test',pricing:{prompt:'0',completion:'0'}}]})};
  };
  const fresh=await router.fetchCatalog(true,fetcher);
  assert.equal(fresh.data[0].id,'v/test');
  const cached=await router.fetchCatalog(false,fetcher);
  assert.equal(called,1);
  const stale=await router.fetchCatalog(true,async()=>{throw Error('offline')});
  assert.equal(stale.stale,true);
  assert.deepEqual(stale.data,cached.data);
  await assert.rejects(router.fetchEndpoints('../outside'));
});
