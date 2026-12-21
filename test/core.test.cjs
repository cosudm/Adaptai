const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const core = require('../src/core.cjs');
test('workspace can create, read, search and list files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'adaptai-'));
  try {
    await core.create(root,'hello.js');
    await assert.rejects(core.create(root,'hello.js'));
    await core.write(root,'hello.js','console.log("hello")');
    assert.equal(await core.read(root,'hello.js'),'console.log("hello")');
    assert.equal((await core.list(root))[0].path,'hello.js');
    assert.equal((await core.find(root,'hello'))[0].name,'hello.js');
    await assert.rejects(core.read(root,'../outside'));
    await assert.rejects(core.write(root,'../outside','x'));
    await assert.rejects(core.write(root,path.resolve(root,'absolute.txt'),'x'));
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});
test('rejects outside-project symlinks', async t => {
  if (process.platform === 'win32') return t.skip('Windows symlink privileges vary');
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'adaptai-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(),'adaptai-outside-'));
  try {
    await fs.writeFile(path.join(outside,'secret'),'secret');
    await fs.symlink(outside,path.join(root,'link'));
    await assert.rejects(core.read(root,'link/secret'));
    await assert.rejects(core.write(root,'link/new.txt','x'));
  } finally {
    await fs.rm(root,{recursive:true,force:true});
    await fs.rm(outside,{recursive:true,force:true});
  }
});
test('navigation validates protocols and normalizes URLs', () => {
  assert.equal(core.browserURL('github.com'),'https://github.com/');
  assert.equal(core.browserURL('localhost:3000'),'http://localhost:3000/');
  assert.match(core.browserURL('search this'), /^https:\/\/www.google.com\/search\?q=/);
  assert.throws(() => core.browserURL('file:///etc/passwd'));
  assert.equal(core.providerURL('http://localhost:11434/v1/'),'http://localhost:11434/v1/chat/completions');
  assert.throws(() => core.providerURL('http://example.com/v1'));
});
