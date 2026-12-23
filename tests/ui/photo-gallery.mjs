// Photos → Gallery, against mock Ollama: a library of 40 generated photos in the grid of even rows, the order and
// its direction, thumbnail size, selecting (tick, Shift for a range, select all), rating and tagging the selection,
// filtering by your own tag, the viewer (your tags, zoom) and that a very large list draws only the rows in view.
// Photos are generated in the page; nothing outside the test folder is touched.
// Usage: node tests/ui/photo-gallery.mjs <devtools port> <scratch folder> [screenshot folder]
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratch = '', shots = ''] = process.argv.slice(2);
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
const shot = async (name) => { if (!shots) return; const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await page(() => { window.confirm = () => true; });

// 1. Forty different photos in three shapes, in two folders, with file dates in two different months.
const lib = path.join(scratch, `testdata-gallery-${Date.now()}`);
fs.mkdirSync(path.join(lib, 'beach'), { recursive: true }); fs.mkdirSync(path.join(lib, 'studio'), { recursive: true });
const jpeg = async (w, h, seed) => Buffer.from((await page((w, h, seed) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, w * (seed % 2 ? 1 : .3), h); gr.addColorStop(0, `hsl(${seed * 70},70%,40%)`); gr.addColorStop(1, `hsl(${seed * 70 + 120},60%,75%)`); g.fillStyle = gr; g.fillRect(0, 0, w, h); for (let i = 0; i < 6; i++) { g.fillStyle = `hsla(${seed * 40 + i * 50},80%,50%,.8)`; g.fillRect((i * 97 * seed) % w, (i * 53) % h, w / 5, h / 6); } return c.toDataURL('image/jpeg', .9); }, w, h, seed)).split(',')[1], 'base64');
const SHAPES = [[900, 600], [600, 900], [1200, 500]];
for (let i = 0; i < 40; i++) {
  const [w, h] = SHAPES[i % 3], file = path.join(lib, i < 25 ? 'beach' : 'studio', `IMG_${String(i + 1).padStart(3, '0')}.jpg`);
  fs.writeFileSync(file, await jpeg(w + i, h, i + 1));
  const when = new Date(i < 25 ? '2026-03-10T10:00:00Z' : '2026-05-20T10:00:00Z'); fs.utimesSync(file, when, when);
}
const libId = await page(async (folder) => { const s = await ollamaDesktop.photos.addLibrary(folder); await refreshSources(); await ollamaDesktop.photos.scan(s.id); return s.id; }, lib);
await until(async (id) => !(await ollamaDesktop.photos.job(id))?.running, 60000, libId);

// 2. The grid.
await page((id) => { openPhotos(id); $('#pgSort').value = 'taken'; $('#pgDir').dataset.dir = 'desc'; $('#pgSize').value = '170'; galleryUi.size = 170; switchPhotoTab('find'); }, libId);   // the order an earlier suite left is put back
const grid = await until(() => { const t = $$('#phResults .pg-tile'); return t.length > 5 && galleryUi.rows.length === 40 && { count: $('#phCount').textContent, tab: $('[data-phtab="find"]').textContent, heads: galleryUi.lines.filter(l => l.head !== undefined).map(l => l.head), width: $('#phResults').clientWidth, lines: $$('#phResults .pg-line').map(l => [...l.children].reduce((s, f) => s + f.getBoundingClientRect().width, 0) + 6 * (l.children.length - 1)) }; });
check('the Gallery tab shows every photo', grid && /^40 photos/.test(grid.count) && grid.tab === 'Gallery', JSON.stringify(grid && [grid.count, grid.tab]));
check('by date taken, newest month first, each month with a heading', grid && grid.heads.length === 2 && /May/.test(grid.heads[0]) && /March/.test(grid.heads[1]), JSON.stringify(grid?.heads));
check('full rows fill the width exactly', grid && grid.lines.filter(w => Math.abs(w - grid.width) < 2).length >= grid.lines.length - 2, JSON.stringify(grid && { width: grid.width, lines: grid.lines.map(Math.round) }));
check('the thumbnails load', !!(await until(() => (() => { const i = $$("#phResults .pg-tile img"); return i.length > 5 && i.every(x => x.src.startsWith("data:image/jpeg")); })(), 30000)));
await shot('gallery-1-grid.png');

