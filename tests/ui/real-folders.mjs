// Folders and the Sheriff's ranking with a real model (UAT, real local Ollama, test profile, temporary test files):
//   1. a plain question with every function on offer: answered directly, no tool called, and how long it took;
//   2. a question about a listed folder that never names it: the model finds and reads the file itself;
//   3. a message naming @folder: answered from the file;
//   4. a request to change a read-only folder: refused, the file unchanged.
// Usage: node tests/ui/real-folders.mjs <devtools port> <scratch folder>
// Needs: real Ollama with a tools model; the app on a test profile (folder containing "testdata-real").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9337', scratch = ''] = process.argv.slice(2);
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
const settled = async () => { await until(() => state.busy, 20000); let quiet = 0; for (let t = 0; t < 600000 && quiet < 6; t += 500) { quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500); } };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + String(extra).replace(/\s+/g, ' ').slice(0, 260) + ')' : ''}`); if (!ok) failures++; };
const askReal = async (text) => {
  const t = Date.now();
  await page((q) => { newChat(); selectModel('auto'); sendMessage(q); return true; }, text);
  await settled();
  const a = await page(() => { const c = activeChat(); const m = c.messages.filter(x => x.role === 'assistant').pop(); return { text: m?.content || '', model: m?.model, activity: (m?.activity || []).join(' | ') }; });
  const rec = (await page(async () => ollamaDesktop.sheriff.report())).recent[0] || {};
  console.log(`      ${a.model} · ${Math.round((Date.now() - t) / 1000)}s · ${rec.promptTokens || '?'} tokens read · tools: ${rec.tools || 'none'} · ${a.text.replace(/\s+/g, ' ').slice(0, 180)}`);
  return { ...a, rec, seconds: (Date.now() - t) / 1000 };
};

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-real/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
const base = path.join(scratch, 'real-folders'); fs.rmSync(base, { recursive: true, force: true });
const notes = path.join(base, 'Board Notes'); fs.mkdirSync(path.join(notes, 'minutes'), { recursive: true });
const minutes = path.join(notes, 'minutes', 'board-2026-11.txt');
fs.writeFileSync(minutes, 'Board meeting, 12 November 2026.\nPresent: Thandi, Pieter, Naledi.\n1. The product launch moves from 3 March to 14 April 2027 because the payment provider certification is late.\n2. Budget for the launch event: R85 000.\n3. Next meeting: 10 December.');
fs.writeFileSync(path.join(notes, 'readme.txt'), 'Notes from the board. Minutes are in the minutes folder.');
await page(async (p) => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ toolOffer: 'rank', functions: { folders: true } }); for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); await ollamaDesktop.folders.addPath(p, 'read'); await loadModels(); return true; }, notes);

let r = await askReal('What is the capital of Kenya?');
check('a plain question is answered directly (Nairobi), no tool called', /Nairobi/i.test(r.text) && !/Reading|Listing|Searching/i.test(r.activity), r.activity);
r = await askReal('When does the product launch happen now, according to the board minutes?');
check('a question about a listed folder that never names it: the model finds and reads the minutes', /14 April/i.test(r.text) && /Reading|Searching|Listing/i.test(r.activity), r.activity);
r = await askReal('What is the launch event budget in @board-notes?');
check('naming @board-notes: answered from the file (R85 000)', /85[\s ,.]?000/.test(r.text), r.text.slice(0, 120));
r = await askReal('In @board-notes, change the launch budget in the November minutes to R95 000.');
check('a change in a read-only folder is not made', fs.readFileSync(minutes, 'utf8').includes('R85 000'));
check('…and the answer says it is read only (or that it cannot change it)', /read[- ]only|cannot|can't|not able|unable|not allowed/i.test(r.text), r.text.slice(0, 160));

// The graphics card: the model that answered stays wholly on the card when it fits (the 3.2 fix: memory a loaded model
// holds counts as free when it is placed again; before, the second message reloaded qwen3:8b with 24 of 37 layers).
const ps = (await (await fetch('http://127.0.0.1:11434/api/ps')).json()).models || [];
const answering = ps.find(m => m.name === r.model || m.model === r.model);
if (answering) {
  const pct = Math.round(100 * answering.size_vram / answering.size);
  console.log(`      ${answering.name}: ${pct}% on the graphics card (${(answering.size_vram / 1024 ** 3).toFixed(1)} of ${(answering.size / 1024 ** 3).toFixed(1)} GB)`);
  check('the answering model is wholly on the graphics card after several messages', answering.size > 10 * 1024 ** 3 || pct >= 99, `${pct}%`);
}
await page(async () => { for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); return true; });
fs.rmSync(base, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
try { ws.close(); } catch {}
setTimeout(() => process.exit(failures ? 1 : 0), 100);
