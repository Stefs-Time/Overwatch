// Run with: node tests/engine/ask-scale.cjs   (see tests/README.md)
// Ask at scale (4.0, PLAN-4 phase 10): 25 000 photos, 5 000 mails and 15 000 code files in one index (made-up rows,
// temp folder). Indexing time, an unchanged refresh (nothing rewritten), a search across everything and in one desk,
// and the index size on disk, each against a limit.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ask = require(path.join(__dirname, '..', '..', 'electron', 'ask.cjs'));
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-askscale-'));
  const words = 'beach wedding garden studio portrait family birthday sunset market church river mountain city night party school office farm forest lake'.split(' ');
  const people = 'Sarah Thabo Ann Piet Lerato Johan Zanele Mike Priya Sipho'.split(' ');
  const pick = (i, list, k = 1) => list[(i * 7919 + k * 104729) % list.length];
  const photos = Array.from({ length: 25000 }, (_, i) => ({ key: `p:${i}`, title: `IMG_${String(i).padStart(5, '0')}.jpg`, text: `${pick(i, words)} ${pick(i, words, 2)} with ${pick(i, people)} and ${pick(i, people, 3)}. Shoot ${pick(i, words, 4)} ${2015 + (i % 11)}.`, date: `${2015 + (i % 11)}-0${1 + (i % 9)}-1${i % 9}`, link: { type: 'photo', rel: `p${i}.jpg` } }));
  const mails = Array.from({ length: 5000 }, (_, i) => ({ key: `m:${i}`, title: `${pick(i, ['Invoice', 'Quote', 'Meeting', 'Order', 'Delivery'])} ${1000 + i}`, text: `From ${pick(i, people)} <x${i}@example.test>. Folder INBOX.`, date: '2026-12-01', link: { type: 'mail', uid: i } }));
  const code = Array.from({ length: 15000 }, (_, i) => ({ key: `c:${i}`, title: `src/mod${i % 300}/file${i}.js`, text: `function handle${pick(i, words)}${i}() { return parse${pick(i, words, 5)}(input); } // ${pick(i, words, 6)}`, date: '', link: { type: 'file', rel: `file${i}.js` } }));
  let now = Date.parse('2026-12-17T08:00:00Z');
  ask.init({ dataDir: dir, now: () => now, providers: { photos: async () => photos, mail: async () => mails, code: async () => code }, documents: async () => [], embed: { model: () => '' } });

  let t = Date.now();
  const first = await ask.refresh({ force: true });
  const indexMs = Date.now() - t;
  check('45 000 rows indexed in under 60 s', first.photos.added === 25000 && first.mail.added === 5000 && first.code.added === 15000 && indexMs < 60000, `${(indexMs / 1000).toFixed(1)} s`);
  t = Date.now();
  const again = await ask.refresh({ force: true });
  const refreshMs = Date.now() - t;
  check('an unchanged refresh rewrites nothing, in under 15 s', again.photos.changed === 0 && again.photos.added === 0 && again.code.changed === 0 && refreshMs < 15000, `${(refreshMs / 1000).toFixed(1)} s`);
  const times = [];
  let hits = [];
  for (const q of ['Sarah at the beach', 'invoice from Piet', 'where is the parse river function', 'wedding photos 2019', 'Thabo birthday party']) { t = Date.now(); hits = await ask.query(q, { limit: 8 }); times.push(Date.now() - t); }
  const worst = Math.max(...times);
  check('a search across everything takes under 400 ms (worst of 5)', worst < 400, `${times.join(', ')} ms`);
  t = Date.now(); const one = await ask.query('Thabo wedding river', { desks: ['photos'], limit: 8 }); const oneMs = Date.now() - t;
  check('a search in one desk puts the photo with every word first, fast', one.length > 0 && one.every(h => h.desk === 'photos') && /Thabo/.test(one[0].snippet) && /wedding/.test(one[0].snippet) && /river/.test(one[0].snippet) && oneMs < 300, `${oneMs} ms, ${one.length} hits`);
  const size = fs.readdirSync(dir).filter(f => /^ask/.test(f)).reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
  check('the index on disk stays small (under 60 MB for 45 000 rows)', size < 60 * 1024 * 1024, `${(size / 1048576).toFixed(1)} MB`);
  ask.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
