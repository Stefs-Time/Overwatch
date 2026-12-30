// Faces that learn (3.16). Two small OpenCV models (YuNet finds faces, SFace gives each face a 128-number
// fingerprint) are downloaded once, only when you press Download, and checked against known checksums. The models run
// in the window's face worker; this file keeps the results in each library's catalogue, groups similar faces, and
// learns: once you name a group, new faces like it are named for you (marked "suggested" until you confirm).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const safe = require('./safe-file.cjs');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

let deps = {};   // { photos, dataDir, fetch }
function init(options) { deps = options; }
const MODELS = [
  { name: 'face_detection_yunet_2023mar.onnx', label: 'Face finder (YuNet)', size: 232589, sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4', url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx' },
  { name: 'face_recognition_sface_2021dec.onnx', label: 'Face recogniser (SFace)', size: 38696353, sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79', url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx' }
];
const SAME = 0.42;     // two faces this alike (cosine) are put in one group
const LEARNED = 0.47;  // a new face this alike to a named person is suggested as that person
const dir = () => path.join(deps.dataDir, 'face-models');

// ---------- the models ----------
function status() {
  const files = MODELS.map(m => { let size = 0; try { size = fs.statSync(path.join(dir(), m.name)).size; } catch {} return { name: m.name, label: m.label, size, ok: size === m.size }; });
  return { ready: files.every(f => f.ok), files, bytes: files.reduce((a, f) => a + f.size, 0), download: MODELS.reduce((a, m) => a + m.size, 0), modelRoot: pathToFileURL(dir() + path.sep).href };
}
const sha256 = (file) => new Promise((resolve, reject) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject); });
async function verify() {
  const out = [];
  for (const m of MODELS) { const f = path.join(dir(), m.name); out.push({ name: m.name, ok: fs.existsSync(f) && await sha256(f) === m.sha256 }); }
  return out;
}
async function download(onProgress) {
  await fsp.mkdir(dir(), { recursive: true });
  const total = MODELS.reduce((a, m) => a + m.size, 0); let done = 0;
  for (const m of MODELS) {
    const target = path.join(dir(), m.name);
    if (fs.existsSync(target) && fs.statSync(target).size === m.size && await sha256(target) === m.sha256) { done += m.size; continue; }
    const res = await deps.fetch(m.url);
    if (!res.ok) throw new Error(`Could not download ${m.label} (${res.status}).`);
    const part = `${target}.part`;
    try { await safe.pour(res, part, (value) => { done += value.length; onProgress?.({ done, total, file: m.label }); }); }
    catch (e) { await fsp.rm(part, { force: true }).catch(() => {}); throw e; }
    if (await sha256(part) !== m.sha256) { await fsp.rm(part, { force: true }); throw new Error(`${m.label} did not match its checksum, so it was not kept.`); }
    await fsp.rename(part, target);
  }
  return status();
}
async function remove() { await fsp.rm(dir(), { recursive: true, force: true }); return status(); }

// ---------- the catalogue ----------
const ready = new WeakSet();
function db(root) {
  const c = deps.photos.catalog(root);
  if (!ready.has(c)) {
    c.db.exec(`CREATE TABLE IF NOT EXISTS faces (id INTEGER PRIMARY KEY, sha1 TEXT, rel TEXT, x REAL, y REAL, w REAL, h REAL, score REAL, emb BLOB, person TEXT, source TEXT, grp INTEGER);
      CREATE INDEX IF NOT EXISTS faces_sha1 ON faces (sha1);
      CREATE TABLE IF NOT EXISTS faces_done (sha1 TEXT PRIMARY KEY, found INTEGER, at TEXT);
      CREATE TABLE IF NOT EXISTS faces_not (face INTEGER, person TEXT, PRIMARY KEY (face, person));
      CREATE TABLE IF NOT EXISTS people (sha1 TEXT, person TEXT, source TEXT, at TEXT, PRIMARY KEY (sha1, person));`);
    // 4.1 beta 4: "people" was only made by Shoots (photo-pro.cjs, same columns). Opening People on a library whose
    // Shoots tab had never been opened failed with "no such table: people".
    ready.add(c);
  }
  return c;
}
function tx(c, fn) { c.db.exec('BEGIN'); try { const r = fn(); c.db.exec('COMMIT'); return r; } catch (e) { try { c.db.exec('ROLLBACK'); } catch {} throw e; } }
const vec = (blob) => new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
const cos = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; };
const unit = (v) => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map(x => x / n); };

