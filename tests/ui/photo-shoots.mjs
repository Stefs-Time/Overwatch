// 3.15: Photos → Shoots and Move rules, in the real window against mock Ollama on a test profile. Makes a small
// Model Name → Date library (pictures drawn in the window), confirms the layout, opens a shoot (picks, rejects with
// reasons, a posting set per platform, swap), makes a rule, previews and runs it (files really move), and undoes it.
// Usage: node tests/ui/photo-shoots.mjs <devtools port> <scratch folder (path containing "test")> [screenshot.png]
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratchArg, shotFile] = process.argv.slice(2);
const scratch = path.join(scratchArg || path.join(process.env.TEMP, 'ollama-chat-tests'), 'shoots-ui');
if (!/test/i.test(scratch)) throw new Error('Use a scratch folder whose path contains "test".');
fs.rmSync(scratch, { recursive: true, force: true });
const lib = path.join(scratch, 'Shoots'), portfolio = path.join(scratch, 'Portfolio');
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

// Pictures drawn in the window (a pattern per seed; one blurred), written as JPEGs into the layout.
const draw = async (seed, w, h, blur) => page(async (seed, w, h, blur) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  for (let i = 0; i < w; i += 8) for (let j = 0; j < h; j += 8) { x.fillStyle = `hsl(${(i + j + seed * 47) % 360},70%,${((i / 8 + j / 8 + seed) % 2) ? 30 : 70}%)`; x.fillRect(i, j, 8, 8); }
  if (blur) { const d = document.createElement('canvas'); d.width = w; d.height = h; const y = d.getContext('2d'); y.filter = 'blur(14px)'; y.drawImage(c, 0, 0); return d.toDataURL('image/jpeg', 0.92).split(',')[1]; }
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}, seed, w, h, blur);
const put = (rel, b64) => { const f = path.join(lib, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(b64, 'base64')); };
put('Sarah Smith/2024-03-12 Studio/IMG_001.jpg', await draw(1, 900, 600));
put('Sarah Smith/2024-03-12 Studio/IMG_002.jpg', await draw(1, 900, 600, true));
put('Sarah Smith/2024-03-12 Studio/IMG_003.jpg', await draw(5, 600, 900));
put('Sarah Smith/2024-03-12 Studio/IMG_004.jpg', await draw(9, 900, 600));
put('Sarah Smith/2024-03-12 Studio/IMG_004.CR2', Buffer.from('raw stand-in').toString('base64'));
put('Mia Jones/2025-01-05 Beach/M_1.jpg', await draw(13, 900, 600));

