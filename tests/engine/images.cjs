// Images (3.4) engine: pinned downloads (size and SHA-256 checked; a wrong file is thrown away; only missing files are
// fetched; stopping), the engine zip unpacked, the stand-in image server for making pictures (txt2img and img2img
// requests, sizes, defaults), the gallery (saved files, the record of each picture, a tampered path refused,
// delete), request checks, and the Sheriff's "picture" wording. Everything runs on local test servers.
// Run: node tests/engine/images.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const images = require('../../electron/images.cjs');
const { IMAGE_ASK } = require('../../electron/sheriff.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 240) : ''}`); if (!ok) failures++; };
const throws = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) || e.message : true; } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// A real 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  // The app packs and unpacks with the tar.exe that comes with Windows.
  if (process.platform !== 'win32' && !require('node:fs').existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'))) { console.log('SKIP all of it: Windows\' own tar.exe is needed'); return; }
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-images-testdata-'));
  const dataDir = path.join(base, 'data'); fs.mkdirSync(dataDir);
  // The engine zip: holds bin/sd-server.exe (a stand-in file), made with Windows' own tar.
  const zdir = path.join(base, 'zip'); fs.mkdirSync(path.join(zdir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(zdir, 'bin', 'sd-server.exe'), 'stand-in');
  const zip = path.join(base, 'engine.zip');
  execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', zdir, 'bin']);
  const files = { '/engine.zip': fs.readFileSync(zip), '/diff.gguf': Buffer.alloc(4000, 1), '/llm.gguf': Buffer.alloc(3000, 2), '/vae.st': Buffer.alloc(1000, 3) };
  const served = [];
  let slow = false;
  const site = http.createServer(async (req, res) => {
    served.push(req.url);
    const body = files[req.url];
    if (!body) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Length': body.length });
    if (slow) { for (let i = 0; i < body.length; i += 200) { res.write(body.subarray(i, i + 200)); await new Promise(r => setTimeout(r, 30)); } res.end(); }
    else res.end(body);
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${site.address().port}`;
  const f = (name, url, flag, role) => ({ role, flag, name, url: at + url, bytes: files[url].length, sha256: sha(files[url]) });
  const manifest = {
    engine: { tag: 'test-1', file: 'engine.zip', url: at + '/engine.zip', bytes: files['/engine.zip'].length, sha256: sha(files['/engine.zip']), exe: 'sd-server.exe', license: 'MIT', source: 'test' },
    packs: [{ id: 'z-image-turbo', label: 'Z-Image Turbo', license: 'Apache 2.0', by: 'test', what: 'test', defaults: { steps: 8, cfg: 1 }, flags: [], files: [f('diff.gguf', '/diff.gguf', '--diffusion-model', 'diffusion'), f('llm.gguf', '/llm.gguf', '--llm', 'text encoder'), f('vae.st', '/vae.st', '--vae', 'VAE')] }]
  };
  const privacyLog = [];
  const privacy = { check: async (url, purpose) => { privacyLog.push(`check ${purpose} ${url}`); return { allowed: true }; }, record: (r) => privacyLog.push(`record ${r.purpose} ${r.reason}`) };
  images.init({ dataDir, privacy });

  // The real list, before anything: pinned and explained.
  let s = images.status();
  check('before anything: not set up, nothing running', !s.ready && !s.engine.installed && !s.packs[0].installed && !s.running);
  check('the real engine is pinned: the Vulkan build for Windows, 31 MB, with its SHA-256', /win-vulkan-x64\.zip$/.test(images.ENGINE.url) && images.ENGINE.bytes === 30956796 && /^[0-9a-f]{64}$/.test(images.ENGINE.sha256) && images.ENGINE.license === 'MIT');
  const real = images.PACKS[0];
  check('the real model pack is Z-Image Turbo: three pinned files, about 6.7 GB, Apache 2.0', real.files.length === 3 && real.files.every(x => /^[0-9a-f]{64}$/.test(x.sha256) && x.bytes > 1e8) && Math.round(real.files.reduce((n, x) => n + x.bytes, 0) / 1e8) === 67 && real.license === 'Apache 2.0', real.files.map(x => x.name).join(', '));
  const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-images-real-'));
  images.init({ dataDir: realDir, privacy });
  check('a stand-in server or download list is refused outside test profiles', await throws(() => images.setTest({ server: 'http://127.0.0.1:1' }), /Only on test profiles/) === true);
  images.init({ dataDir, privacy });
  fs.rmSync(realDir, { recursive: true, force: true });

  images.setTest({ manifest });
  // Downloads
  const progress = [];
  s = await images.download('engine', (p) => progress.push(p));
  check('the engine downloads, is checked, and is unpacked (the zip itself is removed)', s.engine.installed && !fs.existsSync(path.join(dataDir, 'image-engine', 'engine.zip')) && fs.existsSync(path.join(dataDir, 'image-engine', 'test-1', 'bin', 'sd-server.exe')));
  check('Privacy Guard is asked first and the download is logged', privacyLog[0] === `check model-download ${at}` && privacyLog.some(l => /record model-download Image engine downloaded at your request/.test(l)), privacyLog.join(' | '));
  check('progress is reported, and the end', progress.some(p => p.done > 0 && p.total === manifest.engine.bytes) && progress.at(-1).finished);
  // A file that does not match its checksum is thrown away.
  const bad = JSON.parse(JSON.stringify(manifest)); bad.packs[0].files[1].sha256 = '0'.repeat(64);
  images.setTest({ manifest: bad });
  const err = await throws(() => images.download('z-image-turbo'), /did not match its published size and checksum/);
  check('a file that does not match its checksum is refused and thrown away', err === true && !fs.existsSync(path.join(dataDir, 'image-models', 'z-image-turbo', 'llm.gguf')) && !fs.existsSync(path.join(dataDir, 'image-models', 'z-image-turbo', 'llm.gguf.part')), err);
  check('…the file before it, which matched, is kept', fs.existsSync(path.join(dataDir, 'image-models', 'z-image-turbo', 'diff.gguf')));
  check('…and the pack is not ready', !images.status().packs[0].installed);
  // A file bigger than it should be is stopped.
  const big = JSON.parse(JSON.stringify(manifest)); big.packs[0].files[1].bytes = 100;
  images.setTest({ manifest: big });
  check('a file larger than published is stopped while downloading', await throws(() => images.download('z-image-turbo'), /larger than expected/));
  // Again with the right list: only the missing files are fetched.
  images.setTest({ manifest });
  served.length = 0;
  s = await images.download('z-image-turbo');
  check('starting again fetches only what is missing; then it is ready', s.ready && s.packs[0].installed && !served.includes('/diff.gguf') && served.includes('/llm.gguf') && served.includes('/vae.st'), served.join(','));
  // Stopping a download.
  await images.remove('z-image-turbo');
  check('removing the model deletes its files', !fs.existsSync(path.join(dataDir, 'image-models', 'z-image-turbo')) && !images.status().packs[0].installed);
  slow = true;
  const running = images.download('z-image-turbo');
  await new Promise(r => setTimeout(r, 150));
  check('while it runs, status shows the download', !!images.status().packs[0].downloading);
  images.cancel('z-image-turbo');
  check('Stop ends it, saying that starting again continues', await throws(() => running, /continues from the finished files/));
  slow = false;
  await images.download('z-image-turbo');

  // Making pictures with a stand-in image server.
  const calls = [];
  const sd = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { const body = b ? JSON.parse(b) : {}; calls.push({ url: req.url, body }); const n = body.batch_size || 1; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ images: Array.from({ length: n }, () => PNG.toString('base64')), info: JSON.stringify({ all_seeds: Array.from({ length: n }, (_, i) => 1000 + i) }) })); }); });
  await new Promise(r => sd.listen(0, '127.0.0.1', r));
  images.setTest({ server: `http://127.0.0.1:${sd.address().port}` });
  const notes = [];
  const r = await images.generate({ prompt: '  A lighthouse   at sunset ', width: 1000, height: 700, count: 2 }, { onProgress: (p) => notes.push(p.stage) });
  const call = calls.at(-1);
  check('a picture request goes to txt2img with the description, sizes rounded to 64, the model\'s steps and guidance', call.url === '/sdapi/v1/txt2img' && call.body.prompt === 'A lighthouse at sunset' && call.body.width === 1024 && call.body.height === 704 && call.body.steps === 8 && call.body.cfg_scale === 1 && call.body.batch_size === 2 && call.body.seed === -1, JSON.stringify(call.body));
  check('two pictures are saved as PNG files in the gallery, with their seeds', r.images.length === 2 && r.images.every(x => fs.readFileSync(x.file).equals(PNG)) && r.images[0].seed === 1000 && r.images[1].seed === 1001);
  check('progress: starting, making, done', notes.join() === 'starting,making,done', notes.join());
  const g = images.gallery();
  check('the gallery lists them newest first, with how each was made', g.total === 2 && g.items[0].prompt === 'A lighthouse at sunset' && g.items[0].model === 'Z-Image Turbo' && g.items[0].steps === 8 && g.items[0].by === 'you');
  check('a picture is read back as a data URL', /^data:image\/png;base64,/.test(await images.dataUrl(g.items[0].id)));
  const from = await images.generate({ prompt: 'the same, at night', from: g.items[0].id, strength: 0.45, by: 'assistant' });
  const c2 = calls.at(-1);
  check('"Start from this" sends the picture to img2img with how much may change', c2.url === '/sdapi/v1/img2img' && c2.body.init_images?.[0] === PNG.toString('base64') && c2.body.denoising_strength === 0.45, JSON.stringify({ url: c2.url, strength: c2.body.denoising_strength }));
  check('…and records where it started from, and that the assistant made it', from.images[0].from === g.items[0].id && from.images[0].by === 'assistant');
  // Checks on a request
  check('an empty description is refused', await throws(() => images.generate({ prompt: '   ' }), /Describe the picture/));
  const clean = images.cleanRequest({ prompt: 'x', width: 99999, height: 10, count: 9, steps: 500, seed: -5 });
  check('sizes, count, steps and seed are kept within limits', clean.width === 1536 && clean.height === 256 && clean.count === 4 && clean.steps === 60 && clean.seed === -1);
  // A tampered gallery record pointing outside the gallery is refused.
  const idx = path.join(dataDir, 'images', 'index.json');
  const list = JSON.parse(fs.readFileSync(idx, 'utf8')); list.unshift({ id: 'evil', file: '..\\..\\outside.txt', prompt: 'x' }); fs.writeFileSync(idx, JSON.stringify(list));
  fs.writeFileSync(path.join(base, 'outside.txt'), 'secret');
  check('a gallery record pointing outside the gallery is refused', await throws(() => images.dataUrl('evil'), /outside the gallery/));
  // Delete (here with a stand-in for the Recycle Bin)
  const trashed = [];
  await images.removeImage(g.items[1].id, async (file) => { trashed.push(file); fs.rmSync(file); });
  check('delete hands the file to the Recycle Bin and takes it out of the gallery', trashed.length === 1 && !images.gallery().items.some(x => x.id === g.items[1].id));
  // One at a time
  const slowSd = http.createServer((req, res) => setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ images: [PNG.toString('base64')] })); }, 400));
  await new Promise(rr => slowSd.listen(0, '127.0.0.1', rr));
  images.setTest({ server: `http://127.0.0.1:${slowSd.address().port}` });
  const first = images.generate({ prompt: 'one' });
  await new Promise(rr => setTimeout(rr, 50));
  check('one picture at a time: a second request while busy is refused', await throws(() => images.generate({ prompt: 'two' }), /being made right now/));
  await first;
  // A server that answers with something that is not a picture
  const junk = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ images: [Buffer.from('<html>not a picture</html>'.repeat(10)).toString('base64')] })); });
  await new Promise(rr => junk.listen(0, '127.0.0.1', rr));
  images.setTest({ server: `http://127.0.0.1:${junk.address().port}` });
  check('an answer that is not a picture is refused, not saved', await throws(() => images.generate({ prompt: 'x' }), /not a picture/));

  // The Sheriff's wording for "make a picture"
  const yes = ['draw a cat on a skateboard', 'Draw me a lighthouse', 'make me a logo for my shop', 'generate an image of a sunset', 'create 3 pictures of dogs', 'paint a watercolour of Cape Town', 'design a poster for the event'];
  const no = ['can you draw up a contract', 'draw a conclusion from this data', 'what is in this image?', 'sketch out the plan', 'make a table of sales', 'describe the picture I attached'];
  check('asking for a picture is recognised', yes.every(t => IMAGE_ASK.test(t)), yes.filter(t => !IMAGE_ASK.test(t)).join('; '));
  check('…and other uses of the words are not', no.every(t => !IMAGE_ASK.test(t)), no.filter(t => IMAGE_ASK.test(t)).join('; '));

  for (const srv of [site, sd, slowSd, junk]) srv.close();
  try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed —', e.stack); process.exit(1); });