// Photos still to look at (one per picture: a RAW and its JPG share a fingerprint only if identical, so by sha1).
function todo(root) {
  return db(root).db.prepare('SELECT f.rel, f.sha1 FROM files f LEFT JOIN faces_done d ON d.sha1 = f.sha1 WHERE f.readable = 1 AND f.sha1 IS NOT NULL AND d.sha1 IS NULL GROUP BY f.sha1 ORDER BY f.rel').all();
}
// The picture as a JPEG (at most 1280 px) for the face worker.
// 5.0: only photos in the catalogue; a path from the page never reads another picture on this computer.
const known = (c, rel) => { if (!c.db.prepare('SELECT 1 FROM files WHERE rel = ?').get(String(rel || ''))) throw new Error('That photo is not in this folder any more. Scan the folder again.'); return String(rel); };
async function image(root, rel) {
  const c = db(root);
  const im = await deps.photos.pictureOf(path.join(c.root, known(c, rel)), 'large');
  if (im.isEmpty()) return null;
  const { width, height } = im.getSize(), k = Math.min(1, 1280 / Math.max(width, height));
  return (k < 1 ? im.resize({ width: Math.round(width * k), quality: 'good' }) : im).toJPEG(90);
}
// Faces found in one picture (boxes in 0-1 of the picture) → stored, then named if they match someone you named.
function save(root, sha1, rel, found, width, height) {
  const c = db(root);
  const people = namedCentres(c);
  const put = c.db.prepare('INSERT INTO faces (sha1, rel, x, y, w, h, score, emb, person, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  tx(c, () => {
    c.db.prepare('DELETE FROM faces WHERE sha1 = ?').run(sha1);
    for (const f of found || []) {
      const e = Float32Array.from(f.embedding);
      const best = bestMatch(people, e);
      put.run(sha1, rel, f.x / width, f.y / height, f.w / width, f.h / height, f.score, Buffer.from(e.buffer), best ? best.name : null, best ? 'suggested' : null);
    }
    c.db.prepare('INSERT INTO faces_done (sha1, found, at) VALUES (?, ?, ?) ON CONFLICT(sha1) DO UPDATE SET found = excluded.found, at = excluded.at').run(sha1, (found || []).length, new Date().toISOString());
  });
  return { faces: (found || []).length };
}
function namedCentres(c) {
  const map = new Map();
  for (const r of c.db.prepare("SELECT person, emb FROM faces WHERE person IS NOT NULL AND source = 'you'").all()) {
    const e = vec(r.emb), m = map.get(r.person) || { name: r.person, sum: new Float32Array(e.length), n: 0 };
    for (let i = 0; i < e.length; i++) m.sum[i] += e[i]; m.n++; map.set(r.person, m);
  }
  return [...map.values()].map(m => ({ name: m.name, centre: unit(m.sum), n: m.n }));
}
function bestMatch(people, e, not = new Set()) {
  let best = null;
  for (const p of people) { if (not.has(p.name)) continue; const s = cos(p.centre, e); if (s >= LEARNED && (!best || s > best.s)) best = { name: p.name, s }; }
  return best;
}

