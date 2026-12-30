// 3.11.1: everything in one backup file, with one click; and "back up, then clear" for a clean start (handy while
// testing). The backup is a .zip (made with Windows' own tar.exe) in Documents\Overwatch backups (4.0; earlier ones in Documents\Ollama Chat backups are still listed), holding:
//   chats.json, the generated images (images/ with their index), memory/ (what it remembers, lessons, skills, chat
//   notes), email drafts, audits/, scheduled tasks, token use, settings.json and a manifest with the counts.
// Passwords and tokens in settings.json stay encrypted with Windows: a backup only opens them again on this PC, as
// this Windows user. Clearing happens only after the backup is written and checked (main.cjs).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

const WIN_TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const ITEMS = ['chats.json', 'images', 'memory', 'mail-drafts.json', 'audits', 'tasks.json', 'usage.json', 'settings.json', 'sent-mail.jsonl'];
const tar = (args) => new Promise((resolve, reject) => execFile(WIN_TAR, args, { windowsHide: true, timeout: 600000, maxBuffer: 64 * 1024 * 1024 }, (e, out) => e ? reject(e) : resolve(String(out))));
const stamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
const defaultFolder = () => path.join(os.homedir(), 'Documents', 'Overwatch backups');
// Before 4.0 the app was called Ollama Chat: its backups stay where they were and are still listed and restored.
const legacyFolder = () => path.join(os.homedir(), 'Documents', 'Ollama Chat backups');
const BACKUP_NAME = /^(Overwatch|Ollama Chat) backup .*\.zip$/i;

// What is there now (for the confirmation and the manifest).
function counts(dataDir) {
  let chats = 0, messages = 0, images = 0;
  try { const c = JSON.parse(fs.readFileSync(path.join(dataDir, 'chats.json'), 'utf8').replace(/^\uFEFF/, '')); if (Array.isArray(c)) { chats = c.length; messages = c.reduce((n, x) => n + (Array.isArray(x?.messages) ? x.messages.length : 0), 0); } } catch {}
  try { const i = JSON.parse(fs.readFileSync(path.join(dataDir, 'images', 'index.json'), 'utf8')); if (Array.isArray(i)) images = i.filter(x => x?.file && fs.existsSync(path.join(dataDir, 'images', ...String(x.file).split(/[\\/]+/)))).length; } catch {}   // 5.0: a picture whose file is gone no longer stops every backup
  return { chats, messages, images };
}
async function create(dataDir, { folder = defaultFolder(), version = '' } = {}) {
  await fsp.mkdir(folder, { recursive: true });
  const present = ITEMS.filter(x => fs.existsSync(path.join(dataDir, x)));
  const c = counts(dataDir);
  // The manifest goes in from a folder of its own, so nothing is written into your data folder.
  const side = await fsp.mkdtemp(path.join(os.tmpdir(), 'ollama-chat-backup-'));
  const manifest = { app: 'Overwatch', version, created: new Date().toISOString(), counts: c, items: present };
  await fsp.writeFile(path.join(side, 'backup-manifest.json'), JSON.stringify(manifest, null, 2));
  let file = path.join(folder, `Overwatch backup ${stamp()}.zip`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(folder, `Overwatch backup ${stamp()} (${n}).zip`);
  try { await tar(['-a', '-c', '-f', file, '-C', side, 'backup-manifest.json', '-C', dataDir, ...present]); }
  catch (e) { await fsp.rm(file, { force: true }).catch(() => {}); throw e; }
  finally { await fsp.rm(side, { recursive: true, force: true }).catch(() => {}); }
  const check = await verify(file);
  // 5.0: a backup that failed its check is thrown away; it used to stay in the list as the newest one.
  if (!check.ok) { await fsp.rm(file, { force: true }).catch(() => {}); throw new Error(`The backup could not be checked: ${check.reason}`); }
  return { file, folder, bytes: fs.statSync(file).size, ...manifest };
}
// A backup is good when it lists the manifest and every item that was there (with every chat and image).
async function verify(file) {
  try {
    const names = (await tar(['-tf', file])).split(/\r?\n/).map(s => s.replace(/\\/g, '/')).filter(Boolean);
    if (!names.includes('backup-manifest.json')) return { ok: false, reason: 'no manifest' };
    const manifest = JSON.parse(await tar(['-xOf', file, 'backup-manifest.json']));
    for (const item of manifest.items) if (!names.some(n => n === item || n.startsWith(`${item}/`))) return { ok: false, reason: `${item} is missing` };
    // 5.0: pictures are in a folder per month. Before, only ones straight in images/ were counted, so with a picture
    // of your own in the gallery every backup was refused as incomplete.
    if (manifest.counts.images && names.filter(n => /^images\/(?:[^/]+\/)?[^/]+\.(png|jpe?g|webp)$/i.test(n)).length < manifest.counts.images) return { ok: false, reason: 'some pictures are missing' };
    return { ok: true, manifest, names };
  } catch (e) { return { ok: false, reason: String(e.message || e).slice(0, 200) }; }
}
// Reads a backup's chats and images into a scratch folder; main.cjs puts them in place (after its own backup).
async function unpack(file) {
  const check = await verify(file);
  if (!check.ok) throw new Error(`That is not an Overwatch backup, or it is damaged (${check.reason}).`);
  const to = await fsp.mkdtemp(path.join(os.tmpdir(), 'ollama-chat-restore-'));
  const want = check.manifest.items.filter(x => ['chats.json', 'images', 'memory'].includes(x));
  try { await tar(['-xf', file, '-C', to, ...want]); } catch (e) { await fsp.rm(to, { recursive: true, force: true }).catch(() => {}); throw e; }
  return { dir: to, manifest: check.manifest };
}
async function list(folder = defaultFolder()) {
  const out = [];
  for (const dir of folder === defaultFolder() ? [folder, legacyFolder()] : [folder]) {
  const names = await fsp.readdir(dir).catch(() => []);
  for (const n of names.filter(n => BACKUP_NAME.test(n))) { const st = await fsp.stat(path.join(dir, n)).catch(() => null); if (st) out.push({ file: path.join(dir, n), name: n, bytes: st.size, time: st.mtimeMs }); }
  }
  return out.sort((a, b) => b.time - a.time);
}

module.exports = { create, verify, unpack, list, counts, defaultFolder, ITEMS };
