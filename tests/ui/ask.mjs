// 4.0 (PLAN-4 phase 2): the Ask engine in the real window against mock Ollama on a test profile. Makes a small photo
// library, a code folder and a note in a scratch folder, asks from Home, and checks: the index was searched before
// the model answered, only the ask_ tools were offered, the answer's [n] and the Sources list open the item (a photo
// in the viewer), a desk tool adds its finds, follow-ups stay in Ask mode, "nothing found" is said, ordinary chats
// are unchanged, the Admin panel shows the index, and a file outside your folders cannot be revealed.
// Usage: node tests/ui/ask.mjs <devtools port> <scratch folder (path containing "test")>
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratchArg] = process.argv.slice(2);
const scratch = path.join(scratchArg || path.join(process.env.TEMP, 'ollama-chat-tests'), 'ask-ui');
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 240)})` : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mock = async (url, body) => (await fetch(`http://127.0.0.1:11500${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();

// Test material: two photos drawn in the window, one code file, one note.
const draw = (seed) => page(async (seed) => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const x = c.getContext('2d'); for (let i = 0; i < 640; i += 16) for (let j = 0; j < 480; j += 16) { x.fillStyle = `hsl(${(i + j + seed * 53) % 360},60%,50%)`; x.fillRect(i, j, 16, 16); } return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }, seed);
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
put(path.join(lib, 'Sarah Smith', '2024-03-12 Studio', 'IMG_001.jpg'), Buffer.from(await draw(1), 'base64'));
put(path.join(lib, 'Mia Jones', '2025-01-05 Beach', 'M_1.jpg'), Buffer.from(await draw(7), 'base64'));
put(path.join(code, 'src', 'invoice-parser.js'), '// Reads supplier invoices (PDF text) into rows.\nfunction parseInvoice(text) { return text.split("\\n"); }\nmodule.exports = { parseInvoice };\n');

await mock('/mock/reset');
const ids = await page(async (lib, code) => {
  window.confirm = () => true;
  const libSrc = await ollamaDesktop.photos.addLibrary(lib); await refreshSources();
  await ollamaDesktop.photos.scan(libSrc.id);
  for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); const j = await ollamaDesktop.photos.job(libSrc.id); if (!j?.running) break; }
  const folder = await ollamaDesktop.folders.addPath(code, 'read');
  const note = await ollamaDesktop.data.saveNote({ name: 'House manual', content: 'The geyser timer runs from 05:00 to 07:00 every day.', scope: 'global' });
  await refreshSources();
  return { lib: libSrc.id, folder: folder?.id || (await ollamaDesktop.folders.list()).find(f => f.path === code)?.id, note: note?.id };
}, lib, code);

const status = await page(async () => { await ollamaDesktop.ask.refresh(); return ollamaDesktop.ask.status(); });
check('the index covers photos, code, documents and the PC', ['photos', 'code', 'documents', 'pc'].every(d => status.desks.includes(d)) && status.counts.photos === 2 && status.counts.code >= 1, JSON.stringify({ desks: status.desks, counts: status.counts }));

