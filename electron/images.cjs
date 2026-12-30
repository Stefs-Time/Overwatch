// Images (3.4): making pictures on this computer with stable-diffusion.cpp (MIT, github.com/leejet/stable-diffusion.cpp),
// its Vulkan build, on the graphics card Ollama already uses through Vulkan (Intel Arc, AMD, NVIDIA).
//   - Nothing is downloaded by itself. The Images page offers the engine (31 MB) and a model pack (Z-Image Turbo,
//     about 6.7 GB, Apache 2.0); the user presses Download. Every file is pinned: exact address, size and SHA-256,
//     checked before it is used. A file that does not match is thrown away.
//   - The engine runs as a local server (sd-server.exe) on 127.0.0.1, only while pictures are being made; it stops
//     after a few idle minutes so the graphics memory goes back to Ollama. Idle Ollama models are unloaded first.
//   - Prompts and pictures never leave the computer. Pictures are kept in the data folder (images/), with a small
//     record of how each was made (prompt, size, steps, seed, model).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');

// ---------- what can be downloaded (pinned) ----------
const ENGINE = {
  tag: 'master-1127-79dc7ca',
  file: 'sd-master-79dc7ca-bin-win-vulkan-x64.zip',
  url: 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1127-79dc7ca/sd-master-79dc7ca-bin-win-vulkan-x64.zip',
  bytes: 30956796,
  sha256: 'cc504eabda2001367ab21d752b27da60a884e7c5c61f84d79e006b5ea4e5dc9f',
  exe: 'sd-server.exe',
  license: 'MIT', source: 'github.com/leejet/stable-diffusion.cpp'
};
const HF = (repo, file) => `https://huggingface.co/${repo}/resolve/main/${file}`;
const PACKS = [
  {
    id: 'z-image-turbo', label: 'Z-Image Turbo', license: 'Apache 2.0', by: 'Tongyi-MAI (Alibaba)',
    what: 'Fast, sharp pictures from a description in 8 steps. Good at photos, people and text in pictures.',
    defaults: { steps: 8, cfg: 1 }, flags: ['--offload-to-cpu'],
    files: [
      { role: 'diffusion', flag: '--diffusion-model', name: 'z_image_turbo-Q4_K.gguf', repo: 'leejet/Z-Image-Turbo-GGUF', bytes: 3864250304, sha256: '14b375ab4f226bc5378f68f37e899ef3c2242b8541e61e2bc1aff40976086fbd' },
      { role: 'text encoder', flag: '--llm', name: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF', bytes: 2497281120, sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597' },
      { role: 'VAE', flag: '--vae', name: 'ae.safetensors', repo: 'Comfy-Org/z_image_turbo', path: 'split_files/vae/ae.safetensors', bytes: 335304388, sha256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38' }
    ]
  }
];
const SIZES = [[1024, 1024], [768, 1024], [1024, 768], [512, 512], [832, 1216], [1216, 832]];
const IDLE_MS = 5 * 60 * 1000;
const START_TIMEOUT_MS = 240000;

let deps = {};
let dir = { engine: '', models: '', gallery: '' };
let manifest = { engine: ENGINE, packs: PACKS };
const downloads = new Map();   // kind -> { controller, done, total, file }
let server = null;             // { proc, port, pack, url, idleTimer, log: [] }
let testServer = '';           // tests: an image server to use instead of starting the engine

function init(options) {
  deps = options;
  dir.engine = path.join(options.dataDir, 'image-engine');
  dir.models = path.join(options.dataDir, 'image-models');
  dir.gallery = path.join(options.dataDir, 'images');
  testing = /testdata/i.test(options.dataDir);
}
// Test profiles only: a stand-in image server, and a stand-in download list (files on a local test server).
let testing = false;
function setTest({ server: url, manifest: m } = {}) {
  if (!testing) throw new Error('Only on test profiles.');
  if (url !== undefined) testServer = String(url || '');
  if (m !== undefined) manifest = m ? m : { engine: ENGINE, packs: PACKS };
  return status();
}
const packById = (id) => { const p = manifest.packs.find(x => x.id === id); if (!p) throw new Error('Unknown image model.'); return p; };
const engineDir = () => path.join(dir.engine, manifest.engine.tag);
const fileUrl = (f) => f.url || HF(f.repo, f.path || f.name);
const modelPath = (pack, f) => path.join(dir.models, pack.id, f.name);
function findExe() {
  // The zip may hold the programs at its top or in a folder.
  const root = engineDir();
  if (!fs.existsSync(root)) return '';
  const stack = [root];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isFile() && e.name.toLowerCase() === manifest.engine.exe.toLowerCase()) return path.join(d, e.name);
      if (e.isDirectory()) stack.push(path.join(d, e.name));
    }
  }
  return '';
}
const engineInstalled = () => !!testServer || !!findExe();
const fileReady = (pack, f) => { try { return fs.statSync(modelPath(pack, f)).size === f.bytes; } catch { return false; } };
const packInstalled = (pack) => !!testServer || pack.files.every(f => fileReady(pack, f));

