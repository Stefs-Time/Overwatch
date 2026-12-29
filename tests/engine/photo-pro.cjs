// Run with: npx electron tests/engine/photo-pro.cjs   (see tests/README.md)
// Photos for a photographer (3.15), on generated photographs in a Model Name → Date layout: reading the layout
// (people and shoots), measured quality (a soft frame is caught), bursts folded, picks and rejects with reasons,
// posting sets per platform with crops and "posted before", export at the platform size, XMP sidecars (a foreign
// sidecar is left alone), rules that move by tags (RAW + JPG + sidecar together, clashes renamed, undo), reports.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, nativeImage } = require('electron');
const photos = require('../../electron/photos.cjs');
const pro = require('../../electron/photo-pro.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`); if (!ok) failed++; };

// A detailed test picture (fine checks, so sharpness has something to measure), different per seed.
function picture(width, height, seed) {
  const px = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, check = ((x >> 2) + (y >> 2) + seed) % 2 ? 200 : 40, v = Math.floor(((x * (seed + 1) + y * (7 - seed)) / (width + height)) * 255) % 256;
    px[i] = (v + check) % 256; px[i + 1] = (check + seed * 30) % 256; px[i + 2] = (v * 2 + seed * 13) % 256; px[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(px, { width, height });
}
const soft = (im) => { const { width, height } = im.getSize(); return im.resize({ width: Math.round(width / 12) }).resize({ width, height, quality: 'good' }); };

app.whenReady().then(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-photopro-'));
  const root = path.join(base, 'Shoots'), out = path.join(base, 'Portfolio');
  const dataDir = path.join(base, 'appdata'); fs.mkdirSync(dataDir, { recursive: true });
  pro.init({ photos, dataDir });
  const write = (rel, im) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, im.toJPEG(92)); };
  const a = picture(1200, 800, 1), b = picture(1200, 800, 3), c = picture(800, 1200, 5), d = picture(1200, 800, 7);
  write('Sarah Smith/2024-03-12 Studio/IMG_001.jpg', a);
  write('Sarah Smith/2024-03-12 Studio/IMG_002.jpg', a.crop({ x: 4, y: 0, width: 1196, height: 800 }).resize({ width: 1200, height: 800 }));   // same moment, next frame
  write('Sarah Smith/2024-03-12 Studio/IMG_003.jpg', soft(b));                     // out of focus
  write('Sarah Smith/2024-03-12 Studio/IMG_004.jpg', c);
  fs.writeFileSync(path.join(root, 'Sarah Smith/2024-03-12 Studio/IMG_004.CR2'), 'raw bytes stand-in');   // its RAW
  write('Sarah Smith/12-08-2025 Beach/DSC_100.jpg', d);
  write('Sarah Smith/12-08-2025 Beach/DSC_101.jpg', picture(1200, 800, 9));
  write('Mia & Tom/2025-01-05/M_1.jpg', picture(1200, 800, 11));
  write('Mia & Tom/2025-01-05/M_2.jpg', picture(800, 1200, 13));
  write('random stuff/meme.jpg', picture(600, 600, 15));

  // 1. Dates and names in folder names.
  check('folder dates: 2024-03-12, 20240312, 12-08-2025, "March 2024", 2024-03', pro.parseDay('2024-03-12 Studio') === '2024-03-12' && pro.parseDay('20240312') === '2024-03-12' && pro.parseDay('12-08-2025 Beach') === '2025-08-12' && pro.parseDay('March 2024') === '2024-03' && pro.parseDay('2024-03') === '2024-03' && pro.parseDay('Studio') === '');
  check('"Mia & Tom" is two people; "(boudoir)" is not a name', JSON.stringify(pro.peopleIn('Mia & Tom')) === '["Mia","Tom"]' && JSON.stringify(pro.peopleIn('Sarah Smith (boudoir)')) === '["Sarah Smith"]');

  await photos.scan(root);
  const lay = pro.understandLayout(root);
  check('the layout is understood: people first, dates second', lay.layout.personLevel === 0 && lay.layout.dateLevel === 1, JSON.stringify(lay.layout));
  check('it says what it understood: 3 people, 3 shoots, 2024-03-12 to 2025-08-12, one odd folder', lay.people.length === 3 && lay.shoots === 3 && lay.from === '2024-03-12' && lay.to === '2025-08-12' && lay.oddCount === 1, JSON.stringify({ p: lay.people.map(p => p.name), s: lay.shoots, f: lay.from, t: lay.to, odd: lay.odd }));
  const applied = pro.applyLayout(root, { ...lay.layout, aliases: { 'Mia & Tom': 'Mia Jones, Tom Lee' } });
  check('a corrected name is used for its folder', applied.people.some(p => p.name === 'Mia Jones') && applied.people.some(p => p.name === 'Tom Lee'), applied.people.map(p => p.name).join(','));
  const shoots = pro.shootList(root);
  const studio = shoots.find(s => /Studio/.test(s.shoot))?.shoot;
  check('every shoot is listed with its person and day', shoots.length === 3 && !!studio && shoots.find(s => s.shoot === studio).day === '2024-03-12', JSON.stringify(shoots));

  // Tags as the vision model would give them.
  const c0 = photos.catalog(root);
  const tagRow = c0.db.prepare("INSERT INTO tags (sha1, kind, genre, score, quality, mature, data, source, at, error) VALUES (?, 'client-work', 'portrait', ?, ?, ?, ?, 'test', '2026-01-01', '') ON CONFLICT(sha1) DO UPDATE SET score = excluded.score");
  for (const f of c0.db.prepare('SELECT sha1, name FROM files WHERE readable = 1').all()) tagRow.run(f.sha1, f.name === 'IMG_004.jpg' ? 5 : 4, 4, f.name === 'M_2.jpg' ? 1 : 0, JSON.stringify({ lighting: ['window-light'], mood: ['calm'], composition: [f.name.endsWith('4.jpg') ? 'full-body' : 'close-up'], keywords: ['studio'], description: `Test frame ${f.name}` }));

  // 2. Measured quality.
  await pro.measureQuality(root);
  const q = Object.fromEntries(c0.db.prepare('SELECT f.name, q.sharp, q.tech FROM files f JOIN quality q ON q.sha1 = f.sha1').all().map(r => [r.name, r]));
  check('the out-of-focus frame measures far softer', q['IMG_003.jpg'].sharp < q['IMG_001.jpg'].sharp / 3 && q['IMG_003.jpg'].tech <= 2 && q['IMG_001.jpg'].tech >= 4, JSON.stringify(q));
  const m = pro.measure(Buffer.alloc(16 * 16 * 4, 255), 16, 16);
  check('an all-white frame is 100% blown highlights', m.clipHi === 100, JSON.stringify(m));

  // 3. The shoot.
  const an = pro.analyseShoot(root, studio);
  const byName = Object.fromEntries(an.rows.map(r => [r.name, r]));
  check('the RAW and its JPG count as one photo', an.frames === 4 && !!byName['IMG_004.jpg']?.pair, `${an.frames} · ${byName['IMG_004.jpg']?.pair}`);
  check('the two frames of one moment are one burst; the weaker is a reject with the reason', an.series === 1 && [byName['IMG_001.jpg'], byName['IMG_002.jpg']].filter(r => r.reject && /better frame/.test(r.why.join())).length === 1, JSON.stringify(an.rows.map(r => [r.name, r.reject, r.why])));
  check('the soft frame is a reject, saying why', byName['IMG_003.jpg'].reject && /soft/.test(byName['IMG_003.jpg'].why.join()), byName['IMG_003.jpg'].why.join());
  check('there are picks, and no reject is a pick', an.picks >= 1 && !an.rows.some(r => r.pick && r.reject));
  pro.rate(root, [byName['IMG_003.jpg'].sha1], { label: 'Green', stars: 5 });
  const an2 = pro.analyseShoot(root, studio);
  check('your green label wins over the measurement', an2.rows.find(r => r.name === 'IMG_003.jpg').pick === true && !an2.rows.find(r => r.name === 'IMG_003.jpg').reject);
  pro.rate(root, [byName['IMG_003.jpg'].sha1], { label: 'Red', stars: 1 });

  // 4. Posting sets.
  const feed = pro.postingSet(root, studio, 'instagram-feed');
  check('the Instagram feed set opens with the strongest image and leaves rejects out', feed.items.length >= 1 && feed.items[0].merit === Math.max(...feed.items.map(i => i.merit)) && !feed.items.some(i => i.reject), JSON.stringify(feed.items.map(i => [i.name, i.merit])));
  const land = feed.items.find(i => i.width > i.height);
  check('a landscape frame cropped to 4:5 keeps about half', !land || (land.crop.keeps > 0.5 && land.crop.keeps < 0.56), JSON.stringify(land?.crop));
  check('a portrait frame fits 4:5 almost whole', pro.cropFor(800, 1200, 4 / 5).keeps > 0.8);
  const x = pro.postingSet(root, studio, 'x');
  check('X takes at most 4', x.items.length <= 4);
  const mia = shoots.find(s => /Mia/.test(s.shoot)).shoot;
  check('mature frames can be left out for a platform', pro.postingSet(root, mia, 'instagram-feed', { allowMature: false }).items.every(i => !i.mature) && pro.postingSet(root, mia, 'website').items.some(i => i.mature));
  pro.markPosted(root, feed.items.slice(0, 1), 'instagram-feed');
  const again = pro.postingSet(root, studio, 'facebook');
  check('a photo already posted is flagged in the next set', again.items.some(i => /instagram-feed/.test(i.already)), JSON.stringify(again.items.map(i => [i.name, i.already])));
  const exp = await pro.exportSet(root, feed, path.join(base, 'export'));
  const first = nativeImage.createFromPath(exp.written[0]).getSize();
  check('export: numbered files at 1080×1350', exp.written.length === feed.items.length && /^01 Sarah Smith 2024-03-12 instagram-feed\.jpg$/.test(path.basename(exp.written[0])) && first.width === 1080 && first.height === 1350, `${path.basename(exp.written[0] || '')} ${JSON.stringify(first)}`);

  // 5. XMP sidecars.
  fs.writeFileSync(path.join(root, 'Sarah Smith/12-08-2025 Beach/DSC_101.xmp'), '<x:xmpmeta xmlns:x="adobe:ns:meta/"><!-- Lightroom --></x:xmpmeta>');
  const side = await pro.writeSidecars(root, {});
  const xmp = fs.readFileSync(path.join(root, 'Sarah Smith/2024-03-12 Studio/IMG_001.xmp'), 'utf8');
  check('sidecars written with person, keywords, description', side.written >= 8 && /PersonInImage[\s\S]*Sarah Smith/.test(xmp) && /<rdf:li>portrait<\/rdf:li>/.test(xmp) && /Test frame IMG_001/.test(xmp), JSON.stringify(side));
  check('a sidecar from another program is left alone', side.kept === 1 && /Lightroom/.test(fs.readFileSync(path.join(root, 'Sarah Smith/12-08-2025 Beach/DSC_101.xmp'), 'utf8')));
  check('your stars and label go into the sidecar', /xmp:Rating="1"/.test(fs.readFileSync(path.join(root, 'Sarah Smith/2024-03-12 Studio/IMG_003.xmp'), 'utf8')) && /xmp:Label="Red"/.test(fs.readFileSync(path.join(root, 'Sarah Smith/2024-03-12 Studio/IMG_003.xmp'), 'utf8')));

  // 6. Rules.
  fs.mkdirSync(path.join(out, 'Sarah Smith', '2024'), { recursive: true });
  fs.writeFileSync(path.join(out, 'Sarah Smith', '2024', 'IMG_004.jpg'), 'already here');   // a clash
  const rule = await pro.saveRule({ name: 'Sarah to portfolio', match: { person: 'Sarah Smith', minQuality: 4 }, target: path.join(out, '{person}', '{year}') });
  check('rules are saved', (await pro.rules()).length === 1);
  let plan = await pro.planRule(root, rule);
  check('preview: the RAW, the JPG and the sidecar move together', plan.items.some(i => i.from.endsWith('IMG_004.CR2')) && plan.items.some(i => i.from.endsWith('IMG_004.jpg')) && plan.items.some(i => i.from.endsWith('IMG_004.xmp')), plan.items.map(i => path.basename(i.from)).join(','));
  check('preview: a name clash gets a new name, nothing is overwritten', plan.renamed >= 1 && plan.items.some(i => /IMG_004 \(2\)\.jpg$/.test(i.to)), plan.items.map(i => path.basename(i.to)).join(','));
  check('preview: folders by person and year, and the space needed', plan.folders.some(([f]) => f.endsWith(path.join('Sarah Smith', '2024'))) && plan.folders.some(([f]) => f.endsWith(path.join('Sarah Smith', '2025'))) && plan.bytes > 0 && plan.enoughSpace);
  check('only Sarah\'s photos are taken', plan.items.every(i => i.from.startsWith('Sarah Smith')));
  const before = fs.readdirSync(path.join(root, 'Sarah Smith', '2024-03-12 Studio')).length;
  const run = await pro.applyRule(root, plan);
  check('applied: files moved', run.moved === plan.items.length && !run.failed.length && fs.existsSync(path.join(out, 'Sarah Smith', '2024', 'IMG_004.CR2')), JSON.stringify(run.failed));
  check('the clashing file was not touched', fs.readFileSync(path.join(out, 'Sarah Smith', '2024', 'IMG_004.jpg'), 'utf8') === 'already here');
  check('the history lists the run', (await pro.moveHistory())[0]?.files === plan.items.length);
  const undo = await pro.undoMove(run.id);
  check('undo puts every file back', undo.back === plan.items.length && fs.readdirSync(path.join(root, 'Sarah Smith', '2024-03-12 Studio')).length === before && !fs.existsSync(path.join(out, 'Sarah Smith', '2024', 'IMG_004.CR2')), JSON.stringify(undo));
  check('after undo the shoot is whole again', pro.analyseShoot(root, studio).frames === 4);
  const copyRule = { ...rule, mode: 'copy', target: path.join(out, 'copies') };
  const cp = await pro.applyRule(root, await pro.planRule(root, copyRule));
  check('copy mode copies (checked) and keeps the originals', cp.moved > 0 && fs.existsSync(path.join(root, 'Sarah Smith/2024-03-12 Studio/IMG_001.jpg')) && fs.existsSync(path.join(out, 'copies', 'IMG_001.jpg')));
  // 5.0: undoing a copy run removes only copies that are still the same as an original that is still there.
  const copy = (n) => path.join(out, 'copies', n), listed = JSON.parse(fs.readFileSync(path.join(dataDir, 'photo-moves', `${cp.id}.json`), 'utf8')).done;
  const edited = listed[0], orphan = listed[1];
  fs.appendFileSync(edited.to, 'edited by you'); fs.renameSync(orphan.from, `${orphan.from}.away`);
  const cu = await pro.undoMove(cp.id);
  check('undoing copies keeps an edited copy, and one whose original is gone', fs.existsSync(edited.to) && fs.existsSync(orphan.to) && cu.failed.length === 2 && cu.back === listed.length - 2, JSON.stringify(cu));
  fs.renameSync(`${orphan.from}.away`, orphan.from);
  // A file that could not go back (its place is taken) can be put back later: the run is not closed.
  const retryRun = await pro.applyRule(root, await pro.planRule(root, { ...rule, target: path.join(out, 'again') }));
  const one = JSON.parse(fs.readFileSync(path.join(dataDir, 'photo-moves', `${retryRun.id}.json`), 'utf8')).done[0];
  fs.writeFileSync(one.from, 'in the way');
  const u1 = await pro.undoMove(retryRun.id); fs.unlinkSync(one.from);
  const u2 = await pro.undoMove(retryRun.id).catch(e => ({ error: e.message }));
  check('a file that could not go back goes back when you undo again', u1.failed.length === 1 && u2.back === 1 && fs.existsSync(one.from) && !fs.existsSync(one.to), JSON.stringify([u1, u2]));
  check('…and then the run is undone', !!(await pro.moveHistory()).find(h => h.id === retryRun.id)?.undone);
  // The app closing half-way through a run leaves a list of what was moved, so that can be undone too.
  const moves = path.join(dataDir, 'photo-moves'), earlier = new Set(fs.readdirSync(moves)), halfPlan = await pro.planRule(root, { ...rule, target: path.join(out, 'half') });
  let during = 0;
  const many = { ...halfPlan, items: halfPlan.items.concat(Array.from({ length: 10 }, (_, i) => ({ from: `not-there-${i}.jpg`, to: path.join(out, 'half', `n${i}.jpg`) }))) };
  const half = await pro.applyRule(root, many, { onProgress: () => { const now = fs.readdirSync(moves).find(f => !earlier.has(f)); if (now) during = JSON.parse(fs.readFileSync(path.join(moves, now), 'utf8')).done.length; } });
  check('the list of moved files is on disk while the run is going', during >= Math.min(10, halfPlan.items.length), during);
  await pro.undoMove(half.id);
  check('a target pattern needs a full path', await pro.saveRule({ name: 'x', target: 'relative\\{person}' }).then(() => false, () => true));

  // 7. Reports.
  const rep = await pro.shootReport(root, studio);
  const html = fs.readFileSync(rep.file, 'utf8');
  check('the shoot report: stats, picks, a set per platform, rejects with reasons, contact sheet', /frames/.test(html) && /<h2>Picks<\/h2>/.test(html) && /Instagram feed/.test(html) && /X ·/.test(html) && /Website gallery/.test(html) && /better frame|you rejected it/.test(html) && /Contact sheet/.test(html) && /data:image\/jpeg;base64/.test(html), rep.file);
  const lib = pro.libraryReport(root);
  check('the library report: shoots, people, posted, health (RAW without JPG and so on)', lib.shoots === 3 && lib.people.length >= 3 && lib.posted === 1 && lib.health.outsideLayout >= 1, JSON.stringify({ s: lib.shoots, p: lib.people.length, posted: lib.posted, h: lib.health }));

  photos.closeAll();
  fs.rmSync(base, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  app.exit(failed ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
