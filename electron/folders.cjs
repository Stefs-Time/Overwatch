// Folders (3.2): the folders the assistant may use in any chat, each "read only" or "read and change". Before this,
// a folder had to be attached to one chat, and every other path was "outside the selected workspace".
//   - Kept in folders.json in the data folder: { id, key, name, path, access }.
//   - key is the short name used in chats (@key) and as the first part of a path ("key/sub/file.txt").
//   - "read" folders get the reading tools only; "change" folders get the changing tools too, and every edit, new
//     file, deletion and command still asks the user first (the dialogs in main.cjs).
//   - A folder attached to a chat works as before (read and change, asking first).
// Paths are checked twice: by name (no "..", no other drive) and by their real location (no junction or link that
// leads outside the folder).
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');

const ACCESS = ['read', 'change'];
const MAX_FOLDERS = 50;
let file = '';
let folders = [];

function init({ dataDir }) {
  file = path.join(dataDir, 'folders.json');
  folders = safe.readJson(file, [], Array.isArray).filter(f => f && typeof f.path === 'string').map(clean);
}
function clean(f) {
  return { id: String(f.id || crypto.randomUUID()), key: String(f.key || slug(path.basename(f.path))), name: String(f.name || path.basename(f.path) || f.path).slice(0, 80), path: String(f.path), access: ACCESS.includes(f.access) ? f.access : 'read' };
}
async function save() { safe.writeJson(file, folders, 2); }
function slug(text) { return String(text || '').normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').toLowerCase().slice(0, 40) || 'folder'; }
function uniqueKey(base, taken) { let key = base, n = 2; while (taken.has(key)) key = `${base}-${n++}`; return key; }
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
// The long, real form of a path, even when part of it does not exist yet: Windows short names ("RUNNER~1"), and
// links, are expanded on the part that exists, so the same folder always compares equal (4.0.0).
function canonical(p) {
  let existing = path.resolve(p), rest = [];
  while (true) {
    try { return path.join(fsSync.realpathSync.native(existing), ...rest); }
    catch { const parent = path.dirname(existing); if (parent === existing) return path.resolve(p); rest.unshift(path.basename(existing)); existing = parent; }
  }
}
const inside = (root, target) => { const rel = path.relative(root, target); return !(rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)); };

function list() { return folders.map(f => ({ ...f })); }
function byKey(key) { const k = String(key || '').replace(/^@/, '').toLowerCase(); return folders.find(f => f.key === k) || null; }
function get(id) { const f = folders.find(x => x.id === id); if (!f) throw new Error('That folder is no longer listed.'); return f; }

async function add(folderPath, access = 'read', reserved = new Set()) {
  if (typeof folderPath !== 'string' || !folderPath.trim()) throw new Error('Choose a folder.');
  const real = await fs.realpath(folderPath);
  if (!(await fs.stat(real)).isDirectory()) throw new Error('That is not a folder.');
  if (path.parse(real).root === real) throw new Error('A whole drive cannot be listed. Choose a folder on it.');
  if (folders.some(f => same(f.path, real))) throw new Error('That folder is already listed.');
  if (folders.length >= MAX_FOLDERS) throw new Error(`At most ${MAX_FOLDERS} folders can be listed.`);
  const f = clean({ path: real, access, key: uniqueKey(slug(path.basename(real)), new Set([...folders.map(x => x.key), ...reserved])) });
  folders.push(f);
  await save();
  return { ...f };
}
async function update(id, fields = {}, reserved = new Set()) {
  const f = get(id);
  if (fields.access !== undefined) { if (!ACCESS.includes(fields.access)) throw new Error('Access is "read" or "change".'); f.access = fields.access; }
  if (typeof fields.name === 'string' && fields.name.trim()) f.name = fields.name.trim().slice(0, 80);
  if (typeof fields.key === 'string' && fields.key.trim()) {
    const k = slug(fields.key);
    if (k !== f.key && (folders.some(x => x.key === k) || reserved.has(k))) throw new Error(`The short name @${k} is already used.`);
    f.key = k;
  }
  await save();
  return { ...f };
}
async function remove(id) { get(id); folders = folders.filter(f => f.id !== id); await save(); return true; }