// Groups of similar faces. Named people first (everything you confirmed or that was suggested), then the rest grouped.
function groups(root, { minFaces = 1 } = {}) {
  const c = db(root);
  const rows = c.db.prepare('SELECT id, sha1, rel, x, y, w, h, score, emb, person, source FROM faces ORDER BY score DESC').all();
  const folderPeople = new Map(); for (const r of c.db.prepare("SELECT sha1, person FROM people WHERE source = 'folder'").all()) { const l = folderPeople.get(r.sha1) || []; l.push(r.person); folderPeople.set(r.sha1, l); }
  const not = new Map(); for (const r of c.db.prepare('SELECT face, person FROM faces_not').all()) { const s = not.get(r.face) || new Set(); s.add(r.person); not.set(r.face, s); }
  // Re-apply what was learned to faces that are not yours yet.
  const people = namedCentres(c), setP = c.db.prepare('UPDATE faces SET person = ?, source = ? WHERE id = ?');
  tx(c, () => { for (const r of rows) if (r.source !== 'you') { const b = bestMatch(people, vec(r.emb), not.get(r.id)); const p = b ? b.name : null; if (p !== r.person) { setP.run(p, p ? 'suggested' : null, r.id); r.person = p; r.source = p ? 'suggested' : null; } } });
  const out = new Map();
  for (const r of rows.filter(x => x.person)) { const g = out.get(r.person) || { key: `p:${r.person}`, person: r.person, faces: [] }; g.faces.push(r); out.set(r.person, g); }
  // Unnamed: greedy grouping around running centres.
  const loose = [];
  for (const r of rows.filter(x => !x.person)) {
    const e = vec(r.emb); let best = null;
    for (const g of loose) { const s = cos(g.centre, e); if (s >= SAME && (!best || s > best.s)) best = { g, s }; }
    if (best) { const g = best.g; g.faces.push(r); for (let i = 0; i < e.length; i++) g.sum[i] += e[i]; g.centre = unit(g.sum); }
    else loose.push({ faces: [r], sum: Float32Array.from(e), centre: e });
  }
  const setG = c.db.prepare('UPDATE faces SET grp = ? WHERE id = ?');
  tx(c, () => loose.forEach((g, i) => g.faces.forEach(f => setG.run(i + 1, f.id))));
  const describe = (g, key) => {
    const photos = new Set(g.faces.map(f => f.sha1));
    // A suggestion from the shoot folders: the person most of these photos were filed under.
    const votes = new Map(); for (const s of photos) for (const p of folderPeople.get(s) || []) votes.set(p, (votes.get(p) || 0) + 1);
    const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    const suggestion = !g.person && top && top[1] >= Math.max(2, photos.size * 0.6) ? top[0] : null;
    const confirmed = g.faces.filter(f => f.source === 'you').length;
    return { key, person: g.person || null, suggestion, faces: g.faces.length, photos: photos.size, confirmed, toCheck: g.faces.length - confirmed,
      sample: g.faces.slice(0, 12).map(f => ({ id: f.id, rel: f.rel, box: [f.x, f.y, f.w, f.h], source: f.source })) };
  };
  return [...[...out.values()].map(g => describe(g, g.key)).sort((a, b) => b.faces - a.faces),
    ...loose.map((g, i) => describe(g, `g:${i + 1}`)).filter(g => g.faces >= minFaces).sort((a, b) => b.faces - a.faces)];
}
function facesOf(c, key) {
  if (key.startsWith('p:')) return c.db.prepare('SELECT id, sha1 FROM faces WHERE person = ?').all(key.slice(2));
  if (key.startsWith('g:')) return c.db.prepare('SELECT id, sha1 FROM faces WHERE person IS NULL AND grp = ?').all(Number(key.slice(2)));
  return [];
}
// You name a group (or rename a person): every face in it becomes yours, and the photos get the person.
function name(root, key, person) {
  const c = db(root); person = String(person || '').trim().slice(0, 80);
  if (!person) throw new Error('Type a name.');
  const list = facesOf(c, key), now = new Date().toISOString(), was = key.startsWith('p:') ? key.slice(2) : '';
  tx(c, () => {
    for (const f of list) {
      c.db.prepare("UPDATE faces SET person = ?, source = 'you' WHERE id = ?").run(person, f.id);
      if (was && was !== person) c.db.prepare("DELETE FROM people WHERE sha1 = ? AND person = ? AND source = 'face'").run(f.sha1, was);   // 5.0: the old name went on being found
      c.db.prepare("INSERT INTO people (sha1, person, source, at) VALUES (?, ?, 'face', ?) ON CONFLICT(sha1, person) DO NOTHING").run(f.sha1, person, now);
    }
  });
  return { named: list.length };
}
// "Not this person" for one face: it is unnamed and never suggested as them again.
function notThem(root, faceId) {
  const c = db(root); const f = c.db.prepare('SELECT id, sha1, person FROM faces WHERE id = ?').get(faceId);
  if (!f || !f.person) return { ok: true };
  tx(c, () => {
    c.db.prepare('INSERT INTO faces_not (face, person) VALUES (?, ?) ON CONFLICT DO NOTHING').run(f.id, f.person);
    c.db.prepare('UPDATE faces SET person = NULL, source = NULL WHERE id = ?').run(f.id);
    if (!c.db.prepare('SELECT 1 FROM faces WHERE sha1 = ? AND person = ?').get(f.sha1, f.person)) c.db.prepare("DELETE FROM people WHERE sha1 = ? AND person = ? AND source = 'face'").run(f.sha1, f.person);
  });
  return { ok: true };
}
// Confirm every suggestion for a person at once.
function confirm(root, person) {
  const c = db(root), now = new Date().toISOString();
  const list = c.db.prepare("SELECT id, sha1 FROM faces WHERE person = ? AND source = 'suggested'").all(person);
  tx(c, () => { for (const f of list) { c.db.prepare("UPDATE faces SET source = 'you' WHERE id = ?").run(f.id); c.db.prepare("INSERT INTO people (sha1, person, source, at) VALUES (?, ?, 'face', ?) ON CONFLICT(sha1, person) DO NOTHING").run(f.sha1, person, now); } });
  return { confirmed: list.length };
}
// A face cut out of its picture (a little wider than the box), for the People screen.
async function crop(root, rel, box, size = 112) {
  const c = db(root);
  const im = await deps.photos.pictureOf(path.join(c.root, known(c, rel)), 'large');
  if (im.isEmpty()) return '';
  const { width, height } = im.getSize();
  const [x, y, w, h] = box, side = Math.max(w * width, h * height) * 1.5;
  const cx = (x + w / 2) * width, cy = (y + h / 2) * height;
  const r = { x: Math.max(0, Math.round(cx - side / 2)), y: Math.max(0, Math.round(cy - side / 2)) };
  r.width = Math.max(1, Math.min(width - r.x, Math.round(side))); r.height = Math.max(1, Math.min(height - r.y, Math.round(side)));
  return im.crop(r).resize({ width: size, height: size, quality: 'good' }).toDataURL();
}
function counts(root) {
  const c = db(root);
  return { looked: c.db.prepare('SELECT COUNT(*) AS n FROM faces_done').get().n, faces: c.db.prepare('SELECT COUNT(*) AS n FROM faces').get().n,
    named: c.db.prepare("SELECT COUNT(*) AS n FROM faces WHERE source = 'you'").get().n, suggested: c.db.prepare("SELECT COUNT(*) AS n FROM faces WHERE source = 'suggested'").get().n,
    people: c.db.prepare("SELECT COUNT(DISTINCT person) AS n FROM faces WHERE source = 'you'").get().n, left: todo(root).length };
}
// Start again for this library (keeps the models).
function forget(root) { const c = db(root); c.db.exec("DELETE FROM faces; DELETE FROM faces_done; DELETE FROM faces_not; DELETE FROM people WHERE source = 'face';"); return counts(root); }

