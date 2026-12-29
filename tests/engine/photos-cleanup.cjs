// Run with: npx electron tests/engine/photos-cleanup.cjs
// Photos at scale and RAW (3.11.2), on generated photographs and synthetic camera RAW files:
//   RAW files read through their previews (camera, date, fingerprint), compared like JPEGs, a RAW and its JPEG never
//   called copies; the near search fast on a big catalogue (and counts straight from it); the whole-folder clean-up:
//   preview, exact copies moved aside or deleted (each checked on disk first; a changed one is skipped), photos sorted
//   in place by Camera / Date / Theme with RAW + JPEG together, empty folders removed, undo, and stop and carry on.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, nativeImage } = require('electron');
const fx = require('../raw-fixtures.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };
const picture = (w, h, seed) => { const buf = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; buf[i] = ((x * 7 + seed * 31) ^ (y * 3)) & 255; buf[i + 1] = ((y * 5 + seed * 17) ^ x) & 255; buf[i + 2] = ((x + y) * seed) & 255; buf[i + 3] = 255; } return nativeImage.createFromBitmap(buf, { width: w, height: h }).toJPEG(88); };

app.whenReady().then(async () => {
  const photos = require('../../electron/photos.cjs');
  photos.init({ ollamaFetch: async () => ({ ok: false, json: async () => ({}) }) });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-photo-clean-'));
  const put = (rel, buf) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); return f; };
  const jA = picture(600, 400, 1), jB = picture(600, 400, 2), jC = picture(400, 600, 3);
  put('Shoot 1/IMG_0001.jpg', jA);
  put('Shoot 1/IMG_0002.jpg', jB);
  put('Backup/IMG_0001.jpg', jA);                       // an exact copy
  put('Backup/old/IMG_0001 (1).jpg', jA);                // another
  put('Phone/vert.jpg', jC);
  put('RAW/IMG_5001.CR2', fx.tiffRaw());                 // Canon EOS R5, 2024-05-12, preview a
  put('RAW/IMG_5001.JPG', fs.readFileSync(path.join(__dirname, '..', 'assets', 'raw-large-a.jpg')));   // its JPEG: the same shot
  put('RAW/DSC_0100.NEF', fx.tiffRaw({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', taken: '2023:08:01 10:00:00', variant: 'b', le: false }));
  put('RAW/copy/DSC_0100.NEF', fx.tiffRaw({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', taken: '2023:08:01 10:00:00', variant: 'b', le: false }));   // an exact copy of a RAW
  put('RAW/A7_0001.CR3', fx.cr3({ variant: 'c' }));
  put('RAW/DSCF0001.RAF', fx.raf({ variant: 'd' }));

  // 1. RAW files are read
  const sc = await photos.scan(root);
  check('the scan reads every file, and finds near copies in the background right after', sc.files === 11 && sc.near && !sc.near.error, JSON.stringify(sc));
  const db = photos.catalog(root).db;
  const row = (rel) => db.prepare('SELECT * FROM files WHERE rel = ?').get(rel);
  const cr2 = row(path.join('RAW', 'IMG_5001.CR2')), nef = row(path.join('RAW', 'DSC_0100.NEF')), cr3 = row(path.join('RAW', 'A7_0001.CR3')), raf = row(path.join('RAW', 'DSCF0001.RAF'));
  check('CR2: readable through its preview, with camera, date and full size', cr2.readable === 1 && cr2.raw === 1 && cr2.camera === 'Canon EOS R5' && cr2.taken.startsWith('2024-05-12') && cr2.width === 6000 && !!cr2.phash, JSON.stringify(cr2));
  check('NEF (big-endian): camera named cleanly (NIKON Z 8)', nef.readable === 1 && nef.camera === 'NIKON Z 8' && nef.taken.startsWith('2023-08-01'));
  check('CR3: camera and date from its camera boxes', cr3.readable === 1 && cr3.camera === 'Canon EOS R6m2' && cr3.taken.startsWith('2025-01-20'), JSON.stringify(cr3));
  check('RAF: camera and date from the preview', raf.readable === 1 && raf.camera === 'FUJIFILM X-T5' && raf.taken.startsWith('2023-11-02'), JSON.stringify(raf));
  const thumb = await photos.thumbnail(root, path.join('RAW', 'IMG_5001.CR2'));
  check('a RAW file gets a thumbnail', /^data:image\/jpeg;base64,/.test(thumb) && thumb.length > 500);

  // 2. Compared
  const d = photos.duplicates(root);
  const exactRels = d.exact.map(g => [g.keep.rel, ...g.extras.map(x => x.rel)].sort().join(' | '));
  check('exact copies: the JPEG twice in Backup, and the NEF copy', d.exact.length === 2 && d.exact.some(g => g.extras.length === 2 && g.keep.rel === path.join('Shoot 1', 'IMG_0001.jpg')) && d.exact.some(g => /DSC_0100\.NEF/.test(g.keep.rel)), exactRels.join(' || '));
  check('a RAW and the JPEG of the same shot are never near copies', !d.near.some(g => { const r = [g.keep, ...g.extras].map(x => x.rel); return r.some(x => /IMG_5001\.CR2/.test(x)) && r.some(x => /IMG_5001\.JPG/.test(x)); }), JSON.stringify(d.near.map(g => [g.keep.rel, ...g.extras.map(x => x.rel)])));
  const st = photos.stats(root);
  check('counts come straight from the catalogue: files, RAW files, exact extras and their size', st.files === 11 && st.raws === 5 && st.exactExtras === 3 && st.exactBytes > 0 && st.nearPending === false, JSON.stringify({ files: st.files, raws: st.raws, extras: st.exactExtras }));

  // 3. Preview of the clean-up
  // Two photos are tagged (the theme comes from the tag); the rest are not.
  db.prepare('INSERT INTO tags (sha1, kind, genre, data) VALUES (?, ?, ?, ?)').run(row(path.join('Shoot 1', 'IMG_0002.jpg')).sha1, 'portfolio', 'boudoir', JSON.stringify({ kind: 'portfolio', genre: 'boudoir' }));
  db.prepare('INSERT INTO tags (sha1, kind, genre, data) VALUES (?, ?, ?, ?)').run(row(path.join('RAW', 'IMG_5001.JPG')).sha1, 'portfolio', 'glamour', JSON.stringify({ kind: 'portfolio', genre: 'glamour' }));
  const pv = photos.cleanupPreview(root);
  check('the preview: 3 copies to remove, the size after, RAW + JPEG pairs, and the default layout Camera / Date / Theme', pv.exactExtras === 3 && pv.after < pv.bytes && pv.pairs === 1 && pv.layout.join() === 'camera,date,theme' && pv.moves === 8, JSON.stringify({ x: pv.exactExtras, pairs: pv.pairs, moves: pv.moves }));
  check('…as a tree: a folder per camera', pv.tree.children.some(c => c.name === 'Canon EOS R5') && pv.tree.children.some(c => c.name === 'NIKON Z 8'), pv.tree.children.map(c => c.name).join());

  // 4. A copy changed after the scan is not removed
  fs.appendFileSync(path.join(root, 'Backup', 'old', 'IMG_0001 (1).jpg'), Buffer.from('changed'));
  const r1 = await photos.cleanup(root, { duplicatesMode: 'aside' });
  const exists = (rel) => fs.existsSync(path.join(root, rel));
  check('aside: two verified copies moved into _duplicates; the one changed since the scan is left', r1.duplicates.removed === 2 && exists(path.join('_duplicates', 'Backup', 'IMG_0001.jpg')) && exists(path.join('_duplicates', 'RAW', 'copy', 'DSC_0100.NEF')), JSON.stringify(r1.duplicates));
  check('sorted in place: Camera / Year / Day / Theme', exists(path.join('Canon EOS R5', '2024', '2024-05-12', 'glamour', 'IMG_5001.CR2')) && exists(path.join('NIKON Z 8', '2023', '2023-08-01', '_untagged', 'DSC_0100.NEF')), fs.readdirSync(root).join());
  check('the RAW and its JPEG moved together (filed by the tagged JPEG)', exists(path.join('Canon EOS R5', '2024', '2024-05-12', 'glamour', 'IMG_5001.JPG')));
  check('photos without camera data go to _unknown-camera, without a date to _undated', exists(path.join('_unknown-camera', '_undated', 'boudoir', 'IMG_0002.jpg')), fs.readdirSync(path.join(root, '_unknown-camera')).join());
  check('folders left empty are removed (Shoot 1, RAW, Phone); _duplicates stays', !exists('Shoot 1') && !exists('Phone') && !exists(path.join('RAW', 'copy')) && exists('_duplicates'), fs.readdirSync(root).join());
  check('the changed copy is still there, in the sorted layout', fs.readdirSync(path.join(root, '_unknown-camera', '_undated', '_untagged')).some(n => /IMG_0001/.test(n)));
  check('the catalogue follows the moves (no file is read again)', (await photos.scan(root)).read === 0);
  check('everything is in the log', fs.readdirSync(path.join(root, '.photos')).some(n => /^cleanup-.*\.csv$/.test(n)));

  // 5. Undo. Stopped at once first: nothing goes back, and the list stays, so it can be undone again (5.0).
  const stop = new AbortController(); stop.abort();
  const u0 = await photos.undoCleanup(root, { signal: stop.signal });
  check('an undo you stop can be carried on', u0.back === 0 && fs.readdirSync(path.join(root, '.photos')).some(n => /^cleanup-.*Z?\d\.csv$/.test(n)), fs.readdirSync(path.join(root, '.photos')).join());
  const u = await photos.undoCleanup(root);
  check('undo: every move goes back, including the copies set aside (2 aside, 9 sorted)', u.back === 11 && exists(path.join('Shoot 1', 'IMG_0001.jpg')) && exists(path.join('Backup', 'IMG_0001.jpg')) && exists(path.join('RAW', 'IMG_5001.CR2')) && exists(path.join('RAW', 'copy', 'DSC_0100.NEF')), JSON.stringify(u));
  check('…and the sorted folders are gone again', !exists('Canon EOS R5') && !exists('_unknown-camera'));
  await photos.scan(root);

  // 6. Delete for good
  fs.writeFileSync(path.join(root, 'Backup', 'old', 'IMG_0001 (1).jpg'), jA);   // an exact copy again
  await photos.scan(root);
  const before = photos.stats(root);
  const r2 = await photos.cleanup(root, { duplicatesMode: 'delete', sort: false });
  check('delete: the 3 exact copies are deleted for good, the space freed', r2.duplicates.removed === 3 && r2.duplicates.freed === before.exactBytes && !exists(path.join('Backup', 'IMG_0001.jpg')) && !exists(path.join('RAW', 'copy', 'DSC_0100.NEF')), JSON.stringify(r2.duplicates));
  check('…every kept file is still there', exists(path.join('Shoot 1', 'IMG_0001.jpg')) && exists(path.join('RAW', 'DSC_0100.NEF')));
  check('…and no sorting when sorting is off', exists(path.join('RAW', 'IMG_5001.CR2')));

  // 6b. 5.0: a copy moved aside never takes the place of another one already in _duplicates.
  fs.mkdirSync(path.join(root, '_duplicates', 'Backup'), { recursive: true });
  fs.writeFileSync(path.join(root, '_duplicates', 'Backup', 'IMG_0001.jpg'), 'set aside earlier');
  put('Backup/IMG_0001.jpg', jA);
  let midway = 0;
  const r2b = await photos.cleanup(root, { duplicatesMode: 'aside', sort: true, onProgress: (p) => { if (p.step === 'duplicates') { const f = fs.readdirSync(path.join(root, '.photos')).filter(n => /^cleanup-.*\d\.csv$/.test(n)).sort().at(-1); midway = f ? (fs.readFileSync(path.join(root, '.photos', f), 'utf8').match(/^aside,/gm) || []).length : 0; } } });
  check('a file already set aside is not overwritten', r2b.duplicates.removed === 1 && fs.readFileSync(path.join(root, '_duplicates', 'Backup', 'IMG_0001.jpg'), 'utf8') === 'set aside earlier' && fs.readdirSync(path.join(root, '_duplicates', 'Backup')).length === 2, fs.readdirSync(path.join(root, '_duplicates', 'Backup')).join());
  check('the log is on disk as it goes, so a clean-up cut short can be undone', midway === 1, midway);
  await photos.undoCleanup(root); await photos.scan(root);

  // 7. Stop and carry on
  const ac = new AbortController(); ac.abort();
  const r3 = await photos.cleanup(root, { duplicatesMode: 'keep', signal: ac.signal });
  check('stopped: says so, and nothing moved', r3.stopped === true && exists(path.join('RAW', 'IMG_5001.CR2')));

  // 8. Scale: a big catalogue stays quick
  const big = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-photo-big-'));
  const cb = photos.catalog(big).db;
  const ins = cb.prepare('INSERT INTO files (rel, name, stem, ext, folder, bytes, mtime, width, height, megapixels, camera, taken, sha1, phash, raw, readable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const hex = () => [...Array(16)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  cb.exec('BEGIN');
  for (let i = 0; i < 150000; i++) { const sha = i % 5 === 0 ? `dup${Math.floor(i / 10)}` : `s${i}`; ins.run(`f${i % 300}/IMG_${i}.jpg`, `IMG_${i}.jpg`, `IMG_${i}`, '.jpg', `f${i % 300}`, 5000000, '2024-01-01T00:00:00.000Z', 6000, 4000, 24, 'Canon EOS R5', '2024-01-01T00:00:00.000Z', sha, hex(), 0, 1); }
  cb.exec('COMMIT');
  let t = Date.now(); const bs = photos.stats(big); const statsMs = Date.now() - t;
  check(`counts for 150,000 photos in well under a second or two (${statsMs} ms)`, statsMs < 2500 && bs.files === 150000, statsMs);
  t = Date.now(); const nr = await photos.compareNear(big); const nearMs = Date.now() - t;
  check(`near copies of 150,000 photos found in a worker thread (${(nearMs / 1000).toFixed(1)} s), not on the app's thread`, nr.compared > 100000 && nearMs < 120000, JSON.stringify(nr));
  t = Date.now(); let ticks = 0; const timer = setInterval(() => ticks++, 100); await photos.compareNear(big); clearInterval(timer);
  check('…and the app keeps working while it runs (its clock kept ticking)', ticks >= Math.floor((Date.now() - t) / 100) * 0.7, `${ticks} ticks in ${Date.now() - t} ms`);
  t = Date.now(); const bd = photos.duplicates(big); const dupMs = Date.now() - t;
  check(`the duplicates list reads quickly (${dupMs} ms)`, dupMs < 5000 && bd.exact.length > 0);

  photos.closeAll();
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  app.exit(failures ? 1 : 0);
});
