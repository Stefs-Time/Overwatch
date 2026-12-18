// The Images page and pictures in chat (3.4), in the real window against mock Ollama, a local download server and a
// stand-in image server (test profile only): the setup card (sizes, licences, nothing downloaded by itself), downloads
// with progress and the menu badge, making pictures, Variation, Start from this, the viewer, Delete, the assistant
// drawing in a chat, and what the assistant says when it is not set up.
// Usage: node tests/ui/images.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const [port = '9335', shots = ''] = process.argv.slice(2);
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
const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };
const ask = async (text, replies) => { await mock('/mock/script', { replies }); await page((t) => { sendMessage(t); }, text); await until(() => state.busy, 5000); await until(() => !state.busy, 30000); await wait(400); return last(); };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
const reset = async () => page(async () => { await ollamaDesktop.images.test({ server: '', manifest: null }); for (const k of ['engine', 'z-image-turbo']) await ollamaDesktop.images.removeDownload(k).catch(() => {}); for (const x of (await ollamaDesktop.images.gallery({ limit: 500 })).items) await ollamaDesktop.images.remove(x.id).catch(() => {}); return true; });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { images: true }, toolOffer: 'rank' }); return true; });
await reset();

// 1. Not set up: the page offers the two downloads, with their sizes and licences; nothing is downloaded.
await page(() => { showPage('images'); return true; });
const setup = await until(() => $('#imagesBody .img-setup')?.textContent, 8000);
check('the Images page offers the engine (31 MB, MIT) and the model (6.7 GB, Apache 2.0)', /Download 31 MB/.test(setup || '') && /Download 6\.7 GB/.test(setup || '') && /MIT/.test(setup) && /Apache 2\.0/.test(setup), setup?.slice(0, 200));
check('…saying nothing downloads until you press Download, and files are checked', /Nothing downloads until you press/.test(setup || '') && /checksum/.test(setup || ''));
check('the Make button is off until it is set up', await page(() => $('#imgMake').disabled && $('#imgPrompt').disabled));
await shot('images-1-setup.png');
check('nothing was downloaded by opening the page', !(await page(async () => (await ollamaDesktop.images.status()).engine.installed)));

