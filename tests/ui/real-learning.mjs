// The learning agent with a real model (UAT, real local Ollama, test profile): a rule given in one chat is followed in
// a new chat; a task done with tools is saved as a skill written by the model (it waits for approval), approved, and
// used for the next task like it, with the check and the record.
// Usage: node tests/ui/real-learning.mjs <devtools port> <scratch folder> [model]
import fs from 'node:fs';
import path from 'node:path';
const [port = '9337', scratch = '', model = 'qwen3:8b'] = process.argv.slice(2);
if (!scratch) { console.log('Give a scratch folder'); process.exit(1); }
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, ...args) => { for (let t = 0; t < ms; t += 500) { const v = await page(fn, ...args); if (v) return v; await wait(500); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + String(extra).replace(/\s+/g, ' ').slice(0, 260) + ')' : ''}`); if (!ok) failures++; };
const settled = async () => { await until(() => state.busy, 20000); let quiet = 0; for (let t = 0; t < 600000 && quiet < 6; t += 500) { if (await page(() => !$('#screenActionModal').classList.contains('hidden'))) await page(() => { $('#cancelScreenAction').click(); return true; }); quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500); } };
const askReal = async (text, fresh = true) => {
  const t = Date.now();
  await page((q, m, f) => { if (f) newChat(); selectModel(m); sendMessage(q); return true; }, text, model, fresh);
  await settled();
  const a = await page(() => { const c = activeChat(); const m = c.messages.filter(x => x.role === 'assistant').pop(); return { text: m?.content || '', model: m?.model, activity: (m?.activity || []).join(' | '), cards: [...document.querySelectorAll('.learn-card')].map(c => c.textContent.replace(/\s+/g, ' ')) }; });
  console.log(`      ${a.model} · ${Math.round((Date.now() - t) / 1000)}s · ${a.activity.slice(0, 200)} · ${a.text.replace(/\s+/g, ' ').slice(0, 200)}`);
  return a;
};

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-real/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
const notes = path.join(scratch, 'real-learning-notes'); fs.rmSync(notes, { recursive: true, force: true }); fs.mkdirSync(notes, { recursive: true });
fs.writeFileSync(path.join(notes, 'lamp-prices.txt'), 'Price list, November 2026\nAnchor lamp (brass): R 1 450\nStarboard lamp (green glass): R 1 890\nHarbour lantern: R 2 300\n');
fs.writeFileSync(path.join(notes, 'opening-hours.txt'), 'Monday to Friday 8:00 to 16:30\n');
await page(async (n) => {
  window.confirm = () => true; await ollamaDesktop.actions.allOff();
  await ollamaDesktop.setShell({ functions: { learning: true, folders: true }, toolOffer: 'rank' }); renderNav();
  for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id);
  await ollamaDesktop.folders.addPath(n, 'read');
  for (const l of await ollamaDesktop.learning.lessons()) await ollamaDesktop.learning.removeLesson(l.id);
  for (const s of await ollamaDesktop.learning.skills()) await ollamaDesktop.learning.removeSkill(s.id);
  return true;
}, notes);
const key = await page(async () => (await ollamaDesktop.folders.list())[0].key);

// 1. A rule, then a new chat
let a = await askReal('From now on, end every answer with the word "Cheers".');
check('the correction is learned (a card in the chat)', a.cards.some(c => /Learned.*end every answer with the word "?Cheers/i.test(c)), a.cards.join(' | '));
a = await askReal('What is the capital of Kenya?');
check('in a new chat, the answer follows the rule (ends with Cheers)', /Nairobi/i.test(a.text) && /cheers[.!]?\W*$/i.test(a.text.trim()), a.text);

// 2. A task with tools, saved as a skill written by the model
a = await askReal(`From the files in @${key}: what does the anchor lamp cost, and when are we open?`);
check('the task is answered from the files (R 1 450, 8:00 to 16:30)', /1[\s ,.]?450/.test(a.text) && /16[:.]30|4[:.]30/.test(a.text), a.text);
const offered = a.cards.some(c => /Save this as a skill/.test(c));
check('a task that went well is offered as a skill', offered, a.cards.join(' | '));
let skill = null;
if (offered) {
  const t = Date.now();
  const saved = await page(async () => { const b = [...document.querySelectorAll('[data-learn-save]')].pop(); const card = b.closest('.learn-card'); b.click(); for (let i = 0; i < 600; i++) { await new Promise(r => setTimeout(r, 200)); if (/Saved:/.test(card.textContent)) return card.textContent; } return card.textContent; });
  skill = (await page(async () => ollamaDesktop.learning.skills()))[0];
  console.log(`      written in ${Math.round((Date.now() - t) / 1000)}s: ${skill?.name} — ${skill?.description} — steps: ${(skill?.steps || []).join(' / ')} — may: ${(skill?.may || []).join(', ')}`);
  check('the model wrote the skill, and it waits for approval', /Saved:/.test(saved || '') && skill?.status === 'waiting' && skill.steps.length >= 2, saved);
  check('…saying what it may use (the file tools)', skill?.may.some(t => /read_file|search_files|list_files/.test(t)));
}
// 3. Approved, then used for the next task like it
if (skill) {
  await page(async (id) => { await ollamaDesktop.learning.skillStatus(id, 'approved'); return true; }, skill.id);
  a = await askReal(`${skill.name}: from the files in @${key}, what does the starboard lamp cost, and when are we open?`);
  check('the approved skill is used for a task like it', /Using your skill/.test(a.activity), a.activity);
  check('…and the answer is right (R 1 890)', /1[\s ,.]?890/.test(a.text), a.text);
  const rec = (await page(async () => ollamaDesktop.learning.skills()))[0];
  check('the skill has a record now', rec.uses === 1, `${rec.worked} of ${rec.uses} worked`);
  console.log(`      record: ${rec.worked} of ${rec.uses} worked${/Skill check/.test(a.text) ? ' · ' + a.text.match(/Skill check[^\n]*/)[0] : ''}`);
}

await page(async () => { for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); return true; });
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
