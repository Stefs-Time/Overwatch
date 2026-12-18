// Modules (3.14): every part of the app declared once, with the same parts: a switch (on / only while in use / off),
// what it needs downloaded, a health check that says in plain words what is wrong and the one fix, the folders it
// keeps on disk (for Storage, Tidy up and Backup), and what "off" and "idle" stop. The Admin panel reads this list;
// a new part is added here and is then switched, checked and measured like the others.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

// mode: 'on' (always ready), 'use' (loaded when opened or asked for, released after IDLE_MIN idle minutes), 'off'.
const IDLE_MIN = 5;
const MODULES = [
  { id: 'ollama', label: 'Ollama and models', icon: 'cpu', core: true, what: 'Runs the language models on this PC. Everything else depends on it.', modes: ['on'], data: [] },
  { id: 'photos', label: 'Photos', icon: 'folder', page: 'photos', what: 'Photo libraries: duplicates, tags, people, sorting rules and shoot reports.', modes: ['on', 'use', 'off'], data: ['photo-catalogs', 'photo-thumbs'] },
  { id: 'email', label: 'Mail', icon: 'mail', page: 'email', what: 'Your mailboxes: read, sort, tidy, draft replies (sending is always approved).', modes: ['on', 'off'], data: ['email'] },
  { id: 'system', label: 'PC monitor', icon: 'gauge', page: 'system', what: 'Processor, memory, graphics card, drives, warnings and the PC check.', modes: ['on', 'off'], data: [] },
  { id: 'github', label: 'Code (GitHub)', icon: 'code', page: 'github', what: 'Your repositories, audits and reports.', modes: ['on', 'off'], data: ['repos', 'audits'] },
  { id: 'folders', label: 'Folders', icon: 'folder', page: 'folders', what: 'Folders the assistant may read or change.', modes: ['on', 'off'], data: [] },
  { id: 'images', label: 'Create (images)', icon: 'image', page: 'images', what: 'Makes pictures on this PC with a local image engine.', modes: ['on', 'use', 'off'], data: ['images', 'image-engine', 'image-models'] },
  { id: 'data', label: 'Business data & APIs', icon: 'database', page: 'data', what: 'Spreadsheets, databases and APIs you can ask about.', modes: ['on', 'off'], data: ['data'] },
  { id: 'voice', label: 'Voice', icon: 'wave', what: 'Talk and listen: Whisper small hears you, Kokoro speaks, both on this PC.', modes: ['on', 'use', 'off'], data: ['voice-models'] },
  { id: 'browser', label: 'Browser', icon: 'globe', page: 'browser', what: 'A browser inside the app the assistant can use, with its own profile.', modes: ['on', 'use', 'off'], data: ['Partitions'] },
  { id: 'learning', label: 'Learning', icon: 'bulb', page: 'learning', what: 'Lessons and skills learned from your corrections.', modes: ['on', 'off'], data: ['memory'] },
  { id: 'web', label: 'Web pages', icon: 'globe', what: 'Reads a web page you name.', modes: ['on', 'off'], data: [] },
  { id: 'scheduled', label: 'Scheduled tasks', icon: 'calendar', what: 'Tasks that run by themselves while the app is open.', modes: ['on', 'off'], data: [] }
];
const SWITCHABLE = MODULES.filter(m => !m.core).map(m => m.id);

let deps = null;
const lastUsed = new Map();
const errors = [];   // the last errors, per module, in plain words (kept in memory and in errors.jsonl)
let errorFile = '';
let idleTimer = null;

function init(options) {
  deps = options;
  errorFile = path.join(deps.dataDir, 'errors.jsonl');
  try { for (const line of fs.readFileSync(errorFile, 'utf8').trim().split('\n').slice(-200)) if (line) errors.push(JSON.parse(line)); } catch {}
  clearInterval(idleTimer);
  idleTimer = setInterval(releaseIdle, 60 * 1000);
  idleTimer.unref?.();
}