// The folders a chat can use: the one attached to it (read and change), then every listed folder.
function rootsFor(attached = '') {
  const roots = [];
  if (attached) roots.push({ key: '', name: path.basename(attached), path: attached, access: 'change', attached: true });
  for (const f of folders) if (!attached || !same(f.path, attached)) roots.push({ ...f, attached: false });
  return roots;
}
// Which folder a path means, and the full path:
//   - a full path ("C:\Work\notes.txt"): the listed or attached folder that holds it;
//   - "@key/…" or "key/…": that listed folder (unless the attached folder has its own "key" inside);
//   - anything else: the attached folder, else the folder named in the message, else the only listed folder.
function resolve(roots, relativePath = '', { preferred = '' } = {}) {
  if (!roots.length) throw new Error('No folder is available. Attach a folder to this chat, or list one on the Folders page.');
  let rel = String(relativePath || '').trim().replace(/^["']|["']$/g, '');
  let root = null;
  // A full path names its drive ("C:\…") or a share ("\\server\…"); "/sub/folder" means inside the folder.
  if (/^[a-z]:[\\/]/i.test(rel) || /^\\\\[^\\]/.test(rel)) {
    const target = canonical(rel);
    root = roots.filter(r => inside(canonical(r.path), target)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!root) throw new Error(`${rel} is not inside a folder the assistant may use. Folders it may use: ${roots.map(r => r.attached ? `${r.path} (attached)` : `@${r.key} (${r.path})`).join('; ')}. The user can list more on the Folders page.`);
    return { root, target, rel: path.relative(canonical(root.path), target) };
  }
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  const head = (parts[0] || '').replace(/^@/, '').toLowerCase();
  const attached = roots.find(r => r.attached);
  const named = head && roots.find(r => !r.attached && r.key === head);
  if (named && (parts[0].startsWith('@') || !attached || !fsSync.existsSync(path.join(attached.path, parts[0])))) { root = named; parts.shift(); }
  else root = attached || roots.find(r => r.key && r.key === String(preferred).replace(/^@/, '').toLowerCase()) || (roots.length === 1 ? roots[0] : null);
  if (!root) throw new Error(`Say which folder: start the path with its short name, for example "@${roots[0].key}/notes.txt". Folders: ${roots.map(r => `@${r.key} (${r.path}, ${r.access === 'change' ? 'read and change' : 'read only'})`).join('; ')}.`);
  rel = parts.join(path.sep);
  // A path that repeats the folder's own name ("project/src" inside "project") means the folder itself.
  const base = path.resolve(root.path);
  const segs = rel.split(/[\\/]+/).filter(Boolean);
  if (segs.length && segs[0].toLowerCase() === path.basename(base).toLowerCase() && !fsSync.existsSync(path.join(base, segs[0]))) rel = segs.slice(1).join(path.sep);
  const target = path.resolve(base, rel || '.');
  if (!inside(base, target)) throw new Error(`That path is outside the folder ${root.attached ? 'attached to this chat' : `@${root.key}`}. Use a path inside it (the folder itself is "").`);
  return { root, target, rel: path.relative(base, target) };
}
// The same check on the real location: a link or junction inside the folder must not lead outside it.
async function verify(root, target) {
  const base = await fs.realpath(root.path);
  let existing = target;
  while (true) {
    try { existing = await fs.realpath(existing); break; }
    catch (error) { if (error.code !== 'ENOENT') throw error; const parent = path.dirname(existing); if (parent === existing) throw error; existing = parent; }
  }
  if (!inside(base, existing)) throw new Error('That path leads outside the folder (through a link or junction).');
}
function assertChange(root, what = 'change files') {
  if (root.access !== 'change') throw new Error(`@${root.key} (${root.path}) is listed as read only, so the assistant cannot ${what} there. Tell the user; they can set it to "Read and change" on the Folders page.`);
}
// What the model is told about the listed folders (attached ones are described separately).
function promptText(roots) {
  const listed = roots.filter(r => !r.attached);
  if (!listed.length) return '';
  return `Folders the user lets you use in any chat (use the file tools; start a path with the folder's short name, for example "@${listed[0].key}/notes.txt", or give a full path inside one):\n${listed.map(r => `- @${r.key}: ${r.path} (${r.access === 'change' ? 'read and change; every change asks the user first' : 'read only'})`).join('\n')}\nOther places on this computer are not available.`;
}

module.exports = { init, list, byKey, get, add, update, remove, rootsFor, resolve, verify, assertChange, promptText, slug, ACCESS };
