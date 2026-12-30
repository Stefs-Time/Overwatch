// 4.0 (PLAN-4 phase 2): the Ask engine with a REAL local model and real search by meaning (an embedding model you
// installed, such as nomic-embed-text). A scratch photo library, code folder and note; questions asked from Home.
// Checks that answers cite what was found, that [n] are links, that meaning search finds a note by other words,
// and that a question about something absent is not answered with an invented item. Nothing is downloaded.
// Usage: node tests/ui/real-ask.mjs <port, 9337 from start-real.ps1> <scratch folder (path containing "test")> [model]
import fs from 'node:fs';
import path from 'node:path';
const [port = '9337', scratchArg, model = 'qwen3:8b'] = process.argv.slice(2);
const scratch = path.join(scratchArg || path.join(process.env.TEMP, 'ollama-chat-tests'), 'ask-real');
if (!/test/i.test(scratch)) throw new Error('Use a scratch folder whose path contains "test".');
fs.rmSync(scratch, { recursive: true, force: true });
const lib = path.join(scratch, 'Photos'), code = path.join(scratch, 'code');
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 300)})` : ''}`); if (!ok) failed++; };
const draw = (seed) => page(async (seed) => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const x = c.getContext('2d'); for (let i = 0; i < 640; i += 16) for (let j = 0; j < 480; j += 16) { x.fillStyle = `hsl(${(i + j + seed * 53) % 360},60%,50%)`; x.fillRect(i, j, 16, 16); } return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }, seed);
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
put(path.join(lib, 'Sarah Smith', '2024-03-12 Studio', 'IMG_001.jpg'), Buffer.from(await draw(1), 'base64'));
put(path.join(lib, 'Sarah Smith', '2024-03-12 Studio', 'IMG_002.jpg'), Buffer.from(await draw(3), 'base64'));
put(path.join(lib, 'Mia Jones', '2025-01-05 Beach', 'M_1.jpg'), Buffer.from(await draw(7), 'base64'));
put(path.join(code, 'src', 'invoice-parser.js'), '// Reads supplier invoices (PDF text) into rows.\nfunction parseInvoice(text) { return text.split("\\n"); }\nmodule.exports = { parseInvoice };\n');

const ids = await page(async (lib, code) => {
  window.confirm = () => true;
  const s = await ollamaDesktop.photos.addLibrary(lib); await refreshSources(); await ollamaDesktop.photos.scan(s.id);
  for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); const j = await ollamaDesktop.photos.job(s.id); if (!j?.running) break; }
  const f = await ollamaDesktop.folders.addPath(code, 'read');
  const n = await ollamaDesktop.data.saveNote({ name: 'House manual', content: 'The geyser timer runs from 05:00 to 07:00 every day. The plumber is Piet, 082 555 0101.', scope: 'global' });
  await refreshSources();
  await ollamaDesktop.ask.refresh();
  for (let i = 0; i < 60; i++) { const st = await ollamaDesktop.ask.status(); if (!st.embedModel || st.embedded >= st.total) break; await new Promise(r => setTimeout(r, 1000)); }
  return { lib: s.id, folder: f?.id, note: n?.id, status: await ollamaDesktop.ask.status() };
}, lib, code);
check('an installed embedding model is used for meaning search', !!ids.status.embedModel && ids.status.embedded >= ids.status.total - 5, JSON.stringify({ m: ids.status.embedModel, e: ids.status.embedded, t: ids.status.total }));

const ask = (q) => page(async (q, m) => {
  showPage('home'); selectModel(m);
  $('#homeAskInput').value = q; $('#homeAsk').requestSubmit();
  const started = Date.now();
  await new Promise(r => setTimeout(r, 600));
  while (state.busy && Date.now() - started < 300000) await new Promise(r => setTimeout(r, 400));
  const last = [...document.querySelectorAll('.message.assistant')].at(-1);
  return { text: last?.querySelector('.message-body')?.innerText || '', cites: last?.querySelectorAll('.message-body .cite').length || 0, sources: [...(last?.querySelectorAll('.ask-sources li') || [])].map(li => li.textContent.trim()), seconds: Math.round((Date.now() - started) / 1000) };
}, q, model);

let r = await ask('Where are my photos of Sarah Smith?');
console.log(`  [${r.seconds}s] ${r.text.slice(0, 300)}`);
check('photos of Sarah: answered from the library and cited with a link', r.cites >= 1 && r.sources.some(s => /IMG_00[12]/.test(s)) && /IMG_00|Studio|Sarah/i.test(r.text), JSON.stringify(r.sources));
r = await ask('Who do I call about the hot water?');
console.log(`  [${r.seconds}s] ${r.text.slice(0, 300)}`);
check('meaning search: "hot water" finds the geyser note, and the answer names the plumber', r.sources.some(s => /House manual/.test(s)) && /Piet|082 555 0101/.test(r.text), JSON.stringify(r.sources));
r = await ask('Which of my files reads invoices?');
console.log(`  [${r.seconds}s] ${r.text.slice(0, 300)}`);
check('code: the invoice parser is found and cited', r.sources.some(s => /invoice-parser\.js/.test(s)) && /invoice-parser/i.test(r.text), JSON.stringify(r.sources));
r = await ask('Show me my photos from the Paris trip in 2019');
console.log(`  [${r.seconds}s] ${r.text.slice(0, 300)}`);
check('absent: no Paris photo is invented (says nothing was found)', /\b(no|not|nothing|none|couldn.t|didn.t|doesn.t|don.t|isn.t|aren.t)\b/i.test(r.text) && !/IMG_\d+.*Paris|Paris.*IMG_\d+|\\20\d\d-\d\d-\d\d Paris/i.test(r.text), r.text);
check('absent: no unrelated source is offered', !r.sources.length, JSON.stringify(r.sources));
check('answers do not mention tools to the user', !/ask_\w+|function/i.test(r.text), r.text);

await page(async (ids) => { if (ids.lib) await ollamaDesktop.data.remove(ids.lib); if (ids.note) await ollamaDesktop.data.remove(ids.note); if (ids.folder) await ollamaDesktop.folders.remove(ids.folder); await refreshSources(); return true; }, ids);
check('no script errors', errors.length === 0, errors.join(' | '));
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failed ? 1 : 0);
