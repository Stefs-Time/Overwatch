// 3.16: Photos → People in the real window on a test profile. The face models are copied from a local cache
// (tests never download); the real face worker runs over every photo; grouping, folder-based suggestions, naming,
// learning (a new similar face is suggested), "not this person" and Start again are checked with known fingerprints.
// Usage: node tests/ui/photo-faces.mjs <devtools port> <scratch folder (path containing "test")>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const [port = '9335', scratchArg] = process.argv.slice(2);
const base = scratchArg || path.join(process.env.TEMP, 'ollama-chat-tests');
const scratch = path.join(base, 'faces-ui');
if (!/test/i.test(scratch)) throw new Error('Use a scratch folder whose path contains "test".');
const cache = path.join(base, 'face-models-cache');
fs.rmSync(scratch, { recursive: true, force: true });
const lib = path.join(scratch, 'Shoots');
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'error'); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 220)})` : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const draw = async (seed) => page(async (seed) => {
  const c = document.createElement('canvas'); c.width = 900; c.height = 600; const x = c.getContext('2d');
  x.fillStyle = `hsl(${seed * 50},40%,60%)`; x.fillRect(0, 0, 900, 600); x.font = '360px "Segoe UI Emoji"'; x.fillText('🙂', 250, 430);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}, seed);
const put = async (rel, seed) => { const f = path.join(lib, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(await draw(seed), 'base64')); };
for (let i = 1; i <= 4; i++) await put(`Sarah Smith/2024-03-12 Studio/S_${i}.jpg`, i);
for (let i = 1; i <= 2; i++) await put(`Mia Jones/2025-01-05 Beach/M_${i}.jpg`, i + 4);

await page(async () => { window.confirm = () => true; for (const s of (await ollamaDesktop.data.list()).filter(x => x.type === 'photos')) await ollamaDesktop.data.remove(s.id); await ollamaDesktop.faces.remove(); return true; });
const libId = await page(async (dir) => { const s = await ollamaDesktop.photos.addLibrary(dir); await refreshSources(); await ollamaDesktop.photos.scan(s.id); for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); const j = await ollamaDesktop.photos.job(s.id); if (!j?.running) break; } const f = await ollamaDesktop.photos.layoutRead(s.id); await ollamaDesktop.photos.layoutApply(s.id, f.found.layout); return s.id; }, lib);
await page(async (id) => { openPhotos(id); switchPhotoTab('people'); return true; }, libId); await sleep(1200);
check('without the models: People offers the download (nothing downloads by itself)', await page(() => !!$('#pfDownload') && /OpenCV/.test($('#pfBody').textContent)));
const st = await page(() => ollamaDesktop.faces.status());
check('Admin → Photos check names the missing face models with a Download fix', await page(async () => { const c = await ollamaDesktop.admin.check('photos'); return c.steps.some(s => /Face models/.test(s.name) && !s.ok && s.fix === 'faces-download'); }));
if (!fs.existsSync(path.join(cache, 'face_recognition_sface_2021dec.onnx'))) {
  // 4.1 beta 9: take the library off again before stopping; left behind, it made the shell and photos suites fail.
  await page(async (id) => { closeModal($('#photosModal')); await ollamaDesktop.data.remove(id); await refreshSources(); return true; }, libId);
  console.log('FAIL  face models are not in the local test cache ' + cache); process.exit(1);
}
// 4.0.0: Download goes through the real app (main process, privacy check), served by a local stand-in for GitHub on
// port 11623 (OLLAMA_CHAT_FACES_URL, test profiles only). Before, the window's network filter blocked it.
const http = await import('node:http');
const served = [];
const srv = http.createServer((req, res) => { const f = path.join(cache, path.basename(decodeURIComponent(req.url))); served.push(req.url); if (!fs.existsSync(f)) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Length', fs.statSync(f).size); fs.createReadStream(f).pipe(res); });
await new Promise(r => srv.listen(11623, '127.0.0.1', r));
const dl = await page(async () => { try { return { ok: true, st: await ollamaDesktop.faces.download() }; } catch (e) { return { ok: false, error: String(e.message || e) }; } });
srv.close();
check('Download fetches both face models through the app (not blocked), each checked against its checksum', dl.ok && dl.st.ready && served.length === 2, JSON.stringify(dl).slice(0, 200));
const log = await page(async () => (await ollamaDesktop.privacy.report()).recent.filter(x => x.purpose === 'model-download').map(x => x.reason).join(' | '));
check('the download is in the privacy log', /Face model downloaded/.test(log), log.slice(0, 200));
check('the downloaded models are complete and match their checksums', await page(async () => (await ollamaDesktop.faces.status()).ready && (await ollamaDesktop.faces.verify()).every(f => f.ok)));
await page(async () => { await renderPeople(); return true; });
check('with the models: "Find faces in 6 photos"', await page(() => /Find faces in 6 photos/.test($('#pfFind').textContent)), await page(() => $('#pfFind')?.textContent));
await page(async () => { $('#pfFind').click(); return true; });
for (let i = 0; i < 120 && await page(() => faceUi.running || !/All photos looked at/.test($('#pfFind')?.textContent || '')); i++) await sleep(500);
const n = await page((id) => ollamaDesktop.faces.counts(id), libId);
check('the face worker looked at every photo (on this PC)', n.looked === 6 && n.left === 0, JSON.stringify(n));
console.log(`      (faces the models found in the drawn pictures: ${n.faces})`);
// Known fingerprints: three of "A" in Sarah's shoot, two of "B" in Mia's.
await page(async (id) => {
  await ollamaDesktop.faces.forget(id);
  const files = (await ollamaDesktop.faces.todo(id));
  const vec = (k, j) => { const v = Array.from({ length: 128 }, (_, i) => Math.sin(i * (k + 1) * 0.7) + Math.cos(i * 0.31 * (j + 1)) * 0.15); const n = Math.hypot(...v); return v.map(x => x / n); };
  for (const f of files) {
    const sarah = /Sarah/.test(f.rel), i = Number(f.rel.match(/_(\d)/)[1]);
    const faces = sarah && i === 4 ? [] : [{ x: 300, y: 150, w: 260, h: 300, score: 0.95, points: [], embedding: vec(sarah ? 1 : 5, i) }];
    await ollamaDesktop.faces.save(id, f.sha1, f.rel, faces, 900, 600);
  }
  return true;
}, libId);
await page(async () => { await renderPeople(); await new Promise(r => setTimeout(r, 1200)); return true; });
const groups = await page(() => [...document.querySelectorAll('.pf-group')].map(g => ({ key: g.dataset.key, text: g.querySelector('.pf-head').textContent, name: g.querySelector('[data-pf-name]')?.value, faces: g.querySelectorAll('.pf-face').length })));
check('faces that look alike are grouped: two groups (3 and 2 faces)', groups.length === 2 && groups.map(g => g.faces).sort().join() === '2,3', JSON.stringify(groups));
const sarahGroup = groups.find(g => g.faces === 3);
check('the shoot folders suggest the name: "Sarah Smith"', sarahGroup?.name === 'Sarah Smith', JSON.stringify(sarahGroup));
check('face crops load', await page(async () => { await new Promise(r => setTimeout(r, 1500)); return [...document.querySelectorAll('.pf-face img')].filter(i => i.src.startsWith('data:image')).length >= 4; }));
await page(async (key) => { document.querySelector(`.pf-group[data-key="${key}"] [data-pf-save]`).click(); await new Promise(r => setTimeout(r, 1200)); return true; }, sarahGroup.key);
check('naming: Sarah Smith is listed under People', await page(() => /People/.test($('#pfGroups').textContent) && [...document.querySelectorAll('.pf-group .pf-head b')].some(b => b.textContent === 'Sarah Smith')));
// Learning: a new photo with a face like Sarah's is suggested as her.
const sug = await page(async (id) => {
  const vec = (k, j) => { const v = Array.from({ length: 128 }, (_, i) => Math.sin(i * (k + 1) * 0.7) + Math.cos(i * 0.31 * (j + 1)) * 0.15); const n = Math.hypot(...v); return v.map(x => x / n); };
  const sha = await ollamaDesktop.photos.shoot(id, (await ollamaDesktop.photos.shoots(id)).find(s => /Sarah/.test(s.person)).shoot).then(a => a.rows.find(r => /S_4/.test(r.name)));
  await ollamaDesktop.faces.save(id, sha.sha1, sha.rel, [{ x: 300, y: 150, w: 260, h: 300, score: 0.9, points: [], embedding: vec(1, 9) }], 900, 600);
  const g = await ollamaDesktop.faces.groups(id);
  return g.find(x => x.person === 'Sarah Smith');
}, libId);
check('learning: a new face like hers is suggested as Sarah Smith', sug && sug.faces === 4 && sug.toCheck === 1, JSON.stringify(sug && { faces: sug.faces, toCheck: sug.toCheck }));
await page(async () => { await drawFaceGroups(photoState.id); return true; });
check('Confirm all accepts the suggestion', await page(async () => { document.querySelector('[data-pf-confirm]').click(); await new Promise(r => setTimeout(r, 1000)); const g = await ollamaDesktop.faces.groups(photoState.id); return g.find(x => x.person === 'Sarah Smith')?.toCheck === 0; }));
const notThem = await page(async () => { const b = document.querySelector('.pf-group [data-pf-not]'); b.click(); await new Promise(r => setTimeout(r, 1000)); const g = await ollamaDesktop.faces.groups(photoState.id); return { sarah: g.find(x => x.person === 'Sarah Smith')?.faces, loose: g.filter(x => !x.person).map(x => x.faces) }; });
check('"Not this person" takes a face out and never suggests it as her again', notThem.sarah === 3 && notThem.loose.includes(1), JSON.stringify(notThem));
check('named faces become people of the photo (for search, rules and sidecars)', await page(async (id) => { const a = await ollamaDesktop.photos.shoot(id, (await ollamaDesktop.photos.shoots(id)).find(s => /Mia/.test(s.person)).shoot); return !!a; }, libId));
check('Start again forgets the faces', await page(async () => { $('#pfForget').click(); await new Promise(r => setTimeout(r, 1000)); const n = await ollamaDesktop.faces.counts(photoState.id); return n.faces === 0 && n.left === 6; }));
await page(async () => { releaseFaces(); closeModal($('#photosModal')); for (const s of (await ollamaDesktop.data.list()).filter(x => x.type === 'photos')) await ollamaDesktop.data.remove(s.id); await ollamaDesktop.faces.remove(); await refreshSources(); return true; });
check('no script errors', !errors.length, errors.join(' | '));
fs.rmSync(scratch, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
ws.close();
process.exit(failed ? 1 : 0);