// 2. Downloads (a local stand-in for GitHub and Hugging Face), with progress and the menu badge.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-images-ui-'));
fs.mkdirSync(path.join(tmp, 'z', 'bin'), { recursive: true }); fs.writeFileSync(path.join(tmp, 'z', 'bin', 'sd-server.exe'), 'stand-in');
execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', path.join(tmp, 'e.zip'), '-C', path.join(tmp, 'z'), 'bin']);
const files = { '/e.zip': fs.readFileSync(path.join(tmp, 'e.zip')), '/d': Buffer.alloc(60000, 1), '/l': Buffer.alloc(40000, 2), '/v': Buffer.alloc(20000, 3) };
const dl = http.createServer(async (req, res) => { const b = files[req.url]; if (!b) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Length': b.length }); for (let i = 0; i < b.length; i += 4000) { res.write(b.subarray(i, i + 4000)); await wait(60); } res.end(); });
await new Promise(r => dl.listen(0, '127.0.0.1', r));
const at = `http://127.0.0.1:${dl.address().port}`;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const fl = (name, url, flag, role) => ({ role, flag, name, url: at + url, bytes: files[url].length, sha256: sha(files[url]) });
const manifest = { engine: { tag: 'ui-test', file: 'e.zip', url: at + '/e.zip', bytes: files['/e.zip'].length, sha256: sha(files['/e.zip']), exe: 'sd-server.exe', license: 'MIT', source: 'local test server' },
  packs: [{ id: 'z-image-turbo', label: 'Z-Image Turbo', license: 'Apache 2.0', by: 'test', what: 'A test model.', defaults: { steps: 8, cfg: 1 }, flags: [], files: [fl('d.gguf', '/d', '--diffusion-model', 'diffusion'), fl('l.gguf', '/l', '--llm', 'text encoder'), fl('v.st', '/v', '--vae', 'VAE')] }] };
await page(async (m) => { await ollamaDesktop.images.test({ manifest: m }); await renderImages(); return true; }, manifest);
await page(() => { $('[data-img-download="engine"]').click(); return true; });
check('the engine downloads, is checked and shows Ready', !!(await until(() => /Ready/.test(document.querySelector('[data-img-row="engine"]')?.textContent || ''), 20000)));
await page(() => { $('[data-img-download="z-image-turbo"]').click(); return true; });
const bar = await until(() => document.querySelector('[data-img-row="z-image-turbo"] .ph-bar') && document.querySelector('#appNav [data-page="images"] .nav-badge')?.textContent, 10000);
check('while the model downloads: a bar on its row and a badge on Images in the menu', /%/.test(bar || ''), bar);
check('when both are in: the setup card goes and Make is on', !!(await until(() => !$('#imagesBody .img-setup') && $('#imgMake') && !$('#imgMake').disabled, 30000)));
check('the badge goes away', await until(() => !document.querySelector('#appNav [data-page="images"] .nav-badge'), 5000));

// 3. Making pictures with a stand-in image server
const PNG = await page(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, 64, 64); return c.toDataURL('image/png').split(',')[1]; });
const calls = [];
const sd = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', async () => { const body = b ? JSON.parse(b) : {}; calls.push({ url: req.url, body }); await wait(600); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ images: Array.from({ length: body.batch_size || 1 }, () => PNG), info: JSON.stringify({ all_seeds: [42, 43, 44, 45] }) })); }); });
await new Promise(r => sd.listen(0, '127.0.0.1', r));
await page(async (u) => { await ollamaDesktop.images.test({ server: u }); await renderImages(); return true; }, `http://127.0.0.1:${sd.address().port}`);
check('an empty gallery says how to start (here or in a chat)', /Nothing made yet/.test(await page(() => $('#imgGallery').textContent)));
await page(() => { $('#imgPrompt').value = 'A lighthouse on a rocky coast at sunset'; $('#imgSize').value = '768x1024'; $('#imgCount').value = '2'; $('#imgMake').click(); return true; });
check('while it works: the button is off, Stop shows, and the time counts', !!(await until(() => $('#imgMake').disabled && !$('#imgStop').classList.contains('hidden') && /\d+ s/.test($('#imgStatus').textContent), 5000)));
const tiles = await until(() => $$('#imgGallery .img-tile').length === 2 && $$('#imgGallery .img-tile img[src^="data:image/png"]').length === 2 && $$('#imgGallery .img-tile').length, 15000);
check('two pictures appear in the gallery, loaded', tiles === 2);
await wait(300); await shot('images-2-gallery.png');
check('the request had the description, the portrait size and two pictures', calls.at(-1)?.url === '/sdapi/v1/txt2img' && calls.at(-1).body.width === 768 && calls.at(-1).body.height === 1024 && calls.at(-1).body.batch_size === 2, JSON.stringify(calls.at(-1)?.body).slice(0, 160));
check('each tile says its size, model and seed', /768×1024 · Z-Image Turbo · seed 4[23]/.test(await page(() => $('#imgGallery .img-tile small').textContent)));
check('the status says how long it took', /Made 2 in \d+ s/.test(await page(() => $('#imgStatus').textContent)));
// Variation
await page(() => { $('#imgCount').value = '1'; document.querySelector('[data-img-act="variation"]').click(); return true; });
check('Variation makes another from the same description, with a new seed', !!(await until(() => $$('#imgGallery .img-tile').length === 3, 15000)) && calls.at(-1).body.prompt === 'A lighthouse on a rocky coast at sunset' && calls.at(-1).body.seed === -1);
// Start from this
await page(() => { document.querySelector('[data-img-act="from"]').click(); return true; });
check('Start from this shows the picture above the description, with how much may change', !!(await until(() => !$('#imgFrom').classList.contains('hidden') && $('#imgFrom img[src^="data:"]') && /60%/.test($('#imgFrom').textContent), 5000)));
await page(() => { const r = $('#imgStrength'); r.value = 35; r.dispatchEvent(new Event('input')); $('#imgPrompt').value = 'The same lighthouse at night'; $('#imgMake').click(); return true; });
await until(() => $$('#imgGallery .img-tile').length === 4, 15000);
check('it goes to img2img with the picture and 35%', calls.at(-1).url === '/sdapi/v1/img2img' && calls.at(-1).body.init_images?.[0]?.length > 50 && calls.at(-1).body.denoising_strength === 0.35, JSON.stringify({ url: calls.at(-1).url, s: calls.at(-1).body.denoising_strength }));
// The viewer
await page(() => { document.querySelector('[data-img-view]').click(); return true; });
await shot('images-3-viewer.png');
check('a picture opens large with how it was made', !!(await until(() => !$('#imgViewer').classList.contains('hidden') && $('#imgViewer img[src^="data:"]') && /steps/.test($('#imgViewer').textContent), 5000)));
await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
check('Escape closes it', !!(await until(() => $('#imgViewer').classList.contains('hidden'), 3000)));
// Delete (to the Recycle Bin)
const before = await page(() => $$('#imgGallery .img-tile').length);
await page(() => { document.querySelector('[data-img-act="more"]').click(); document.querySelector('.img-more-menu:not(.hidden) [data-img-act="delete"]').click(); return true; });
check('Delete asks, then the picture leaves the gallery', !!(await until((n) => $$('#imgGallery .img-tile').length === n - 1, 8000, before)));