// 3. Order, direction, size.
const names = () => $$('#phResults .pg-tile').length ? galleryUi.rows.map(r => r.name) : [];
await page(() => { $('#pgSort').value = 'name'; $('#pgSort').dispatchEvent(new Event('change')); });
let order = await until((fn) => { const n = eval(fn)(); return $('#pgDir').dataset.dir === 'asc' && n[0] === 'IMG_001.jpg' && n; }, 8000, String(names));
check('ordered by file name starts A to Z, with no headings', order && order[39] === 'IMG_040.jpg' && await page(() => !$$('#phResults .pg-head').length && $('#phResults .pg-tile').dataset.i === '0' && /A to Z/.test($('#pgDir').textContent)), JSON.stringify(order?.slice(0, 3)));
await page(() => $('#pgDir').click());
order = await until((fn) => { const n = eval(fn)(); return n[0] === 'IMG_040.jpg' && n; }, 8000, String(names));
check('the direction button turns it round', !!order && await page(() => /Z to A/.test($('#pgDir').textContent)));
await page(() => { $('#pgSort').value = 'folder'; $('#pgSort').dispatchEvent(new Event('change')); });
check('ordered by folder, each folder has a heading with its count', !!(await until(() => { const h = galleryUi.lines.filter(l => l.head !== undefined).map(l => l.head + l.n); return h.length === 2 && h[0] === 'beach25' && h[1] === 'studio15' && $('#phResults .pg-head')?.textContent === 'beach25'; }, 8000)));
const sizes = await page(async () => { const h = () => Math.round($('#phResults .pg-tile').getBoundingClientRect().height); const mid = h(); $('#pgSize').value = '110'; $('#pgSize').dispatchEvent(new Event('change')); const small = h(); $('#pgSize').value = '260'; $('#pgSize').dispatchEvent(new Event('change')); const big = h(); $('#pgSize').value = '170'; $('#pgSize').dispatchEvent(new Event('change')); return { small, mid, big }; });
check('thumbnail size: small, medium, large', sizes.small < sizes.mid && sizes.mid < sizes.big && sizes.small <= 110 && sizes.big <= 260, JSON.stringify(sizes));