// The saved modes, with the old on/off "functions" switches read as on/off.
function modes(prefs) {
  const out = {};
  for (const m of MODULES) {
    const saved = prefs.modules?.[m.id];
    const legacy = prefs.functions?.[m.id];
    let mode = m.modes.includes(saved) ? saved : legacy === false ? 'off' : 'on';
    if (!m.modes.includes(mode)) mode = m.modes[0];
    out[m.id] = mode;
  }
  return out;
}
function sanitize(input = {}, current = {}) {
  const out = { ...current };
  for (const m of MODULES) if (m.modes.includes(input[m.id])) out[m.id] = input[m.id];
  return out;
}
// What depends on what: switching Photos off asks first.
const DEPENDS = { };

function touch(id) { if (MODULES.some(m => m.id === id)) lastUsed.set(id, Date.now()); return true; }
function releaseIdle() {
  if (!deps) return;
  const m = modes(deps.prefs());
  for (const [id, mode] of Object.entries(m)) {
    if (mode !== 'use') continue;
    const at = lastUsed.get(id);
    if (at && Date.now() - at > IDLE_MIN * 60 * 1000) { lastUsed.delete(id); release(id).catch(() => {}); }
  }
}
// Frees what a module holds in memory; its data stays on disk.
async function release(id) {
  if (id === 'images') await deps.imageEngine?.stop?.();
  if (id === 'photos') deps.photos?.closeAll?.();
  deps.send?.('admin:release', id);   // the window lets go of its own parts (voice workers, browser views)
  return true;
}

function logError(module, message, detail = '') {
  const e = { at: new Date().toISOString(), module: String(module || 'app'), message: String(message || '').slice(0, 500), detail: String(detail || '').slice(0, 2000) };
  errors.push(e); if (errors.length > 200) errors.splice(0, errors.length - 200);
  if (errorFile) fsp.appendFile(errorFile, `${JSON.stringify(e)}\n`).catch(() => {});
  return e;
}
function recentErrors(module) { return errors.filter(e => !module || e.module === module).slice(-50).reverse(); }
async function clearErrors() { errors.length = 0; await fsp.rm(errorFile, { force: true }).catch(() => {}); return true; }

async function dirBytes(dir) {
  let total = 0;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirBytes(full);
    else if (e.isFile()) { try { total += (await fsp.stat(full)).size; } catch {} }
  }
  return total;
}
// What the app keeps on disk, grouped by what it is; "rebuildable" ones can be cleared from Admin.
const STORE = [
  { id: 'chats', label: 'Chats', dir: 'chat-backups', module: 'app' },
  { id: 'voice-models', label: 'Voice models', dir: 'voice-models', module: 'voice' },
  { id: 'image-models', label: 'Image models', dir: 'image-models', module: 'images' },
  { id: 'image-engine', label: 'Image engine', dir: 'image-engine', module: 'images' },
  { id: 'images', label: 'Pictures you made', dir: 'images', module: 'images' },
  { id: 'photo-catalogs', label: 'Photo catalogues', dir: 'photo-catalogs', module: 'photos' },
  { id: 'face-models', label: 'Face models', dir: 'face-models', module: 'photos' },
  { id: 'photo-thumbs', label: 'Photo thumbnails', dir: 'photo-thumbs', module: 'photos', rebuildable: true },
  { id: 'repos', label: 'GitHub copies', dir: 'repos', module: 'github' },
  { id: 'audits', label: 'Audit reports', dir: 'audits', module: 'github' },
  { id: 'memory', label: 'Memory and lessons', dir: 'memory', module: 'learning' },
  { id: 'browser', label: 'Browser profile', dir: 'Partitions', module: 'browser' },
  { id: 'cache', label: 'Window cache', dir: 'Cache', module: 'app', rebuildable: true },
  { id: 'code-cache', label: 'Script cache', dir: 'Code Cache', module: 'app', rebuildable: true },
  { id: 'gpu-cache', label: 'Graphics caches', dirs: ['GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache'], module: 'app', rebuildable: true }
];
async function storage() {
  const rows = [];
  for (const s of STORE) {
    const dirs = (s.dirs || [s.dir]).map(d => path.join(deps.dataDir, d));
    let bytes = 0; for (const d of dirs) bytes += await dirBytes(d);
    rows.push({ id: s.id, label: s.label, module: s.module, bytes, rebuildable: !!s.rebuildable, where: dirs[0] });
  }
  return rows;
}
async function clearStore(id) {
  const s = STORE.find(x => x.id === id);
  if (!s || !s.rebuildable) throw new Error('Only caches that the app rebuilds by itself can be cleared here.');
  for (const d of (s.dirs || [s.dir])) {
    const full = path.join(deps.dataDir, d);
    if (path.dirname(full) !== path.resolve(deps.dataDir)) throw new Error('Not an app folder.');
    // The window holds some caches open; clear what is free and leave the rest for next start.
    let entries = []; try { entries = await fsp.readdir(full); } catch {}
    for (const e of entries) await fsp.rm(path.join(full, e), { recursive: true, force: true }).catch(() => {});
  }
  return true;
}