function status() {
  const dl = (k) => { const d = downloads.get(k); return d ? { done: d.done, total: d.total, file: d.file } : null; };
  return {
    engine: { installed: engineInstalled(), tag: manifest.engine.tag, bytes: manifest.engine.bytes, license: manifest.engine.license, source: manifest.engine.source, downloading: dl('engine') },
    packs: manifest.packs.map(p => ({ id: p.id, label: p.label, license: p.license, by: p.by, what: p.what, defaults: p.defaults, installed: packInstalled(p), bytes: p.files.reduce((n, f) => n + f.bytes, 0), files: p.files.map(f => ({ role: f.role, name: f.name, bytes: f.bytes, source: f.repo ? `huggingface.co/${f.repo}` : '', ready: !!testServer || fileReady(p, f) })), downloading: dl(p.id) })),
    running: !!server?.ready, starting: !!server && !server.ready, sizes: SIZES, ready: engineInstalled() && manifest.packs.some(packInstalled), test: !!testServer
  };
}

// ---------- downloading (only when asked) ----------
async function fetchTo(url, target, expect, onChunk, signal) {
  const temp = `${target}.part`;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const response = await (deps.fetch || fetch)(url, { signal, redirect: 'follow', headers: { 'User-Agent': 'Overwatch' } });
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}) for ${path.basename(target)}.`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(temp);
  let got = 0;
  try {
    const reader = response.body.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > expect.bytes) throw new Error(`${path.basename(target)} is larger than expected; stopped.`);
      hash.update(value);
      if (!out.write(value)) await new Promise(r => out.once('drain', r));
      onChunk(value.length);
    }
  } catch (e) { out.destroy(); await fsp.rm(temp, { force: true }); throw e; }
  await new Promise(r => out.end(r));
  const sum = hash.digest('hex');
  if (got !== expect.bytes || sum !== expect.sha256) {
    await fsp.rm(temp, { force: true });
    throw new Error(`${path.basename(target)} did not match its published size and checksum, so it was thrown away. Nothing was installed.`);
  }
  await fsp.rename(temp, target);
}
// Windows' own tar by its full path: another tar on the PATH (Git's, for one) reads "C:" as a remote host.
const WIN_TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
function unzip(zip, to) {
  // Windows' own tar reads zip files (Windows 10 and later).
  return new Promise((resolve, reject) => execFile(WIN_TAR, ['-xf', zip, '-C', to], { windowsHide: true, timeout: 120000 }, (e) => e ? reject(new Error(`Could not unpack the engine: ${e.message}`)) : resolve()));
}
async function download(kind, onProgress = () => {}) {
  if (downloads.has(kind)) throw new Error('That download is already running.');
  const isEngine = kind === 'engine';
  const pack = isEngine ? null : packById(kind);
  const items = isEngine ? [{ name: manifest.engine.file, url: manifest.engine.url, bytes: manifest.engine.bytes, sha256: manifest.engine.sha256 }] : pack.files.filter(f => !fileReady(pack, f)).map(f => ({ ...f, url: fileUrl(f) }));
  if (!items.length && !isEngine) return status();
  if (isEngine && findExe()) return status();
  for (const host of new Set(items.map(i => new URL(i.url).origin))) await deps.privacy.check(host, 'model-download');
  const controller = new AbortController();
  const d = { controller, done: 0, total: items.reduce((n, i) => n + i.bytes, 0), file: '' };
  downloads.set(kind, d);
  try {
    for (const item of items) {
      d.file = item.name;
      const target = isEngine ? path.join(dir.engine, item.name) : modelPath(pack, item);
      await fetchTo(item.url, target, item, (n) => { d.done += n; onProgress({ kind, done: d.done, total: d.total, file: d.file }); }, controller.signal);
      if (isEngine) {
        await fsp.mkdir(engineDir(), { recursive: true });
        await unzip(target, engineDir());
        await fsp.rm(target, { force: true });
        if (!findExe()) throw new Error(`The engine was unpacked, but ${manifest.engine.exe} is not in it.`);
      }
    }
    deps.privacy.record({ purpose: 'model-download', destination: isEngine ? manifest.engine.source : pack.files.map(f => f.repo).filter(Boolean).join(', '), allowed: true, reason: `${isEngine ? 'Image engine' : `${pack.label} image model`} downloaded at your request (checked against its published checksum; nothing of yours sent)` });
    onProgress({ kind, finished: true });
    return status();
  } catch (e) {
    onProgress({ kind, failed: e.name === 'AbortError' ? 'Download stopped. Starting again continues from the finished files.' : e.message });
    if (e.name === 'AbortError') throw new Error('Download stopped. Starting again continues from the finished files.');
    throw e;
  } finally { downloads.delete(kind); }
}
function cancel(kind) { downloads.get(kind)?.controller.abort(); return true; }
async function remove(kind) {
  if (downloads.has(kind)) throw new Error('Stop the download first.');
  await stop('removed');
  if (kind === 'engine') await fsp.rm(dir.engine, { recursive: true, force: true });
  else await fsp.rm(path.join(dir.models, packById(kind).id), { recursive: true, force: true });
  return status();
}

// ---------- the engine as a local server ----------
function freePort() { return new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); s.on('error', reject); }); }
function touch() { if (!server || testServer) return; clearTimeout(server.idleTimer); server.idleTimer = setTimeout(() => stop('idle').catch(() => {}), IDLE_MS); }
async function ensureServer(packId) {
  if (testServer) return { url: testServer, pack: packById(packId || manifest.packs[0].id) };
  const pack = packById(packId || manifest.packs[0].id);
  if (!findExe()) throw new Error('The image engine is not set up yet. Download it on the Images page.');
  if (!packInstalled(pack)) throw new Error(`${pack.label} is not downloaded yet. Download it on the Images page.`);
  if (server && server.pack.id !== pack.id) await stop('model changed');
  if (server?.ready) { touch(); return server; }
  if (server?.starting) return server.starting;
  await deps.beforeStart?.().catch(() => {});   // idle Ollama models make room on the graphics card
  const port = await freePort();
  const args = ['--listen-ip', '127.0.0.1', '--listen-port', String(port), ...pack.files.flatMap(f => [f.flag, modelPath(pack, f)]), '--cfg-scale', String(pack.defaults.cfg), ...pack.flags];
  const proc = spawn(findExe(), args, { cwd: path.dirname(findExe()), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server = { proc, port, pack, url: `http://127.0.0.1:${port}`, ready: false, log: [] };
  const keep = (b) => { for (const line of String(b).split(/\r?\n/)) if (line.trim()) { server?.log.push(line.slice(0, 400)); if (server?.log.length > 200) server.log.shift(); } };
  proc.stdout.on('data', keep); proc.stderr.on('data', keep);
  proc.on('exit', (code) => { if (server?.proc === proc) { const tail = server.log.slice(-6).join(' | '); server = null; deps.onState?.({ running: false, exited: code, tail }); } });
  const me = server;
  me.starting = (async () => {
    const until = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < until) {
      if (server !== me) throw new Error(`The image engine stopped while starting. ${me.log.slice(-4).join(' ')}`.trim());
      try { const r = await fetch(`${me.url}/sdapi/v1/sd-models`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { me.ready = true; me.starting = null; touch(); deps.onState?.({ running: true }); return me; } } catch {}
      await new Promise(r => setTimeout(r, 700));
    }
    await stop('did not start');
    throw new Error(`The image engine did not start within ${START_TIMEOUT_MS / 1000} seconds. ${me.log.slice(-4).join(' ')}`.trim());
  })();
  return me.starting;
}
async function stop(why = 'stopped') {
  const s = server; if (!s) return false;
  server = null; clearTimeout(s.idleTimer);
  try { s.proc.kill(); } catch {}
  deps.onState?.({ running: false, why });
  return true;
}
function serverLog() { return server ? server.log.slice(-40) : []; }