// 1. Ask from Home: the model calls ask_code, then answers citing [1] and [2].
await mock('/mock/script', { replies: [
  { content: '', tool_calls: [{ function: { name: 'ask_code', arguments: { query: 'invoice parser' } } }] },
  { content: 'Sarah\'s studio photo is [1]. Your invoice code is in the code folder [2].' }
] });
const waitIdle = () => page(async () => { await new Promise(r => setTimeout(r, 400)); for (let i = 0; i < 80 && state.busy; i++) await new Promise(r => setTimeout(r, 250)); await new Promise(r => setTimeout(r, 400)); return true; });
await page(() => { showPage('home'); $('#homeAskInput').value = 'Where are the photos of Sarah Smith in the studio?'; $('#homeAsk').requestSubmit(); return true; });
await waitIdle();
const last1 = await (await fetch('http://127.0.0.1:11500/mock/last')).json();
const sys1 = (last1.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
check('the index was searched before the model answered (brief with numbered finds)', /Answer only from items the app found/.test(sys1) && /\[1\] Photos · IMG_001\.jpg/.test(sys1), sys1.slice(sys1.indexOf('Found in'), sys1.indexOf('Found in') + 200));
const toolNames = (last1.tools || []).map(t => t.function?.name);
check('only the ask_ tools are offered in Ask mode', toolNames.length >= 3 && toolNames.every(n => n.startsWith('ask_')), toolNames.join(','));
const ui = await page(() => { const m = [...document.querySelectorAll('.message.assistant')].at(-1); return { cites: m.querySelectorAll('.message-body .cite').length, sources: [...m.querySelectorAll('.ask-sources li')].map(li => li.textContent.trim()), visible: m.querySelectorAll('.ask-sources').length }; });
check('the answer\'s [1] and [2] are links', ui.cites === 2, JSON.stringify(ui));
check('one Sources list, with the photo and the code file the tool found', ui.visible === 1 && ui.sources.some(s => /Photos.*IMG_001\.jpg/.test(s)) && ui.sources.some(s => /Code.*invoice-parser\.js/.test(s)), JSON.stringify(ui.sources));
const viewer = await page(async () => { const m = [...document.querySelectorAll('.message.assistant')].at(-1); m.querySelector('.message-body .cite').click(); await new Promise(r => setTimeout(r, 1500)); const el = $('#photoViewer'); const ok = el && !el.classList.contains('hidden'); const src = el?.querySelector('img')?.src || ''; closeViewer(); return { ok, img: src.startsWith('data:image') }; });
check('clicking [1] opens the photo in the viewer', viewer.ok && viewer.img, JSON.stringify(viewer));

// 2. A follow-up in the same chat stays in Ask mode.
await page(() => { sendMessage('And the beach ones?'); return true; });
await waitIdle();
const last2 = await (await fetch('http://127.0.0.1:11500/mock/last')).json();
check('a follow-up in that chat is still an Ask', (last2.tools || []).every(t => t.function?.name.startsWith('ask_')) && (last2.messages || []).some(m => m.role === 'system' && /M_1\.jpg/.test(m.content)));

// 3. Documents are found through the document index.
await page(() => { showPage('home'); $('#homeAskInput').value = 'When does the geyser timer run?'; $('#homeAsk').requestSubmit(); return true; });
await waitIdle();
const last3 = await (await fetch('http://127.0.0.1:11500/mock/last')).json();
check('a note is found and cited', (last3.messages || []).some(m => m.role === 'system' && /Documents · House manual/.test(m.content) && /05:00/.test(m.content)));

// 4. Nothing found is said, not guessed.
await page(() => { showPage('home'); $('#homeAskInput').value = 'zebra quantum xylophone'; $('#homeAsk').requestSubmit(); return true; });
await waitIdle();
const last4 = await (await fetch('http://127.0.0.1:11500/mock/last')).json();
check('nothing found: the model is told so, and no Sources list shows', (last4.messages || []).some(m => m.role === 'system' && /found nothing/.test(m.content)) && await page(() => ![...document.querySelectorAll('.message.assistant')].at(-1).querySelector('.ask-sources')));

// 5. An ordinary chat is not an Ask.
await page(() => { newChat(); sendMessage('Hello there'); return true; });
await waitIdle();
const last5 = await (await fetch('http://127.0.0.1:11500/mock/last')).json();
check('an ordinary chat gets no ask_ tools and no Ask brief', !(last5.tools || []).some(t => t.function?.name.startsWith('ask_')) && !(last5.messages || []).some(m => m.role === 'system' && /Answer only from items the app found/.test(m.content)));

// 6. Admin shows the index; reveal is limited to your folders.
const adm = await page(async () => { showPage('admin'); await renderAdmin(); return $('#adminAsk')?.textContent || ''; });
check('Admin → Ask index lists each desk with counts', /Photos\s*2 items/.test(adm) && /Code\s*\d+ item/.test(adm) && /Search by meaning/.test(adm), adm.slice(0, 200));
const refused = await page(async () => { try { await ollamaDesktop.ask.reveal('C:\\Windows\\notepad.exe'); return ''; } catch (e) { return e.message; } });
check('a file outside your folders cannot be revealed', /not in a folder/.test(refused), refused);

// Clean up what the test added.
await page(async (ids) => { if (ids.lib) await ollamaDesktop.data.remove(ids.lib); if (ids.note) await ollamaDesktop.data.remove(ids.note); if (ids.folder) await ollamaDesktop.folders.remove(ids.folder); await refreshSources(); showPage('home'); return true; }, ids);
check('no script errors', errors.length === 0, errors.join(' | '));
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failed ? 1 : 0);
