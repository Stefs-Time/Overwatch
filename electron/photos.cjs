// Photo library: scan a folder of photographs, find exact and near duplicates, tag each photo (what it is, genre,
// mood, scores), search, and sort into folders. Rewritten into the app from the "photos" tool in
// "Images Processing Function" (the user's own), keeping its methods: SHA-1 for exact copies, a 64-bit difference
// hash for near copies, keeper-centred grouping (no chaining), a fixed vocabulary for tags, metadata hints, and
// tagging lanes where any free provider takes the next photo and a refusal is handed to another lane.
//
// Changes from the tool: images are read with Electron's own image library (no sharp), local tagging goes through
// the app's Ollama connection (so the graphics card / RAM split applies), hosted providers are optional, off until
// configured, need Privacy "Connectors allowed", and every upload is in the audit log; and moving or copying files
// always needs the user's approval. Nothing is ever deleted.
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
// Loaded only where a picture is read, so a worker thread (which has no Electron) can use the rest of this file.
const img = () => require('electron').nativeImage;

const near = require('./photo-near.cjs');   // 3.11.2: near copies fast, in a worker
const raw = require('./raw.cjs');          // 3.11.2: RAW previews and camera data
const { Worker } = require('node:worker_threads');
let exifr = null;
try { exifr = require('exifr'); } catch {}
let deps = {};
function init(options) { deps = options; }

const READABLE = new Set(['.jpg', '.jpeg', '.png']);   // what Electron can decode on every PC
const OTHER = new Set(['.tif', '.tiff', '.webp', '.heic', '.heif', '.avif', '.gif', '.bmp']);
const RAW = new Set(['.cr2', '.cr3', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.dng', '.orf', '.raf', '.rw2', '.pef', '.srw', '.x3f', '.3fr', '.iiq', '.erf']);
const IGNORED = /(^|[\\/])(\.[^\\/]+|node_modules|@eaDir|_duplicates|_sorted|_export|_shortlist|_thumbs|_previews|\$RECYCLE\.BIN|System Volume Information)([\\/]|$)/i;
const NEAR_THRESHOLD = 10;

// Controlled vocabulary (from the photos tool). Values off these lists are dropped, so tags stay filterable.
const VOCAB = {
  genre: ['portrait', 'headshot', 'boudoir', 'bridal-boudoir', 'glamour', 'fine-art-nude', 'implied-nude', 'lingerie', 'fashion', 'editorial', 'dance', 'fitness', 'couple', 'engagement', 'wedding', 'family', 'maternity', 'newborn', 'event', 'beach', 'landscape', 'seascape', 'street', 'architecture', 'wildlife', 'pet', 'macro', 'still-life', 'product', 'food', 'sports', 'aerial', 'astro', 'abstract', 'documentary', 'travel'],
  lighting: ['golden-hour', 'blue-hour', 'harsh-midday', 'overcast', 'backlit', 'studio-strobe', 'window-light', 'low-light', 'night', 'mixed'],
  mood: ['warm', 'cool', 'moody', 'airy', 'high-contrast', 'muted', 'vibrant', 'ethereal', 'gritty', 'romantic', 'dramatic', 'serene', 'playful'],
  treatment: ['colour', 'black-and-white', 'toned', 'heavily-edited', 'natural'],
  kind: ['portfolio', 'client-work', 'personal', 'snapshot', 'screenshot', 'document', 'meme', 'artwork', 'other'],
  composition: ['close-up', 'half-body', 'full-body', 'wide-environmental', 'centred', 'rule-of-thirds', 'negative-space', 'symmetrical', 'leading-lines']
};
const PROMPT = `You are a photo editor cataloguing a photographer's archive, which may include portrait, boudoir, glamour and fine-art nude work. Treat every image as photography: describe genre, light, mood and composition only, never bodies or explicit detail. If an image contains nudity or lingerie, set mature_content to true and still catalogue it.
Return ONLY a JSON object with: kind (one of: ${VOCAB.kind.join(', ')}), genre (one of: ${VOCAB.genre.join(', ')}), lighting (1-2 of: ${VOCAB.lighting.join(', ')}), mood (1-3 of: ${VOCAB.mood.join(', ')}), treatment (one of: ${VOCAB.treatment.join(', ')}), composition (1-3 of: ${VOCAB.composition.join(', ')}), subjects (number of people), has_face (boolean), technical_quality (1-5), portfolio_score (1-5; most archive images are 2 or 3, 5 is exceptional), hero_suitable (boolean), mature_content (boolean), flaws (list, e.g. soft-focus, motion-blur, blown-highlights, noisy), keywords (3-8 short lowercase nouns), alt_text (one factual sentence under 125 characters), description (one or two sentences on what the photograph shows and how: setting, pose, framing, light, expression; use the person's name and the shoot date when they are given), meme_text (the words written on the image, if it is a meme; otherwise empty).
kind: portfolio = composed, lit and edited with intent; client-work = a paid or directed shoot, ordinary within its set; personal = the photographer's own life; snapshot = casual phone photo; screenshot = a capture of a screen; document = a scan or photo of paper or a receipt; meme = a picture with joke or caption text laid over it, or an image macro; artwork = a drawing, illustration or graphic, not a photograph.`;
const SCHEMA = { type: 'object', properties: { kind: { type: 'string' }, genre: { type: 'string' }, lighting: { type: 'array', items: { type: 'string' } }, mood: { type: 'array', items: { type: 'string' } }, treatment: { type: 'string' }, composition: { type: 'array', items: { type: 'string' } }, subjects: { type: 'number' }, has_face: { type: 'boolean' }, technical_quality: { type: 'number' }, portfolio_score: { type: 'number' }, hero_suitable: { type: 'boolean' }, mature_content: { type: 'boolean' }, flaws: { type: 'array', items: { type: 'string' } }, keywords: { type: 'array', items: { type: 'string' } }, alt_text: { type: 'string' }, description: { type: 'string' }, meme_text: { type: 'string' } }, required: ['kind', 'genre', 'portfolio_score'] };

// ---------- small helpers ----------
const slug = (v) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'untitled';
const { popcount, hamming, compareKeeper } = near;
function sha1File(file) { return new Promise((resolve, reject) => { const h = crypto.createHash('sha1'); fsSync.createReadStream(file).on('error', reject).on('data', c => h.update(c)).on('end', () => resolve(h.digest('hex'))); }); }
async function mapPool(items, limit, worker, signal) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length && !signal?.aborted) { const i = next++; await worker(items[i], i); } }));
}
// Difference hash: 64 bits from a 9×8 grey thumbnail; survives resizing, re-encoding and mild grading.
// Turns a picture the way the camera was held (EXIF orientation 3: upside down, 6: turned right, 8: turned left).
function upright(image, orientation) {
  if (!image || image.isEmpty() || ![3, 6, 8, 5, 7].includes(orientation)) return image;
  const { width: w, height: h } = image.getSize(), src = image.toBitmap();
  const turn = orientation === 3 ? 180 : orientation === 6 || orientation === 5 ? 90 : 270;
  const W = turn === 180 ? w : h, H = turn === 180 ? h : w, out = Buffer.alloc(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = turn === 90 ? h - 1 - y : turn === 270 ? y : w - 1 - x, ny = turn === 90 ? x : turn === 270 ? w - 1 - x : h - 1 - y;
    src.copy(out, (ny * W + nx) * 4, (y * w + x) * 4, (y * w + x) * 4 + 4);
  }
  return img().createFromBitmap(out, { width: W, height: H });
}
// The picture of a RAW file (its preview, upright), or of a TIFF/HEIC/WebP… through Windows' own reader.
async function pictureOf(full, want = 'large') {
  const ext = path.extname(full).toLowerCase();
  if (RAW.has(ext)) {
    const p = await raw.preview(full, want).catch(() => null);
    if (p) { const im = img().createFromBuffer(p.jpeg); if (!im.isEmpty()) return upright(im, p.orientation); }
  }
  if (RAW.has(ext) || OTHER.has(ext)) {
    const size = want === 'small' ? 256 : 1024;
    try { const im = await img().createThumbnailFromPath(full, { width: size, height: size }); if (!im.isEmpty()) return im; } catch {}
    return img().createEmpty();
  }
  return img().createFromPath(full);
}
function dhash(image) {
  const small = image.resize({ width: 9, height: 8, quality: 'good' });
  const px = small.toBitmap();   // BGRA
  let hex = '';
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) {
      const at = (y * 9 + x) * 4, next = at + 4;
      const l = 0.299 * px[at + 2] + 0.587 * px[at + 1] + 0.114 * px[at], r = 0.299 * px[next + 2] + 0.587 * px[next + 1] + 0.114 * px[next];
      byte = (byte << 1) | (l > r ? 1 : 0);
    }
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

