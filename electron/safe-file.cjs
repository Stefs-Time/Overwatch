// 5.0: the small data files (settings, drafts, tasks, folders, GitHub, ...). Written next to the file and then put in
// its place, so a power cut or closing the app halfway never leaves half a file. A file that cannot be read is put
// aside next to it (name.unreadable-<time>.json) before a new one is written, so nothing you made is lost silently.
const fs = require('node:fs');
const path = require('node:path');

const blocked = new Set();   // there, but it could not be read (in use): put aside before it is written over
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Windows holds a file for a moment when a virus scanner or a sync program looks at it: a few short tries.
function patient(fn) {
  for (let t = 0; ; t++) {
    try { return fn(); } catch (e) { if (t >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; pause(20 * (t + 1)); }
  }
}
const asideName = (file) => { const x = path.extname(file); return `${file.slice(0, file.length - x.length)}.unreadable-${Date.now()}${x}`; };
function putAside(file) {
  const to = asideName(file);
  patient(() => fs.renameSync(file, to));
  console.error(`[files] ${path.basename(file)} could not be read and was kept as ${path.basename(to)}`);
  return to;
}
// The parsed file, or `fallback` when there is none. ok(value) says whether it has the right shape.
function readJson(file, fallback, ok = () => true) {
  let text;
  try { text = patient(() => fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') blocked.add(file); return fallback; }
  blocked.delete(file);
  try { const value = JSON.parse(text.replace(/^\uFEFF/, '')); if (value !== null && ok(value)) return value; } catch {}
  try { putAside(file); } catch { blocked.add(file); }
  return fallback;
}
function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (blocked.has(file)) { if (fs.existsSync(file)) putAside(file); blocked.delete(file); }
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, text, { encoding: 'utf8', flush: true });
  patient(() => fs.renameSync(temp, file));
}
const writeJson = (file, value, indent = 1) => writeText(file, JSON.stringify(value, null, indent));

const block = (file) => { if (fs.existsSync(file)) blocked.add(file); };   // for files with their own reader (memory, lessons)

// The text of a file that is going to be saved again. A file in an older encoding (Windows-1252, as Notepad and Excel
// made for years) would come back with every accent destroyed, so it is refused; reading alone stays possible.
function editableText(bytes) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error('This file is not saved as UTF-8 text, so changing it here would damage its accents and special characters. Save it as UTF-8 in your editor first (in Notepad: Save as, Encoding: UTF-8). Nothing was changed.');
  return text;
}

// A download into a file. Without a listener for the file's own errors a full disk took the whole app down (an error
// nobody caught) or left the download waiting for ever; now it stops, and the caller hears why.
async function pour(response, file, onChunk = () => {}) {
  const out = fs.createWriteStream(file);
  let failed = null, wake = () => {};
  out.on('error', (e) => { failed = e; wake(); });
  const closed = new Promise(r => out.once('close', r));
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (failed) throw failed;
      if (done) break;
      onChunk(value);
      if (!out.write(value)) await new Promise(r => { wake = r; out.once('drain', r); if (failed) r(); });
      if (failed) throw failed;
    }
  } catch (e) { reader.cancel?.().catch(() => {}); out.destroy(); await closed; throw e; }
  out.end(); await closed;
  if (failed) throw failed;
}

module.exports = { pour, editableText, block, readJson, writeJson, writeText };
