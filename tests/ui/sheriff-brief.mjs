// The Sheriff's brief and token savings, end to end against mock Ollama: every message gets a brief right before
// it; an attached folder is summarised instead of listed in full; a question gets the reading tools only and a
// change gets the editing tools; older long answers are shortened; tokens read and saved are recorded and shown.
// Usage: node tests/ui/sheriff-brief.mjs <devtools port> <scratch folder>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratch = ''] = process.argv.slice(2);
if (!scratch) { console.log('Give a scratch folder'); process.exit(1); }
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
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
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies = [{ content: 'OK.' }]) => { await mock('/mock/script', { replies }); await page((t) => { sendMessage(t); }, text); await until(() => state.busy, 5000); await until(() => !state.busy, 30000); await wait(300); return last(); };
const briefOf = (req) => { const ms = req.messages || []; const u = ms.map(m => m.role).lastIndexOf('user'); return ms[u - 1]?.role === 'system' && /^Brief/.test(ms[u - 1].content) ? ms[u - 1].content : ''; };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 50 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await loadModels(); newChat(); selectModel('auto'); return true; });

// 1. Plain chat: a brief right before the message, no tools.
let req = await ask('What is the capital of France?');
let b = briefOf(req);
check('plain chat: a one-line brief sits right before the message', /a plain question\. Answer directly/.test(b) && /short and direct/.test(b) && !b.includes('\n'), b);
check('plain chat: no tools are sent', !(req.tools || []).length, (req.tools || []).length);

// 2. A big attached folder: summarised, reading tools only for a question.
const root = path.join(scratch, `testdata-brief-${Date.now()}`);
for (let i = 0; i < 600; i++) { const d = path.join(root, 'src', `mod${i % 12}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `file_${i}.js`), `export const n${i} = ${i};\n`); }
fs.writeFileSync(path.join(root, 'notes.txt'), 'Release notes: the build is green.\n');
const allPaths = fs.readdirSync(root, { recursive: true }).filter(p => fs.statSync(path.join(root, p)).isFile());
await page(async (dir) => {
  newChat(); selectModel('auto');
  if (!state.active) { state.active = crypto.randomUUID(); state.chats.unshift({ id: state.active, title: 'New chat', messages: [], model: state.model, workspace: null, updated: Date.now() }); renderChatList(); }
  const d = await ollamaDesktop.chooseWorkspace(state.active, dir);
  state.chats.find(c => c.id === state.active).workspace = d.path; state.workspace = d.path; state.files = d.files || [];
  return true;
}, root);
req = await ask('What does notes.txt say?');
const folderMsg = (req.messages || []).find(m => m.role === 'system' && /A folder is attached to this chat/.test(m.content))?.content || '';
const fullIndex = allPaths.join('\n').length;
check('a big folder is summarised, not listed in full', /601 files\. By folder:/.test(folderMsg) && /notes\.txt/.test(folderMsg) && folderMsg.length < fullIndex / 3, `${folderMsg.length} characters instead of about ${fullIndex}`);
const tools2 = (req.tools || []).map(t => t.function.name);
// 3.2: the Sheriff ranks instead of gating: the reading tools come first in full, the changing ones follow, short.
check('a question about the folder gets the reading tools first, in full', tools2.slice(0, 3).join() === 'list_files,search_files,read_file' && /Text files as text|text files as text/i.test(req.tools[2].function.description), tools2.join());
const later = (req.tools || []).slice(3).filter(t => ['edit_file', 'write_file', 'delete_file', 'run_command'].includes(t.function.name));
check('the changing tools are still offered, after them, with one-sentence descriptions', later.length === 4 && later.every(t => !/\. /.test(t.function.description.trim())), later.map(t => t.function.description).join(' | '));
await page(async () => { await ollamaDesktop.setShell({ toolOffer: 'gate' }); return true; });
req = await ask('What does notes.txt say again?');
check('with "offer every function" off, a question gets the reading tools only (as before 3.2)', (req.tools || []).map(t => t.function.name).join() === 'list_files,search_files,read_file', (req.tools || []).map(t => t.function.name).join());
await page(async () => { await ollamaDesktop.setShell({ toolOffer: 'rank' }); return true; });
b = briefOf(req);
check('…and the brief says to read, not edit, naming the folder and its size', /not a change/.test(b) && /601 files/.test(b), b);
req = await ask('Fix the typo in notes.txt');
const tools3 = (req.tools || []).map(t => t.function.name);
check('asking for a change offers the editing tools', ['edit_file', 'write_file'].every(n => tools3.includes(n)), tools3.join());
check('…and the brief says to read first, then change, with approval', /read the relevant files first, then make the change/.test(briefOf(req)));
await page(async () => { await ollamaDesktop.removeWorkspace(state.active); state.workspace = null; newChat(); return true; });

// 3. A long chat: older long answers are shortened, the latest turns stay as they were.
await page(() => {
  newChat(); selectModel('auto');
  state.active = crypto.randomUUID();
  const long = 'This is a long earlier answer with many details. '.repeat(80);
  const messages = [];
  for (let i = 0; i < 6; i++) { messages.push({ role: 'user', content: `Earlier question ${i}` }); messages.push({ role: 'assistant', content: `Answer ${i}. ${long}`, model: 'mini:1b' }); }
  state.chats.unshift({ id: state.active, title: 'Long chat', messages, model: 'auto', workspace: null, updated: Date.now() });
  renderChatList();
  return true;
});
req = await ask('And one more thing: summarise all that in a line.');
const assistants = (req.messages || []).filter(m => m.role === 'assistant');
check('older long answers are shortened with a note', /earlier answer shortened by the app/.test(assistants[0]?.content || '') && assistants[0].content.length < 1100, assistants[0]?.content?.length);
check('the latest turns are sent word for word', !/shortened/.test(assistants.at(-1)?.content || '') && assistants.at(-1).content.length > 3000, assistants.at(-1)?.content?.length);

// 4. The record and the card.
const rep = await page(async () => ollamaDesktop.sheriff.report());
const r0 = rep.recent[0];
check('tokens read and characters saved are recorded per answer', r0.promptTokens > 0 && r0.savedChars > 2000, JSON.stringify({ promptTokens: r0.promptTokens, savedChars: r0.savedChars }));
const folderRow = rep.recent.find(r => /project-folder/.test(r.intents));
check('the folder answer recorded what the summary saved', folderRow && folderRow.savedChars > fullIndex / 2, JSON.stringify(folderRow && { saved: folderRow.savedChars, full: fullIndex }));
await page(async () => { openModal('#systemModal'); switchSysTab('models'); document.querySelector('[data-systab="models"]').click(); return true; });
const card = await until(() => /Avg tokens read/.test($('#sheriffCard').textContent) && /tokens so far/.test($('#sheriffCard').textContent) && $('#sheriffCard').textContent);
check('the Sheriff card shows tokens read and tokens saved', !!card, (card || '').slice(0, 200));
await page(() => { closeModal($('#systemModal')); newChat(); return true; });

// Clean up.
for (const name of (await mock('/mock/state')).loaded || []) await page(async (n) => { await ollamaDesktop.registry.unload(n); return true; }, name);
try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