// 4. Selecting, then rating and tagging the selection.
await page(() => { $('#pgSort').value = 'name'; $('#pgSort').dispatchEvent(new Event('change')); });
await until(() => $$('#phResults .pg-tile').length > 5 && galleryUi.rows[0].name === 'IMG_001.jpg' && $('#pgDir').dataset.dir === 'asc', 8000);
await page(() => $('#phResults .pg-tile[data-i="0"] .pg-check').click());
check('the tick selects a photo and the bar appears', await page(() => !$('#pgBar').classList.contains('hidden') && $('#pgBarCount').textContent === '1 selected' && $('#phResults .pg-tile[data-i="0"]').getAttribute('aria-selected') === 'true' && $('#photoViewer')?.classList.contains('hidden') !== false));
await page(() => $('#phResults .pg-tile[data-i="4"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
check('Shift-click selects the range', await page(() => $('#pgBarCount').textContent === '5 selected' && /5 selected/.test($('#phCount').textContent)));
await page(() => $('[data-bar="star"][data-n="4"]').click());
check('stars go on every selected photo and show on the tiles', !!(await until(() => galleryUi.rows.filter(r => r.stars === 4).length === 5 && $$('#phResults .pg-stars').length === 5 && galleryUi.sel.size === 5 && $$('#phResults .pg-tile.sel').length === 5, 8000)));
await page(() => { $('#pgTag').value = ' Client  Proofs '; $('[data-bar="tag"]').click(); });
check('a tag goes on every selected photo', !!(await until(() => galleryUi.rows.filter(r => r.tags.includes('client proofs')).length === 5 && $$('#phResults .pg-badges .pg-tag').length === 5, 8000)));
await page(() => { $('#pgPerson').value = 'Mia Test'; $('[data-bar="person"]').click(); });
check('a person is added to the selection and offered in the filter', !!(await until(async () => (await ollamaDesktop.photos.people(photoState.id)).includes('Mia Test'), 8000)));
await shot('gallery-2-selection.png');
await page(() => { $('[data-bar="none"]').click(); $('#phfMyTag').value = 'client proofs'; $('#phfMyTag').dispatchEvent(new Event('input')); });
check('filtering by your tag shows only those', !!(await until(() => /^5 photos/.test($('#phCount').textContent) && $$('#phResults .pg-tile').length === 5 && $('#pgBar').classList.contains('hidden'), 8000)));
await page(() => { $('#phfMyTag').value = ''; $('#phfPerson').value = 'Mia'; $('#phfRated').value = '4'; $('#phSearch').click(); });
check('person and rating together (PLAN-6: find by several things at once)', !!(await until(() => /^5 photos/.test($('#phCount').textContent), 8000)));
await page(() => $('#phClear').click());
check('Clear filters brings everything back', !!(await until(() => /^40 photos/.test($('#phCount').textContent) && !$('#phfPerson').value, 8000)));
await page(() => { const t = $('#phResults .pg-tile[data-i="0"]'); t.focus(); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true })); });
check('Ctrl+A selects all', await page(() => $('#pgBarCount').textContent === '40 selected'));
await page(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
check('the arrow keys move from photo to photo', await page(() => document.activeElement.dataset.i === '1'));
await page(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
check('Esc clears the selection and leaves the window open', await page(() => galleryUi.sel.size === 0 && !$('#photosModal').classList.contains('hidden')));

// 5. The viewer: opens on the clicked photo, your tags, zoom.
await page(() => $('#phResults .pg-tile[data-i="1"] img').click());
const pv = await until(() => { const el = $('#photoViewer'); return el && !el.classList.contains('hidden') && /2 of 40/.test(el.querySelector('.pv-info').textContent) && { name: el.querySelector('h3').textContent, tags: $$('#photoViewer .pv-tags span').map(s => s.firstChild.textContent) }; }, 10000);
check('a click opens the viewer on that photo, with its tags', pv && pv.name === 'IMG_002.jpg' && pv.tags.join() === 'client proofs', JSON.stringify(pv));
await page(() => { const i = $('#photoViewer .pv-tags input'); i.value = 'hero'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
check('a tag typed in the viewer is added', !!(await until(() => $$('#photoViewer .pv-tags span').map(s => s.firstChild.textContent).join() === 'client proofs,hero', 8000)));
await page(() => $('#photoViewer [data-untag="hero"]').click());
check('…and its × takes it off', !!(await until(() => $$('#photoViewer .pv-tags span').length === 1, 8000)));
const zoom = await page(async () => { const el = $('#photoViewer'), img = el.querySelector('.pv-stage img'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })); const inn = img.style.transform; el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await new Promise(r => setTimeout(r, 900)); return { inn, next: img.style.transform, at: el.querySelector('.pv-info small').textContent }; });
check('+ zooms in, and the next photo starts at full view', /scale\(1\.25\)/.test(zoom.inn) && zoom.next === '' && /3 of 40/.test(zoom.at), JSON.stringify(zoom));
await page(() => { const el = $('#photoViewer'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true })); });
await until(() => /on pick/.test($('#photoViewer .pv-rate').innerHTML), 8000);
await page(() => $('#photoViewer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
check('a pick made in the viewer shows in the grid when it closes', !!(await until(() => $('#photoViewer').classList.contains('hidden') && $$('#phResults .pg-badges .pick').length === 1, 8000)));

// 6. A very large list: only the rows in view are drawn.
const big = await page(async () => {
  const keep = galleryUi.rows, sc = $('#phResults').closest('.help-content');
  galleryUi.rows = Array.from({ length: 20000 }, (_, i) => ({ rel: `x/${i}.jpg`, sha1: `s${i}`, name: `${i}.jpg`, folder: 'x', w: 900 + (i % 5) * 200, h: 600, taken: '', bytes: 1, stars: 0, label: '', copies: 1, near: 0, raw: 0, tags: [], alt: '' }));
  const t0 = performance.now(); galleryRelayout(); const ms = Math.round(performance.now() - t0);
  const top = $$('#phResults .pg-tile').length, height = $('#phResults').offsetHeight;
  sc.scrollTop = sc.scrollHeight; await new Promise(r => setTimeout(r, 300));
  const end = $$('#phResults .pg-tile'), last = Math.max(...end.map(t => Number(t.dataset.i)));
  galleryUi.rows = keep; sc.scrollTop = 0; await runPhotoSearch();
  return { ms, top, height, end: end.length, last, back: galleryUi.rows.length };
});
check('20,000 photos lay out at once and only the rows in view are drawn', big.top > 0 && big.top < 400 && big.end < 400 && big.height > 100000 && big.ms < 1500, JSON.stringify(big));
check('…down to the last photo at the bottom', big.last === 19999 && big.back === 40, JSON.stringify(big));

await page(async (id) => { closeModal($('#photosModal')); await ollamaDesktop.data.remove(id); await refreshSources(); return true; }, libId);
fs.rmSync(lib, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
process.exit(failures ? 1 : 0);