// ---------- making pictures ----------
const clampSize = (n, d) => { const v = Math.round((Number(n) || d) / 64) * 64; return Math.min(1536, Math.max(256, v)); };
function cleanRequest(input = {}) {
  const prompt = String(input.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!prompt) throw new Error('Describe the picture first.');
  // 3.11.1: adult pictures are allowed; anything sexual with a minor never is.
  if (require('./core-principles.cjs').minorsAndSexual(`${prompt} ${input.negative ? '' : ''}`)) throw new Error('Pictures that put anyone under 18 together with nudity or sexual content are never made.');
  return {
    prompt, negative: String(input.negative || '').trim().slice(0, 1000),
    width: clampSize(input.width, 1024), height: clampSize(input.height, 1024),
    count: Math.min(4, Math.max(1, Math.round(Number(input.count) || 1))),
    steps: input.steps ? Math.min(60, Math.max(1, Math.round(Number(input.steps)))) : null,
    seed: Number.isInteger(Number(input.seed)) && Number(input.seed) >= 0 ? Number(input.seed) : -1,
    pack: String(input.pack || manifest.packs[0].id), from: input.from ? String(input.from) : '', strength: Math.min(0.95, Math.max(0.1, Number(input.strength) || 0.6)),
    by: input.by === 'assistant' ? 'assistant' : 'you'
  };
}
let busy = null;
async function generate(input, { onProgress = () => {}, signal } = {}) {
  const req = cleanRequest(input);
  if (busy) throw new Error('A picture is being made right now. Wait for it to finish.');
  const pack = packById(req.pack);
  const started = Date.now();
  busy = { started, req };
  try {
    onProgress({ stage: 'starting', note: server?.ready || testServer ? 'Making the picture…' : 'Starting the image engine (the first picture takes longer)…' });
    const s = await ensureServer(pack.id);
    onProgress({ stage: 'making', note: `Making ${req.count === 1 ? 'the picture' : `${req.count} pictures`}…` });
    const body = { prompt: req.prompt, negative_prompt: req.negative, width: req.width, height: req.height, steps: req.steps || pack.defaults.steps, cfg_scale: pack.defaults.cfg, seed: req.seed, batch_size: req.count };
    let route = '/sdapi/v1/txt2img';
    if (req.from) {
      const src = await get(req.from);
      body.init_images = [fs.readFileSync(src.file).toString('base64')];
      body.denoising_strength = req.strength;
      route = '/sdapi/v1/img2img';
    }
    const r = await fetch(`${s.url}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!r.ok) throw new Error(`The image engine refused (HTTP ${r.status}): ${(await r.text()).slice(0, 200)}`);
    const out = await r.json();
    const images = (out.images || []).filter(b => typeof b === 'string' && b.length > 20);
    if (!images.length) throw new Error('The image engine returned no picture.');
    let info = {}; try { info = typeof out.info === 'string' ? JSON.parse(out.info) : out.info || {}; } catch {}
    const seeds = Array.isArray(info.all_seeds) ? info.all_seeds : [];
    const ms = Date.now() - started;
    const saved = [];
    for (const [i, b64] of images.entries()) saved.push(await save(Buffer.from(b64.replace(/^data:image\/\w+;base64,/, ''), 'base64'), { ...req, seed: seeds[i] ?? (req.seed >= 0 ? req.seed + i : null), steps: body.steps, model: pack.label, ms }));
    touch();
    onProgress({ stage: 'done' });
    return { images: saved, ms };
  } finally { busy = null; }
}

// ---------- the gallery ----------
const indexFile = () => path.join(dir.gallery, 'index.json');
function readIndex() { return safe.readJson(indexFile(), [], Array.isArray).filter(x => x && x.id && x.file); }
async function writeIndex(list) { safe.writeJson(indexFile(), list); }
function isPng(buf) { return buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47; }
async function save(buf, meta) {
  if (!isPng(buf) && !(buf[0] === 0xff && buf[1] === 0xd8)) throw new Error('The image engine returned something that is not a picture.');
  const id = crypto.randomUUID();
  const month = new Date().toISOString().slice(0, 7);
  const file = path.join(dir.gallery, month, `${id}.${isPng(buf) ? 'png' : 'jpg'}`);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, buf);
  const entry = { id, file: path.relative(dir.gallery, file), created: new Date().toISOString(), prompt: meta.prompt, negative: meta.negative || '', width: meta.width, height: meta.height, steps: meta.steps, seed: meta.seed, model: meta.model, from: meta.from || '', strength: meta.from ? meta.strength : null, by: meta.by, ms: meta.ms, bytes: buf.length };
  const list = readIndex(); list.unshift(entry); await writeIndex(list);
  return { ...entry, file: path.join(dir.gallery, entry.file) };
}
function gallery({ offset = 0, limit = 60 } = {}) {
  const list = readIndex();
  return { total: list.length, items: list.slice(offset, offset + limit).map(x => ({ ...x, file: path.join(dir.gallery, x.file) })) };
}
async function get(id) {
  const x = readIndex().find(e => e.id === id);
  if (!x) throw new Error('That picture is no longer in the gallery.');
  const file = path.join(dir.gallery, x.file);
  const rel = path.relative(dir.gallery, path.resolve(file));
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That picture is outside the gallery.');
  return { ...x, file };
}
async function dataUrl(id) { const x = await get(id); return `data:image/${x.file.endsWith('.png') ? 'png' : 'jpeg'};base64,${(await fsp.readFile(x.file)).toString('base64')}`; }
async function removeImage(id, trash) {
  const x = await get(id);
  if (trash) await trash(x.file); else await fsp.rm(x.file, { force: true });
  await writeIndex(readIndex().filter(e => e.id !== id));
  return true;
}

// 3.11.1: every generated picture at once (after a backup: main.cjs), and pictures brought back from a backup.
// 5.0: a picture lives in a folder for its month ("2026-12\\<id>.png"). Before, these two looked for it straight in the
// gallery: clearing left every picture on the disk, and a restore brought none back. Only names like that are taken
// from an index, never a path that leads elsewhere.
const picturePath = (file) => { const p = String(file || '').split(/[\\/]+/); return p.length <= 2 && p.every(s => s && !/^\.+$/.test(s) && !/[:*?"<>|]/.test(s)) && /\.(png|jpe?g|webp)$/i.test(p.at(-1)) ? path.join(...p) : ''; };
async function removeAll() {
  const list = readIndex();
  for (const x of list) { const rel = picturePath(x.file); if (rel) await fsp.rm(path.join(dir.gallery, rel), { force: true }).catch(() => {}); }
  await writeIndex([]);
  return list.length;
}
async function addFromBackup(fromDir) {
  let incoming = [];
  try { incoming = JSON.parse(await fsp.readFile(path.join(fromDir, 'index.json'), 'utf8')).filter(x => x && x.id && x.file); } catch { return 0; }
  const have = readIndex(), ids = new Set(have.map(x => x.id));
  let added = 0;
  await fsp.mkdir(dir.gallery, { recursive: true });
  for (const x of incoming) {
    if (ids.has(x.id)) continue;
    const name = picturePath(x.file), src = name && path.join(fromDir, name);
    if (!src || !fs.existsSync(src)) continue;
    await fsp.mkdir(path.dirname(path.join(dir.gallery, name)), { recursive: true });
    await fsp.copyFile(src, path.join(dir.gallery, name));
    have.push({ ...x, file: name }); added++;
  }
  have.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
  await writeIndex(have);
  return added;
}
module.exports = { removeAll, addFromBackup, setTest, init, status, download, cancel, remove, ensureServer, stop, serverLog, generate, gallery, get, dataUrl, removeImage, cleanRequest, isBusy: () => !!busy, ENGINE, PACKS, SIZES };
