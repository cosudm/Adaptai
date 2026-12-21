const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const MAX_FILE = 2 * 1024 * 1024;
const ignored = new Set(['.git', 'node_modules', '.next', 'dist', '.venv', 'coverage']);
function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!(rel === '..' || rel.startsWith('..' + path.sep)) && !path.isAbsolute(rel));
}
async function projectPath(root, relative = '', create = false) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\0')) throw Error('Use a project-relative path.');
  const canonical = await fs.realpath(root);
  const target = path.resolve(canonical, relative);
  if (!inside(canonical, target)) throw Error('Path is outside the project.');
  let resolved;
  try { resolved = await fs.realpath(target); }
  catch (e) {
    if (!create || e.code !== 'ENOENT') throw e;
    const parent = await fs.realpath(path.dirname(target));
    const base = path.basename(target);
    try { const st = await fs.lstat(target); if (st.isSymbolicLink()) throw Error('Cannot write through a dangling symbolic link.'); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    resolved = path.join(parent, base);
  }
  if (!inside(canonical, resolved)) throw Error('Symbolic link leaves the project.');
  return resolved;
}
async function list(root, relative = '') {
  const target = await projectPath(root, relative);
  const entries = await fs.readdir(target, { withFileTypes: true });
  return entries.filter(e => !ignored.has(e.name) && !e.isSymbolicLink()).map(e => ({
    name: e.name, path: path.join(relative, e.name).split(path.sep).join('/'),
    kind: e.isDirectory() ? 'directory' : 'file'
  })).sort((a,b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1)).slice(0, 1500);
}
async function read(root, relative) {
  const p = await projectPath(root, relative);
  const st = await fs.stat(p);
  if (!st.isFile() || st.size > MAX_FILE) throw Error('Only text files under 2 MB are supported.');
  const buffer = await fs.readFile(p);
  if (buffer.includes(0)) throw Error('This appears to be a binary file.');
  return buffer.toString('utf8');
}
async function write(root, relative, content) {
  if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_FILE) throw Error('File is too large.');
  const p = await projectPath(root, relative, true);
  await fs.writeFile(p, content, 'utf8');
  return { path: relative, bytes: Buffer.byteLength(content) };
}
async function create(root, relative) {
  const p = await projectPath(root, relative, true);
  await fs.writeFile(p, '', { encoding:'utf8', flag:'wx' });
  return { path: relative };
}
async function find(root, query) {
  let matches = [], inspected = 0;
  async function walk(relative) {
    if (matches.length >= 250 || inspected >= 10000) return;
    let entries;
    try { entries = await list(root, relative); } catch { return; }
    for (const e of entries) {
      if (++inspected > 10000 || matches.length >= 250) break;
      if (e.path.toLowerCase().includes(query.toLowerCase())) matches.push(e);
      if (e.kind === 'directory') await walk(e.path);
    }
  }
  await walk('');
  return matches;
}
function git(root, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['--no-pager', ...args], { cwd: root, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Error((stderr || err.message).trim()));
      else resolve(stdout.trimEnd());
    });
  });
}
function shellCommand(root, command, options = {}) {
  const executable = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : (process.env.SHELL || '/bin/sh');
  const args = process.platform === 'win32' ? ['/d','/s','/c',command] : ['-lc',command];
  return spawn(executable, args, { cwd: root, windowsHide: true, stdio: ['pipe','pipe','pipe'], ...options });
}
function browserURL(value) {
  const s = String(value || '').trim();
  if (!s) return 'about:blank';
  if (s === 'about:blank') return s;
  let candidate = s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(s)) candidate = 'http://' + s;
  else if (/^[\w.-]+\.\w+:\d+(?:\/|$)/.test(s)) candidate = 'https://' + s;
  else if (!/^[a-z][a-z\d+.-]*:/i.test(s)) candidate = /\s/.test(s) || !s.includes('.') ? 'https://www.google.com/search?q=' + encodeURIComponent(s) : 'https://' + s;
  const u = new URL(candidate);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw Error('Only HTTP and HTTPS pages are supported.');
  return u.href;
}
function providerURL(value) {
  const u = new URL(value);
  if (u.username || u.password || u.hash || u.search || (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) throw Error('Use an HTTPS provider or a localhost HTTP endpoint.');
  return u.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/chat/completions';
}
module.exports = { inside, projectPath, list, read, write, create, find, git, shellCommand, browserURL, providerURL };