await page(async () => { window.confirm = () => true; for (const s of (await ollamaDesktop.data.list()).filter(x => x.type === 'photos')) await ollamaDesktop.data.remove(s.id); for (const r of await ollamaDesktop.photos.rules()) await ollamaDesktop.photos.ruleRemove(r.id); return true; });
const libId = await page(async (dir) => { const s = await ollamaDesktop.photos.addLibrary(dir); await refreshSources(); await ollamaDesktop.photos.scan(s.id); for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); const j = await ollamaDesktop.photos.job(s.id); if (!j?.running) break; } return s.id; }, lib);
await page(async (id) => { openPhotos(id); switchPhotoTab('shoots'); return true; }, libId); await sleep(1500);
check('Photos has Shoots and Move rules tabs', await page(() => !!$('[data-phtab="shoots"]') && !!$('[data-phtab="rules"]')));
check('first time: the layout is read and explained (2 people, 2 shoots, dates)', await page(() => /2\s*people/.test($('#psFound').textContent) && /2\s*shoots/.test($('#psFound').textContent) && /2024-03-12/.test($('#psFound').textContent)), await page(() => $('#psFound')?.textContent.slice(0, 200)));
await page(async () => { $('#psLayoutApply').click(); return true; }); await sleep(1500);
check('after "Use this layout" the shoots are listed', await page(() => $$('#psList [data-shoot]').length === 2));
// Quality, then the shoot.
await page(async (id) => { await ollamaDesktop.photos.qualityStart(id); for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); const j = await ollamaDesktop.photos.job(id); if (!j?.running) break; } return true; }, libId);
await page(async () => { [...document.querySelectorAll('#psList [data-shoot]')].find(r => /Sarah/.test(r.textContent)).click(); return true; }); await sleep(2500);
const shoot = await page(() => ({ cards: $$('#psShoot .ps-grid:not(.ps-set) .ps-card').length, picks: $$('#psShoot .ps-grid:not(.ps-set) .ps-card.pick').length, rejects: [...document.querySelectorAll('#psShoot .ps-grid:not(.ps-set) .ps-card.reject')].map(c => c.textContent), stats: $('#psShoot .ps-stats').textContent }));
check('the shoot: 4 photos (RAW and JPG as one), picks, and the blurred frame rejected with the reason', shoot.cards === 4 && shoot.picks >= 1 && shoot.rejects.some(t => /IMG_002/.test(t) && /soft/.test(t)), JSON.stringify(shoot));
check('thumbnails load', await page(async () => { await new Promise(r => setTimeout(r, 1500)); return [...document.querySelectorAll('#psShoot img[data-rel]')].filter(i => i.src.startsWith('data:image')).length >= 3; }));
check('a posting set for Instagram feed with crop numbers', await page(() => $$('#psSet .ps-card').length >= 1 && /crop keeps/.test($('#psSet').textContent)));
const xCount = await page(async () => { document.querySelector('[data-platform="x"]').click(); await new Promise(r => setTimeout(r, 1000)); return $$('#psSet .ps-card').length; });
check('switching to X: at most 4', xCount >= 1 && xCount <= 4, xCount);
const swapped = await page(async () => { const before = $('#psSet .ps-card').dataset.sha; $('#psSet [data-swap]').click(); await new Promise(r => setTimeout(r, 1000)); return before !== $('#psSet .ps-card')?.dataset.sha; });
check('Swap replaces an image', swapped);
const cap = await page(async () => { $('#psDraft').click(); for (let i = 0; i < 20 && !$('#psCaption').value; i++) await new Promise(r => setTimeout(r, 300)); return { c: $('#psCaption').value, a: $('#psAlt').value }; });
check('Draft caption writes a caption and alt text (local model)', /Sarah Smith/.test(cap.c) && /window/i.test(cap.a) && !/ALT:/.test(cap.c), JSON.stringify(cap));
await page(async () => { document.querySelector('#psShoot [data-psfilter="rejects"]').click(); await new Promise(r => setTimeout(r, 300)); return true; });
check('the Rejects filter shows only rejects', await page(() => $$('#psShoot .ps-grid:not(.ps-set) .ps-card').length >= 1 && $$('#psShoot .ps-grid:not(.ps-set) .ps-card').every(c => c.classList.contains('reject'))));
// The viewer.
const pv = await page(async () => {
  const key = (k) => $('#photoViewer').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  document.querySelector('#psShoot [data-psfilter="all"]').click(); await wait(400);
  document.querySelector('#psShoot .ps-grid:not(.ps-set) img').click(); await wait(1200);
  const open = !$('#photoViewer').classList.contains('hidden'), first = $('#photoViewer .pv-info h3').textContent, big = $('#photoViewer img').src.startsWith('data:image'), info = $('#photoViewer .pv-info').textContent;
  key('ArrowRight'); await wait(1000); const second = $('#photoViewer .pv-info h3').textContent;
  key('p'); await wait(1000); const picked = !!$('#photoViewer [data-label="Green"].on');
  key('4'); await wait(1000); const stars = $$('#photoViewer .pv-stars .on').length;
  key('p'); await wait(1000); const unpicked = !$('#photoViewer [data-label="Green"].on');
  key('x'); await wait(800); key('Escape'); await wait(1500);
  const closed = $('#photoViewer').classList.contains('hidden'), rejected = [...document.querySelectorAll('#psShoot .ps-grid:not(.ps-set) .ps-card.reject')].some(c => c.textContent.includes(second));
  return { open, first, second, big, people: /Sarah Smith/.test(info), picked, stars, unpicked, closed, rejected };
});
check('clicking a photo opens the viewer, large, with its people and shoot', pv.open && pv.big && pv.people, JSON.stringify(pv));
check('viewer keys: → next, P picks (and P again clears), 4 gives four stars, X rejects, Esc closes', pv.second !== pv.first && pv.picked && pv.stars === 4 && pv.unpicked && pv.closed, JSON.stringify(pv));
check('a reject made in the viewer shows in the shoot when it closes', pv.rejected, JSON.stringify(pv));
// Find by person and by your rating.
const found = await page(async () => {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  switchPhotoTab('find'); await wait(800);
  $('#phfPerson').value = 'Mia'; await runPhotoSearch(); const mia = $$('#phResults figure').length;
  $('#phfPerson').value = 'Sarah'; $('#phfRated').value = 'rejects'; await runPhotoSearch(); const rej = $$('#phResults figure').length;
  const people = [...document.querySelectorAll('#phfPeople option')].map(o => o.value);
  $('#phfPerson').value = ''; $('#phfRated').value = ''; await runPhotoSearch(); switchPhotoTab('shoots'); await wait(800);
  return { mia, rej, people };
});
check('Find by person (Mia: 1) and by rating (Sarah\'s rejects), names offered', found.mia === 1 && found.rej >= 1 && found.people.includes('Sarah Smith'), JSON.stringify(found));
// Move rules.
await page(async () => { switchPhotoTab('rules'); await new Promise(r => setTimeout(r, 800)); $('#prNew').click(); return true; });
await page(async (target) => { $('#prName').value = 'Sarah to portfolio'; $('#prPerson').value = 'Sarah Smith'; $('#prTarget').value = target; $('#prSave').click(); return true; }, path.join(portfolio, '{person}', '{year}'));
await sleep(2000);
const preview = await page(() => $('#prPlan').textContent);
check('saving shows the preview: photos, files with the RAW, the folder', /4\s*photos/.test(preview) && /5\s*files/.test(preview) && /Sarah Smith/.test(preview) && /same drive/.test(preview), preview.slice(0, 260));
await page(async () => { $('#prRun').click(); return true; });
for (let i = 0; i < 30 && !fs.existsSync(path.join(portfolio, 'Sarah Smith', '2024', 'IMG_004.CR2')); i++) await sleep(500);
await sleep(800);
check('running moves the files (RAW with its JPG)', fs.existsSync(path.join(portfolio, 'Sarah Smith', '2024', 'IMG_004.CR2')) && fs.existsSync(path.join(portfolio, 'Sarah Smith', '2024', 'IMG_001.jpg')) && !fs.existsSync(path.join(lib, 'Sarah Smith/2024-03-12 Studio/IMG_001.jpg')));
check('Mia\'s photos stayed', fs.existsSync(path.join(lib, 'Mia Jones/2025-01-05 Beach/M_1.jpg')));
check('the run is in History with Undo', await page(() => /Sarah to portfolio/.test($('.pr-history').textContent) && !!$('.pr-history [data-undo]')));
await page(async () => { $('.pr-history [data-undo]').click(); return true; });
for (let i = 0; i < 20 && !fs.existsSync(path.join(lib, 'Sarah Smith/2024-03-12 Studio/IMG_001.jpg')); i++) await sleep(500);
check('Undo puts them back', fs.existsSync(path.join(lib, 'Sarah Smith/2024-03-12 Studio/IMG_001.jpg')) && fs.existsSync(path.join(lib, 'Sarah Smith/2024-03-12 Studio/IMG_004.CR2')) && !fs.existsSync(path.join(portfolio, 'Sarah Smith', '2024', 'IMG_001.jpg')));
if (shotFile) { await page(async () => { switchPhotoTab('shoots'); await new Promise(r => setTimeout(r, 1200)); [...document.querySelectorAll('#psList [data-shoot]')].find(r => /Sarah/.test(r.textContent))?.click(); await new Promise(r => setTimeout(r, 2500)); return true; }); const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(shotFile, Buffer.from(s.result.data, 'base64')); }
await page(async () => { closeModal($('#photosModal')); for (const s of (await ollamaDesktop.data.list()).filter(x => x.type === 'photos')) await ollamaDesktop.data.remove(s.id); for (const r of await ollamaDesktop.photos.rules()) await ollamaDesktop.photos.ruleRemove(r.id); await refreshSources(); return true; });
check('no script errors', !errors.length, errors.join(' | '));
fs.rmSync(scratch, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
ws.close();
process.exit(failed ? 1 : 0);