// 5.0 (PLAN-6 phase 0): this module's IPC channels, moved here from main.cjs. main.cjs passes its own ipcMain (the
// wrapped one: only the app page may call, errors are logged per module) and the few things from outside.
function registerIpc(ipcMain, d = {}) {
  const faces = module.exports;
  ipcMain.handle('faces:status', () => faces.status());
  ipcMain.handle('faces:verify', () => faces.verify());
  ipcMain.handle('faces:download', (e) => faces.download(p => { try { e.sender.send('faces:progress', p); } catch {} }));
  ipcMain.handle('faces:remove', () => faces.remove());
  ipcMain.handle('faces:todo', (_e, id) => faces.todo(d.libRoot(id)));
  ipcMain.handle('faces:image', (_e, id, rel) => faces.image(d.libRoot(id), rel));
  ipcMain.handle('faces:save', (_e, id, sha1, rel, found, w, h) => faces.save(d.libRoot(id), sha1, rel, found, w, h));
  ipcMain.handle('faces:groups', (_e, id) => faces.groups(d.libRoot(id)));
  ipcMain.handle('faces:name', (_e, id, key, person) => faces.name(d.libRoot(id), key, person));
  ipcMain.handle('faces:not', (_e, id, face) => faces.notThem(d.libRoot(id), face));
  ipcMain.handle('faces:confirm', (_e, id, person) => faces.confirm(d.libRoot(id), person));
  ipcMain.handle('faces:crop', (_e, id, rel, box) => faces.crop(d.libRoot(id), rel, box));
  ipcMain.handle('faces:counts', (_e, id) => faces.counts(d.libRoot(id)));
  ipcMain.handle('faces:forget', (_e, id) => faces.forget(d.libRoot(id)));
}
module.exports = { init, MODELS, SAME, LEARNED, status, verify, download, remove, todo, image, save, groups, name, notThem, confirm, crop, counts, forget, registerIpc };
