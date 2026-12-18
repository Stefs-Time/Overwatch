// The context core (2.2) in the real window, against mock Ollama: a long document goes to the model as its abstract
// and overview (not in full) and is read by part when needed; memory lives in MEMORY.md (edited by hand and picked
// up), with tidy-up suggestions; finished chats are summarised into readable session files and can be recalled.
// Usage: node tests/ui/context.mjs <devtools port> <scratch folder>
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
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies) => { await mock('/mock/script', { replies }); await page((t) => { sendMessage(t); }, text); await until(() => state.busy, 5000); await until(() => !state.busy, 30000); await wait(300); return last(); };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await loadModels(); newChat(); selectModel('auto'); return true; });

// 1. A long document: layers, not the whole text; read by part on request.
const docPath = path.join(scratch, `testdata-policy-${Date.now()}.md`);
const filler = Array.from({ length: 40 }, (_, i) => `Section ${i + 1} explains a further rule about travel claims number ${i + 1}, with examples and exceptions for managers and staff.`).join('\n\n');
fs.writeFileSync(docPath, `# Travel expense policy\n\nThis policy explains how staff claim travel expenses and when receipts are needed.\n\n## Limits\n\nClaims over R2000 need receipts and approval from a manager.\n\n## Details\n\n${filler}\n\n## Payment\n\nFinance pays approved claims on the 25th. The secret phrase for this test is PURPLE-HERON.`);
const doc = await page(async (p) => { const a = await ollamaDesktop.data.addPaths([p]); await refreshSources(); return a[0]; }, docPath);
await page((id) => { newChat(); selectModel('auto'); attachSources([id]); return true; }, doc.id);
let req = await ask('In one sentence, what is this policy about?', [{ content: 'It is about travel expense claims.' }]);
const sys = (req.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
check('a long document goes to the model as its abstract and overview, not in full', /Abstract: This policy explains how staff claim travel expenses/.test(sys) && /Overview:/.test(sys) && !/PURPLE-HERON/.test(sys) && !/Section 40 explains/.test(sys), sys.length);
const docSize = fs.statSync(docPath).size;
check(`…which is far smaller than the document (${docSize.toLocaleString()} characters)`, ((req.messages || []).find(m => m.role === 'system' && /reference material/.test(m.content))?.content.split('### ').find(x => /Travel expense policy|testdata-policy/.test(x))?.length || 1e9) < docSize / 3);
check('read_doc and search_docs are offered', ['read_doc', 'search_docs'].every(n => (req.tools || []).some(t => t.function.name === n)), (req.tools || []).map(t => t.function.name).join());
req = await ask('What is the secret phrase in the payment section?', [toolCall('read_doc', { document: doc.name, part: 2 }), { content: 'PURPLE-HERON' }]);
const part = (req.messages || []).filter(m => m.role === 'tool').pop()?.content || '';
check('read_doc opens the full text by part', /part 2 of 2/.test(part) && /PURPLE-HERON/.test(part), part.slice(0, 100));
await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); newChat(); return true; }, doc.id);

// 2. Memory in MEMORY.md: hand edits picked up; tidy-up suggestions.
const md = path.join(info.dataFolder, 'memory', 'MEMORY.md');
check('memory lives in memory/MEMORY.md', fs.existsSync(md) && /What your assistant remembers about you/.test(fs.readFileSync(md, 'utf8')));
await page(async () => { await ollamaDesktop.memory.clear(); await ollamaDesktop.memory.add('I live in Kimberley'); return true; });
fs.appendFileSync(md, '- I live in Cape Town\n- My dog is called Rex\n');
await wait(50);
req = await ask('Hello again', [{ content: 'Hi.' }]);
const memMsg = (req.messages || []).find(m => m.role === 'system' && /What you know about the user/.test(m.content))?.content || '';
check('a fact typed into MEMORY.md by hand reaches the model', /My dog is called Rex/.test(memMsg) && /I live in Kimberley/.test(memMsg), memMsg.slice(-160));
await page(async () => { await openSettingsTab('memory'); return true; });
const tidy = await until(() => !$('#memoryTidy').classList.contains('hidden') && $('#memoryTidy').textContent, 8000);
check('Settings → Memory suggests tidying two answers about where you live', /Two answers about where you live/.test(tidy || '') && /Cape Town/.test(tidy || ''), tidy);
await page(() => document.querySelector('[data-tidy-keep]').click());
let tidied = false; for (let i = 0; i < 25 && !tidied; i++) { const t = fs.readFileSync(md, 'utf8'); tidied = /Cape Town/.test(t) && !/Kimberley/.test(t); if (!tidied) await wait(200); }
check('choosing keeps the newer one and removes the other, in the file too', tidied);
check('the Memory tab shows how many chats and documents are summarised', /fact.* in MEMORY\.md · \d+ finished chat/.test(await page(() => $('#memoryStatus').textContent)), await page(() => $('#memoryStatus').textContent));
await page(() => { closeModal($('#settingsModal')); return true; });

// 3. Finished chats: summarised into session files, and recalled.
const id = await page(() => {
  const id = crypto.randomUUID(); const old = Date.now() - 60 * 60 * 1000;
  state.chats.unshift({ id, title: 'Geyser repair quotes', model: 'auto', updated: old, messages: [{ role: 'user', content: 'The geyser burst. I got quotes from Joe Plumbing for R6500 and AquaFix for R7200.' }, { role: 'assistant', content: 'Joe Plumbing is cheaper; AquaFix includes a 5-year warranty.' }, { role: 'user', content: 'We decided to go with AquaFix because of the warranty.' }, { role: 'assistant', content: 'Noted: AquaFix, R7200, 5-year warranty.' }] });
  persist(); renderChatList(); return id;
});
// The chat list is saved a moment later: look again for a few seconds.
let file = null;
for (let i = 0; i < 12 && !file; i++) { await wait(500); await page(async () => ollamaDesktop.memory.refreshChats()); file = fs.readdirSync(path.join(info.dataFolder, 'memory', 'sessions')).find(f => f.includes(`[${id.slice(0, 8)}]`)); }
check('a finished chat gets a readable session file', !!file && /Geyser repair quotes/.test(file) && /\*\*In one line:\*\*/.test(fs.readFileSync(path.join(info.dataFolder, 'memory', 'sessions', file), 'utf8')), file);
await page(() => { newChat(); selectModel('auto'); return true; });
req = await ask('What did we decide last time about the geyser?', [toolCall('recall_chats', { query: 'geyser' }), { content: 'You chose AquaFix for the warranty.' }]);
const recalled = (req.messages || []).filter(m => m.role === 'tool').pop()?.content || '';
check('"what did we decide last time" offers recall, and finds the chat', (req.tools || []).some(t => t.function.name === 'recall_chats') && /Geyser repair quotes/.test(recalled), recalled.slice(0, 160));
await page((cid) => { state.chats = state.chats.filter(c => c.id !== cid); persist(); renderChatList(); return true; }, id);
let gone = false;
for (let i = 0; i < 10 && !gone; i++) { await wait(500); await page(async () => ollamaDesktop.memory.refreshChats()); gone = !fs.readdirSync(path.join(info.dataFolder, 'memory', 'sessions')).some(f => f.includes(`[${id.slice(0, 8)}]`)); }
check('deleting the chat removes its session file', gone);

await page(async () => { await ollamaDesktop.memory.clear(); newChat(); return true; });
try { fs.rmSync(docPath, { force: true }); } catch {}
for (const name of (await mock('/mock/state')).loaded || []) await page(async (n) => { await ollamaDesktop.registry.unload(n); return true; }, name);
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