// ---------- health checks ----------
const step = (name, ok, detail = '', fix = '') => ({ name, ok: ok === true ? true : ok === false ? false : null, detail, fix });
async function check(id) {
  const prefs = deps.prefs();
  const mode = modes(prefs)[id];
  const def = MODULES.find(m => m.id === id);
  if (!def) throw new Error('Unknown module.');
  if (mode === 'off') return { id, state: 'off', summary: 'Switched off. Its data stays on this PC.', steps: [] };
  const steps = [];
  try {
    if (id === 'ollama') {
      const s = await deps.setupStatus();
      steps.push(step('Ollama is installed', s.installed || s.reachable, s.installed ? s.installFolder : s.reachable ? 'running' : 'not found', s.installed ? '' : 'install-ollama'));
      steps.push(step('Ollama is running', s.reachable, s.reachable ? `version ${s.version} at ${s.host}` : `not answering at ${s.host}`, s.reachable ? '' : 'start-ollama'));
      if (s.reachable) steps.push(step('At least one model', s.modelCount > 0, `${s.modelCount} model${s.modelCount === 1 ? '' : 's'}`, s.modelCount ? '' : 'open:models'));
    } else if (id === 'voice') {
      const s = await deps.voice.status();
      const stt = s.models[0], tts = s.tts;
      steps.push(step('Listening model (Whisper small) downloaded', stt.installed, stt.installed ? `${Math.round(stt.bytes / 1048576)} MB` : 'not downloaded', stt.installed ? '' : 'voice-setup'));
      steps.push(step('Speaking model (Kokoro) downloaded', tts.installed, tts.installed ? `${Math.round(tts.bytes / 1048576)} MB · ${tts.variants.gpu ? 'graphics card' : ''}${tts.variants.gpu && tts.variants.cpu ? ' and ' : ''}${tts.variants.cpu ? 'processor' : ''} version` : 'not downloaded', tts.installed ? '' : 'voice-setup'));
      const files = await deps.voiceFiles();
      steps.push(step('Model files complete', files.missing.length === 0, files.missing.length ? `missing: ${files.missing.slice(0, 4).join(', ')}` : `${files.count} files present`, files.missing.length ? 'voice-repair' : ''));
      steps.push(step('Microphone, speaking and hearing', null, 'Press Test to try them in the window', 'voice-test'));
    } else if (id === 'photos') {
      const libs = (deps.data.list() || []).filter(x => x.type === 'photos');
      steps.push(step('Photo libraries', libs.length > 0, libs.length ? `${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}` : 'none added yet', libs.length ? '' : 'open:photos'));
      const missing = libs.filter(l => l.path && !fs.existsSync(l.path));
      if (libs.length) steps.push(step('Library folders reachable', missing.length === 0, missing.length ? `${missing.length} no longer there` : 'all there', missing.length ? 'open:tidy' : ''));
      const vision = await deps.visionModel().catch(() => '');
      steps.push(step('A vision model for tagging', !!vision, vision || 'none installed (for example gemma3)', vision ? '' : 'open:models'));
      const fm = require('./faces.cjs').status();
      steps.push(step('Face models (for People)', fm.ready, fm.ready ? `${Math.round(fm.bytes / 1e6)} MB, on this PC` : `not downloaded (about ${Math.round(fm.download / 1e6)} MB, only if you want faces)`, fm.ready ? '' : 'faces-download'));
    } else if (id === 'email') {
      const a = (await deps.email.list()).accounts || [];
      steps.push(step('Mail accounts', a.length > 0, a.length ? `${a.length} account${a.length === 1 ? '' : 's'}` : 'none added yet', a.length ? '' : 'open:email'));
    } else if (id === 'images') {
      const s = deps.imageEngine.status();
      steps.push(step('Image engine downloaded', s.engine.installed, s.engine.installed ? s.engine.tag : 'not downloaded', s.engine.installed ? '' : 'open:images'));
      steps.push(step('A picture model downloaded', s.packs.some(p => p.installed), s.packs.filter(p => p.installed).map(p => p.label).join(', ') || 'none', s.packs.some(p => p.installed) ? '' : 'open:images'));
      steps.push(step('Engine running', s.running ? true : null, s.running ? 'running' : s.starting ? 'starting' : 'starts when you make a picture'));
    } else if (id === 'github') {
      const s = await deps.github.status();
      steps.push(step('Connected to GitHub', !!s.connected, s.connected ? (s.login || s.name || 'connected') : 'not connected', s.connected ? '' : 'open:github'));
      const git = !!(await deps.github.gitAvailable()); steps.push(step('Git is installed', git, git ? '' : 'needed to copy repositories', git ? '' : 'open:github'));
    } else if (id === 'folders') {
      const list = deps.folders.list() || [];
      const gone = list.filter(f => f.path && !fs.existsSync(f.path));
      steps.push(step('Folders', list.length > 0 ? true : null, `${list.length} folder${list.length === 1 ? '' : 's'}`));
      if (gone.length) steps.push(step('Folders reachable', false, `${gone.length} no longer there`, 'open:tidy'));
    } else if (id === 'data') {
      const list = (deps.data.list() || []).filter(x => x.type !== 'photos');
      steps.push(step('Sources', list.length > 0 ? true : null, `${list.length} source${list.length === 1 ? '' : 's'}`));
      const gone = list.filter(x => x.path && !/^https?:/i.test(x.path) && !fs.existsSync(x.path));
      if (gone.length) steps.push(step('Files reachable', false, `${gone.length} no longer there`, 'open:tidy'));
    } else if (id === 'scheduled') {
      const t = deps.assistant.listTasks() || [];
      const failing = t.filter(x => x.lastError);
      steps.push(step('Tasks', true, `${t.length} task${t.length === 1 ? '' : 's'}`));
      if (failing.length) steps.push(step('Last runs', false, `${failing.length} failed last time`, 'open:home'));
    } else {
      steps.push(step('Ready', true, mode === 'use' ? 'loads when used' : 'on'));
    }
  } catch (error) {
    steps.push(step('Check ran', false, error.message));
    logError(id, `Check failed: ${error.message}`);
  }
  const bad = steps.filter(s => s.ok === false);
  const recent = recentErrors(id).filter(e => Date.now() - Date.parse(e.at) < 24 * 3600 * 1000);
  // Something to set up (it has a fix) is "needs something"; a failure with no fix is a problem.
  const state = bad.length ? (bad.some(s => !s.fix) ? 'error' : 'needs') : 'ready';
  return { id, mode, state, summary: bad.length ? bad.map(b => `${b.name}: ${b.detail}`).join('; ') : (recent.length ? `Ready · ${recent.length} error${recent.length === 1 ? '' : 's'} today` : 'Ready'), steps, errors: recent.length };
}
async function checkAll() {
  const out = [];
  for (const m of MODULES) out.push(await check(m.id));
  return out;
}
function list(prefs) {
  const m = modes(prefs);
  return MODULES.map(x => ({ id: x.id, label: x.label, icon: x.icon, page: x.page || '', what: x.what, core: !!x.core, modes: x.modes, mode: m[x.id], lastUsed: lastUsed.get(x.id) || 0 }));
}

module.exports = { init, MODULES, SWITCHABLE, IDLE_MIN, DEPENDS, modes, sanitize, touch, release, releaseIdle, logError, recentErrors, clearErrors, storage, clearStore, check, checkAll, list, dirBytes };