// ---------- the catalogue: <folder>/.photos/catalog.db ----------
const open = new Map();
function catalog(root) {
  const key = path.resolve(root).toLowerCase();
  if (open.has(key)) return open.get(key);
  const dir = path.join(root, '.photos');
  fsSync.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'catalog.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS files (rel TEXT PRIMARY KEY, name TEXT, stem TEXT, ext TEXT, folder TEXT, bytes INTEGER, mtime TEXT, width INTEGER, height INTEGER, megapixels REAL, orientation TEXT, camera TEXT, lens TEXT, taken TEXT, sha1 TEXT, phash TEXT, raw INTEGER, readable INTEGER, error TEXT);
    CREATE INDEX IF NOT EXISTS files_sha1 ON files(sha1);
    CREATE TABLE IF NOT EXISTS tags (sha1 TEXT PRIMARY KEY, kind TEXT, genre TEXT, score INTEGER, quality INTEGER, mature INTEGER, data TEXT, source TEXT, at TEXT, error TEXT);
    CREATE TABLE IF NOT EXISTS decisions (rel TEXT PRIMARY KEY, decision TEXT, at TEXT);
    CREATE TABLE IF NOT EXISTS near (rel TEXT PRIMARY KEY, grp INTEGER, keep INTEGER);
    CREATE TABLE IF NOT EXISTS mytags (sha1 TEXT, tag TEXT, at TEXT, PRIMARY KEY (sha1, tag));
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);`);   // 3.11.2: near groups, saved; versions   // what you decided for a copy: skip, tag or distinct
  const c = { root: path.resolve(root), db };
  open.set(key, c);
  return c;
}
// Closes one library's catalogue (when it is removed from Data), so the folder can be moved or deleted.
function close(root) { const key = path.resolve(root).toLowerCase(); const c = open.get(key); if (c) { try { c.db.close(); } catch {} open.delete(key); } }
function closeAll() { for (const c of open.values()) { try { c.db.close(); } catch {} } open.clear(); }

// ---------- scan ----------
async function listImages(root) {
  const out = [];
  out.unread = [];   // 5.0: folders that could not be opened now; their photos stay in the catalogue
  async function walk(dir, depth) {
    if (depth > 30) return;
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { out.unread.push(path.relative(root, dir)); return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full);
      if (IGNORED.test(rel)) continue;
      if (e.isDirectory()) await walk(full, depth + 1);
      else { const ext = path.extname(e.name).toLowerCase(); if (READABLE.has(ext) || OTHER.has(ext) || RAW.has(ext)) out.push({ full, rel, ext }); }
    }
  }
  await walk(root, 0);
  return out;
}
// 5.0: the camera's own clock time, written as it stands (as raw.cjs does), not turned into London time: in South
// Africa a photo taken just after midnight was filed under the day before, and on 1 January under the year before.
const cameraClock = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())).toISOString();
// Dates already in the catalogue are put right once, without reading the photos again. These RAW kinds always had the
// camera's own time.
function repairDates(c) {
  if (getMeta(c, 'taken') === 'camera') return;
  c.db.exec('BEGIN');
  try {
    const put = c.db.prepare('UPDATE files SET taken = ? WHERE rel = ?');
    for (const r of c.db.prepare("SELECT rel, taken FROM files WHERE taken <> '' AND ext NOT IN ('.cr3', '.raf', '.rw2', '.orf', '.x3f')").all()) { const d = new Date(r.taken); if (!isNaN(d)) put.run(cameraClock(d), r.rel); }
    setMeta(c, 'taken', 'camera');
    c.db.exec('COMMIT');
  } catch (e) { c.db.exec('ROLLBACK'); throw e; }
}
async function readExif(file) {
  if (!exifr) return {};
  try {
    const e = await exifr.parse(file, { pick: ['Make', 'Model', 'LensModel', 'DateTimeOriginal', 'CreateDate', 'ExifImageWidth', 'ExifImageHeight', 'ImageWidth', 'ImageHeight', 'Orientation'] }) || {};
    const camera = raw.cameraName(e.Make, e.Model);
    const when = e.DateTimeOriginal || e.CreateDate;
    return { camera, lens: e.LensModel || '', taken: when instanceof Date && !isNaN(when) ? cameraClock(when) : '', width: e.ExifImageWidth || e.ImageWidth || null, height: e.ExifImageHeight || e.ImageHeight || null };
  } catch { return {}; }
}
// Incremental: a file whose size and date have not changed is not read again.
async function scan(root, { onProgress, signal, compare = true } = {}) {
  // 5.0: an unplugged drive or a moved folder is said; before, the scan could make a new, empty folder in its place and report no photos.
  if (!fsSync.existsSync(root)) throw new Error('This photo folder cannot be found now. Is its drive connected? Nothing was changed.');
  const c = catalog(root);
  repairDates(c);
  const files = await listImages(c.root);
  if (files.unread.includes('')) throw new Error('This photo folder cannot be opened now. Nothing was changed.');
  for (const dir of files.unread) console.error('[photos] a folder could not be opened, its photos stay as they were:', dir);
  const known = new Map(c.db.prepare('SELECT rel, bytes, mtime FROM files').all().map(r => [r.rel, r]));
  const put = c.db.prepare(`INSERT INTO files (rel, name, stem, ext, folder, bytes, mtime, width, height, megapixels, orientation, camera, lens, taken, sha1, phash, raw, readable, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(rel) DO UPDATE SET bytes=excluded.bytes, mtime=excluded.mtime, width=excluded.width, height=excluded.height, megapixels=excluded.megapixels, orientation=excluded.orientation, camera=excluded.camera, lens=excluded.lens, taken=excluded.taken, sha1=excluded.sha1, phash=excluded.phash, raw=excluded.raw, readable=excluded.readable, error=excluded.error`);
  let done = 0, read = 0;
  const started = Date.now();
  await mapPool(files, 4, async (f) => {
    try {
      const stat = await fs.stat(f.full);
      const mtime = stat.mtime.toISOString();
      const before = known.get(f.rel);
      known.delete(f.rel);
      if (before && before.bytes === stat.size && before.mtime === mtime) return;
      read++;
      const [sha1, exif] = await Promise.all([sha1File(f.full), readExif(f.full)]);
      let width = exif.width, height = exif.height, phash = null, readable = 0, error = '';
      if (READABLE.has(f.ext)) {
        const image = img().createFromPath(f.full);
        if (image.isEmpty()) error = 'could not be decoded';
        else { const size = image.getSize(); width = size.width; height = size.height; phash = dhash(image); readable = 1; }
      } else if (RAW.has(f.ext) || OTHER.has(f.ext)) {
        // 3.11.2: a RAW file is read through its own preview (camera and date from the file too); TIFF, HEIC, WebP
        // and the like through Windows' own image reader.
        const m = (RAW.has(f.ext) || /\.tiff?$/.test(f.ext)) ? await raw.meta(f.full).catch(() => null) : null;
        if (m) { exif.camera = exif.camera || m.camera; exif.taken = exif.taken || m.taken; if (m.width && m.height) { width = m.width; height = m.height; } }
        const image = await pictureOf(f.full, 'small');
        if (image && !image.isEmpty()) { phash = dhash(image); readable = 1; if (!width || !height) { const sz = image.getSize(); width = width || sz.width; height = height || sz.height; } }
        else error = RAW.has(f.ext) ? 'RAW file without a readable preview' : `${f.ext}: Windows could not read it`;
      } else error = `${f.ext} cannot be read here`;
      const name = path.basename(f.full), ext = f.ext;
      put.run(f.rel, name, path.basename(name, path.extname(name)), ext, path.dirname(f.rel) === '.' ? '' : path.dirname(f.rel), stat.size, mtime, width || null, height || null, width && height ? +(width * height / 1e6).toFixed(1) : null, width && height ? (width > height ? 'landscape' : width < height ? 'portrait' : 'square') : null, exif.camera || '', exif.lens || '', exif.taken || '', sha1, phash, RAW.has(ext) ? 1 : 0, readable, error);
    } catch (e) { put.run(f.rel, path.basename(f.full), '', f.ext, '', 0, '', null, null, null, null, '', '', '', null, null, 0, 0, String(e.message).slice(0, 200)); }
    finally { done++; if (done % 25 === 0 || done === files.length) onProgress?.({ step: 'scan', done, total: files.length, rate: done / Math.max(0.001, (Date.now() - started) / 1000) }); }
  }, signal);
  if (files.unread.length) for (const rel of [...known.keys()]) if (files.unread.some(dir => rel.startsWith(dir + path.sep))) known.delete(rel);
  // Files that are gone from the folder leave the catalogue (their tags stay, keyed by content).
  const del = c.db.prepare('DELETE FROM files WHERE rel = ?');
  if (!signal?.aborted) for (const rel of known.keys()) del.run(rel);
  if (read || (!signal?.aborted && known.size)) bumpVersion(c);
  // 3.11.2: near copies are found right after, in a worker thread (only when something changed, or never done).
  let nearFound = null;
  if (compare && !signal?.aborted && !nearFresh(c)) nearFound = await compareNear(root, { onProgress, signal }).catch(e => (e.name === 'AbortError' ? null : { error: e.message }));
  return { near: nearFound, files: files.length, read, removed: signal?.aborted ? 0 : known.size, seconds: +((Date.now() - started) / 1000).toFixed(1), stopped: !!signal?.aborted };
}

// ---------- duplicates ----------
// Your decision for each copy, by file: 'skip' (leave it untagged), 'tag' (tag it anyway) or 'distinct' (not a
// duplicate: it is its own photo). No decision means it waits for you, and tagging leaves it out.
const DECISIONS = ['skip', 'tag', 'distinct'];
function decisions(root) { return new Map(catalog(root).db.prepare('SELECT rel, decision FROM decisions').all().map(r => [r.rel, r.decision])); }
function decide(root, rels = [], decision = '') {
  const db = catalog(root).db;
  const list = (Array.isArray(rels) ? rels : [rels]).map(String).filter(Boolean).slice(0, 5000);
  if (decision && !DECISIONS.includes(decision)) throw new Error('Unknown decision.');
  const put = db.prepare('INSERT INTO decisions (rel, decision, at) VALUES (?, ?, ?) ON CONFLICT(rel) DO UPDATE SET decision=excluded.decision, at=excluded.at');
  const del = db.prepare('DELETE FROM decisions WHERE rel = ?');
  for (const rel of list) decision ? put.run(rel, decision, new Date().toISOString()) : del.run(rel);
  return { changed: list.length, decision: decision || 'undecided' };
}
// The near copies that tagging leaves out: every near extra you have not told it to tag. (Exact copies are the same
// file as the kept one: they share its tags and are never tagged on their own.)
function heldBack(root, d = duplicates(root)) {
  const held = new Map();
  for (const g of d.near) for (const x of g.extras) if (x.decision !== 'tag') held.set(x.sha1, x);
  return held;
}
// ---------- 3.11.2: versions, and the near groups saved in the catalogue ----------
const getMeta = (c, k) => c.db.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v || '';
const setMeta = (c, k, v) => c.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
function bumpVersion(c) { setMeta(c, 'files', String(Number(getMeta(c, 'files') || 0) + 1)); }
const nearFresh = (c) => getMeta(c, 'near') !== '' && getMeta(c, 'near') === (getMeta(c, 'files') || '0');
// Finds the near groups in a worker thread (the window stays responsive) and saves them. Exact copies are one file.
async function compareNear(root, { onProgress, signal, threshold = NEAR_THRESHOLD } = {}) {
  const c = catalog(root);
  const version = getMeta(c, 'files') || '0';
  const rows = c.db.prepare('SELECT rel, sha1, phash, width, height, megapixels, bytes, folder, stem, mtime FROM files WHERE sha1 IS NOT NULL AND phash IS NOT NULL').all();
  const bySha = new Map();
  for (const r of rows) { const k = bySha.get(r.sha1); if (!k || compareKeeper(r, k) < 0) bySha.set(r.sha1, r); }
  const items = [...bySha.values()].map(r => ({ ...r }));
  const groups = await new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'photo-near-worker.cjs'), { workerData: { items, threshold } });
    const stop = () => { w.terminate(); reject(Object.assign(new Error('Stopped'), { name: 'AbortError' })); };
    signal?.addEventListener('abort', stop, { once: true });
    w.on('message', (m) => { if (m.progress) onProgress?.({ step: 'compare', done: m.progress.done, total: m.progress.total }); if (m.groups) { signal?.removeEventListener('abort', stop); resolve(m.groups); } });
    w.on('error', (e) => { signal?.removeEventListener('abort', stop); reject(e); });
  });
  c.db.exec('BEGIN');
  try {
    c.db.exec('DELETE FROM near');
    const put = c.db.prepare('INSERT OR REPLACE INTO near (rel, grp, keep) VALUES (?, ?, ?)');
    groups.forEach((g, i) => g.forEach((rel, j) => put.run(rel, i, j === 0 ? 1 : 0)));
    setMeta(c, 'near', version);
    c.db.exec('COMMIT');
  } catch (e) { c.db.exec('ROLLBACK'); throw e; }
  return { groups: groups.length, compared: items.length };
}
// Exact copies: the same content (and size). Near: from the saved groups; nearPending when they need finding again.
function duplicates(root) {
  const c = catalog(root);
  const rows = c.db.prepare('SELECT * FROM files WHERE sha1 IS NOT NULL').all();
  const chosen = decisions(root);
  for (const r of rows) r.decision = chosen.get(r.rel) || '';
  const bySha = new Map();
  for (const r of rows) { const k = `${r.sha1}|${r.bytes}`; if (!bySha.has(k)) bySha.set(k, []); bySha.get(k).push(r); }
  const exact = [...bySha.values()].filter(g => g.length > 1).map(g => { g.sort(compareKeeper); return { type: 'exact', keep: g[0], extras: g.slice(1), distance: 0 }; });
  const fresh = nearFresh(c);
  const byRel = new Map(rows.map(r => [r.rel, r]));
  const grouped = new Map();
  if (fresh) for (const n of c.db.prepare('SELECT rel, grp, keep FROM near ORDER BY grp, keep DESC').all()) { const r = byRel.get(n.rel); if (!r) continue; if (!grouped.has(n.grp)) grouped.set(n.grp, []); grouped.get(n.grp).push(r); }
  const near = [...grouped.values()].map(g => { const keep = g[0]; const extras = g.slice(1).filter(x => x.decision !== 'distinct'); return extras.length ? { type: 'near', keep, extras, distance: Math.max(...extras.map(x => hamming(keep.phash, x.phash))) } : null; }).filter(Boolean);
  const extras = [...exact, ...near].reduce((n, g) => n + g.extras.length, 0);
  const bytes = [...exact, ...near].reduce((n, g) => n + g.extras.reduce((s2, x) => s2 + (x.bytes || 0), 0), 0);
  const exactBytes = exact.reduce((n, g) => n + g.extras.reduce((s2, x) => s2 + (x.bytes || 0), 0), 0);
  const nearExtras = near.flatMap(g => g.extras);
  return { exact, near, extras, bytes, exactBytes, nearPending: !fresh, waiting: nearExtras.filter(x => !x.decision).length, skipped: nearExtras.filter(x => x.decision === 'skip').length, toTag: nearExtras.filter(x => x.decision === 'tag').length };
}

// ---------- tagging ----------
function normalise(raw) {
  const spread = (v) => v === null || v === undefined ? [] : Array.isArray(v) ? v.flatMap(spread) : String(v).split(/[,;/]| and /).map(s => s.trim()).filter(Boolean);
  const match = (v, options) => { const want = slug(v); if (!want || want === 'untitled') return null; if (options.includes(want)) return want; const one = want.replace(/s$/, ''); if (options.includes(one)) return one; return options.find(o => want.startsWith(o) || o.startsWith(one)) ?? null; };
  const pickOne = (v, o) => { for (const c of spread(v)) { const hit = match(c, o); if (hit) return hit; } return null; };
  const pickMany = (v, o) => { const out = []; for (const c of spread(v)) { const hit = match(c, o); if (hit && !out.includes(hit)) out.push(hit); } return out; };
  const clamp = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.min(5, Math.max(1, Math.round(n))) : null; };
  const words = (v, max) => (Array.isArray(v) ? v : spread(v)).map(x => slug(x)).filter(x => x && x !== 'untitled').slice(0, max);
  return { kind: pickOne(raw.kind, VOCAB.kind), genre: pickOne(raw.genre, VOCAB.genre), lighting: pickMany(raw.lighting, VOCAB.lighting), mood: pickMany(raw.mood, VOCAB.mood), treatment: pickOne(raw.treatment, VOCAB.treatment), composition: pickMany(raw.composition, VOCAB.composition), subjects: Number.isFinite(Number(raw.subjects)) ? Number(raw.subjects) : null, hasFace: Boolean(raw.has_face), quality: clamp(raw.technical_quality), score: clamp(raw.portfolio_score), hero: Boolean(raw.hero_suitable), mature: Boolean(raw.mature_content), flaws: words(raw.flaws, 5), keywords: words(raw.keywords, 10), altText: typeof raw.alt_text === 'string' ? raw.alt_text.trim().slice(0, 160) : '', description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 400) : '', memeText: typeof raw.meme_text === 'string' ? raw.meme_text.trim().slice(0, 300) : '' };
}
// The file's own metadata: a screenshot is named or shaped like one; a phone or a camera body says something too.
function metadataHint(rec) {
  const name = rec.name.toLowerCase(), camera = (rec.camera || '').toLowerCase(), w = rec.width || 0, h = rec.height || 0;
  if (/^(screenshot|screen[ _-]?shot|capture)[ _-]/.test(name) || /\bscreenshot\b/.test(name)) return { kind: 'screenshot', certain: true, note: 'the filename says screenshot' };
  const SCREENS = [[1080, 1920], [1170, 2532], [1179, 2556], [1284, 2778], [1290, 2796], [1440, 3120], [750, 1334], [828, 1792], [1920, 1080], [2560, 1440], [3840, 2160], [1366, 768], [2880, 1800]];
  if (!camera && w && h && SCREENS.some(([a, b]) => (a === w && b === h) || (a === h && b === w))) return { kind: 'screenshot', certain: true, note: 'no camera, and exactly screen-shaped' };
  if (/^(scan|doc|receipt|invoice)[ _-]?\d/.test(name)) return { kind: 'document', certain: false, note: 'the filename suggests a scan' };
  if (/\bmeme|9gag|imgflip|ifunny|reddit/.test(name)) return { kind: 'meme', certain: false, note: 'the file name suggests a meme' };
  if (/whatsapp|facebook|instagram|fb_img|img-\d{8}-wa/.test(name)) return { kind: 'snapshot', certain: false, note: 'the filename suggests it was shared' };
  if (/iphone|ipad|samsung|sm-[a-z]|pixel|huawei|xiaomi|redmi|oneplus|oppo|vivo|motorola/.test(camera)) return { kind: null, certain: false, note: `shot on a phone (${rec.camera})` };
  if (/eos|nikon|ilce|dslr|fujifilm|gfx|x-t|x-h|olympus|om-\d|lumix|leica|hasselblad|pentax|sigma/.test(camera)) return { kind: null, certain: false, note: `shot on a camera body (${rec.camera})` };
  return { kind: null, certain: false, note: null };
}
const REFUSAL = /\b(can(?:no|')?t|cannot|unable|won'?t|refuse|decline|sorry|inappropriate|explicit|nsfw|policy|guidelines|as an ai)\b/i;
const looksDegenerate = (t) => { const s = String(t).trim(); return s.length >= 24 && (/(.)\1{19,}/.test(s) || new Set(s.replace(/\s+/g, '')).size <= 3); };
function parseJson(text) { const s = String(text || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b <= a) return null; try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; } }
// The image the model sees: 768 px wide, JPEG.
async function analysisImage(full) {
  const image = await pictureOf(full, 'large');
  if (image.isEmpty()) throw new Error('could not be decoded');
  const { width } = image.getSize();
  return (width > 768 ? image.resize({ width: 768, quality: 'good' }) : image).toJPEG(82).toString('base64');
}

// Hosted providers (from the photos tool). All speak the OpenAI chat shape. Off until a key is added in the app.
const PROVIDERS = {
  gemini: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.5-flash', concurrency: 2 },
  groq: { label: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', model: 'meta-llama/llama-4-scout-17b-16e-instruct', concurrency: 1 },
  openrouter: { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', model: 'google/gemini-2.5-flash', concurrency: 1 },
  custom: { label: 'Custom (OpenAI-compatible)', url: '', model: '', concurrency: 1 }
};
// One tagging lane: the local model through Ollama, or a hosted provider.
function makeLane(spec) {
  const lane = { ...spec, ok: 0, failed: 0, cooldownUntil: 0, retired: '' };
  lane.run = async (b64, hint, signal) => {
    // A thinking model (qwen3-vl) may think anyway and run out of room before the answer: Qwen's /no_think switch
    // and a bigger budget for those.
    const user = `Catalogue this photograph.${hint.note ? ` Context from the file: ${hint.note}.` : ''}${lane.thinks ? ' /no_think' : ''}`;
    if (lane.kind === 'local') {
      const r = await deps.ollamaFetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ model: lane.model, stream: false, think: false, format: SCHEMA, keep_alive: '5m', options: { temperature: 0.2, num_predict: lane.thinks ? 3000 : 1000, num_ctx: lane.thinks ? 6144 : 4096 }, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: user, images: [b64] }] }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j.error || `Ollama returned ${r.status}`), { load: deps.isLoadFailure?.(j.error || '') });
      return j.message?.content || '';
    }
    await deps.privacy.check(lane.url, 'image-cloud');   // Privacy Guard: Connectors allowed only; logged
    // 5.0: at most three minutes for one photo; a provider that never answers held the whole run.
    const limit = AbortSignal.timeout(180000);
    const r = await fetch(lane.url, { method: 'POST', signal: signal ? AbortSignal.any([signal, limit]) : limit, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lane.key}` }, body: JSON.stringify({ model: lane.model, temperature: 0.2, max_tokens: 600, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }] }] }) });
    const text = await r.text();
    if (r.status === 429) { const wait = Math.min(900, Number(r.headers.get('retry-after')) || 30); throw Object.assign(new Error('rate limited'), { retryAfter: wait, daily: /PerDay|per day|daily/i.test(text) }); }
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`${lane.label} refused the key (HTTP ${r.status})`), { fatal: true });
    if (!r.ok) throw new Error(`${lane.label} returned HTTP ${r.status}`);
    let j = {}; try { j = JSON.parse(text); } catch {}
    return j.choices?.[0]?.message?.content || '';
  };
  return lane;
}
// Tags every untagged, readable photo (one per content), across the lanes: whichever lane is free takes the next
// photo; a refusal or unreadable answer is handed to another lane; a lane that keeps failing is set aside.
async function tag(root, { lanes: laneSpecs, limit = 0, retryErrors = false, onProgress, signal } = {}) {
  const c = catalog(root);
  const put = c.db.prepare('INSERT INTO tags (sha1, kind, genre, score, quality, mature, data, source, at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sha1) DO UPDATE SET kind=excluded.kind, genre=excluded.genre, score=excluded.score, quality=excluded.quality, mature=excluded.mature, data=excluded.data, source=excluded.source, at=excluded.at, error=excluded.error');
  const all = c.db.prepare(`SELECT f.* FROM files f LEFT JOIN tags t ON t.sha1 = f.sha1 WHERE f.readable = 1 AND f.sha1 IS NOT NULL AND (t.sha1 IS NULL ${retryErrors ? "OR t.error <> ''" : ''}) GROUP BY f.sha1 ORDER BY f.rel`).all();
  // Near copies wait for your decision (Photos → Duplicates): they are not tagged until you say "tag it anyway".
  const held = heldBack(root);
  const rows = all.filter(r => !held.has(r.sha1));
  const queue = limit > 0 ? rows.slice(0, limit) : rows;
  const lanes = laneSpecs.map(makeLane);
  const shootOf = new Map(); try { for (const r of c.db.prepare('SELECT rel, person, day FROM shoots').all()) shootOf.set(r.rel, r); } catch {}
  if (!lanes.length) throw new Error('Choose at least one way to tag: a local vision model, or a hosted provider with a key.');
  const started = Date.now();
  let done = 0, ok = 0, failed = 0, metadataOnly = 0;
  const report = () => onProgress?.({ step: 'tag', done, total: queue.length, ok, failed, rate: done / Math.max(1 / 60, (Date.now() - started) / 60000), lanes: lanes.map(l => ({ label: l.label, ok: l.ok, failed: l.failed, retired: l.retired })) });
  const save = (rec, t, source, error = '') => put.run(rec.sha1, t?.kind || null, t?.genre || null, t?.score || null, t?.quality || null, t?.mature ? 1 : 0, t ? JSON.stringify(t) : null, source, new Date().toISOString(), error);
  let next = 0, halted = '';   // halted: no way to tag is left; the photos not done stay untagged
  const take = () => (next < queue.length ? queue[next++] : null);
  async function worker(lane) {
    let rec;
    while (!signal?.aborted && !halted && (rec = take())) {
      const hint = metadataHint(rec);
      // 3.15: who and which shoot (from the folder layout), so the description can use the name and date.
      const place = shootOf.get(rec.rel);
      if (place?.person) hint.note = `${hint.note ? `${hint.note}; ` : ''}this is ${place.person}${place.day ? ` at a shoot on ${place.day}` : ''}`;
      if (hint.certain) { save(rec, { kind: hint.kind, genre: null, lighting: [], mood: [], composition: [], keywords: [], flaws: [], fromMetadata: true }, 'metadata'); metadataOnly++; ok++; done++; report(); continue; }
      let b64;
      try { b64 = await analysisImage(path.join(c.root, rec.rel)); } catch (e) { save(rec, null, 'error', e.message); failed++; done++; report(); continue; }
      // Try this lane, then the others, until one answers usefully.
      // 5.0: a lane that must wait (rate limit) is waited for. Before, every photo in the meantime was marked as failed.
      const order = [lane, ...lanes.filter(l => l !== lane)], tried = new Set();
      let tagged = null, why = '', answered = false, waits = 0;
      while (!tagged) {
        const left = order.filter(l => !l.retired && !tried.has(l));
        if (!left.length) break;
        const l = left.find(x => Date.now() >= x.cooldownUntil);
        if (!l) { await new Promise(r => setTimeout(r, Math.min(1000, Math.max(20, Math.min(...left.map(x => x.cooldownUntil)) - Date.now())))); if (signal?.aborted) return; continue; }
        tried.add(l);
        try {
          const text = await l.run(b64, hint, signal);
          answered = true;
          if (looksDegenerate(text)) { why = `${l.label} could not read this image`; l.failed++; continue; }
          const raw = parseJson(text);
          if (!raw) { why = REFUSAL.test(text) ? `${l.label} declined this image` : `${l.label} did not return JSON`; l.failed++; continue; }
          const t = normalise(raw);
          if (hint.kind && !t.kind) t.kind = hint.kind;
          if (!t.kind && !t.genre) { why = `${l.label} returned values outside the vocabulary`; l.failed++; continue; }
          tagged = t; l.ok++; save(rec, t, l.label);
          break;
        } catch (e) {
          if (e.name === 'AbortError' || signal?.aborted) return;
          why = `${l.label}: ${e.message}`;
          if (e.daily) l.retired = 'the daily limit is reached';
          else if (e.fatal) { l.failed++; l.retired = e.message; }
          else if (e.retryAfter) { l.cooldownUntil = Date.now() + e.retryAfter * 1000; if (++waits < 10) tried.delete(l); }
          else { l.failed++; answered = true; }
          if (l.failed >= 8 && !l.ok) l.retired = l.retired || 'failed eight times without a success';
        }
      }
      if (!tagged && !answered && lanes.every(l => l.retired)) { halted = why || lanes[0].retired; return; }
      if (tagged) ok++; else { failed++; save(rec, null, 'error', why || 'no lane could tag this image'); }
      done++; report();
      // Stop early when nothing works at all, instead of failing through the whole archive.
      if (done >= 5 && ok === 0 && metadataOnly === 0) throw new Error(`The first five photos all failed (${why}). Check the model or provider and try again.`);
    }
  }
  await Promise.all(lanes.flatMap(l => Array.from({ length: l.concurrency || 1 }, () => worker(l))));
  if (halted && !ok) throw new Error(`Tagging stopped: ${halted}. The photos not done yet stay untagged; start it again later.`);
  // 4.0: everything the model said is in the catalogue now; reports and Ask read it from there. Unload the vision model
  // right away so it does not hold the graphics card for another five minutes.
  for (const l of lanes.filter(l => l.kind === 'local')) deps.ollamaFetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: l.model, keep_alive: 0 }) }).catch(() => {});
  return { total: queue.length, done, ok, failed, metadataOnly, heldBack: all.length - rows.length, stopped: !!signal?.aborted || !!halted, why: halted, minutes: +((Date.now() - started) / 60000).toFixed(1), lanes: lanes.map(l => ({ label: l.label, ok: l.ok, failed: l.failed, retired: l.retired })) };
}