const dropped = await page(async () => { const id = imgState.gallery.at(-1).id; imgState.from = { id, strength: 0.6 }; renderFrom(); await ollamaDesktop.images.remove(id); await loadGallery(); return !imgState.from && $('#imgFrom').classList.contains('hidden'); });
check('a starting picture that is deleted stops being the starting point', dropped);

// 4. In a chat: "draw…" offers image_generate first; the picture shows in the chat.
await page(() => { showPage('chat'); newChat(); selectModel('auto'); return true; });
let req = await ask('Draw a cat on a skateboard', [{ tool_calls: [{ function: { name: 'image_generate', arguments: { prompt: 'A ginger cat riding a skateboard, sunny street, photo', size: 'landscape' } } }] }, { content: 'Here is a ginger cat on a skateboard.' }]);
const names = (req.tools || []).map(t => t.function.name);
check('"Draw a cat…" puts image_generate first', names[0] === 'image_generate', names.join());
check('the picture shows in the chat, made on this computer', !!(await until(() => document.querySelector('.message.assistant .img-card img[src^="data:image/png"]') && /made on this computer/.test(document.querySelector('.message.assistant .img-card').textContent), 10000)));
await shot('images-4-chat.png');
check('it asked for landscape (1024 × 768)', calls.at(-1).body.width === 1024 && calls.at(-1).body.height === 768);
check('…and it is in the gallery, marked as from a chat', (await page(async () => (await ollamaDesktop.images.gallery()).items[0].by)) === 'assistant');
await page(() => { document.querySelector('.message.assistant .img-card [data-act="open"]').click(); return true; });
check('"Open in Images" goes to the Images page', !!(await until(() => shell.page === 'images', 3000)));

// 5. Not set up: the assistant says where to set it up, and has no tool for it.
await reset();
await page(() => { showPage('chat'); newChat(); selectModel('auto'); return true; });
req = await ask('Draw me a lighthouse', [{ content: 'You can set it up on the Images page.' }]);
check('not set up: no image tool, and the model is told to point to the Images page', !(req.tools || []).some(t => t.function.name === 'image_generate') && (req.messages || []).some(m => m.role === 'system' && /set it up on the Images page/.test(m.content)));

await reset();
await page(() => { showPage('home'); return true; });
for (const s of [dl, sd]) s.close();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
setTimeout(() => process.exit(failures ? 1 : 0), 100);
