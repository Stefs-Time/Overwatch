// Run with: npx electron tests/engine/full-audit-engine-photos.cjs   (see tests/README.md)
// Photos, from the full audit (5.0): the camera's own day, .xmp files that go along with a sort, undo that takes the
// right clean-up and also finds what was moved just before a crash, nothing moved without an undo list, a missing drive
// that does not empty the catalogue, rate limits that are waited for, and only pictures of the library itself.
process.env.TZ = 'Africa/Johannesburg';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, nativeImage } = require('electron');
const photos = require('../../electron/photos.cjs');
const pro = require('../../electron/photo-pro.cjs');
const faces = require('../../electron/faces.cjs');
const fx = require('../raw-fixtures.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`); if (!ok) failed++; };
const fails = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
function picture(width, height, seed) {
  const px = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, v = Math.floor(((x * (seed + 1) + y * (7 - seed)) / (width + height)) * 255) % 256;
    px[i] = (v + seed * 40) % 256; px[i + 1] = (255 - v) % 256; px[i + 2] = (v * 2 + seed * 13) % 256; px[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(px, { width, height });
}

app.whenReady().then(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-audit-photos-'));
  const dataDir = path.join(base, 'appdata'); fs.mkdirSync(dataDir);
  const library = (name, files) => { const root = path.join(base, name); for (const [rel, data] of Object.entries(files)) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); } fs.mkdirSync(root, { recursive: true }); return root; };
  const jpg = (n) => picture(400, 300, n).toJPEG(85);
  const nef = (taken) => fx.tiffRaw({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', taken, variant: 'b', le: false });
  const seen = (root) => fs.readdirSync(root, { recursive: true }).map(String).filter(f => !f.startsWith('.photos') && fs.statSync(path.join(root, f)).isFile()).sort();
  pro.init({ photos, dataDir }); faces.init({ photos, dataDir });

  // The camera's day.
  const night = library('Night', { 'DSC_1.NEF': nef('2023:08:01 00:30:00') });
  await photos.scan(night);
  const taken = () => photos.catalog(night).db.prepare('SELECT taken FROM files').get().taken;
  check('a photo of half past midnight belongs to that day, not the day before', taken() === '2023-08-01T00:30:00.000Z', taken());
  photos.catalog(night).db.exec("UPDATE files SET taken = '2023-07-31T22:30:00.000Z'; DELETE FROM meta WHERE k = 'taken'");
  const again = await photos.scan(night);
  check('a catalogue made before is put right once, without reading the photos again', taken() === '2023-08-01T00:30:00.000Z' && again.read === 0, taken());
  await photos.scan(night);
  check('…and only once', taken() === '2023-08-01T00:30:00.000Z', taken());

  // A sort takes the .xmp along, and undo brings it back.
  const files = { 'in/IMG_1.jpg': jpg(1), 'in/IMG_1.xmp': 'edits of 1', 'in/IMG_2.jpg': jpg(2), 'in/IMG_2.jpg.xmp': 'darktable edits of 2', 'in/DSC_9.NEF': nef('2023:08:01 10:00:00'), 'in/DSC_9.xmp': 'raw edits' };
  const sorted = library('Sorted', files), first = seen(sorted);
  const run = await photos.cleanup(sorted, { by: ['camera'], duplicatesMode: 'aside', sort: true });
  const after = seen(sorted), beside = (x) => after.some(f => f.endsWith('.xmp') && f === x);
  const at = (n) => after.find(f => path.basename(f) === n) || '';
  check('the .xmp of each photo moves along with it', run.sort.moved === 3 && at('IMG_1.jpg') !== path.join('in', 'IMG_1.jpg') && beside(at('IMG_1.jpg').replace(/jpg$/, 'xmp')) && beside(`${at('IMG_2.jpg')}.xmp`) && beside(at('DSC_9.NEF').replace(/NEF$/, 'xmp')), after.join(' | '));
  await photos.cleanup(sorted, { by: ['camera'], duplicatesMode: 'aside', sort: true });   // nothing to do: its log is empty
  const undone = await photos.undoCleanup(sorted);
  check('undo takes the clean-up that moved something, and the .xmp files come back too', undone.back === 3 && seen(sorted).join() === first.join(), seen(sorted).join(' | '));
  check('a clean-up already undone is not offered again', /no clean-up to undo/.test(await fails(() => photos.undoCleanup(sorted))));

  // Which copy stays: never the one in a folder called "… backup", also when that one is older.
  const twice = library('Twice', { 'Shoot A/1.jpg': jpg(1), 'Old backup/1.jpg': jpg(1) });
  fs.utimesSync(path.join(twice, 'Old backup', '1.jpg'), new Date(2020, 1, 1), new Date(2020, 1, 1));
  await photos.scan(twice);
  const pair = photos.duplicates(twice).exact[0];
  check('of two equal files the one in "Old backup" is the extra', pair.keep.rel.startsWith('Shoot A'), pair.keep.rel);

  // No undo list, no moves.
  const blocked = library('Blocked', { 'a.jpg': jpg(1), 'b/a copy.jpg': jpg(1), 'c.jpg': jpg(3) });
  await photos.scan(blocked);
  const append = fs.appendFileSync; let lines = 0;
  fs.appendFileSync = (f, ...a) => { if (/cleanup-/.test(String(f)) && ++lines > 1) throw new Error('ENOSPC: no space left'); return append(f, ...a); };
  const before = seen(blocked), why = await fails(() => photos.cleanup(blocked, { by: ['camera'] }));
  fs.appendFileSync = append;
  check('when the undo log cannot be written, nothing is moved and it is said', /undo log could not be written/.test(why) && seen(blocked).join() === before.join(), `${why} ${seen(blocked)}`);

  // A drive that is not connected.
  const gone = `${blocked}-away`; fs.renameSync(blocked, gone);
  const missing = await fails(() => photos.scan(blocked));
  const recreated = fs.existsSync(blocked); if (!recreated) fs.renameSync(gone, blocked);
  check('a photo folder that is not there is said, not scanned as empty', /cannot be found now/.test(missing) && !recreated && photos.stats(blocked).files === 3, missing);

  // Rate limit: waited for; a refused key: the photos stay untagged.
  const limited = library('Limited', { '1.jpg': jpg(1), '2.jpg': jpg(2), '3.jpg': jpg(3), '4.jpg': jpg(4) });
  await photos.scan(limited);
  photos.init({ ollamaFetch: async () => ({}), privacy: { check: async () => {} } });
  const realFetch = global.fetch; let n = 0;
  const answer = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ kind: 'portfolio', genre: 'portrait' }) } }] });
  global.fetch = async () => (++n === 2 ? new Response('slow down', { status: 429, headers: { 'retry-after': '1' } }) : new Response(answer));
  const lane = [{ kind: 'hosted', label: 'Hosted', url: 'https://photos.example/v1', model: 'm', key: 'test', concurrency: 1 }];
  let r = await photos.tag(limited, { lanes: lane });
  check('a rate limit is waited for: no photo is marked as failed', r.ok + r.heldBack === 4 && r.failed === 0, JSON.stringify(r));
  photos.catalog(limited).db.exec('DELETE FROM tags');
  global.fetch = async () => new Response('no', { status: 401 });
  const refused = await fails(() => photos.tag(limited, { lanes: lane }));
  check('a refused key stops the run and leaves the photos untagged, not failed', /refused the key/.test(refused) && photos.catalog(limited).db.prepare('SELECT COUNT(*) AS n FROM tags').get().n === 0, refused);
  global.fetch = realFetch;

  // Moving by rule: closed in the middle, undo still finds what had moved.
  const ruled = library('Ruled', { 'x/1.jpg': jpg(1), 'x/2.jpg': jpg(2) });
  await photos.scan(ruled);
  const out = path.join(base, 'Out'), items = ['1.jpg', '2.jpg'].map(f => ({ from: path.join('x', f), to: path.join(out, f) }));
  let mid = null; const rename = fs.promises.rename;
  fs.promises.rename = async (a, b) => { const done = await rename(a, b); const dir = path.join(dataDir, 'photo-moves'); if (!mid && String(b).startsWith(out)) mid = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8')])[0]; return done; };
  const moved = await pro.applyRule(ruled, { rule: { name: 'test' }, mode: 'move', items });
  fs.promises.rename = rename;
  check('the list to undo with is there before the first file moves', !!mid && mid[1].includes('2.jpg'));
  if (mid) fs.writeFileSync(mid[0], mid[1]);   // as if the app had closed right after the first move
  const put = await pro.undoMove(moved.id);
  check('undo after a crash puts back everything that had moved', put.back === 2 && seen(ruled).length === 2, JSON.stringify(put));

  // A sidecar saved by Lightroom since is left alone.
  await pro.writeSidecars(ruled);
  const side = path.join(ruled, 'x', '1.xmp'), ours = fs.readFileSync(side, 'utf8');
  fs.writeFileSync(side, ours.replace('x:xmptk="Overwatch"', 'x:xmptk="Adobe XMP Core 7.0"').replace('</rdf:Description>', '<crs:Exposure>1</crs:Exposure></rdf:Description>'));
  const w = await pro.writeSidecars(ruled);
  check('a sidecar that another program saved since is not written over; ours is', w.kept === 1 && w.written === 1 && /crs:Exposure/.test(fs.readFileSync(side, 'utf8')), JSON.stringify(w));

  // Only the library's own pictures; a new name replaces the old one.
  fs.writeFileSync(path.join(base, 'private.jpg'), jpg(5));
  check('a picture outside the photo folder is not read for the page', /not in this folder/.test(await fails(() => faces.image(ruled, '../private.jpg'))) && /not in this folder/.test(await fails(() => faces.crop(ruled, '../private.jpg', [0, 0, 1, 1]))));
  const db = photos.catalog(ruled).db, sha = db.prepare('SELECT sha1, rel FROM files').get();
  faces.groups(ruled);
  const cols = db.prepare('PRAGMA table_info(faces)').all().filter(c => c.notnull && !c.pk && c.dflt_value == null).map(c => c.name);
  const row = { sha1: sha.sha1, rel: sha.rel, person: 'Old Name', source: 'you' }; for (const c of cols) if (!(c in row)) row[c] = 0;
  const known = new Set(db.prepare('PRAGMA table_info(faces)').all().map(c => c.name)), keys = Object.keys(row).filter(k => known.has(k));
  db.prepare(`INSERT INTO faces (${keys.join()}) VALUES (${keys.map(() => '?').join()})`).run(...keys.map(k => row[k]));
  db.prepare("INSERT INTO people (sha1, person, source, at) VALUES (?, 'Old Name', 'face', '')").run(sha.sha1);
  faces.name(ruled, 'p:Old Name', 'New Name');
  check('after renaming a person the old name finds nothing', photos.people(ruled).join() === 'New Name', photos.people(ruled).join());

  photos.closeAll();
  fs.rmSync(base, { recursive: true, force: true });
  console.log(failed ? `${failed} failed` : 'All passed');
  app.exit(failed ? 1 : 0);
}).catch(e => { console.log(`FAIL crashed — ${e.stack}`); app.exit(1); });
