// What the assistant remembers about the user, across all chats (2.2: Markdown files are the truth).
// Nothing is stored unless the user presses Save: the app spots "remember that…", "my name is…", "I live in…" and
// offers the fact for approval, with no extra model call. The facts live in memory/MEMORY.md in the data folder, one
// per line, and the user may edit that file by hand: changes are picked up on the next message. The old memory.json
// is moved into it once and kept as memory.json.bak.
// Ideas from tigerless-labs/agent-memory (MIT): files are the truth, a short core always comes along and the rest is
// found when relevant, and tidying is suggested, never done to what the user confirmed. OpenJarvis's user profile
// memory (Apache-2.0) came first; see NOTICE.
const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');

const MAX_FACTS = 500;
const MAX_LENGTH = 240;
const CORE_BUDGET = 1500;      // characters always given to the model: the newest facts
const RECALL_BUDGET = 1500;    // characters of older facts that match the message
let dir = '', file = '';
let facts = [];
let seen = '';                 // the file's last-modified time and size when it was last read

const HEADER = `# What your assistant remembers about you

You can edit this file. One fact per line, starting with "- ". Facts you add here count as confirmed by you.
The note after each fact (<!-- … -->) is how the app keeps track of it; you may leave it out.
`;
const clean = (f) => ({ id: typeof f.id === 'string' && f.id ? f.id : crypto.randomUUID().slice(0, 8), text: String(f.text).replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH), createdAt: f.createdAt || new Date().toISOString(), updatedAt: f.updatedAt || '' });
function parse(md) {
  const out = [];
  for (const line of String(md).split(/\r?\n/)) {
    const m = /^\s*[-*]\s+(.+?)\s*(?:<!--(.*?)-->)?\s*$/.exec(line);
    if (!m || !m[1].trim()) continue;
    const meta = Object.fromEntries((m[2] || '').trim().split(/\s+/).map(kv => kv.split(':')).filter(p => p.length >= 2).map(([k, ...v]) => [k, v.join(':')]));
    // A fact typed by hand has no id yet: one made from its text stays the same every time the file is read.
    out.push(clean({ text: m[1], id: meta.id || 'h' + crypto.createHash('sha1').update(m[1].trim().toLowerCase()).digest('hex').slice(0, 7), createdAt: meta.created ? `${meta.created}T00:00:00.000Z` : undefined, updatedAt: meta.changed ? `${meta.changed}T00:00:00.000Z` : '' }));
  }
  const ids = new Set();
  return out.filter(f => { if (ids.has(f.id)) f.id = crypto.randomUUID().slice(0, 8); ids.add(f.id); return f.text.length >= 3; });
}
function render(list) {
  return `${HEADER}\n${list.map(f => `- ${f.text} <!-- id:${f.id} created:${f.createdAt.slice(0, 10)}${f.updatedAt ? ` changed:${f.updatedAt.slice(0, 10)}` : ''} -->`).join('\n')}\n`;
}
async function init(dataDir) {
  dir = path.join(dataDir, 'memory');
  file = path.join(dir, 'MEMORY.md');
  await fsp.mkdir(path.join(dir, 'sessions'), { recursive: true });
  if (!fs.existsSync(file)) {
    // Move the old list in once, and keep it as a backup.
    const old = path.join(dataDir, 'memory.json');
    let list = [];
    try { list = JSON.parse(await fsp.readFile(old, 'utf8')); } catch {}
    facts = Array.isArray(list) ? list.filter(f => f && typeof f.text === 'string').map(clean) : [];
    await fsp.writeFile(file, render(facts));
    if (fs.existsSync(old)) await fsp.rename(old, `${old}.bak`).catch(() => {});
  }
  reload(true);
}
// Picks up edits made by hand (checked cheaply by the file's time and size: an edit in the same instant as the
// app's own save keeps the time but not the size).
const stamp = () => { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; };
function reload(force = false) {
  try {
    const t = stamp();
    if (!force && t === seen) return;
    facts = parse(fs.readFileSync(file, 'utf8'));
    seen = t;
  } catch { if (force) { facts = []; safe.block(file); } }
}
// 4.1 beta 6: written in one go, with nothing in between. Before, the write was awaited: a list asked for while the
// file was being written read it half-empty, forgot every fact, and the next save wrote that empty list over the file
// (seen on Electron 45, where a fact just added in Settings → Memory vanished).
async function save() { safe.writeText(file, render(facts)); try { seen = stamp(); } catch {} }
const list = () => { reload(); return facts.map(f => ({ ...f })); };
async function add(text) {
  reload();
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 3) throw new Error('Write what should be remembered.');
  if (facts.some(f => f.text.toLowerCase() === t.toLowerCase())) return list();
  if (facts.length >= MAX_FACTS) throw new Error(`The memory holds up to ${MAX_FACTS} things. Delete some first.`);
  facts.push(clean({ text: t }));
  await save();
  return list();
}
async function update(id, text) {
  reload();
  const f = facts.find(x => x.id === id);
  if (!f) throw new Error('That was already deleted.');
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 3) throw new Error('Write what should be remembered.');
  f.text = t.slice(0, MAX_LENGTH); f.updatedAt = new Date().toISOString();
  await save();
  return list();
}
async function remove(id) { reload(); facts = facts.filter(f => f.id !== id); await save(); return list(); }
async function clear() { facts = []; await save(); return list(); }
function folder() { return dir; }

