// A very large photo library in the real window (3.11.2; the "Not responding" report): a catalogue of 150,000 photos
// with 30,000 exact copies opens on the Photos page, its Library and Duplicates tabs show within seconds, and the app
// answers at once while they load (it never stops responding).
// Usage: node tests/ui/photos-scale.mjs <devtools port> <scratch folder>
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const [port = '9335', scratch = ''] = process.argv.slice(2);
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
const until = async (fn, ms = 30000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
const lib = path.join(scratch, 'testdata-photo-scale'); fs.rmSync(lib, { recursive: true, force: true }); fs.mkdirSync(lib, { recursive: true });
await page(async () => { await ollamaDesktop.setShell({ functions: { photos: true } }); return true; });
const libId = await page(async (folder) => { const s = await ollamaDesktop.photos.addLibrary(folder); await refreshSources(); await ollamaDesktop.photos.stats(s.id); return s.id; }, lib);

// The catalogue, as a scan of a big archive leaves it (the app made its tables just now).
const db = new DatabaseSync(path.join(lib, '.photos', 'catalog.db'));
const ins = db.prepare('INSERT INTO files (rel, name, stem, ext, folder, bytes, mtime, width, height, megapixels, camera, taken, sha1, phash, raw, readable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const hex = () => [...Array(16)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
db.exec('BEGIN');
for (let i = 0; i < 150000; i++) { const dup = i % 5 === 0; ins.run(`Shoot ${i % 400}/IMG_${i}.${i % 3 ? 'jpg' : 'cr2'}`, `IMG_${i}`, `IMG_${i}`, i % 3 ? '.jpg' : '.cr2', `Shoot ${i % 400}`, 9000000, '2024-01-01T00:00:00.000Z', 6000, 4000, 24, i % 2 ? 'Canon EOS R5' : 'NIKON Z 8', '2024-01-0' + (1 + i % 9) + 'T00:00:00.000Z', dup ? `dup${Math.floor(i / 10)}` : `s${i}`, hex(), i % 3 ? 0 : 1, 1); }
db.exec("INSERT INTO meta (k, v) VALUES ('files', '1'), ('near', '1') ON CONFLICT(k) DO UPDATE SET v = excluded.v");
db.exec('COMMIT');
db.close();

// Something that measures whether the app answers while the page loads.
const pings = [];
let pinging = true;
const pinger = (async () => { while (pinging) { const t = Date.now(); await page(async () => ollamaDesktop.appInfo().then(() => true)); pings.push(Date.now() - t); await wait(100); } })();

let t = Date.now();
await page((id) => { showPage('photos'); openPhotos(id); return true; }, libId);
const over = await until(() => /150,000/.test($('#phOverview')?.textContent || '') && $('#phOverview').textContent, 20000);
check(`the Library tab of a 150,000-photo library shows in seconds (${((Date.now() - t) / 1000).toFixed(1)} s)`, !!over && Date.now() - t < 10000, over?.slice(0, 120));
t = Date.now();
await page(() => { switchPhotoTab('duplicates'); return true; });
const sum = await until(() => /exact/.test($('#phDupeSummary').textContent) && $('#phDupeSummary').textContent, 30000);
check(`the Duplicates tab shows the 15,000 groups of exact copies in seconds (${((Date.now() - t) / 1000).toFixed(1)} s)`, /15000 exact|15,000 exact/.test(sum || '') && Date.now() - t < 15000, sum);
check('…drawing only the first groups (not tens of thousands)', await page(() => document.querySelectorAll('#phDupes .ph-group').length <= 60));
await page(() => { switchPhotoTab('library'); $('#phCleanPreview').click(); return true; });
t = Date.now();
const pv = await until(() => document.querySelector('#phCleanResult .ph-tiles') && $('#phCleanResult').textContent, 30000);
check(`the clean-up preview of 150,000 photos is ready in seconds (${((Date.now() - t) / 1000).toFixed(1)} s)`, !!pv && Date.now() - t < 20000, pv?.slice(0, 160));
pinging = false; await pinger;
const worst = Math.max(...pings);
check(`the app kept answering throughout (slowest answer ${worst} ms; Windows says "Not responding" after 5,000 ms)`, worst < 4000, pings.slice(-10).join(','));

await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); showPage('home'); return true; }, libId);
fs.rmSync(lib, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
