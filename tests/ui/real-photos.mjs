// Photo libraries with real models (UAT): the real vision model tags a small library (a real photo, an exact copy,
// a resized copy, a real screenshot of the app), then Auto answers questions about it in chat with the photo actions.
// Usage: node tests/ui/real-photos.mjs <devtools port> <scratch folder> <photo.jpg> [vision model]
// Needs: real Ollama with a vision model and a tools model, and the app on a test profile (folder containing "testdata-real").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9337', scratch = '', photo = '', visionModel = ''] = process.argv.slice(2);
if (!scratch || !photo) { console.log('Usage: real-photos.mjs <port> <scratch> <photo.jpg> [vision model]'); process.exit(1); }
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
// An answer is finished when the app has not been busy for three seconds in a row (it is briefly idle between tool rounds).
const settled = async () => { await until(() => state.busy, 20000); let quiet = 0; for (let t = 0; t < 900000 && quiet < 6; t += 500) { quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500); } };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + String(extra).replace(/\s+/g, ' ').slice(0, 220) + ')' : ''}`); if (!ok) failures++; };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-real/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await page(async () => { window.confirm = () => true; await loadModels(); return true; });

const lib = path.join(scratch, `testdata-photos-real-${Date.now()}`);
fs.mkdirSync(path.join(lib, 'backup'), { recursive: true });
fs.copyFileSync(photo, path.join(lib, 'IMG_0001.jpg'));
fs.copyFileSync(photo, path.join(lib, 'backup', 'IMG_0001.jpg'));
const small = await page(async (src) => { const img = new Image(); img.src = src; await img.decode(); const c = document.createElement('canvas'); c.width = Math.round(img.width / 2); c.height = Math.round(img.height / 2); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .85).split(',')[1]; }, 'data:image/jpeg;base64,' + fs.readFileSync(photo).toString('base64'));
fs.writeFileSync(path.join(lib, 'IMG_0001-small.jpg'), Buffer.from(small, 'base64'));
const screen = await cdp('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(lib, 'Screenshot 2026-11-15 101500.png'), Buffer.from(screen.result.data, 'base64'));

// Scan and duplicates.
const libId = await page(async (dir) => { const s = await ollamaDesktop.photos.addLibrary(dir); await refreshSources(); await ollamaDesktop.photos.scan(s.id); return s.id; }, lib);
await until(async (id) => !(await ollamaDesktop.photos.job(id))?.running, 60000, libId);
const st0 = await page(async (id) => (await ollamaDesktop.photos.stats(id)).stats, libId);
check('scan: 4 files, 3 unique', st0.files === 4 && st0.unique === 3, JSON.stringify({ files: st0.files, unique: st0.unique }));
const d = await page(async (id) => ollamaDesktop.photos.duplicates(id), libId);
check('duplicates: the backup copy is exact, the half-size one is near; the original is kept', d.exact.length === 1 && d.exact[0].keep.rel === 'IMG_0001.jpg' && d.near.length === 1 && d.near[0].keep.rel === 'IMG_0001.jpg', JSON.stringify({ exact: d.exact.map(g => [g.keep.rel, g.extras.map(x => x.rel)]), near: d.near.map(g => [g.keep.rel, g.extras.map(x => x.rel), g.distance]) }));

// Real tagging.
if (visionModel) await page(async (m) => { const l = await ollamaDesktop.photos.lanes(); l.local = { on: true, model: m }; await ollamaDesktop.photos.setLanes(l); return true; }, visionModel);
const t0 = Date.now();
await page(async (id) => { await ollamaDesktop.photos.tagStart(id, 0); return true; }, libId);
const job = await until(async (id) => { const j = await ollamaDesktop.photos.job(id); return j && !j.running && j; }, 600000, libId);
const secs = ((Date.now() - t0) / 1000).toFixed(0);
check(`real tagging finishes (${secs}s)`, job && !job.error && job.result?.ok >= 2 && !job.result?.failed, JSON.stringify(job?.result || job));
const rows = (await page(async (id) => ollamaDesktop.photos.search(id, {}), libId)).rows;
for (const r of rows) console.log(`      ${r.rel}: kind=${r.kind} genre=${r.genre} score=${r.score} keywords=${(r.keywords || []).slice(0, 5).join(', ')}`);
const shotRow = rows.find(r => /Screenshot/.test(r.rel)), photoRow = rows.find(r => r.rel === 'IMG_0001.jpg');
check('the screenshot is tagged as a screenshot', shotRow?.kind === 'screenshot');
check('the photo gets a kind, a genre and keywords from the vision model', photoRow?.kind && photoRow.kind !== 'screenshot' && photoRow.genre && photoRow.keywords?.length >= 2, JSON.stringify(photoRow));
const snap = await page(async () => ollamaDesktop.system?.snapshot ? ollamaDesktop.system.snapshot() : null);
if (snap?.loaded) console.log('      loaded:', snap.loaded.map(m => `${m.name} ${m.split?.text || m.split || ''}`).join(' | ').slice(0, 200));

// Chat with Auto and the photo actions.
await page((id) => { newChat(); attachSources([id]); selectModel('auto'); sendMessage('How many photos are in this photo library, are there duplicates, and what kinds of photos are they?'); }, libId);
await settled();
const a1 = await page(() => { const m = [...document.querySelectorAll('.message.assistant')].pop(); return { text: m?.querySelector('.content, .bubble')?.textContent || m?.textContent || '', meta: m?.querySelector('.meta, .stats')?.textContent || '' }; });
console.log('      answer:', a1.text.replace(/\s+/g, ' ').slice(0, 300));
check('Auto answers from the library: counts and duplicates', /\b(4|four|3|three)\b/i.test(a1.text) && /duplicat|cop(y|ies)/i.test(a1.text), a1.meta);
const sh = await page(async () => (await ollamaDesktop.sheriff.report()).recent[0]);
check('the Sheriff routed it as photo work to a tools model and offered the photo actions', /photos/.test(sh.intents) && /photos_overview/.test(sh.tools) && sh.ok, JSON.stringify(sh));

// Sorting: it asks first (4.1 beta 5: there is no switch); the test declines, and nothing may change.
await page(() => { sendMessage('Now sort these photos into folders by kind.'); });
const sortAsked = [];
await until(() => state.busy, 20000);
for (let quiet = 0, t = 0; quiet < 6 && t < 900000; t += 500) {
  const title = await page(() => !$('#screenActionModal').classList.contains('hidden') && $('#screenActionTitle').textContent);
  if (title) { sortAsked.push(title); await page(() => $('#cancelScreenAction').click()); }
  quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500);
}
const a2 = await page(() => [...document.querySelectorAll('.message.assistant')].pop()?.textContent || '');
console.log('      asked:', JSON.stringify(sortAsked), 'answer:', a2.replace(/\s+/g, ' ').slice(0, 300));
check('sorting asks first; declined, nothing changed', sortAsked.length > 0 && !fs.existsSync(path.join(lib, '_sorted')), JSON.stringify(sortAsked));

await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); newChat(); setContextOpen(false, false); return true; }, libId);
try { fs.rmSync(lib, { recursive: true, force: true }); } catch {}

// A folder attached to the chat (not a photo library): "Analyze the images in this folder". The test approves
// cataloguing the folder and declines anything else the model asks for.
const wsRoot = path.join(scratch, `testdata-wsphotos-real-${Date.now()}`), wsSub = path.join(wsRoot, 'Unsorted', '2017', 'portrait');
fs.mkdirSync(wsSub, { recursive: true });
fs.copyFileSync(photo, path.join(wsSub, 'IMG_0245.jpg'));
await page(async (dir) => {
  newChat(); selectModel('auto');
  if (!state.active) { state.active = crypto.randomUUID(); state.chats.unshift({ id: state.active, title: 'New chat', messages: [], model: state.model, workspace: null, updated: Date.now() }); renderChatList(); }
  const d = await ollamaDesktop.chooseWorkspace(state.active, dir);
  state.chats.find(c => c.id === state.active).workspace = d.path; state.workspace = d.path; state.files = d.files || [];
  sendMessage('Analyze the images in this folder');
  return true;
}, wsRoot);
const asked = [];
await until(() => state.busy, 20000);
for (let quiet = 0, t = 0; quiet < 6 && t < 900000; t += 500) {
  const title = await page(() => !$('#screenActionModal').classList.contains('hidden') && $('#screenActionTitle').textContent);
  if (title) { asked.push(title); await page((ok) => $(ok ? '#approveScreenAction' : '#cancelScreenAction').click(), /Catalogue this folder/.test(title)); }
  quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500);
}
const a3 = await page(() => [...document.querySelectorAll('.message.assistant')].pop()?.textContent || '');
console.log('      asked:', JSON.stringify(asked));
console.log('      answer:', a3.replace(/\s+/g, ' ').slice(-400));
const wsLib = await page((dir) => { const s = dataState.sources.find(x => x.type === 'photos' && x.path.toLowerCase() === dir.toLowerCase()); return s && s.id; }, wsRoot);
check('folder: the app asked to catalogue it and it became a photo library', asked.includes('Catalogue this folder as a photo library') && !!wsLib, JSON.stringify(asked));
check('folder: no "outside the workspace" error, and the answer reports the photo', !/outside the (selected workspace|attached folder)/i.test(a3) && /\b(1|one)\b.*(photo|image)|(photo|image).*\b(1|one)\b|IMG_0245/i.test(a3));
if (wsLib) await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); return true; }, wsLib);
await page(async () => { await ollamaDesktop.removeWorkspace(state.active); state.workspace = null; newChat(); setContextOpen(false, false); return true; });
await wait(500);
try { fs.rmSync(wsRoot, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