// ---------- for the model: the core, plus what matches the message ----------
const STOP = new Set('the and for with that this from have has was were are you your what when where which how who about into over then than they them their there here just like very also some been being does did done will would could should can may might must not but all any our out its'.split(' '));
const words = (s) => new Set((String(s).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(w => !STOP.has(w)));
function promptText(message = '') {
  reload();
  if (!facts.length) return '';
  const newest = [...facts].reverse();
  const core = [], rest = [];
  let used = 0;
  for (const f of newest) { if (used + f.text.length <= CORE_BUDGET) { core.push(f); used += f.text.length + 3; } else rest.push(f); }
  // Older facts that share words with the message (found by path, then read: agent-memory's idea).
  const want = words(message);
  const recalled = [];
  if (want.size && rest.length) {
    let room = RECALL_BUDGET;
    for (const { f } of rest.map(f => ({ f, hits: [...words(f.text)].filter(w => want.has(w)).length })).filter(x => x.hits).sort((a, b) => b.hits - a.hits)) {
      if (f.text.length + 3 > room) continue; recalled.push(f); room -= f.text.length + 3;
    }
  }
  return `What you know about the user. They saved these themselves, in their own words ("I" is the user). Use them when they help, and do not repeat them back unless asked:\n${[...core, ...recalled].map(f => `- ${f.text}`).join('\n')}${rest.length > recalled.length ? `\n(${rest.length - recalled.length} older facts are not shown here because they do not match this message.)` : ''}`;
}

// ---------- tidying: suggestions only, never automatic ----------
// Duplicates (the same fact twice, or one inside another) and conflicts (two answers to the same question, such as
// where you live). Everything here was confirmed by the user, so the app only suggests; the user decides.
const SLOTS = [[/^my name is\b/i, 'your name'], [/^call me\b/i, 'what to call you'], [/^i (live|stay) in\b|^i am from\b/i, 'where you live'], [/^i work (as|at|for)\b/i, 'your work'], [/^my birthday is\b/i, 'your birthday'], [/^my (wife|husband|partner)\b/i, 'your partner']];
function tidy() {
  reload();
  const out = [];
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
  const jacc = (a, b) => { const A = words(a), B = words(b); const i = [...A].filter(x => B.has(x)).length; return i / Math.max(1, new Set([...A, ...B]).size); };
  const used = new Set();
  for (let i = 0; i < facts.length; i++) for (let j = i + 1; j < facts.length; j++) {
    const a = facts[i], b = facts[j];
    if (used.has(a.id) || used.has(b.id)) continue;
    const na = norm(a.text), nb = norm(b.text);
    if (na === nb || na.includes(nb) || nb.includes(na) || jacc(a.text, b.text) >= 0.8) { out.push({ type: 'duplicate', ids: [a.id, b.id], texts: [a.text, b.text], keep: na.length >= nb.length ? a.id : b.id }); used.add(a.id); used.add(b.id); continue; }
    const slot = SLOTS.find(([re]) => re.test(a.text) && re.test(b.text));
    if (slot) { out.push({ type: 'conflict', about: slot[1], ids: [a.id, b.id], texts: [a.text, b.text], keep: (b.updatedAt || b.createdAt) >= (a.updatedAt || a.createdAt) ? b.id : a.id }); used.add(a.id); used.add(b.id); }
  }
  return out;
}

// ---------- spotting what to offer ----------
// Only phrases where the user plainly states a lasting fact about themselves, or asks to remember or forget something.
const FACTS = [
  [/\b(?:please\s+)?(?:remember|note|keep in mind|don't forget)\s+(?:that\s+|this:\s*)?(.{3,200}?)(?:[.!?]\s|[.!?]?$)/i, (m) => m[1]],
  [/\bmy name is\s+([\p{L}][\p{L}' -]{0,40}?)(?=[.,!?]|\s+and\b|$)/iu, (m) => `My name is ${m[1].trim()}`],
  [/\bcall me\s+([\p{L}][\p{L}' -]{0,30}?)(?=[.,!?]|\s+and\b|\s+from now|$)/iu, (m) => `Call me ${m[1].trim()}`],
  [/\bI (?:live|stay) in\s+([\p{L}][\p{L} ,'-]{1,60}?)(?=[.!?]|,?\s+(?:and|so|but|which|because|where|please)\b|$)/iu, (m) => `I live in ${m[1].trim()}`],
  [/\bI(?:'m| am) (?:from|based in)\s+([\p{L}][\p{L} ,'-]{1,60}?)(?=[.!?]|,?\s+(?:and|so|but|which|because|where|please)\b|$)/iu, (m) => `I am from ${m[1].trim()}`],
  [/\bI work (?:as|at|for)\s+(.{2,80}?)(?=[.!?]|$)/i, (m) => `I work ${m[0].match(/work (as|at|for)/i)[1].toLowerCase()} ${m[1].trim()}`],
  [/\bI(?:'m| am) allergic to\s+(.{2,60}?)(?=[.!?]|$)/i, (m) => `I am allergic to ${m[1].trim()}`],
  [/\bmy birthday is\s+(.{3,40}?)(?=[.!?]|$)/i, (m) => `My birthday is ${m[1].trim()}`],
  [/\bmy (wife|husband|partner|son|daughter|mother|mom|mum|father|dad|brother|sister|dog|cat|boss)(?:'s name)? is (?:called |named )?([\p{L}][\p{L}' -]{0,30}?)(?=[.,!?]|\s+and\b|$)/iu, (m) => `My ${m[1].toLowerCase()} is ${m[2].trim()}`],
  [/\bI (?:always |usually )?prefer\s+(.{3,100}?)(?=[.!?]|$)/i, (m) => `I prefer ${m[1].trim()}`]
];
// "Your name is …" sets the assistant's name (handled elsewhere); questions are not statements.
const NOT_A_FACT = /\byour name is\b|\?\s*$/i;
function propose(text) {
  reload();
  const t = String(text || '').replace(/<file name="[^"]*">[\s\S]*?<\/file>/g, '').trim();
  if (!t || t.length > 1500) return null;
  const forget = /\b(?:please\s+)?forget\s+(?:that\s+|about\s+)?(.{3,120}?)(?:[.!?]|$)/i.exec(t);
  if (forget && facts.length) {
    const ws = forget[1].toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !['the', 'that', 'what', 'about', 'you', 'know'].includes(w));
    const best = facts.map(f => ({ f, hits: ws.filter(w => f.text.toLowerCase().includes(w)).length })).filter(x => x.hits).sort((a, b) => b.hits - a.hits)[0];
    if (best) return { kind: 'forget', id: best.f.id, text: best.f.text };
  }
  if (NOT_A_FACT.test(t)) return null;
  for (const [pattern, make] of FACTS) {
    const m = pattern.exec(t);
    if (!m) continue;
    const fact = make(m).replace(/\s+/g, ' ').replace(/[\s,;:]+$/, '').trim();
    if (fact.length < 4 || facts.some(f => f.text.toLowerCase() === fact.toLowerCase())) return null;
    return { kind: 'remember', text: fact.charAt(0).toUpperCase() + fact.slice(1) };
  }
  return null;
}

// 5.0 (PLAN-6 phase 0): this module's IPC channels, moved here from main.cjs. main.cjs passes its own ipcMain (the
// wrapped one: only the app page may call, errors are logged per module) and the few things from outside.
function registerIpc(ipcMain, d = {}) {
  const memory = module.exports;
  ipcMain.handle('memory:list', () => memory.list());
  ipcMain.handle('memory:add', (_event, text) => memory.add(text));
  ipcMain.handle('memory:update', (_event, id, text) => memory.update(String(id), text));
  ipcMain.handle('memory:remove', (_event, id) => memory.remove(String(id)));
  ipcMain.handle('memory:clear', () => memory.clear());
  ipcMain.handle('memory:tidy', () => memory.tidy());
  ipcMain.handle('memory:open-folder', () => d.openPath(memory.folder()));
  ipcMain.handle('memory:propose', (_event, text) => memory.propose(text));
}
module.exports = { init, list, add, update, remove, clear, promptText, propose, tidy, folder, parse, render, MAX_FACTS, registerIpc };
