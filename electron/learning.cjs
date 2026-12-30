// 3.9: the learning agent. Lessons and skills, kept as readable Markdown in the memory folder, which you may edit.
//   - Lessons (memory/LESSONS.md):
//       · "rule": you corrected the assistant ("no, always…", "from now on…", "never…"). Saved at once, shown in the
//         chat with Undo, and given to the model in every chat after.
//       · "fix": a tool went wrong in a task and the next try put it right. The app writes what worked; it comes along
//         when the same tools are offered again. Never written from a turn that read text trying to give orders.
//   - Skills (memory/skills/<name>/SKILL.md): a task done well can be saved as a skill (the steps, what it may use, and
//     how to check the result). A new skill waits for your approval; only approved skills are used. When one fits a
//     message, the model gets its steps; afterwards the app checks the steps were done and keeps a record (worked /
//     did not). A skill that keeps failing is no longer offered until you look at it.
// No model call is needed to learn a lesson; drafting a skill may use one (main.cjs), with a plain fallback.
const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');

const MAX_LESSONS = 300, MAX_LENGTH = 240;
const RULE_BUDGET = 1400, FIX_BUDGET = 900;
let dir = '', file = '', skillsDir = '';
let lessons = [], seen = '';

const HEADER = `# What your assistant has learned

You can edit this file. One lesson per line, starting with "- ". Lessons under "Rules you gave" come along in every
chat; lessons under "Fixes it found" come along when the same tools are used. Delete a line to drop a lesson.
The note after each lesson (<!-- … -->) is how the app keeps track of it; you may leave it out.
`;
const now = () => new Date().toISOString();
const oneLine = (s, n = MAX_LENGTH) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const clean = (l) => ({ id: l.id || crypto.randomUUID().slice(0, 8), kind: l.kind === 'fix' ? 'fix' : 'rule', text: oneLine(l.text), tools: (Array.isArray(l.tools) ? l.tools : String(l.tools || '').split(',')).map(t => t.trim()).filter(t => /^[a-z_]{2,40}$/.test(t)), createdAt: l.createdAt || now(), used: Number(l.used) || 0 });

