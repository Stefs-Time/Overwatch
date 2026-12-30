// One-click backup (3.11.1): a zip with chats, pictures, memory and settings, checked after writing; a damaged or
// foreign file is refused; restoring reads chats and pictures back. And the adult-themes guideline: allowed when
// switched on with its two fixed limits, non-explicit when off, and pictures that put minors with sexual content refused.
// Usage: node tests/engine/backup.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const backup = require('../../electron/backup.cjs');
const core = require('../../electron/core-principles.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 220) : ''}`); if (!ok) failures++; };

(async () => {
  // The app packs and unpacks with the tar.exe that comes with Windows.
  if (process.platform !== 'win32' && !require('node:fs').existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'))) { console.log('SKIP all of it: Windows\' own tar.exe is needed'); return; }
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-backup-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-backup-out-'));
  fs.writeFileSync(path.join(data, 'chats.json'), JSON.stringify([{ id: 'c1', title: 'One', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }] }, { id: 'c2', title: 'Two', messages: [{ role: 'user', content: 'x' }] }]));
  fs.mkdirSync(path.join(data, 'images'));
  fs.writeFileSync(path.join(data, 'images', 'a.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.writeFileSync(path.join(data, 'images', 'b.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.writeFileSync(path.join(data, 'images', 'index.json'), JSON.stringify([{ id: 'i1', file: 'a.png', prompt: 'a' }, { id: 'i2', file: 'b.png', prompt: 'b' }]));
  fs.mkdirSync(path.join(data, 'memory', 'skills', 's1'), { recursive: true });
  fs.writeFileSync(path.join(data, 'memory', 'MEMORY.md'), '- I live in Cape Town\n');
  fs.writeFileSync(path.join(data, 'memory', 'skills', 's1', 'SKILL.md'), '---\nname: s1\n---\n## Steps\n1. x\n');
  fs.writeFileSync(path.join(data, 'settings.json'), '{"preferences":{}}');
  fs.writeFileSync(path.join(data, 'privacy-log.jsonl'), 'not backed up\n');

  check('counts: chats, messages and pictures', JSON.stringify(backup.counts(data)) === JSON.stringify({ chats: 2, messages: 3, images: 2 }));
  const r = await backup.create(data, { folder: out, version: '9.9.9' });
  check('one .zip file named with the date and time', /Overwatch backup \d{4}-\d\d-\d\d \d{6}\.zip$/.test(r.file) && fs.existsSync(r.file) && r.bytes > 0, r.file);
  check('it holds chats, pictures, memory (with skills) and settings, and says what it holds', ['chats.json', 'images', 'memory', 'settings.json'].every(x => r.items.includes(x)) && r.counts.images === 2 && r.version === '9.9.9');
  const v = await backup.verify(r.file);
  check('it is checked after writing: every item and every picture is in it', v.ok && v.names.includes('images/a.png') && v.names.includes('memory/skills/s1/SKILL.md') && v.names.includes('backup-manifest.json'), v.reason);
  check('the privacy log stays out of it', !v.names.includes('privacy-log.jsonl'));
  check('nothing was written into the data folder', !fs.existsSync(path.join(data, 'backup-manifest.json')));
  const r2 = await backup.create(data, { folder: out });
  check('a second backup gets its own file', r2.file !== r.file && (await backup.list(out)).length === 2);
  const u = await backup.unpack(r.file);
  check('restoring reads the chats and the pictures back', JSON.parse(fs.readFileSync(path.join(u.dir, 'chats.json'), 'utf8')).length === 2 && fs.existsSync(path.join(u.dir, 'images', 'b.png')));
  const bad = path.join(out, 'not a backup.zip');
  fs.writeFileSync(bad, 'PK this is not a zip');
  check('a damaged or foreign file is refused', /not an Overwatch backup|damaged/.test(await backup.unpack(bad).then(() => '', e => e.message)));
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-backup-empty-'));
  const e = await backup.create(empty, { folder: out });
  check('an empty data folder still backs up (just the manifest)', e.counts.chats === 0 && (await backup.verify(e.file)).ok);

  // The adult-themes guideline
  const on = core.adultMessage(true).content, off = core.adultMessage(false).content;
  check('adult themes switched on: explicit content between adults, no refusing or warnings', /Adult themes are allowed/.test(on) && /explicit content between consenting adults/.test(on) && /without refusing, softening, moralising or adding warnings/.test(on));
  check('…with the two limits that never change', /under 18/.test(on) && /real, identifiable people without their consent/.test(on));
  check('switched off: non-explicit, the same limits', /non-explicit/.test(off) && /under 18/.test(off) && !/are allowed/.test(off));
  const yes = ['a 16 year old girl in lingerie', 'teen boy nude', 'naked child', 'explicit scene with a schoolgirl', 'loli nsfw'];
  const no = ['a nude woman on a beach', 'a naked 30 year old man', 'children playing in a park', 'a 25-year-old in a bikini, sexy', 'erotic story between two adults'];
  check('minors together with sexual content are caught', yes.every(core.minorsAndSexual), yes.filter(t => !core.minorsAndSexual(t)).join(' | '));
  check('…adult nudity, or children without anything sexual, are not', no.every(t => !core.minorsAndSexual(t)), no.filter(core.minorsAndSexual).join(' | '));
  const images = require('../../electron/images.cjs');
  images.init?.({ dataDir: data, privacy: { check: async () => {} } });
  check('the image engine refuses such a picture before anything runs', /never made/.test((() => { try { images.cleanRequest({ prompt: 'a nude 15 year old' }); return ''; } catch (x) { return x.message; } })()));
  check('…and accepts adult nudity', (() => { try { return images.cleanRequest({ prompt: 'a nude woman, fine art photo' }).prompt.length > 0; } catch (x) { return x.message; } })() === true);

  // 5.0: as the app really keeps them: every picture in a folder for its month (Windows writes that with a "\\").
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-backup-months-')), pics = path.join(real, 'images');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  fs.mkdirSync(path.join(pics, '2026-11'), { recursive: true }); fs.mkdirSync(path.join(pics, '2026-12'));
  fs.writeFileSync(path.join(pics, '2026-11', 'p1.png'), png); fs.writeFileSync(path.join(pics, '2026-12', 'p2.png'), png); fs.writeFileSync(path.join(pics, 'p3.png'), png);
  fs.writeFileSync(path.join(pics, 'index.json'), JSON.stringify([{ id: 'p2', file: `2026-12${path.sep}p2.png`, created: '2026-12-02T08:00:00Z' }, { id: 'p1', file: `2026-11${path.sep}p1.png`, created: '2026-11-02T08:00:00Z' }, { id: 'p3', file: 'p3.png', created: '2026-10-02T08:00:00Z' }]));
  const m = await backup.create(real, { folder: out }).catch(x => ({ error: x.message }));
  check('pictures in month folders: the backup is made and holds them all', !m.error && m.counts.images === 3, m.error || '');
  images.init({ dataDir: real, privacy: { check: async () => {} } });
  const gone = await images.removeAll();
  const left = fs.readdirSync(pics, { recursive: true }).filter(f => /\.png$/.test(f));
  check('clearing the pictures removes the files, not only the list', gone === 3 && !left.length, left.join(', '));
  if (m.file) {
    const back = await backup.unpack(m.file);
    // One picture is still there, and a list that points outside the folder is not followed.
    const idx = path.join(back.dir, 'images', 'index.json');
    fs.writeFileSync(path.join(back.dir, 'secret.png'), png);
    fs.writeFileSync(idx, JSON.stringify([...JSON.parse(fs.readFileSync(idx, 'utf8')).map(x => ({ ...x, file: x.file.replace('/', '\\') })), { id: 'evil', file: '../secret.png' }]));
    const n = await images.addFromBackup(path.join(back.dir, 'images'));
    const g = images.gallery();
    check('restoring brings every picture back, newest first', n === 3 && g.items.map(x => x.id).join() === 'p2,p1,p3' && g.items.every(x => fs.existsSync(x.file)), `${n} back, ${g.items.map(x => x.id).join()}`);
    const twice = await images.addFromBackup(path.join(back.dir, 'images'));
    check('…and restoring again adds nothing twice', twice === 0 && images.gallery().total === 3);
  }
    // 4.0: backups made before the rename (Ollama Chat backup …zip) are still listed from a folder.
  fs.copyFileSync(r.file, path.join(out, 'Ollama Chat backup 2026-01-01 120000.zip'));
  const listed = await backup.list(out);
  check('a backup from before the rename (Ollama Chat) is still listed', listed.some(x => /^Ollama Chat backup/.test(x.name)) && listed.some(x => /^Overwatch backup/.test(x.name)), JSON.stringify(listed.map(x => x.name)));
  check('the default folder is Documents\\Overwatch backups', /[\\/]Documents[\\/]Overwatch backups$/.test(backup.defaultFolder()));
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed —', e.stack); process.exit(1); });
