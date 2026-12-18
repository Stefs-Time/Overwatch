// Clean up and sort a whole photo folder (3.11.2), in the real window (test profile only), on synthetic camera RAW
// files and JPEGs: the library scans RAW files (camera, date, thumbnails), the Duplicates tab and the counts stay
// quick, Preview shows what will happen (copies, size after, pairs, the folder tree), Clean up and sort runs in the
// background with progress, the folder ends up as Camera / Year / Day / Theme with copies aside, and Undo puts it back.
// Usage: node tests/ui/photos-cleanup.mjs <devtools port> <scratch folder> [shots]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fx = require('../raw-fixtures.cjs');
const [port = '9335', scratch = '', shots = ''] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const toolResults = async () => ((await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json()).messages || []).filter(m => m.role === 'tool').map(m => m.content);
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
const until = async (fn, ms = 30000, ...args) => { for (let t = 0; t < ms; t += 250) { const v = await page(fn, ...args); if (v) return v; await wait(250); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };
const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
const lib = path.join(scratch, 'testdata-photo-cleanup-ui'); fs.rmSync(lib, { recursive: true, force: true });
const put = (rel, buf) => { const f = path.join(lib, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };
const asset = (n) => fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '..', 'assets', n));
put('Shoot A/IMG_5001.CR2', fx.tiffRaw());
put('Shoot A/IMG_5001.JPG', asset('raw-large-a.jpg'));
put('Shoot A/DSC_0100.NEF', fx.tiffRaw({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', taken: '2023:08:01 10:00:00', variant: 'b', le: false }));
put('Old backup/DSC_0100.NEF', fx.tiffRaw({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', taken: '2023:08:01 10:00:00', variant: 'b', le: false }));
put('Old backup/IMG_5001.JPG', asset('raw-large-a.jpg'));
put('Fuji/DSCF0001.RAF', fx.raf({ variant: 'd' }));
put('Canon/A7_0001.CR3', fx.cr3({ variant: 'c' }));
const exists = (rel) => fs.existsSync(path.join(lib, rel));

await page(async () => { window.__confirms = []; window.confirm = (m) => { window.__confirms.push(m); return true; }; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { photos: true } }); return true; });
const libId = await page(async (folder) => { const s = await ollamaDesktop.photos.addLibrary(folder); await refreshSources(); return s.id; }, lib);
await page(async (id) => { await ollamaDesktop.photos.scan(id); return true; }, libId);
await until(async (id) => { const j = await ollamaDesktop.photos.job(id); return j && !j.running && j.kind === 'scan'; }, 30000, libId);

// 1. The library: RAW files counted, quickly
await page((id) => { showPage('photos'); openPhotos(id); return true; }, libId);
const over = await until(() => /photos/.test($('#phOverview')?.textContent || '') && $('#phOverview').textContent, 10000);
check('the library shows its 7 files, RAW ones included', /7\s*photos/.test(over || ''), over);
const card = await until(() => document.querySelector('#phCards')?.textContent, 5000);
check('…and the library card says so too', /7/.test(card || ''), card);
const thumbs = await page(async (id) => ollamaDesktop.photos.thumb(id, 'Shoot A\\IMG_5001.CR2'), libId);
check('a RAW file has a thumbnail', /^data:image\/jpeg;base64,/.test(thumbs || ''));
await page(() => { switchPhotoTab('duplicates'); return true; });
const dsum = await until(() => /exact/.test($('#phDupeSummary').textContent) && $('#phDupeSummary').textContent, 10000);
check('the Duplicates tab shows the exact copies (the NEF and the JPEG in Old backup)', /2 exact/.test(dsum || ''), dsum);
await page(() => { switchPhotoTab('library'); return true; });

// 2. Preview
check('the clean-up section is on the Library tab, with Camera / Date / Theme as the default layout', await until(() => $('#phCleanL1')?.value === 'camera' && $('#phCleanL2').value === 'date' && $('#phCleanL3').value === 'theme', 5000));
check('…and Start is off until there is a preview', await page(() => $('#phCleanStart').disabled));
await page(() => { $('#phCleanPreview').click(); return true; });
const pv = await until(() => document.querySelector('#phCleanResult .ph-tiles') && $('#phCleanResult').textContent, 15000);
check('Preview: the photos, the copies to remove with their size, the size after, RAW files and pairs', /7\s*photos/.test(pv || '') && /2\s*exact copies/.test(pv || '') && /after removing them/.test(pv || '') && /5\s*RAW files/.test(pv || '') && /1\s*RAW \+ JPEG pairs/.test(pv || ''), pv);
check('…and the new layout as a tree, a folder per camera', /Canon EOS R5/.test(pv || '') && /NIKON Z 8/.test(pv || '') && /FUJIFILM X-T5/.test(pv || ''));
check('…saying untagged photos go to “_untagged” under Theme', /not tagged yet/.test(pv || ''));
await shot('photos-cleanup-preview.png');

// 3. Run it
await page(() => { $('#phCleanStart').click(); return true; });
const ask = await page(() => window.__confirms.pop() || '');
check('Start asks once, saying what it will do', /move 2 exact copies .* aside into _duplicates/.test(ask) && /camera \/ date \/ theme/.test(ask) && /can be undone/.test(ask), ask);
const done = await until(async (id) => { const j = await ollamaDesktop.photos.job(id); return j && !j.running && j.kind === 'cleanup' && j.message; }, 60000, libId);
check('it runs in the background and says what it did', /2 copies moved aside/.test(done || '') && /photos sorted/.test(done || ''), done);
check('the folder is now Camera / Year / Day / Theme', exists(path.join('Canon EOS R5', '2024', '2024-05-12', '_untagged', 'IMG_5001.CR2')) && exists(path.join('NIKON Z 8', '2023', '2023-08-01', '_untagged', 'DSC_0100.NEF')) && exists(path.join('FUJIFILM X-T5', '2023', '2023-11-02', '_untagged', 'DSCF0001.RAF')), fs.readdirSync(lib).join());
check('the RAW and its JPEG sit together', exists(path.join('Canon EOS R5', '2024', '2024-05-12', '_untagged', 'IMG_5001.JPG')));
check('the copies are in _duplicates, the old folders gone', exists(path.join('_duplicates', 'Old backup', 'DSC_0100.NEF')) && !exists('Old backup') && !exists('Shoot A'));

// 4. Undo
await page(() => { $('#phCleanUndo').click(); return true; });
const undone = await until(async (id) => { const j = await ollamaDesktop.photos.job(id); return j && !j.running && j.kind === 'undo' && j.message; }, 60000, libId);
check('Undo puts every photo back where it was', /7 photos back/.test(undone || '') && exists(path.join('Shoot A', 'IMG_5001.CR2')) && exists(path.join('Old backup', 'DSC_0100.NEF')) && !exists('Canon EOS R5'), undone);

// 5. The assistant: a preview first, then the run after your approval (copies only ever moved aside)
await mock('/mock/reset', { delayMs: 20 });
await page(async () => { await ollamaDesktop.actions.set({ organiseFiles: true }); return true; });
const key = await page(async (id) => (await ollamaDesktop.mentions()).find(m => m.id === id)?.key, libId);
await mock('/mock/script', { replies: [toolCall('photos_cleanup', { library: 'testdata-photo-cleanup-ui' }), { content: 'Here is the plan.' }] });
await page((k) => { newChat(); sendMessage(`@${k} clean up and sort this photo folder`); return true; }, key);
await until(() => !state.busy, 30000); await wait(400);
const apv = (await toolResults()).pop() || '';
check('the assistant previews the clean-up first (nothing changed)', /Preview \(nothing changed\)/.test(apv) && /2 exact copies/.test(apv) && /camera \/ date \/ theme/.test(apv), apv.slice(0, 200));
await mock('/mock/script', { replies: [toolCall('photos_cleanup', { library: 'testdata-photo-cleanup-ui', preview: false }), { content: 'Done.' }] });
await page((k) => { sendMessage(`@${k} yes, go ahead`); return true; }, key);
const appr = await until(() => !$('#screenActionModal').classList.contains('hidden') && { title: $('#screenActionTitle').textContent, detail: $('#screenActionDetail').textContent }, 20000);
check('…then asks you, with what it will do (and that nothing is deleted)', /Clean up and sort/.test(appr?.title || '') && /move aside into _duplicates/.test(appr?.detail || '') && /Nothing is deleted/.test(appr?.detail || ''), JSON.stringify(appr));
await page(() => { $('#approveScreenAction').click(); return true; });
await until(() => !state.busy, 60000); await wait(500);
check('approved: the folder is cleaned up and sorted', /Done: 2 exact copies moved aside/.test((await toolResults()).pop() || '') && exists(path.join('Canon EOS R5', '2024', '2024-05-12', '_untagged', 'IMG_5001.CR2')));
await page(async () => { await ollamaDesktop.actions.allOff(); return true; });
await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); showPage('home'); return true; }, libId);
fs.rmSync(lib, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