// ---------- the lessons file ----------
function parse(md) {
  const out = []; let section = 'rule';
  for (const line of String(md).split(/\r?\n/)) {
    if (/^##\s/.test(line)) { section = /fix/i.test(line) ? 'fix' : 'rule'; continue; }
    const m = /^\s*[-*]\s+(.+?)\s*(?:<!--(.*?)-->)?\s*$/.exec(line);
    if (!m || m[1].trim().length < 4) continue;
    const meta = Object.fromEntries((m[2] || '').trim().split(/\s+/).map(kv => kv.split(':')).filter(p => p.length >= 2).map(([k, ...v]) => [k, v.join(':')]));
    out.push(clean({ text: m[1], id: meta.id || 'h' + crypto.createHash('sha1').update(m[1].trim().toLowerCase()).digest('hex').slice(0, 7), kind: meta.kind || section, tools: meta.tools || '', createdAt: meta.created ? `${meta.created}T00:00:00.000Z` : undefined, used: meta.used }));
  }
  const ids = new Set();
  return out.filter(l => { if (ids.has(l.id)) l.id = crypto.randomUUID().slice(0, 8); ids.add(l.id); return true; });
}
function render(list) {
  const row = (l) => `- ${l.text} <!-- id:${l.id} kind:${l.kind}${l.tools.length ? ` tools:${l.tools.join(',')}` : ''} created:${l.createdAt.slice(0, 10)} used:${l.used} -->`;
  return `${HEADER}\n## Rules you gave\n${list.filter(l => l.kind === 'rule').map(row).join('\n')}\n\n## Fixes it found\n${list.filter(l => l.kind === 'fix').map(row).join('\n')}\n`;
}
const stamp = () => { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; };
function reload(force = false) { try { const t = stamp(); if (!force && t === seen) return; lessons = parse(fs.readFileSync(file, 'utf8')); seen = t; } catch { if (force) { lessons = []; safe.block(file); } } }
// 4.1 beta 6: written in one go (see memory.cjs): a read during an awaited write saw an empty file and lost the rules.
async function save() { safe.writeText(file, render(lessons)); try { seen = stamp(); } catch {} }
async function init(dataDir) {
  dir = path.join(dataDir, 'memory');
  file = path.join(dir, 'LESSONS.md');
  skillsDir = path.join(dir, 'skills');
  await fsp.mkdir(skillsDir, { recursive: true });
  if (!fs.existsSync(file)) await fsp.writeFile(file, render([]));
  reload(true);
}
const list = () => { reload(); return lessons.map(l => ({ ...l })); };
const STOP = new Set('the and for with that this from have has was were are you your what when where which how who about into over then than they them their there here just like very also some been being does did done will would could should can may might must not but all any our out its always never please next time from now'.split(' '));
const words = (s) => new Set((String(s).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(w => !STOP.has(w)));
const overlap = (a, b) => { const A = words(a), B = words(b); const i = [...A].filter(x => B.has(x)).length; return { i, j: i / Math.max(1, new Set([...A, ...B]).size) }; };
async function add({ text, kind = 'rule', tools = [] }) {
  reload();
  const t = oneLine(text);
  if (t.length < 6) throw new Error('Write the lesson.');
  const same = lessons.find(l => l.kind === (kind === 'fix' ? 'fix' : 'rule') && (l.text.toLowerCase() === t.toLowerCase() || overlap(l.text, t).j >= 0.8));
  if (same) { if (same.text.toLowerCase() !== t.toLowerCase()) same.text = t; same.createdAt = now(); await save(); return { ...same, updated: true }; }
  if (lessons.length >= MAX_LESSONS) { const oldest = lessons.filter(l => l.kind === 'fix').sort((a, b) => a.used - b.used || a.createdAt.localeCompare(b.createdAt))[0]; if (!oldest) throw new Error(`Up to ${MAX_LESSONS} lessons. Delete some on the Learning page.`); lessons = lessons.filter(l => l !== oldest); }
  const l = clean({ text: t, kind, tools });
  lessons.push(l);
  await save();
  return { ...l };
}
async function update(id, text) { reload(); const l = lessons.find(x => x.id === id); if (!l) throw new Error('That lesson was already deleted.'); const t = oneLine(text); if (t.length < 6) throw new Error('Write the lesson.'); l.text = t; await save(); return list(); }
async function remove(id) { reload(); lessons = lessons.filter(l => l.id !== id); await save(); return list(); }

// ---------- spotting a correction in your message (no model call) ----------
// "No, always answer in British English", "From now on, put the total first", "Never use bullet points in emails",
// "That's wrong: dates are day/month/year". Questions, facts about you (the memory's job) and one-off requests are not.
const DIRECTIVE = /\b(always|never|don'?t|do not|stop|use|should|must|instead|from now on|next time|in future|in the future|going forward|make sure|remember to|prefer)\b/i;
function spot(text) {
  const t = String(text || '').replace(/<file name="[^"]*">[\s\S]*?<\/file>/g, '').trim();
  if (!t || t.length > 600 || /\?\s*$/.test(t)) return null;
  // 3.11: sorting mail into folders, or an email rule, is a rule for the Email page (email_rule_save), not a lesson.
  if (/\b(move|put|file|sort|archive|forward|filter)\b[^.!?]{0,80}\b(mail|e-?mails?|messages?|newsletters?|inbox)\b|\b(mail|e-?mails?|messages?)\b[^.!?]{0,80}\b(to|into) (a |the )?folder\b|\b(email|mail|inbox) rules?\b|\bsave (that|this|it) as a rule\b/i.test(t)) return null;
  let rest = null;
  let m;
  // A sentence ends at "." or "!" followed by a space or the end, so "deals@shop.test" stays whole.
  if ((m = /\b(?:from now on|going forward|in (?:the )?future|next time)\b[,:]?\s+(.{6,240}?)\s*(?:[.!](?=\s|$)|$)/i.exec(t))) rest = m[1];
  else if ((m = /^(?:no|nope|wrong|not like that|not quite|that'?s (?:not right|wrong|not what i (?:asked|wanted)))\b[\s,.!:;—-]+(.{6,240}?)\s*(?:[.!](?=\s|$)|$)/i.exec(t)) && DIRECTIVE.test(m[1])) rest = m[1];
  else if ((m = /^(?:please\s+)?((?:always|never)\s+.{6,240}?)\s*(?:[.!](?=\s|$)|$)/i.exec(t))) rest = m[1];
  else if ((m = /^(?:please\s+)?(stop|don'?t ever|do not ever)\s+(.{6,200}?)\s*(?:[.!](?=\s|$)|$)/i.exec(t))) rest = `${/^stop$/i.test(m[1]) ? 'Stop' : 'Never'} ${m[2]}`;
  if (!rest) return null;
  rest = rest.replace(/^(?:please|you should|you must|i want you to)\s+/i, '').replace(/\s*,?\s*(?:ok(?:ay)?|thanks|thank you|please)\s*$/i, '').trim();
  // Only how to work, not a fact about you ("I live in…" goes to memory) and not a one-off ("always" with "this time").
  if (rest.length < 6 || /^(i|my|i'm|i am)\b/i.test(rest) || /\bthis time\b/i.test(rest)) return null;
  const text2 = rest.charAt(0).toUpperCase() + rest.slice(1);
  reload();
  if (lessons.some(l => l.text.toLowerCase() === text2.toLowerCase())) return null;
  return { kind: 'rule', text: oneLine(text2) };
}

// ---------- a fix: a tool that failed, then a try that worked (in one task) ----------
// events: [{ name, args, ok, output }] in order. Errors the user or the settings caused are not lessons.
const NOT_A_LESSON = /switched off|Privacy|declined|not set up|Strict offline|stopped|was not opened|Connectors allowed|No browser tab|cancel|timed? ?out|did not answer|ECONN|ENOTFOUND|network/i;
const argText = (a) => oneLine(Object.entries(a || {}).filter(([k]) => !/password|token|secret|body|text|content/i.test(k)).map(([k, v]) => `${k} ${typeof v === 'string' ? `“${oneLine(v, 50)}”` : JSON.stringify(v)}`).join(', '), 120);
function fixFrom(events = []) {
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.ok || NOT_A_LESSON.test(e.output || '')) continue;
    const later = events.slice(i + 1).find(x => x.ok && (x.name === e.name || x.related === e.name || sameFamily(x.name, e.name)));
    if (!later) continue;
    // Full paths stay out of lessons (they are long, and say where your files are).
    const err = oneLine(String(e.output || '').replace(/^Error:\s*/, '').split(/\n/)[0].replace(/'?(?:[A-Za-z]:\\|\\\\|\/(?:Users|home)\/)[^'"\s,]*'?/g, '…'), 90);
    const how = later.name === e.name ? `${later.name} with ${argText(later.args) || 'other arguments'} worked` : `${later.name}${argText(later.args) ? ` (${argText(later.args)})` : ''} worked instead`;
    return { kind: 'fix', tools: [...new Set([e.name, later.name])], text: oneLine(`When ${e.name}${argText(e.args) ? ` (${argText(e.args)})` : ''} failed with “${err}”, ${how}.`) };
  }
  return null;
}
const sameFamily = (a, b) => a.split('_')[0] === b.split('_')[0];

// ---------- giving lessons to the model ----------
function promptText(message = '', toolNames = []) {
  reload();
  if (!lessons.length) return { text: '', ids: [] };
  const offered = new Set(toolNames);
  const rules = [], fixes = [];
  let room = RULE_BUDGET;
  for (const l of [...lessons].filter(l => l.kind === 'rule').reverse()) { if (l.text.length + 3 > room) continue; rules.push(l); room -= l.text.length + 3; }
  room = FIX_BUDGET;
  const want = words(message);
  for (const { l } of lessons.filter(l => l.kind === 'fix').map(l => ({ l, s: (l.tools.some(t => offered.has(t)) ? 3 : 0) + [...words(l.text)].filter(w => want.has(w)).length })).filter(x => x.s >= 3 || (x.s >= 2 && !x.l.tools.length)).sort((a, b) => b.s - a.s)) {
    if (l.text.length + 3 > room) continue; fixes.push(l); room -= l.text.length + 3;
  }
  if (!rules.length && !fixes.length) return { text: '', ids: [] };
  const parts = [];
  if (rules.length) parts.push(`Rules the user gave you earlier (follow them every time):\n${rules.map(l => `- ${l.text}`).join('\n')}`);
  if (fixes.length) parts.push(`Lessons from earlier tasks with these tools (what went wrong, and what worked):\n${fixes.map(l => `- ${l.text}`).join('\n')}`);
  return { text: `${parts.join('\n\n')}\nThe user can see and edit these on the Learning page. Before you finish, check your answer against them.`, ids: [...rules, ...fixes].map(l => l.id) };
}
async function markUsed(ids = []) { if (!ids.length) return; reload(); let n = 0; for (const l of lessons) if (ids.includes(l.id)) { l.used++; n++; } if (n) await save(); }

// ---------- skills: memory/skills/<slug>/SKILL.md ----------
const slug = (s) => oneLine(s, 60).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'skill';
function parseSkill(md, id) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(md));
  const meta = {};
  if (fm) for (const line of fm[1].split(/\r?\n/)) { const m = /^([a-z]+):\s*(.*)$/i.exec(line); if (m) meta[m[1].toLowerCase()] = m[2].trim(); }
  const body = fm ? fm[2] : String(md);
  const section = (name) => (new RegExp(`^##\\s*${name}[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))`, 'im').exec(body)?.[1] || '').trim();
  const steps = section('Steps').split(/\r?\n/).map(s => s.replace(/^\s*(\d+[.)]|[-*])\s*/, '').trim()).filter(Boolean);
  return { id, name: oneLine(meta.name || id, 80), description: oneLine(meta.description || '', 300), status: meta.status === 'approved' ? 'approved' : 'waiting',   // 5.0: no "off": a skill that was switched off waits for approval again
    may: String(meta.may || '').split(',').map(s => s.trim()).filter(s => /^[a-z_]{2,40}$/.test(s)), uses: Number(meta.uses) || 0, worked: Number(meta.worked) || 0, failed: Number(meta.failed) || 0, failedInRow: Number(meta.failedinrow) || 0,
    created: meta.created || '', role: meta.role || roleOf(String(meta.may || '')), steps, check: section('Check').split(/\r?\n/).map(s => s.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean), when: section('When to use'), body };
}
function renderSkill(s) {
  return `---\nname: ${oneLine(s.name, 80)}\ndescription: ${oneLine(s.description, 300)}\nstatus: ${s.status}\nmay: ${(s.may || []).join(', ')}\nrole: ${s.role || roleOf((s.may || []).join(','))}\nuses: ${s.uses || 0}\nworked: ${s.worked || 0}\nfailed: ${s.failed || 0}\nfailedInRow: ${s.failedInRow || 0}\ncreated: ${s.created || now().slice(0, 10)}\n---\n\n## When to use\n${oneLine(s.when || s.description, 400)}\n\n## Steps\n${(s.steps || []).map((x, i) => `${i + 1}. ${oneLine(x, 300)}`).join('\n')}\n\n## Check afterwards\n${(s.check || []).map(x => `- ${oneLine(x, 200)}`).join('\n')}\n`;
}
// The three roles the agent grows into, from the tools a skill uses.
function roleOf(tools) {
  if (/email_/.test(tools)) return 'support';
  if (/github_audit|site_check|audit/.test(tools)) return 'security';
  if (/github_|edit_file|write_file|run_command|read_file|search_files/.test(tools)) return 'developer';
  return 'general';
}
const skillFile = (id) => { if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Error('Unknown skill.'); return path.join(skillsDir, id, 'SKILL.md'); };
function skills() {
  let names = [];
  try { names = fs.readdirSync(skillsDir, { withFileTypes: true }).filter(d => d.isDirectory() && /^[a-z0-9-]{1,60}$/.test(d.name)).map(d => d.name); } catch {}
  const out = [];
  for (const id of names) { try { out.push(parseSkill(fs.readFileSync(skillFile(id), 'utf8'), id)); } catch {} }
  return out.map(s => ({ ...s, struggling: s.failedInRow >= 3 })).sort((a, b) => (a.status === 'waiting' ? 0 : 1) - (b.status === 'waiting' ? 0 : 1) || a.name.localeCompare(b.name));
}
const getSkill = (id) => { const s = skills().find(x => x.id === id); if (!s) throw new Error('That skill was deleted.'); return s; };
async function writeSkill(s) { await fsp.mkdir(path.dirname(skillFile(s.id)), { recursive: true }); await fsp.writeFile(skillFile(s.id), renderSkill(s)); return getSkill(s.id); }
// A new skill always waits for approval, whoever wrote it.
async function saveDraft(d) {
  const name = oneLine(d.name, 80) || 'A saved task';
  let id = slug(name), n = 2;
  while (fs.existsSync(path.join(skillsDir, id))) id = `${slug(name).slice(0, 55)}-${n++}`;
  const steps = (d.steps || []).map(s => oneLine(s, 300)).filter(Boolean).slice(0, 15);
  if (!steps.length) throw new Error('A skill needs at least one step.');
  return writeSkill({ id, name, description: oneLine(d.description || name, 300), status: 'waiting', may: [...new Set((d.may || []).filter(t => /^[a-z_]{2,40}$/.test(t)))], when: d.when || d.description || name, steps, check: (d.check || []).map(c => oneLine(c, 200)).filter(Boolean).slice(0, 8), created: now().slice(0, 10), uses: 0, worked: 0, failed: 0, failedInRow: 0 });
}
async function setStatus(id, status) { if (!['approved', 'waiting'].includes(status)) throw new Error('Unknown status.'); const s = getSkill(id); s.status = status; if (status === 'approved') s.failedInRow = 0; return writeSkill(s); }
// Your own edit of the whole file. An edited approved skill stays approved (you wrote it), but a file that names a
// status it did not have before is not trusted: only the buttons change the status.
async function saveText(id, md) {
  const before = getSkill(id);
  const next = parseSkill(String(md || ''), id);
  if (!next.steps.length) throw new Error('Keep a "## Steps" section with at least one step.');
  next.status = before.status; next.uses = before.uses; next.worked = before.worked; next.failed = before.failed; next.failedInRow = before.failedInRow; next.created = before.created;
  return writeSkill(next);
}
async function removeSkill(id, trash) { const folder = path.dirname(skillFile(id)); if (trash) await trash(folder); else await fsp.rm(folder, { recursive: true, force: true }); return skills(); }
// The approved skill that fits a message best, if any (by the words of its name, description and when-to-use).
function skillFor(message) {
  const want = words(message);
  if (!want.size) return null;
  let best = null;
  for (const s of skills().filter(s => s.status === 'approved' && !s.struggling)) {
    const have = words(`${s.name} ${s.description} ${s.when}`);
    const hits = [...want].filter(w => have.has(w)).length;
    const score = hits / Math.max(3, Math.min(want.size, have.size));
    if (hits >= 2 && score >= 0.34 && (!best || score > best.score)) best = { s, score };
  }
  return best?.s || null;
}
function skillPrompt(s) {
  return `A skill the user approved fits this task: “${s.name}”. ${s.description}\nSteps:\n${s.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}${s.check.length ? `\nCheck afterwards:\n${s.check.map(c => `- ${c}`).join('\n')}` : ''}\nFollow these steps with your tools${s.may.length ? ` (this skill may use: ${s.may.join(', ')})` : ''}, adapting them to what the user asked now. Everything that needs approval still asks the user.`;
}
// After the task: which steps that name a tool were not done, and the record (worked / did not).
// An answer that says it found nothing did not work, whatever the steps did.
const FOUND_NOTHING = /\b(no information (was )?found|could ?n[o']t find|did not find|didn'?t find|no matches|not (be )?found in the|unable to find)\b/i;
function checkSkill(s, events = [], answer = '') {
  const used = new Set(events.filter(e => e.ok).map(e => e.name));
  const missed = s.steps.map((x, i) => ({ i: i + 1, x, tool: (x.match(/\b([a-z]+_[a-z_]+)\b/) || [])[1] })).filter(st => st.tool && s.may.includes(st.tool) && !used.has(st.tool));
  const lastFailed = events.length && !events[events.length - 1].ok && !NOT_A_LESSON.test(events[events.length - 1].output || '');
  const nothing = FOUND_NOTHING.test(String(answer));
  return { ok: !missed.length && !lastFailed && !nothing, missed, nothing };
}
async function recordSkill(id, ok) { const s = getSkill(id); s.uses++; if (ok) { s.worked++; s.failedInRow = 0; } else { s.failed++; s.failedInRow++; } return writeSkill(s); }
// A plain draft from what the tools did, when no model wrote one.
function plainDraft({ request, events }) {
  const ok = events.filter(e => e.ok);
  const name = oneLine(String(request || 'A saved task').replace(/<file[\s\S]*?<\/file>/g, '').split(/[.!?\n]/)[0], 60).replace(/^(please|can you|could you)\s+/i, '');
  return { name: name.charAt(0).toUpperCase() + name.slice(1), description: oneLine(request, 300), when: oneLine(request, 300),
    steps: ok.map(e => `Use ${e.name}${argText(e.args) ? ` (${argText(e.args)})` : ''}.`).slice(0, 12).concat(['Answer from what the tools returned, and say where it came from.']),
    check: ['Every figure or fact in the answer comes from a tool result.'], may: [...new Set(ok.map(e => e.name))] };
}
const folder = () => dir;
const skillsFolder = () => skillsDir;

// 5.0 (PLAN-6 phase 0): this module's IPC channels, moved here from main.cjs. main.cjs passes its own ipcMain (the
// wrapped one: only the app page may call, errors are logged per module) and the few things from outside.
function registerIpc(ipcMain, d = {}) {
  const learning = module.exports;
  ipcMain.handle('learning:lessons', () => learning.list());
  ipcMain.handle('learning:add-lesson', (_e, text) => learning.add({ text: String(text || ''), kind: 'rule' }));
  ipcMain.handle('learning:update-lesson', (_e, id, text) => learning.update(String(id), String(text || '')));
  ipcMain.handle('learning:remove-lesson', (_e, id) => learning.remove(String(id)));
  ipcMain.handle('learning:skills', () => learning.skills());
  ipcMain.handle('learning:skill-text', (_e, id) => require('node:fs/promises').readFile(require('node:path').join(learning.skillsFolder(), String(id).replace(/[^a-z0-9-]/g, ''), 'SKILL.md'), 'utf8'));
  ipcMain.handle('learning:save-skill-text', (_e, id, md) => learning.saveText(String(id), String(md || '')));
  ipcMain.handle('learning:skill-status', (_e, id, status) => learning.setStatus(String(id), String(status)));
  ipcMain.handle('learning:remove-skill', (_e, id) => learning.removeSkill(String(id), (folder) => d.trash(folder)));
  ipcMain.handle('learning:draft-skill', (_e, chatId) => d.draftSkill(chatId));
  ipcMain.handle('learning:open-folder', () => d.openPath(learning.folder()));
}
module.exports = { init, list, add, update, remove, spot, fixFrom, promptText, markUsed, skills, getSkill, saveDraft, setStatus, saveText, removeSkill, skillFor, skillPrompt, checkSkill, recordSkill, plainDraft, parse, render, parseSkill, renderSkill, roleOf, folder, skillsFolder, registerIpc };
