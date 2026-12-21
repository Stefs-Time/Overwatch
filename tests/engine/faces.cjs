// Run with: npx electron tests/engine/faces.cjs   (see tests/README.md)
// Photos → People on a library where nothing else has run (4.1 beta 4): the faces module makes every table it
// reads. Before, "people" was only made by Shoots, and opening People first failed with "no such table: people".
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const photos = require('../../electron/photos.cjs');
const faces = require('../../electron/faces.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`); if (!ok) failed++; };
const attempt = (fn) => { try { return { value: fn() }; } catch (e) { return { error: String(e.message || e) }; } };

app.whenReady().then(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-faces-'));
  const root = path.join(base, 'Shoots'); fs.mkdirSync(root, { recursive: true });
  const dataDir = path.join(base, 'appdata'); fs.mkdirSync(dataDir, { recursive: true });
  faces.init({ photos, dataDir });

  const g = attempt(() => faces.groups(root));
  check('People opens on a library where Shoots never ran', !g.error, g.error);
  const c = attempt(() => faces.counts(root));
  check('the counts are all zero', !c.error && c.value.faces === 0 && c.value.people === 0 && c.value.named === 0, JSON.stringify(c));
  const f = attempt(() => faces.forget(root));
  check('Start again works on an empty library', !f.error && f.value.faces === 0, JSON.stringify(f));
  const cols = photos.catalog(root).db.prepare('PRAGMA table_info(people)').all().map(r => r.name).join(',');
  check('"people" has the columns Shoots uses', cols === 'sha1,person,source,at', cols);

  photos.closeAll();
  fs.rmSync(base, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  app.exit(failed ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
