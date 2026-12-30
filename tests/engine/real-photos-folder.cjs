// Run with: npx electron tests/engine/real-photos-folder.cjs <copy of a real photo folder>   (or set OVERWATCH_TEST_PHOTOS to it for npm run test:real)
// Real camera files (3.11.2 UAT, on a COPY, never the original): every file is read (RAW through its preview, TIFF
// through Windows), RAW files have their camera, date and true size, portrait shots are upright, an original and its
// edits are one shot (never near copies of each other), and Clean up and sort files everything by Camera / Year / Day
// and Undo puts it all back.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };
app.whenReady().then(async () => {
  const root = [...process.argv.slice(2), process.env.OVERWATCH_TEST_PHOTOS || ''].find(a => /testdata/i.test(a) && fs.existsSync(a));
  if (!root) { console.log('SKIP all of it: give a copied photo folder whose path contains "testdata"'); app.exit(0); return; }
  const photos = require('../../electron/photos.cjs');
  const near = require('../../electron/photo-near.cjs');
  photos.init({ ollamaFetch: async () => ({ ok: false }) });
  fs.rmSync(path.join(root, '.photos'), { recursive: true, force: true });
  const before = fs.readdirSync(root).filter(n => !n.startsWith('.')).sort();
  const sc = await photos.scan(root);
  const rows = photos.catalog(root).db.prepare('SELECT * FROM files ORDER BY rel').all();
  for (const r of rows) console.log(`      ${r.rel.padEnd(22)} ${(r.camera || '-').padEnd(24)} ${(r.taken || '-').slice(0, 10)} ${r.width}x${r.height} ${r.orientation || ''} ${r.readable ? '' : 'NOT READ: ' + r.error}`);
  check(`every file is read (${rows.length})`, rows.length === before.length && rows.every(r => r.readable === 1), rows.filter(r => !r.readable).map(r => r.rel + ': ' + r.error).join('; '));
  check('every RAW file has its camera and date', rows.filter(r => r.raw).every(r => r.camera && r.taken), rows.filter(r => r.raw && (!r.camera || !r.taken)).map(r => r.rel).join());
  check('RAW sizes are the camera’s (not the preview’s)', rows.filter(r => r.raw).every(r => r.width * r.height > 8e6), rows.filter(r => r.raw).map(r => `${r.rel} ${r.width}x${r.height}`).join('; '));
  for (const r of rows.filter(r => r.raw)) { const u = await photos.thumbnail(root, r.rel, 300); const sz = require('electron').nativeImage.createFromDataURL(u).getSize(); check(`${r.rel}: an upright thumbnail, ${sz.width}x${sz.height} (the shape of the photo)`, sz.width === 300 && (r.width > r.height ? sz.height < sz.width : sz.height > sz.width), JSON.stringify(sz)); }
  const d = photos.duplicates(root);
  check('an original and its edits are never near copies of each other', !d.near.some(g => { const k = new Set([g.keep, ...g.extras].map(near.shotKey)); return k.size < 1 + g.extras.length; }), JSON.stringify(d.near.map(g => [g.keep.rel, ...g.extras.map(x => x.rel)])));
  const pv = photos.cleanupPreview(root);
  console.log(`      preview: ${pv.files} files, ${pv.exactExtras} exact copies, ${pv.raws} RAW, ${pv.pairs} originals with edits or JPEGs, folders: ${pv.tree.children.map(c => c.name).join(', ')}`);
  const r1 = await photos.cleanup(root, { duplicatesMode: 'aside' });
  const walk = (dir, p = '') => fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.name !== '.photos').flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name), p + e.name + '/') : [p + e.name]);
  const after = walk(root);
  check('Clean up and sort: everything filed as Camera / Year / Day / Theme', after.every(f => f.startsWith('_duplicates/') || f.split('/').length === 5), after.join(' | '));
  check('…each original next to its edits', [...new Set(rows.map(near.shotKey))].every(k => new Set(after.filter(f => near.shotKey({ folder: '', stem: path.basename(f, path.extname(f)) }).endsWith(k.split('|')[1])).map(f => path.dirname(f))).size <= 1));
  await photos.undoCleanup(root);
  check('Undo puts every file back', JSON.stringify(fs.readdirSync(root).filter(n => !n.startsWith('.')).sort()) === JSON.stringify(before), fs.readdirSync(root).join());
  photos.closeAll();
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  app.exit(failures ? 1 : 0);
});