// ---------- search, stats, sort ----------
function joined(root) {
  return catalog(root).db.prepare('SELECT f.*, t.kind, t.genre, t.score, t.quality, t.mature, t.data, t.error AS tagError FROM files f LEFT JOIN tags t ON t.sha1 = f.sha1').all()
    .map(r => ({ ...r, tag: r.data ? JSON.parse(r.data) : null }));
}
// Filters: kind, genre, mood, keyword (lists), minScore, maxScore, minQuality, year, camera, text, folder, mature,
// tagged/untagged, minWidth. Exact copies collapse to their keeper.
function people(root) { try { return catalog(root).db.prepare('SELECT person, COUNT(DISTINCT sha1) AS n FROM people GROUP BY person ORDER BY n DESC').all().map(x => x.person); } catch { return []; } }
function search(root, f = {}) {
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(s => s.trim().toLowerCase()).filter(Boolean);
  const kinds = list(f.kind), genres = list(f.genre), moods = list(f.mood), keywords = list(f.keyword), years = list(f.year);
  const text = String(f.text || '').toLowerCase();
  const seen = new Map();
  // People (from shoot folders, faces and you) and your ratings live in tables Photos → Shoots and People add.
  const db = catalog(root).db, safe = (q, ...a) => { try { return db.prepare(q).all(...a); } catch { return []; } };
  const who = f.person ? new Set(safe('SELECT sha1 FROM people WHERE lower(person) LIKE ?', `%${String(f.person).toLowerCase()}%`).map(x => x.sha1)) : null;
  const rated = f.rated ? new Map(safe('SELECT sha1, stars, label FROM ratings').map(x => [x.sha1, x])) : null;
  // 5.0: your own tags (Gallery) count as keywords and are searched by Words.
  const wanted = list(f.mytag), mine = wanted.length || keywords.length || text ? myTagMap(root) : new Map();
  for (const r of joined(root)) {
    if (who && !who.has(r.sha1)) continue;
    if (rated) { const g = rated.get(r.sha1); if (f.rated === 'picks' ? g?.label !== 'Green' : f.rated === 'rejects' ? g?.label !== 'Red' : f.rated === 'unrated' ? (g && (g.stars || g.label)) : !(g?.stars >= Number(f.rated))) continue; }
    if (kinds.length && !kinds.includes(r.kind)) continue;
    if (genres.length && !genres.includes(r.genre)) continue;
    if (moods.length && !(r.tag?.mood || []).some(m => moods.includes(m))) continue;
    const own = mine.get(r.sha1) || [];
    if (wanted.length && !wanted.every(t => own.includes(t))) continue;
    if (keywords.length && !(r.tag?.keywords || []).some(k => keywords.includes(k)) && !own.some(k => keywords.includes(k))) continue;
    if (f.minScore && !(r.score >= Number(f.minScore))) continue;
    if (f.maxScore && !(r.score && r.score <= Number(f.maxScore))) continue;
    if (f.minQuality && !(r.quality >= Number(f.minQuality))) continue;
    if (years.length && !years.includes((r.taken || '').slice(0, 4))) continue;
    if (f.camera && !(r.camera || '').toLowerCase().includes(String(f.camera).toLowerCase())) continue;
    if (f.folder && !(r.folder || '').toLowerCase().includes(String(f.folder).toLowerCase())) continue;
    if (f.minWidth && !(r.width >= Number(f.minWidth))) continue;
    if (f.mature === false && r.mature) continue;
    if (f.tagged === true && !r.tag) continue;
    if (f.tagged === false && r.tag) continue;
    if (text && !`${r.rel} ${(r.tag?.keywords || []).join(' ')} ${r.tag?.altText || ''} ${r.tag?.description || ''} ${r.tag?.memeText || ''} ${own.join(' ')}`.toLowerCase().includes(text)) continue;
    const key = r.sha1 || r.rel;
    if (!seen.has(key) || compareKeeper(r, seen.get(key)) < 0) seen.set(key, r);
  }
  return [...seen.values()].sort((a, b) => (b.score || 0) - (a.score || 0) || (a.rel).localeCompare(b.rel));
}

