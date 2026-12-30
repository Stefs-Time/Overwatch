// Voice Engine (main side): local speech-recognition models and voice preferences.
// Recognition itself runs in a renderer worker (voice/stt-worker.js); this module only downloads models
// once, with the user's consent and through the Privacy Guard, and stores them in the app's data folder.
const path = require('node:path');
const safe = require('./safe-file.cjs');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

const WHISPER_FILES = ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'];
// Natural voices: Kokoro 82M (Apache-2.0), a neural text-to-speech model that runs locally. Best-rated voices first.
const KOKORO_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const KOKORO_VOICES = [
  { id: 'af_heart', name: 'Heart', accent: 'American', gender: 'female', grade: 'A' },
  { id: 'af_bella', name: 'Bella', accent: 'American', gender: 'female', grade: 'A-' },
  { id: 'af_nicole', name: 'Nicole', accent: 'American', gender: 'female', grade: 'B-', note: 'soft, close' },
  { id: 'af_aoede', name: 'Aoede', accent: 'American', gender: 'female', grade: 'C+' },
  { id: 'af_kore', name: 'Kore', accent: 'American', gender: 'female', grade: 'C+' },
  { id: 'af_sarah', name: 'Sarah', accent: 'American', gender: 'female', grade: 'C+' },
  { id: 'am_fenrir', name: 'Fenrir', accent: 'American', gender: 'male', grade: 'C+' },
  { id: 'am_michael', name: 'Michael', accent: 'American', gender: 'male', grade: 'C+' },
  { id: 'am_puck', name: 'Puck', accent: 'American', gender: 'male', grade: 'C+' },
  { id: 'am_echo', name: 'Echo', accent: 'American', gender: 'male', grade: 'D' },
  { id: 'bf_emma', name: 'Emma', accent: 'British', gender: 'female', grade: 'B-' },
  { id: 'bf_isabella', name: 'Isabella', accent: 'British', gender: 'female', grade: 'C' },
  { id: 'bf_alice', name: 'Alice', accent: 'British', gender: 'female', grade: 'D' },
  { id: 'bm_george', name: 'George', accent: 'British', gender: 'male', grade: 'C' },
  { id: 'bm_fable', name: 'Fable', accent: 'British', gender: 'male', grade: 'C' },
  { id: 'bm_lewis', name: 'Lewis', accent: 'British', gender: 'male', grade: 'D+' }
];
const KOKORO_FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'voices/af_heart.bin'];
// Two builds of the model: full precision for the graphics card (WebGPU, ~4x real time on a GTX 1650) and
// 8-bit for the CPU (smaller, slower). Half precision produced broken audio on the GPU in testing.
const KOKORO_MODEL = { gpu: 'onnx/model.onnx', cpu: 'onnx/model_quantized.onnx' };
const hasFile = (id, f) => { try { return fs.existsSync(path.join(modelDir(id), ...f.split('/'))); } catch { return false; } };
// 3.13: one speech model and one voice, the best of each; no choices. Whisper small is the most accurate model that
// still answers a spoken turn in about a second on the CPU; Kokoro "Heart" is its best-rated voice (grade A).
const STT_ID = 'Xenova/whisper-small';
// 4.1 beta 6: Whisper large v3 turbo, the most accurate Whisper that still answers at once. It runs on the graphics
// card (WebGPU): the encoder in half precision and the decoder in 4-bit, the pair its makers publish for WebGPU.
// It is used when it is downloaded and passed the check on this PC; Whisper small stays as the fallback.
const STT_BEST_ID = 'onnx-community/whisper-large-v3-turbo';
const WHISPER_BEST_FILES = ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_fp16.onnx', 'onnx/decoder_model_merged_q4.onnx'];
const VOICE_ID = 'af_heart';
const CATALOG = [
  { id: STT_ID, label: 'Listening', detail: 'Whisper small · about 2.2 GB of memory while voice is on', files: WHISPER_FILES },
  { id: STT_BEST_ID, label: 'Sharper listening', detail: 'Whisper large v3 turbo · on the graphics card · about 1.6 GB to download', best: true, files: WHISPER_BEST_FILES },
  { id: KOKORO_ID, label: 'Natural voices', detail: 'Kokoro 82M · human-sounding speech, made on this computer · about 1.6 GB of memory (part of it graphics memory) while voice is on; Windows voices use almost none', tts: true, files: KOKORO_FILES }
];
const DEFAULT_PREFS = { language: 'english', bargeIn: false };
// Fixed: the best model and voice, full volume, normal speed, hands-free, normal microphone sensitivity.
const FIXED = { ttsEngine: 'natural', naturalVoice: VOICE_ID, rate: 1, volume: 1, sttModel: STT_ID, handsFree: true, sensitivity: 3 };
let deps = {};
let prefs = { ...DEFAULT_PREFS };
const downloads = new Map();

