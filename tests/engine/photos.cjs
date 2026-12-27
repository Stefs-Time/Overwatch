// Photo library engine, on generated photographs: scan, exact and near duplicates, the keeper rule, metadata hints,
// tagging lanes (a refusing lane hands over to another), search, stats, sort plans and moving duplicates.
// Run with: npx electron tests/engine/photos.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, nativeImage } = require('electron');
const photos = require('../../electron/photos.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };

// A test photograph: a gradient with a pattern, so the difference hash has something to measure.
function picture(width, height, seed) {
  const px = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, v = Math.floor(((x * (seed + 1) + y * (7 - seed)) / (width + height)) * 255) % 256;
    px[i] = (v + seed * 40) % 256; px[i + 1] = (255 - v) % 256; px[i + 2] = (v * 2 + seed * 13) % 256; px[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(px, { width, height });
}

app.whenReady().then(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-photos-'));
  const write = (rel, img) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), img.toJPEG(90)); };
  const a = picture(1200, 800, 1), b = picture(1200, 800, 4), c = picture(900, 1200, 6);
  write('shoot/IMG_001.jpg', a);
  write('backup/IMG_001.jpg', a);                                  // exact copy in a backup folder
  write('shoot/IMG_001 (1).jpg', a.resize({ width: 600 }));        // a smaller near copy
  write('shoot/IMG_002.jpg', b);
  write('phone/Screenshot_20260101.jpg', c);                       // named like a screenshot
  fs.writeFileSync(path.join(root, 'shoot', 'notes.txt'), 'not a photo');

  // Scan.
  let r = await photos.scan(root);
  check('scan finds the photos (not the text file)', r.files === 5 && r.read === 5, JSON.stringify(r));
  r = await photos.scan(root);
  check('a second scan reads nothing that has not changed', r.read === 0, JSON.stringify(r));
  const st = photos.stats(root);
  check('stats count unique photos', st.files === 5 && st.unique === 4, JSON.stringify({ files: st.files, unique: st.unique }));

  // Duplicates.
  const d = photos.duplicates(root);
  check('exact copies are grouped, keeping the one outside "backup"', d.exact.length === 1 && d.exact[0].keep.rel === path.join('shoot', 'IMG_001.jpg'), d.exact[0]?.keep.rel);
  check('a resized copy is found as a near duplicate, keeping the larger', d.near.length === 1 && d.near[0].keep.width === 1200 && d.near[0].extras[0].width === 600, JSON.stringify(d.near.map(g => [g.keep.rel, g.extras.map(x => x.rel), g.distance])));
  check('different photos are not duplicates', !d.near.some(g => [g.keep, ...g.extras].some(x => x.rel.includes('IMG_002'))));
  const ng = photos.nearGroups([{ rel: 'a', phash: '0000000000000001', width: 100, height: 100 }, { rel: 'b', phash: '0000000000000003', width: 100, height: 100 }], 10);
  check('flat pictures (almost empty fingerprints) are never near copies', ng.length === 0);
  const ng2 = photos.nearGroups([{ rel: 'a', phash: 'f0f0f0f0a5a5a5a5', width: 1200, height: 800, bytes: 9 }, { rel: 'b', phash: 'f0f0f0f0a5a5a5a4', width: 800, height: 1200, bytes: 8 }], 10);
  check('a different shape is not a near copy', ng2.length === 0);
  const ng3 = photos.nearGroups([{ rel: 'a', phash: 'f0f0f0f0a5a5a5a5', width: 1200, height: 800, bytes: 9 }, { rel: 'b', phash: 'f0f0f0f0a5a5a5a4', width: 600, height: 400, bytes: 8 }], 10);
  check('a resized copy (same shape) still is', ng3.length === 1);
  check('hamming distance', photos.hamming('ffffffffffffffff', 'fffffffffffffff0') === 4 && photos.hamming('0000000000000000', '0000000000000000') === 0);

  // Metadata hints.
  check('a screenshot by name is certain', photos.metadataHint({ name: 'screenshot_2026.png', camera: '', width: 10, height: 10 }).certain === true);
  check('a screen-shaped image with no camera is a screenshot', photos.metadataHint({ name: 'x.png', camera: '', width: 1170, height: 2532 }).kind === 'screenshot');
  check('a phone photo is only a hint', photos.metadataHint({ name: 'img.jpg', camera: 'Apple iPhone 15', width: 4000, height: 3000 }).certain === false);

  // Normalising loose model answers onto the vocabulary.
  const n = photos.normalise({ kind: 'Portfolio', genre: 'Portraiture', mood: 'Moody, warm', lighting: 'golden hour', portfolio_score: '4.4', keywords: ['Bride', 'Veil'] });
  check('loose answers are mapped onto the vocabulary', n.kind === 'portfolio' && n.genre === 'portrait' && n.mood.join() === 'moody,warm' && n.lighting[0] === 'golden-hour' && n.score === 4 && n.keywords.join() === 'bride,veil', JSON.stringify(n));
  check('values off the lists are dropped', photos.normalise({ genre: 'spaceship' }).genre === null);

  // Tagging: one lane refuses everything, the other answers; the refused photos must be handed over, not lost.
  const calls = { refuser: 0, tagger: 0 };
  photos.init({
    ollamaFetch: async (_route, opts) => {
      const body = JSON.parse(opts.body);
      calls[body.model]++;
      const content = body.model === 'refuser' ? "I'm sorry, I can't help with that image." : JSON.stringify({ kind: 'portfolio', genre: 'portrait', mood: ['warm'], portfolio_score: 4, technical_quality: 4, keywords: ['test'] });
      return { ok: true, json: async () => ({ message: { content } }) };
    },
    privacy: { check: async () => {} }
  });
  r = await photos.tag(root, { lanes: [{ kind: 'local', label: 'refuser', model: 'refuser', concurrency: 1 }, { kind: 'local', label: 'tagger', model: 'tagger', concurrency: 1 }] });
  check('every unique readable photo is tagged, except the near copy (it waits for a decision)', r.ok === r.total && r.failed === 0 && r.total === 3 && r.heldBack === 1, JSON.stringify(r));
  check('a refusal is handed to the other lane', calls.tagger >= 2 && r.lanes.find(l => l.label === 'tagger').ok >= 2, JSON.stringify(calls));
  check('a certain screenshot is tagged from its metadata, with no model call', photos.search(root, { kind: 'screenshot' }).length === 1 && r.metadataOnly === 1);
  r = await photos.tag(root, { lanes: [{ kind: 'local', label: 'tagger', model: 'tagger' }] });
  check('a second run still leaves the near copy alone', r.total === 0 && r.heldBack === 1, JSON.stringify(r));

  // Your decisions about copies.
  const nearRel = photos.duplicates(root).near[0].extras[0].rel;
  let s1 = photos.stats(root);
  check('the near copy is counted as waiting, not as "not tagged"', s1.waiting === 1 && s1.heldBack === 1 && s1.untagged === 0, JSON.stringify({ w: s1.waiting, h: s1.heldBack, u: s1.untagged }));
  photos.decide(root, [nearRel], 'skip');
  check('"Leave untagged": no longer waiting, still not tagged', photos.duplicates(root).waiting === 0 && photos.duplicates(root).skipped === 1 && (await photos.tag(root, { lanes: [{ kind: 'local', label: 'tagger', model: 'tagger' }] })).total === 0);
  photos.decide(root, [nearRel], 'tag');
  r = await photos.tag(root, { lanes: [{ kind: 'local', label: 'tagger', model: 'tagger' }] });
  check('"Tag anyway": the next run tags it', r.total === 1 && r.ok === 1 && r.heldBack === 0 && photos.search(root, { tagged: true }).some(x => x.rel === nearRel), JSON.stringify(r));
  photos.decide(root, [nearRel], 'distinct');
  check('"Not a duplicate": it leaves the group, and the group is gone', photos.duplicates(root).near.length === 0);
  photos.decide(root, [nearRel], '');
  const back = photos.duplicates(root);
  check('clearing the decision brings it back as a waiting near copy (nothing else changes)', back.near.length === 1 && back.near[0].extras[0].decision === '' && back.waiting === 1);
  photos.decide(root, [nearRel], 'tag');
  check('an unknown decision is refused', (() => { try { photos.decide(root, [nearRel], 'delete'); return false; } catch { return true; } })());
  r = await photos.tag(root, { lanes: [{ kind: 'local', label: 'tagger', model: 'tagger' }] });
  check('with everything decided, a run has nothing left to tag', r.total === 0 && r.heldBack === 0);

  // Stop early when nothing works.
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-photos-'));
  for (let i = 0; i < 7; i++) fs.writeFileSync(path.join(root2, `p${i}.jpg`), picture(300, 200, i).toJPEG(80));
  await photos.scan(root2);
  let stopped = '';
  try { await photos.tag(root2, { lanes: [{ kind: 'local', label: 'refuser', model: 'refuser' }] }); } catch (e) { stopped = e.message; }
  check('a run where nothing works stops after five photos', /first five photos all failed/.test(stopped) && calls.refuser < 20, stopped);

  // Search and sort.
  check('search by kind and score (the smaller near copy is its own photo)', photos.search(root, { kind: 'portfolio', minScore: 4 }).length === 3);
  check('exact copies collapse to their keeper in search', photos.search(root, {}).filter(x => x.name === 'IMG_001.jpg').length === 1);
  check('a target inside the library is warned about', /inside the photo library/.test(photos.planSort(root, { by: 'kind', outDir: path.join(root, 'Sorted') }).warning));
  const out = path.join(root, '_sorted');
  const plan = photos.planSort(root, { by: 'kind/genre', outDir: out, mode: 'copy' });
  check('a sort plan lists folders and counts; _sorted is not warned about', plan.folders.some(([f]) => f === path.join('portfolio', 'portrait')) && plan.items === 4 && !plan.warning, JSON.stringify(plan.folders));
  // 3.3: the preview as the new folder layout
  const tree = photos.planTree(plan);
  const portfolio = tree.children.find(c => c.name === 'portfolio');
  check('the preview tree nests folders (kind, then genre) with counts that add up', tree.count === plan.items && portfolio && portfolio.children.some(c => c.name === 'portrait') && portfolio.count === portfolio.children.reduce((n, c) => n + c.count, 0), JSON.stringify(tree).slice(0, 200));
  const leaf = portfolio.children.find(c => c.name === 'portrait');
  check('each folder shows example files with where they come from', leaf.samples.length >= 1 && leaf.samples.every(s => s.name && s.from && !path.isAbsolute(s.from)), JSON.stringify(leaf.samples));
  const big = photos.planTree({ plan: Array.from({ length: 50 }, (_, i) => ({ from: `a/${i}.jpg`, to: path.join(out, `f${i}`, `${i}.jpg`), bucket: `f${i}` })) }, { maxFolders: 10, samples: 2 });
  check('a big layout is cut to the biggest folders, saying how many more', big.children.length === 10 && big.more === 40);
  const many = photos.planTree({ plan: Array.from({ length: 9 }, (_, i) => ({ from: `a/${i}.jpg`, to: path.join(out, 'one', `${i}.jpg`), bucket: 'one' })) }, { samples: 3 });
  check('at most a few examples per folder', many.children[0].samples.length === 3 && many.children[0].files === 9);
  const applied = await photos.applyPlan(root, plan);
  check('copying files them into the folders, keeping the originals', applied.done === 4 && fs.existsSync(path.join(out, 'portfolio', 'portrait', 'IMG_002.jpg')) && fs.existsSync(path.join(root, 'shoot', 'IMG_002.jpg')));
  const again = await photos.applyPlan(root, plan);
  check('nothing is overwritten', again.done === 0 && again.skipped === 4);

  // 5.0: the gallery listing (every match, in the order asked for) and your own tags.
  const pro = require('../../electron/photo-pro.cjs');
  pro.init({ photos, dataDir: root });
  let g = photos.gallery(root, { sort: 'name', dir: 'asc' });
  check('the gallery lists every match once (exact copies as their keeper)', g.count === photos.search(root, {}).length && g.count === 4 && new Set(g.rows.map(x => x.sha1)).size === 4, g.count);
  check('ordered by file name, A to Z', g.rows.map(x => x.name).join() === [...g.rows.map(x => x.name)].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1).join(), g.rows.map(x => x.name).join());
  check('…and turned round', photos.gallery(root, { sort: 'name', dir: 'desc' }).rows.map(x => x.name).join() === g.rows.map(x => x.name).reverse().join());
  const one = g.rows.find(x => x.rel === path.join('shoot', 'IMG_001.jpg')), two = g.rows.find(x => x.name === 'IMG_002.jpg');
  check('a photo with an exact copy says so, a near copy is marked', one?.copies === 2 && g.rows.some(x => x.near) && two.copies === 1 && !two.near, JSON.stringify(g.rows.map(x => [x.name, x.copies, x.near])));
  check('"only photos with copies" leaves the rest out', photos.gallery(root, { filters: { copies: true } }).rows.every(x => x.copies > 1 || x.near) && !photos.gallery(root, { filters: { copies: true } }).rows.some(x => x.name === 'IMG_002.jpg'));
  check('each row carries its size for the layout', g.rows.every(x => x.w > 0 && x.h > 0));
  check('an unknown order falls back to date taken', photos.gallery(root, { sort: 'DROP TABLE' }).sort === 'taken');
  pro.rate(root, [two.sha1], { stars: 5 });
  check('ordered by your stars, the rated photo comes first', photos.gallery(root, { sort: 'stars' }).rows[0].name === 'IMG_002.jpg' && photos.gallery(root, { sort: 'stars' }).rows[0].stars === 5);
  const set = photos.setTag(root, [two.sha1, 'not-a-photo'], '  Client   Proofs ', true);
  check('your own tag is tidied and put only on photos in the library', set.tag === 'client proofs' && set.changed === 1, JSON.stringify(set));
  check('the tag shows on the photo and in the list of your tags', photos.gallery(root).rows.find(x => x.sha1 === two.sha1).tags.join() === 'client proofs' && photos.myTags(root)[0].tag === 'client proofs' && photos.myTags(root)[0].n === 1);
  check('filter by your tag, and Words finds it too', photos.gallery(root, { filters: { mytag: 'client proofs' } }).count === 1 && photos.search(root, { text: 'proofs' }).length === 1 && photos.search(root, { keyword: 'client proofs' }).length === 1);
  check('adding the same tag twice changes nothing', photos.setTag(root, [two.sha1], 'client proofs', true).changed === 0);
  check('an empty tag is refused', (() => { try { photos.setTag(root, [two.sha1], '  ', true); return false; } catch (e) { return /Type a tag/.test(e.message); } })());
  check('your tags go into the XMP sidecar keywords', /<rdf:li>client proofs<\/rdf:li>/.test(pro.xmpFor({ tag: null, mine: ['client proofs'] }, [])));
  check('the viewer is told a photo\'s own tags', (await pro.view(root, two.rel)).tags.join() === 'client proofs');
  check('taking the tag off again', photos.setTag(root, [two.sha1], 'Client Proofs', false).changed === 1 && photos.gallery(root, { filters: { mytag: 'client proofs' } }).count === 0 && !photos.myTags(root).length);
  pro.rate(root, [two.sha1], { stars: null });

  // Moving duplicates aside.
  const moved = await photos.moveDuplicates(root, photos.duplicates(root).exact);
  check('extra copies go to _duplicates, nothing deleted', moved.moved === 1 && fs.existsSync(path.join(root, '_duplicates', 'backup', 'IMG_001.jpg')) && !fs.existsSync(path.join(root, 'backup', 'IMG_001.jpg')));
  r = await photos.scan(root);
  check('_duplicates and _sorted are not scanned again', photos.stats(root).files === 4 && !photos.search(root, {}).some(x => x.rel.startsWith('_duplicates')), JSON.stringify(r));
  check('a thumbnail is made and cached', /^data:image\/jpeg;base64,/.test(await photos.thumbnail(root, path.join('shoot', 'IMG_002.jpg'))) && fs.existsSync(path.join(root, '.photos', '_thumbs')));

  // Choosing a tagging model.
  const pick = photos.pickTagger([{ name: 'moondream:latest', capabilities: ['vision'] }, { name: 'gemma3:4b', capabilities: ['vision'] }, { name: 'qwen3-vl:4b', capabilities: ['vision'] }, { name: 'llama3.2', capabilities: ['tools'] }]);
  check('the best installed tagger is chosen, never moondream', pick === 'qwen3-vl:4b', pick);
  const pick2 = photos.pickTagger([{ name: 'qwen3-vl:4b', capabilities: ['vision', 'thinking'] }, { name: 'gemma3:4b', capabilities: ['vision'] }]);
  check('a model that answers straight away is preferred over one that thinks first', pick2 === 'gemma3:4b', pick2);
  const pick3 = photos.pickTagger([{ name: 'qwen3-vl:4b', capabilities: ['vision', 'thinking'] }, { name: 'moondream', capabilities: ['vision'] }]);
  check('…but a thinking model is used when it is the only one', pick3 === 'qwen3-vl:4b', pick3);
  photos.close(root);
  check('closing a catalogue frees the folder', (() => { try { fs.renameSync(path.join(root, '.photos'), path.join(root, '.photos-moved')); fs.renameSync(path.join(root, '.photos-moved'), path.join(root, '.photos')); return true; } catch { return false; } })());
  photos.closeAll();
  fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(root2, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  app.exit(failed ? 1 : 0);
});