// ---------- 5.0: the gallery (PLAN-6 phase 7) ----------
// Your own tags: free words you put on photos yourself, kept apart from what a model wrote, so tagging again never
// overwrites them. They go by the picture's fingerprint, so every exact copy carries them.
const cleanTag = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 40);
function myTagMap(root) {
  const map = new Map();
  for (const x of catalog(root).db.prepare('SELECT sha1, tag FROM mytags ORDER BY tag').all()) { if (!map.has(x.sha1)) map.set(x.sha1, []); map.get(x.sha1).push(x.tag); }
  return map;
}
function setTag(root, sha1s, tag, on = true) {
  const t = cleanTag(tag);
  if (!t) throw new Error('Type a tag first.');
  const db = catalog(root).db, now = new Date().toISOString();
  const put = db.prepare('INSERT OR IGNORE INTO mytags (sha1, tag, at) VALUES (?, ?, ?)'), drop = db.prepare('DELETE FROM mytags WHERE sha1 = ? AND tag = ?');
  const known = db.prepare('SELECT 1 FROM files WHERE sha1 = ? LIMIT 1');
  let changed = 0;
  db.exec('BEGIN');
  try {
    for (const s of [...new Set((sha1s || []).map(String))].slice(0, 100000)) { if (!known.get(s)) continue; changed += Number((on ? put.run(s, t, now) : drop.run(s, t)).changes); }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { tag: t, changed };
}
function myTags(root) { return catalog(root).db.prepare('SELECT tag, COUNT(*) AS n FROM mytags GROUP BY tag ORDER BY n DESC, tag').all(); }
// Every photo that matches, in the order asked for: one small row each, so a library of tens of thousands goes to
// the window in one piece and the window draws only what is on screen. Exact copies show once (their keeper).
const GALLERY_SORTS = ['taken', 'name', 'folder', 'size', 'stars', 'score', 'sharp', 'pixels'];
function gallery(root, o = {}) {
  const f = o.filters && typeof o.filters === 'object' ? o.filters : {};
  const sort = GALLERY_SORTS.includes(o.sort) ? o.sort : 'taken', dir = o.dir === 'asc' ? 1 : -1;
  const db = catalog(root).db, safe = (q) => { try { return db.prepare(q).all(); } catch { return []; } };
  const ratings = new Map(safe('SELECT sha1, stars, label FROM ratings').map(x => [x.sha1, x]));
  const tech = new Map(safe('SELECT sha1, tech FROM quality').map(x => [x.sha1, x.tech]));
  const copies = new Map(safe('SELECT sha1, COUNT(*) AS n FROM files WHERE sha1 IS NOT NULL GROUP BY sha1 HAVING n > 1').map(x => [x.sha1, x.n]));
  const near = new Map(safe('SELECT rel, grp FROM near').map(x => [x.rel, x.grp]));
  const mine = myTagMap(root);
  let rows = search(root, f).map(r => ({ rel: r.rel, sha1: r.sha1, name: r.name, folder: r.folder || '', w: r.width || 0, h: r.height || 0, taken: r.taken || r.mtime || '', bytes: r.bytes || 0,
    kind: r.kind || '', genre: r.genre || '', score: r.score || 0, sharp: tech.get(r.sha1) || 0, stars: ratings.get(r.sha1)?.stars || 0, label: ratings.get(r.sha1)?.label || '',
    copies: copies.get(r.sha1) || 1, near: near.has(r.rel) ? 1 : 0, raw: r.raw ? 1 : 0, tags: mine.get(r.sha1) || [], alt: r.tag?.altText || '' }));
  if (f.copies) rows = rows.filter(r => r.copies > 1 || r.near);
  const value = { taken: r => r.taken, name: r => r.name.toLowerCase(), folder: r => r.folder.toLowerCase(), size: r => r.bytes, stars: r => r.stars, score: r => r.score, sharp: r => r.sharp, pixels: r => r.w * r.h }[sort];
  // Ties keep a steady order (by date, then path), so the grid does not shuffle when you rate a photo.
  rows.sort((a, b) => { const x = value(a), y = value(b); return (x < y ? -dir : x > y ? dir : 0) || (a.taken < b.taken ? 1 : a.taken > b.taken ? -1 : 0) || a.rel.localeCompare(b.rel); });
  return { count: rows.length, sort, dir: dir === 1 ? 'asc' : 'desc', rows };
}
// 5.0 (PLAN-6 phase 0 habit): the gallery's channels live with the module. main.cjs passes its wrapped ipcMain.
function registerIpc(ipcMain, d = {}) {
  const photos = module.exports;
  ipcMain.handle('photos:gallery', (_e, id, o) => photos.gallery(d.libRoot(id), o && typeof o === 'object' ? o : {}));
  ipcMain.handle('photos:my-tags', (_e, id) => photos.myTags(d.libRoot(id)));
  ipcMain.handle('photos:tag-set', (_e, id, sha1s, tag, on) => photos.setTag(d.libRoot(id), Array.isArray(sha1s) ? sha1s : [], tag, on !== false));
}
// Kept until something changes (a scan, a tag, a decision, a near search), so the panels that ask every few seconds
// cost nothing on a very large library.
const statsCache = new Map();
function stats(root) {
  const c0 = catalog(root);
  const key = [getMeta(c0, 'files'), getMeta(c0, 'near'), c0.db.prepare('SELECT COUNT(*) AS n, MAX(at) AS a FROM tags').get().n, c0.db.prepare('SELECT MAX(at) AS a FROM tags').get().a, c0.db.prepare("SELECT COUNT(*) || '/' || COALESCE(MAX(at), '') AS a FROM decisions").get().a].join('|');
  const hit = statsCache.get(c0.root);
  if (hit && hit.key === key) return hit.value;
  const value = statsNow(root);
  statsCache.set(c0.root, { key, value });
  return value;
}
function statsNow(root) {
  const c = catalog(root), db = c.db;
  const one = (sql) => Object.values(db.prepare(sql).get() || {})[0] || 0;
  const tally = (sql) => db.prepare(sql).all().map(r => [r.k, r.n]);
  const files = one('SELECT COUNT(*) FROM files'), bytes = one('SELECT SUM(bytes) FROM files');
  const unique = one('SELECT COUNT(DISTINCT sha1) FROM files WHERE sha1 IS NOT NULL');
  const readable = one('SELECT COUNT(DISTINCT sha1) FROM files WHERE readable = 1');
  const tagged = one('SELECT COUNT(DISTINCT f.sha1) FROM files f JOIN tags t ON t.sha1 = f.sha1 WHERE t.data IS NOT NULL');
  const failed = one("SELECT COUNT(DISTINCT f.sha1) FROM files f JOIN tags t ON t.sha1 = f.sha1 WHERE t.error <> ''");
  const raws = one('SELECT COUNT(*) FROM files WHERE raw = 1');
  // Near copies waiting for you, and those tagging leaves out (from the saved groups; none while they are being found).
  let waiting = 0, held = 0;
  if (nearFresh(c)) {
    waiting = one("SELECT COUNT(*) FROM near n LEFT JOIN decisions d ON d.rel = n.rel WHERE n.keep = 0 AND (d.decision IS NULL OR d.decision = '')");
    held = one("SELECT COUNT(DISTINCT f.sha1) FROM near n JOIN files f ON f.rel = n.rel LEFT JOIN decisions d ON d.rel = n.rel LEFT JOIN tags t ON t.sha1 = f.sha1 WHERE n.keep = 0 AND (d.decision IS NULL OR d.decision IN ('', 'skip')) AND t.data IS NULL");
  }
  const exact = db.prepare('SELECT COUNT(*) AS n, SUM(extra) AS b FROM (SELECT (COUNT(*) - 1) * MAX(bytes) AS extra FROM files WHERE sha1 IS NOT NULL GROUP BY sha1, bytes HAVING COUNT(*) > 1)').get();
  const exactFiles = one('SELECT SUM(c) FROM (SELECT COUNT(*) - 1 AS c FROM files WHERE sha1 IS NOT NULL GROUP BY sha1, bytes HAVING COUNT(*) > 1)');
  return { files, unique, readable, tagged, untagged: Math.max(0, readable - tagged - held), heldBack: held, waiting, failed, bytes, raws,
    exactGroups: exact?.n || 0, exactExtras: exactFiles, exactBytes: exact?.b || 0, nearPending: !nearFresh(c),
    kinds: tally("SELECT t.kind AS k, COUNT(DISTINCT f.sha1) AS n FROM files f JOIN tags t ON t.sha1 = f.sha1 WHERE t.kind IS NOT NULL GROUP BY t.kind ORDER BY n DESC LIMIT 12"),
    genres: tally("SELECT t.genre AS k, COUNT(DISTINCT f.sha1) AS n FROM files f JOIN tags t ON t.sha1 = f.sha1 WHERE t.genre IS NOT NULL GROUP BY t.genre ORDER BY n DESC LIMIT 12"),
    years: tally("SELECT substr(taken, 1, 4) AS k, COUNT(*) AS n FROM files WHERE taken <> '' GROUP BY k ORDER BY n DESC LIMIT 12"),
    cameras: tally("SELECT camera AS k, COUNT(*) AS n FROM files WHERE camera <> '' GROUP BY camera ORDER BY n DESC LIMIT 12") };
}
const SORT_KEYS = ['date', 'theme', 'kind', 'genre', 'year', 'month', 'camera', 'orientation', 'score', 'quality', 'mood', 'keyword', 'ext', 'folder'];
function bucketsFor(r, key) {
  const t = r.tag, none = t ? '_unknown' : '_untagged';
  switch (key) {
    case 'kind': return [r.kind || none];
    case 'genre': return [r.genre || none];
    case 'date': return [r.taken ? path.join(r.taken.slice(0, 4), r.taken.slice(0, 10)) : '_undated'];   // 2024/2024-05-12
    case 'theme': return [r.genre || (r.tag ? r.kind || '_unknown' : '_untagged')];
    case 'year': return [r.taken ? r.taken.slice(0, 4) : '_undated'];
    case 'month': return [r.taken ? r.taken.slice(0, 7) : '_undated'];
    case 'camera': return [r.camera ? r.camera.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '_unknown-camera'];
    case 'orientation': return [r.orientation || '_unknown'];
    case 'score': return [r.score ? `score-${r.score}` : none];
    case 'quality': return [r.quality ? `quality-${r.quality}` : none];
    case 'mood': return t?.mood?.length ? t.mood : [none];
    case 'keyword': return t?.keywords?.length ? t.keywords : [none];
    case 'ext': return [r.ext.slice(1) || '_noext'];
    case 'folder': return [r.folder ? r.folder.split(/[\\/]/)[0] : '_root'];
    default: throw new Error(`Unknown sort key "${key}". Use: ${SORT_KEYS.join(', ')}.`);
  }
}
// Where every file would go. A move has one file to give, so it goes to the first folder; a copy can fill them all.
function planSort(root, { by = ['kind'], outDir, mode = 'copy', filters = {} } = {}) {
  if (!outDir) throw new Error('Choose where the sorted folders go.');
  const keys = (Array.isArray(by) ? by : String(by).split('/')).map(k => k.trim()).filter(Boolean);
  const rows = search(root, filters);
  const plan = [], counts = new Map(), used = new Set();
  for (const r of rows) {
    let combos = [''];
    for (const key of keys) combos = combos.flatMap(prefix => bucketsFor(r, key).map(b => path.join(prefix, b)));
    if (mode === 'move') combos = combos.slice(0, 1);
    for (const bucket of combos) {
      let target = path.join(outDir, bucket, r.name);
      if (used.has(target.toLowerCase())) target = path.join(outDir, bucket, `${r.stem}_${(r.sha1 || '').slice(0, 6)}${r.ext}`);
      used.add(target.toLowerCase());
      plan.push({ from: r.rel, to: target, bucket });
      counts.set(bucket, (counts.get(bucket) || 0) + 1);
    }
  }
  // A target inside the library would be scanned again as new photos, unless its name is one scans skip.
  const rel = path.relative(catalog(root).root, path.resolve(outDir));
  const inside = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  const warning = inside && !IGNORED.test(rel) ? `This folder is inside the photo library, so the next scan would count the sorted copies as new photos. Use a folder outside it, or name it "_sorted" (scans skip it).` : '';
  return { keys, mode, outDir, files: rows.length, items: plan.length, folders: [...counts.entries()].sort((a, b) => b[1] - a[1]), plan, warning };
}
// 3.3: the new folder layout as a tree, for the preview: each folder with how many files land in it (itself and below)
// and a few example files (where each comes from). Biggest folders first; at most maxFolders per level.
function planTree(plan, { samples = 3, maxFolders = 40 } = {}) {
  const root = { name: '', count: 0, files: 0, children: new Map(), samples: [] };
  for (const p of plan.plan || []) {
    const parts = String(p.bucket || '').split(/[\\/]+/).filter(Boolean);
    let node = root; node.count++;
    for (const part of parts) {
      if (!node.children.has(part)) node.children.set(part, { name: part, count: 0, files: 0, children: new Map(), samples: [] });
      node = node.children.get(part); node.count++;
    }
    node.files++;
    if (node.samples.length < samples) node.samples.push({ from: p.from, name: path.basename(p.to) });
  }
  const out = (n) => {
    const kids = [...n.children.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { name: n.name, count: n.count, files: n.files, samples: n.samples, more: Math.max(0, kids.length - maxFolders), children: kids.slice(0, maxFolders).map(out) };
  };
  return out(root);
}
// To another drive: the copy never lands on a file that is there, and the original goes only when the copy is whole.
async function copyThenRemove(from, to) {
  await fs.copyFile(from, to, fsSync.constants.COPYFILE_EXCL);
  const [a, b] = await Promise.all([sha1File(from), sha1File(to)]);
  if (a !== b) { await fs.unlink(to).catch(() => {}); throw new Error('the copy did not match the original, so the original was kept'); }
  await fs.unlink(from);
}
// 5.0: the .xmp beside a photo (your Lightroom or darktable work) goes along. Before, a sort left them all behind, and
// the photos came up without their edits. IMG_1.xmp belongs to the RAW when a RAW and a JPG share the name.
const stemKey = (rel) => rel.slice(0, rel.length - path.extname(rel).length).toLowerCase();
function sidecarOwners(plan) {
  const owners = new Map();
  for (const p of plan) { const k = stemKey(p.from), now = owners.get(k); if (!now || (RAW.has(path.extname(p.from).toLowerCase()) && !RAW.has(path.extname(now).toLowerCase()))) owners.set(k, p.from); }
  return new Set(owners.values());
}
async function moveSidecar(from, to, ownsStem, before = () => {}) {
  const pairs = [[`${from}.xmp`, `${to}.xmp`]];
  if (ownsStem) pairs.push([`${from.slice(0, from.length - path.extname(from).length)}.xmp`, `${to.slice(0, to.length - path.extname(to).length)}.xmp`]);
  for (const [a, b] of pairs) {
    if (!fsSync.existsSync(a) || fsSync.existsSync(b)) continue;
    before(a, b);
    try { await fs.rename(a, b); } catch (e) { if (e.code !== 'EXDEV') throw e; await copyThenRemove(a, b); }
  }
}
// Carries out a plan (after the user approved it). Never overwrites; never deletes.
async function applyPlan(root, plan, { onProgress, signal } = {}) {
  const c = catalog(root), sidecars = sidecarOwners(plan.plan);
  let done = 0, skipped = 0;
  const log = ['from,to,result'];
  for (const p of plan.plan) {
    if (signal?.aborted) break;
    const from = path.join(c.root, p.from);
    try {
      await fs.mkdir(path.dirname(p.to), { recursive: true });
      if (fsSync.existsSync(p.to)) { skipped++; log.push(`"${p.from}","${p.to}",exists`); continue; }
      if (plan.mode === 'move') { try { await fs.rename(from, p.to); } catch (e) { if (e.code !== 'EXDEV') throw e; await copyThenRemove(from, p.to); } await moveSidecar(from, p.to, sidecars.has(p.from)).catch(e => log.push(`"${p.from}.xmp","","${e.message.replace(/"/g, "'")}"`)); }
      else await fs.copyFile(from, p.to, fsSync.constants.COPYFILE_EXCL);
      done++; log.push(`"${p.from}","${p.to}",${plan.mode}`);
    } catch (e) { skipped++; log.push(`"${p.from}","${p.to}","${e.message.replace(/"/g, "'")}"`); }
    if ((done + skipped) % 20 === 0) onProgress?.({ step: 'sort', done: done + skipped, total: plan.plan.length });
  }
  await fs.writeFile(path.join(c.root, '.photos', 'sort-plan.csv'), log.join('\n')).catch(() => {});
  return { done, skipped, mode: plan.mode };
}
// Moves the extra copies of each duplicate group into <folder>/_duplicates (scans skip it). Never deletes.
async function moveDuplicates(root, groups) {
  const c = catalog(root);
  let moved = 0;
  for (const g of groups) for (const x of g.extras) {
    const target = path.join(c.root, '_duplicates', x.rel);
    if (!g.keep || !fsSync.existsSync(path.join(c.root, g.keep.rel))) continue;   // 5.0: the one to keep is gone: this may be the last copy
    try { await fs.mkdir(path.dirname(target), { recursive: true }); if (!fsSync.existsSync(target)) { await fs.rename(path.join(c.root, x.rel), target); moved++; } } catch {}
  }
  return { moved };
}
// A small preview for the window (cached in .photos/_thumbs).
async function thumbnail(root, rel, size = 220) {
  size = Math.min(2048, Math.max(32, Math.round(Number(size)) || 220));
  const c = catalog(root);
  const row = c.db.prepare('SELECT sha1, readable FROM files WHERE rel = ?').get(rel);
  if (!row?.readable) return '';
  const file = path.join(c.root, '.photos', '_thumbs', `${row.sha1}_${size}_v2.jpg`);
  if (!fsSync.existsSync(file)) {
    const full = path.join(c.root, rel);
    const image = await pictureOf(full, 'large');
    if (image.isEmpty()) return '';
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, image.resize({ width: size, quality: 'good' }).toJPEG(75));
  }
  return `data:image/jpeg;base64,${(await fs.readFile(file)).toString('base64')}`;
}
// Vision models good at tagging, best first (from the photos tool): anything under about 3B cannot hold the schema,
// and moondream is a captioning model, so it is never chosen.
const TAGGERS = [/qwen2\.5vl:7b/, /qwen3-vl:8b/, /qwen2\.5vl:3b/, /qwen3-vl:4b/, /gemma3:12b/, /gemma3:4b/, /granite3\.2-vision/, /llava:7b/, /minicpm-v/, /llama3\.2-vision/];
// Vision models that answer straight away come first; ones that think first (qwen3-vl) are much slower at this and
// can run out of room before the answer, so they are only used when nothing else is installed.
const thinks = (m) => (m.capabilities || []).includes('thinking');
function pickTagger(models) {
  const vision = models.filter(m => (m.capabilities || []).includes('vision') && !/moondream/i.test(m.name));
  for (const group of [vision.filter(m => !thinks(m)), vision.filter(thinks)]) {
    for (const re of TAGGERS) { const hit = group.find(m => re.test(m.name)); if (hit) return hit.name; }
    const big = [...group].sort((a, b) => (b.paramsB || 0) - (a.paramsB || 0))[0];
    if (big) return big.name;
  }
  return '';
}


// ---------- 3.11.2: clean up and sort a whole folder ----------
// One run, in this order: scan (only new or changed files are read), remove the extra exact copies (moved aside to
// _duplicates, or deleted for good when you chose that), find the near copies (reported, never removed), sort every
// photo in place into the folders you chose (for example Camera / Year / Day / Theme), then remove folders that are
// left empty. A RAW file and the JPEG of the same shot stay together. Every step is written to a log in .photos, so
// the sort (and moving aside) can be undone; deleting for good cannot.
const DEFAULT_LAYOUT = ['camera', 'date', 'theme'];
const quickSame = async (a, b, size) => {
  // The same size, and the same first and last 64 KB: with the same SHA-1 in the catalogue, this is the same file.
  const read = async (f, at) => { const fh = await fs.open(f, 'r'); try { const buf = Buffer.alloc(Math.min(65536, size)); await fh.read(buf, 0, buf.length, at); return buf; } finally { await fh.close(); } };
  const [a1, b1] = await Promise.all([read(a, 0), read(b, 0)]); if (!a1.equals(b1)) return false;
  if (size <= 65536) return true;
  const [a2, b2] = await Promise.all([read(a, size - 65536), read(b, size - 65536)]); return a2.equals(b2);
};
function moveInCatalog(c, fromRel, toRel) {
  const name = path.basename(toRel), folder = path.dirname(toRel) === '.' ? '' : path.dirname(toRel);
  c.db.prepare('UPDATE files SET rel = ?, name = ?, stem = ?, folder = ? WHERE rel = ?').run(toRel, name, path.basename(name, path.extname(name)), folder, fromRel);
  c.db.prepare('UPDATE near SET rel = ? WHERE rel = ?').run(toRel, fromRel);
  c.db.prepare('UPDATE decisions SET rel = ? WHERE rel = ?').run(toRel, fromRel);
}
// Where every photo goes when the folder is sorted in place (extra exact copies are left out: they are removed first).
function planInPlace(root, { by = DEFAULT_LAYOUT } = {}) {
  const c = catalog(root);
  const keys = (Array.isArray(by) ? by : String(by).split('/')).map(k => k.trim()).filter(Boolean);
  for (const k of keys) if (!SORT_KEYS.includes(k)) throw new Error('Unknown sort key "' + k + '". Use: ' + SORT_KEYS.join(', ') + '.');
  const extras = new Set(duplicates(root).exact.flatMap(g => g.extras.map(x => x.rel)));
  const rows = joined(root).filter(r => !extras.has(r.rel) && !r.error?.startsWith?.('ENOENT'));
  // A shot: the same folder and name (IMG_1234.CR2 with IMG_1234.JPG) moves as one, filed by its tagged member.
  const shots = new Map();
  for (const r of rows) { const k = near.shotKey(r); if (!shots.has(k)) shots.set(k, []); shots.get(k).push(r); }
  const plan = [], used = new Set(rows.map(r => r.rel.toLowerCase()));
  let inPlace = 0;
  for (const members of shots.values()) {
    // Each part of the layout comes from the member that has it: the theme from the tagged one, the camera and date
    // from the one that carries them (usually the RAW file).
    const tagged = members.find(m => m.tag) || members[0];
    const FROM_TAG = new Set(['theme', 'genre', 'kind', 'mood', 'keyword', 'score', 'quality']);
    const has = { camera: (m) => !!m.camera, date: (m) => !!m.taken, year: (m) => !!m.taken, month: (m) => !!m.taken, orientation: (m) => !!m.orientation };
    const bucket = keys.reduce((acc, key) => { const src = FROM_TAG.has(key) ? tagged : (has[key] ? members.find(has[key]) || members[0] : members[0]); return path.join(acc, bucketsFor(src, key)[0]); }, '');
    for (const r of members) {
      let to = path.join(bucket, r.name);
      if (to.toLowerCase() === r.rel.toLowerCase()) { inPlace++; continue; }
      if (used.has(to.toLowerCase())) to = path.join(bucket, r.stem + '_' + (r.sha1 || '').slice(0, 6) + r.ext);
      used.add(to.toLowerCase());
      plan.push({ from: r.rel, to, bucket, bytes: r.bytes || 0 });
    }
  }
  return { keys, files: rows.length, moves: plan.length, inPlace, plan };
}
// What a clean-up would do, without doing anything.
function cleanupPreview(root, { by = DEFAULT_LAYOUT } = {}) {
  const st = stats(root), d = duplicates(root), plan = planInPlace(root, { by });
  // A RAW file with other files of the same shot (its JPEG, or an edit such as -Edit.tif): they stay together.
  const shots = new Map();
  for (const r of catalog(root).db.prepare('SELECT folder, stem, rel, raw FROM files').all()) { const k = near.shotKey(r); const s = shots.get(k) || { n: 0, raw: 0 }; s.n++; s.raw += r.raw ? 1 : 0; shots.set(k, s); }
  const pairs = [...shots.values()].filter(s => s.n > 1 && s.raw > 0).length;
  const after = st.bytes - d.exactBytes;
  return { files: st.files, bytes: st.bytes, raws: st.raws, pairs, tagged: st.tagged, untagged: st.untagged,
    exactGroups: d.exact.length, exactExtras: d.exact.reduce((n, g) => n + g.extras.length, 0), exactBytes: d.exactBytes,
    nearGroups: d.near.length, nearPending: d.nearPending, after, layout: plan.keys, moves: plan.moves, inPlace: plan.inPlace,
    tree: planTree({ plan: plan.plan.map(x => ({ ...x, to: x.to })) }, { samples: 2, maxFolders: 25 }) };
}
// Removes the extra exact copies. mode "aside": into _duplicates (scans skip it; nothing is lost); "delete": gone for
// good. Each copy is checked against its kept file on disk first: same size, same first and last 64 KB.
async function removeExactCopies(root, { mode = 'aside', onProgress, signal, log } = {}) {
  const c = catalog(root), d = duplicates(root);
  const work = d.exact.flatMap(g => g.extras.map(x => ({ x, keep: g.keep })));
  let done = 0, removed = 0, freed = 0, skipped = 0;
  for (const { x, keep } of work) {
    if (signal?.aborted) break;
    const from = path.join(c.root, x.rel), kept = path.join(c.root, keep.rel);
    try {
      const [sx, sk] = await Promise.all([fs.stat(from), fs.stat(kept)]);
      if (sx.size !== x.bytes || sk.size !== x.bytes || !(await quickSame(from, kept, sx.size))) { skipped++; log?.('skipped', x.rel, 'changed since the scan'); continue; }
      if (mode === 'delete') { await fs.unlink(from); log?.('deleted', x.rel, keep.rel); }
      else { let to = path.join('_duplicates', x.rel); const p = path.parse(to); for (let n = 2; fsSync.existsSync(path.join(c.root, to)); n++) to = path.join(p.dir, `${p.name} (${n})${p.ext}`);   // 5.0: never over a file set aside earlier
        await fs.mkdir(path.join(c.root, path.dirname(to)), { recursive: true }); log?.('aside', x.rel, to); await fs.rename(from, path.join(c.root, to)); }
      c.db.prepare('DELETE FROM files WHERE rel = ?').run(x.rel);
      c.db.prepare('DELETE FROM near WHERE rel = ?').run(x.rel);
      removed++; freed += sx.size;
    } catch (e) { skipped++; log?.('skipped', x.rel, e.message); }
    if (++done % 50 === 0 || done === work.length) onProgress?.({ step: 'duplicates', done, total: work.length });
  }
  if (removed) bumpVersion(c);
  return { removed, freed, skipped, mode };
}
// Runs the preview or the plan in a worker thread (photo-plan-worker.cjs): on a very large library they take seconds.
function inWorker(kind, root, opts) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'photo-plan-worker.cjs'), { workerData: { kind, root: path.resolve(root), opts } });
    w.once('message', (m) => m.error ? reject(new Error(m.error)) : resolve(m.ok));
    w.once('error', reject);
    w.once('exit', (code) => reject(new Error(`The plan could not be made (stopped with code ${code}).`)));   // after an answer this changes nothing
  });
}
const cleanupPreviewAsync = (root, opts) => inWorker('preview', root, opts);
async function sortInPlace(root, { by = DEFAULT_LAYOUT, onProgress, signal, log } = {}) {
  const c = catalog(root), plan = await inWorker('plan', root, { by }), sidecars = sidecarOwners(plan.plan);
  let moved = 0, skipped = 0, done = 0;
  for (const m of plan.plan) {
    if (signal?.aborted) break;
    const from = path.join(c.root, m.from), to = path.join(c.root, m.to);
    try {
      if (fsSync.existsSync(to)) { skipped++; log?.('skipped', m.from, 'a file is already at ' + m.to); continue; }
      await fs.mkdir(path.dirname(to), { recursive: true });
      log?.('moved', m.from, m.to);   // 5.0: written before the move, so a move is never without its line
      try { await fs.rename(from, to); } catch (e) { if (e.code !== 'EXDEV') throw e; await copyThenRemove(from, to); }
      moveInCatalog(c, m.from, m.to);
      moved++;
      await moveSidecar(from, to, sidecars.has(m.from), (a, b) => log?.('sidecar', path.relative(c.root, a), path.relative(c.root, b)));
    } catch (e) { skipped++; log?.('skipped', m.from, e.message); }
    if (++done % 50 === 0 || done === plan.plan.length) onProgress?.({ step: 'sort', done, total: plan.plan.length });
  }
  return { moved, skipped, inPlace: plan.inPlace };
}
// Folders left empty by the sort (never the folder itself, never .photos or _duplicates).
async function removeEmptyFolders(root, log) {
  let removed = 0;
  async function walk(dir, top) {
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return false; }
    let empty = true;
    for (const e of entries) {
      if (e.isDirectory()) { const rel = path.relative(root, path.join(dir, e.name)); if (IGNORED.test(rel) || !(await walk(path.join(dir, e.name), false))) empty = false; }
      else empty = false;
    }
    if (empty && !top) { try { await fs.rmdir(dir); removed++; log?.('emptied', path.relative(root, dir), ''); return true; } catch { return false; } }
    return empty;
  }
  await walk(path.resolve(root), true);
  return removed;
}
async function cleanup(root, { by = DEFAULT_LAYOUT, duplicatesMode = 'aside', sort = true, onProgress, signal } = {}) {
  const c = catalog(root);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const logFile = path.join(c.root, '.photos', 'cleanup-' + stamp + '.csv');
  const q = (v) => '"' + String(v).replace(/"/g, "'") + '"';
  // 5.0: each line is written at once. Before, the log came at the end of a step, so when the app was closed or the
  // power went during a sort there was nothing to undo it with.
  // A log that cannot be written (disk full, read-only) stops the clean-up: nothing moves that cannot be put back.
  const write = (line) => { try { fsSync.appendFileSync(logFile, `${line}\n`); } catch (e) { bumpVersion(c); throw new Error(`The clean-up stopped, because its undo log could not be written (${e.message}). What was moved before this can still be put back with Undo.`); } };
  const log = (action, from, to) => write([action, q(from), q(to)].join(','));
  write('action,from,to');
  const result = { log: logFile };
  onProgress?.({ step: 'scan', done: 0, total: 0 });
  result.scan = await scan(root, { onProgress, signal, compare: false });
  if (signal?.aborted) return { ...result, stopped: true };
  if (duplicatesMode !== 'keep') result.duplicates = await removeExactCopies(root, { mode: duplicatesMode === 'delete' ? 'delete' : 'aside', onProgress, signal, log });
  if (signal?.aborted) return { ...result, stopped: true };
  if (sort) { result.sort = await sortInPlace(root, { by, onProgress, signal, log }); if (!signal?.aborted) result.emptied = await removeEmptyFolders(c.root, log); }
  if (signal?.aborted) return { ...result, stopped: true };
  result.near = await compareNear(root, { onProgress, signal }).catch(e => ({ error: e.message }));
  return result;
}
// Undo the last clean-up's moves (and moving aside): every file goes back where it was, if that place is free.
async function undoCleanup(root, { onProgress, signal } = {}) {
  const c = catalog(root);
  // 5.0: the newest one that moved something and was not undone yet. Before, an undone one was taken again, and a run
  // that found nothing to do hid the one before it.
  const logs = (await fs.readdir(path.join(c.root, '.photos')).catch(() => [])).filter(n => /^cleanup-.*\.csv$/.test(n) && !/\.undone\.csv$/.test(n)).sort().reverse();
  let file = '', text = '';
  for (const n of logs) { text = await fs.readFile(path.join(c.root, '.photos', n), 'utf8'); if (/^(moved|aside|deleted),/m.test(text)) { file = path.join(c.root, '.photos', n); break; } }
  if (!file) throw new Error('There is no clean-up to undo in this folder.');
  const rows = text.split(/\r?\n/).slice(1).map(l => /^(\w+),"([^"]*)","([^"]*)"$/.exec(l)).filter(Boolean).map(m => ({ action: m[1], from: m[2], to: m[3] }));
  let back = 0, kept = 0, done = 0, deleted = 0;
  for (const r of rows.reverse()) {
    if (signal?.aborted) break;
    if (r.action === 'deleted') { deleted++; continue; }
    if (r.action !== 'moved' && r.action !== 'aside' && r.action !== 'sidecar') continue;
    const now = path.join(c.root, r.to), was = path.join(c.root, r.from);
    try {
      if (!fsSync.existsSync(now) && fsSync.existsSync(was)) continue;   // already back, from an undo you stopped
      if (!fsSync.existsSync(now) || fsSync.existsSync(was)) { kept++; continue; }
      await fs.mkdir(path.dirname(was), { recursive: true });
      await fs.rename(now, was);
      if (r.action === 'moved') moveInCatalog(c, r.to, r.from);
      if (r.action !== 'sidecar') back++;
    } catch { kept++; }
    if (++done % 50 === 0) onProgress?.({ step: 'undo', done, total: rows.length });
  }
  await removeEmptyFolders(c.root);
  bumpVersion(c);
  if (!signal?.aborted) await fs.rename(file, file.replace(/\.csv$/, '.undone.csv')).catch(() => {});   // 5.0: stopped half-way, it can be carried on
  return { back, kept, deletedForGood: deleted };
}

module.exports = { gallery, GALLERY_SORTS, setTag, myTags, myTagMap, registerIpc, people, pictureOf, moveInCatalog, setMeta, getMeta, bumpVersion, VOCAB, cleanupPreviewAsync, compareNear, planInPlace, cleanupPreview, removeExactCopies, sortInPlace, removeEmptyFolders, cleanup, undoCleanup, DEFAULT_LAYOUT, init, catalog, close, closeAll, scan, duplicates, decide, decisions, heldBack, tag, search, stats, planSort, planTree, applyPlan, moveDuplicates, thumbnail, pickTagger, normalise, metadataHint, compareKeeper, nearGroups: near.nearGroups, hamming, dhash, PROVIDERS, VOCAB, SORT_KEYS };