function init(options) {
  deps = options;
  const saved = options.prefs || {};
  prefs = { ...DEFAULT_PREFS, ...(typeof saved.language === 'string' ? { language: saved.language } : {}), ...(typeof saved.bargeIn === 'boolean' ? { bargeIn: saved.bargeIn } : {}) };
}
function root() { return path.join(deps.dataDir, 'voice-models'); }
function modelDir(id) {
  if (!CATALOG.some(m => m.id === id)) throw new Error('Unknown speech model.');
  return path.join(root(), ...id.split('/'));
}
function filesOf(id) { return CATALOG.find(m => m.id === id)?.files || []; }
function variants(id) { return { gpu: hasFile(id, KOKORO_MODEL.gpu), cpu: hasFile(id, KOKORO_MODEL.cpu) }; }
function installed(id) {
  try {
    const base = filesOf(id).every(f => fs.existsSync(path.join(modelDir(id), ...f.split('/'))));
    if (!CATALOG.find(m => m.id === id)?.tts) return base;
    const v = variants(id); return base && (v.gpu || v.cpu);
  } catch { return false; }
}
async function sizeOf(id) {
  let total = 0;
  const extra = CATALOG.find(x => x.id === id)?.tts ? Object.values(KOKORO_MODEL) : [];
  for (const f of [...filesOf(id), ...extra]) { try { total += (await fsp.stat(path.join(modelDir(id), ...f.split('/')))).size; } catch {} }
  return total;
}
async function status() {
  const models = [];
  for (const { files, ...m } of CATALOG) models.push({ ...m, installed: installed(m.id), bytes: installed(m.id) ? await sizeOf(m.id) : 0, downloading: downloads.has(m.id) });
  return { models: models.filter(m => !m.tts && !m.best), best: models.find(m => m.best), tts: { ...models.find(m => m.tts), voices: KOKORO_VOICES.filter(v => v.id === VOICE_ID), variants: variants(KOKORO_ID) }, prefs: getPrefs(), modelRoot: pathToFileURL(root() + path.sep).href };
}
function getPrefs() { return { ...prefs, ...FIXED }; }
// Only what is learned, not chosen: interrupting by speaking is switched on by Check interrupting when it works here.
async function setPrefs(input = {}) {
  const next = { ...prefs };
  if (typeof input.bargeIn === 'boolean') next.bargeIn = input.bargeIn;
  prefs = next;
  await deps.savePrefs(prefs);
  return getPrefs();
}

async function download(id, onProgress, variant) {
  modelDir(id);   // refuses anything that is not in the list
  const tts = CATALOG.find(m => m.id === id)?.tts;
  const extra = tts ? [KOKORO_MODEL[variant === 'gpu' ? 'gpu' : 'cpu']] : [];
  if (downloads.has(id)) throw new Error('That model is already downloading.');
  if (installed(id) && extra.every(f => hasFile(id, f))) return status();
  // Model files come from Hugging Face once; no audio or text is ever sent anywhere.
  await deps.privacy.check('https://huggingface.co', 'model-download');
  const controller = new AbortController();
  downloads.set(id, controller);
  const dir = modelDir(id);
  try {
    let done = 0;
    const totals = new Map();
    for (const file of [...filesOf(id), ...extra]) {
      const target = path.join(dir, ...file.split('/'));
      if (fs.existsSync(target)) continue;
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const response = await fetch(`https://huggingface.co/${id}/resolve/main/${file}`, { signal: controller.signal, headers: { 'User-Agent': 'Overwatch' } });
      if (!response.ok) throw new Error(`Download failed (${response.status}) for ${file}.`);
      totals.set(file, Number(response.headers.get('content-length')) || 0);
      const temp = `${target}.part`;
      let fileDone = 0;
      await safe.pour(response, temp, (value) => {
        fileDone += value.length;
        onProgress({ id, file, fileDone, fileTotal: totals.get(file), done: done + fileDone });
      });
      // 5.0: a connection that ends early gave half a model that counted as installed.
      if (totals.get(file) && !response.headers.get('content-encoding') && fileDone !== totals.get(file)) throw new Error(`The download of ${file} stopped early. Start it again; finished files are kept.`);
      await fsp.rename(temp, target);
      done += fileDone;
    }
    deps.privacy.record({ purpose: 'model-download', destination: `huggingface.co/${id}`, allowed: true, reason: 'Voice model downloaded at your request (no audio or text sent)' });
    onProgress({ id, finished: true });
    return status();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Download stopped. Starting again continues from the finished files.');
    throw error;
  } finally { downloads.delete(id); }
}
function cancel(id) { downloads.get(id)?.abort(); return true; }
async function remove(id) {
  if (downloads.has(id)) throw new Error('Stop the download first.');
  await fsp.rm(modelDir(id), { recursive: true, force: true });
  return status();
}

// 3.14 (Admin): which expected files are present, for the listening and speaking models.
function verify() {
  const out = { count: 0, missing: [] };
  for (const m of CATALOG) {
    if (!installed(m.id) && !fs.existsSync(modelDir(m.id))) continue;
    for (const f of filesOf(m.id)) { if (fs.existsSync(path.join(modelDir(m.id), ...f.split('/')))) out.count++; else out.missing.push(`${m.id.split('/')[1]}/${f}`); }
    if (m.tts) { const v = variants(m.id); if (!v.gpu && !v.cpu) out.missing.push(`${m.id.split('/')[1]}/onnx model`); }
  }
  return out;
}
// 5.0 (PLAN-6 phase 0): this module's IPC channels, moved here from main.cjs. main.cjs passes its own ipcMain (the
// wrapped one: only the app page may call, errors are logged per module) and the few things from outside.
function registerIpc(ipcMain, d = {}) {
  const voice = module.exports;
  ipcMain.handle('voice:status', () => voice.status());
  ipcMain.handle('voice:set-prefs', (_event, input) => voice.setPrefs(input));
  ipcMain.handle('voice:download', (event, id, variant) => voice.download(id, p => { if (!event.sender.isDestroyed()) event.sender.send('voice:download-progress', p); }, variant));
  ipcMain.handle('voice:cancel', (_event, id) => voice.cancel(id));
  ipcMain.handle('voice:remove', (_event, id) => voice.remove(id));
  ipcMain.handle('voice:open-mic-settings', () => d.openExternal('ms-settings:privacy-microphone'));
}
module.exports = { verify, init, status, getPrefs, setPrefs, download, cancel, remove, CATALOG, KOKORO_ID, STT_ID, STT_BEST_ID, registerIpc };
