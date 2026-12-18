// How much of a model goes on the graphics card, and how much in RAM (Privacy & system → Models).
// Ollama's automatic choice is cautious: on a 4 GB GTX 1650 Super it kept part of llama3.2 in RAM although all of it
// fits, which cost about a third of the speed (46 instead of 68 tokens/s). "Fit to the graphics card" reads the memory
// that is really free when a model loads, and asks for as many whole layers as fit; the rest stays in RAM, so a PC with a
// small card and plenty of RAM can still run larger models. Ollama sets this per layer (num_gpu).
// If a model then fails to load, it goes back to Ollama's own choice for the rest of the session.
const os = require('node:os');
const { execFile } = require('node:child_process');

const RESERVE_MB = 100;      // kept free for Windows and the app
const REUSE_MS = 120000;     // a decision made this recently is kept, so parallel requests do not reload the model
let deps = {};
const decisions = new Map(); // model -> { numGpu, total, why, at }
const failedModels = new Map();  // model -> error text (this session)
const infoCache = new Map(); // model -> { fileMB, layers }

function init(options) { deps = options; }

// Memory a whole model needs on the card, measured with llama3.2 and gemma3:1b: the file, plus about 30% at a context of
// 4,096, growing with the context (40% at 8,192, 55% at 16,384).
function neededMB(fileMB, numCtx) {
  return Math.round(fileMB * (1.3 + 0.125 * Math.log2(Math.max(Number(numCtx) || 8192, 1024) / 4096)));
}
// The decision itself. numGpu null = leave it to Ollama.
function planSplit({ mode, freeMB, fileMB, layers, numCtx, freeRamMB, hasGraphics = true }) {
  const plan = placement({ mode, freeMB, fileMB, layers, numCtx, hasGraphics });
  // What stays in RAM must fit there too, otherwise Windows swaps to disk and it crawls.
  if (fileMB > 0 && Number.isFinite(freeRamMB) && plan.total) {
    const need = neededMB(fileMB, numCtx);
    const onCard = plan.numGpu === null ? (Number.isFinite(freeMB) ? Math.min(need, Math.max(0, freeMB - RESERVE_MB)) : 0) : need * plan.numGpu / plan.total;
    const inRam = Math.round(need - onCard);
    if (inRam > freeRamMB) plan.warning = `This model needs about ${Math.round(inRam / 1024 * 10) / 10} GB of RAM and only ${Math.round(freeRamMB / 1024 * 10) / 10} GB is free, so it may run very slowly. Close other programs or choose a smaller model.`;
  }
  return plan;
}
function placement({ mode, freeMB, fileMB, layers, numCtx, hasGraphics }) {
  const total = Number(layers) > 0 ? Number(layers) + 1 : 0;   // the layers plus the output layer
  if (mode === 'auto') return { numGpu: null, total, where: 'ollama', why: 'Ollama decides' };
  if (mode === 'ram') return { numGpu: 0, total, where: 'ram', why: 'In RAM, because RAM mode is on' };
  if (!hasGraphics) return { numGpu: null, total, where: 'ram', why: 'In RAM: no usable graphics card found' };
  if (!Number.isFinite(freeMB) || !(fileMB > 0) || !total) return { numGpu: null, total, where: 'ollama', why: 'Ollama decides: this graphics card reports no free memory' };
  const need = neededMB(fileMB, numCtx), room = freeMB - RESERVE_MB;
  if (need <= room) return { numGpu: total, total, where: 'gpu', why: `All on the graphics card (about ${need} MB needed, ${freeMB} MB free)` };
  const fit = Math.max(0, Math.min(total - 1, Math.floor(room / (need / total))));
  return { numGpu: fit, total, where: fit ? 'split' : 'ram', why: fit ? `${fit} of ${total} layers on the graphics card, the rest in RAM (about ${need} MB needed, ${freeMB} MB free)` : `All in RAM (about ${need} MB needed, only ${freeMB} MB free on the graphics card)` };
}
// Free memory on the graphics card, from any maker. Ollama decides when it is unknown.
function freeGraphicsMB() {
  if (process.env.OLLAMA_CHAT_TEST_NO_GPU === '1') return Promise.resolve(NaN);
  // NVIDIA through nvidia-smi, Intel and AMD from Windows (gpu.cjs); NaN when nothing reports it.
  return require('./gpu.cjs').freeMB().catch(() => NaN);
}
async function modelInfo(model) {
  if (infoCache.has(model)) return infoCache.get(model);
  const post = (route, body) => deps.ollamaFetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const show = await (await post('/api/show', { model })).json();
  const blocks = Object.entries(show.model_info || {}).find(([k]) => k.endsWith('.block_count'))?.[1];
  const tags = await (await deps.ollamaFetch('/api/tags')).json();
  const size = (tags.models || []).find(m => m.name === model || m.model === model)?.size || 0;
  const info = { fileMB: Math.round(size / 1048576), layers: Number(blocks) || 0 };
  infoCache.set(model, info);
  return info;
}
async function isLoaded(model) {
  const ps = await (await deps.ollamaFetch('/api/ps')).json();
  return (ps.models || []).some(m => m.name === model || m.model === model);
}
// 3.2: graphics memory that models already loaded hold, in MB. The card reports it as used, but the model being placed
// gives its own back when it reloads, and Ollama unloads idle models to make room. Counting it as used put qwen3:8b
// at 24 of 37 layers on a 12 GB Arc B580 although all of it fitted (and had been on the card a moment before).
async function heldByLoadedMB() {
  try { const ps = await (await deps.ollamaFetch('/api/ps')).json(); return Math.round((ps.models || []).reduce((n, m) => n + (Number(m.size_vram) || 0), 0) / 1048576); }
  catch { return 0; }
}
// The num_gpu for a request, or null to leave it to Ollama. The same answer is kept while the model stays loaded:
// a different number would make Ollama reload it on every message.
async function numGpuFor(model, numCtx) {
  const mode = deps.getMode?.() || 'fit';
  if (mode === 'auto') return null;
    if (mode !== 'ram' && failedModels.has(model)) return null;
  const known = decisions.get(model);
  if (known && known.mode === mode && (Date.now() - known.at < REUSE_MS || await isLoaded(model).catch(() => false))) return known.numGpu;
  // RAM only stays in RAM even if the model's details cannot be read.
  const details = modelInfo(model).catch(error => { if (mode === 'ram') return { fileMB: 0, layers: 0 }; throw error; });
  const [cardFreeMB, info, hasGraphics, heldMB] = await Promise.all([freeGraphicsMB(), details, deps.hasGraphics ? deps.hasGraphics().catch(() => true) : true, heldByLoadedMB()]);
  const freeMB = Number.isFinite(cardFreeMB) ? cardFreeMB + heldMB : cardFreeMB;
  const plan = planSplit({ mode, freeMB, fileMB: info.fileMB, layers: info.layers, numCtx, hasGraphics, freeRamMB: os.freemem() / 1048576 });
  decisions.set(model, { ...plan, mode, at: Date.now() });
  return plan.numGpu;
}
// The model would not load with this split: back to Ollama's choice for the rest of the session.
function markFailed(model, message) { failedModels.set(model, String(message || '').slice(0, 200)); decisions.delete(model); }
// What was decided, for the System monitor.
function describe(model) {
  if ((deps.getMode?.() || 'fit') === 'auto') return { why: 'Ollama decides (your setting)', numGpu: null, total: 0 };
  if (failedModels.has(model)) return { why: 'Ollama decides (the fitted split did not load)', numGpu: null, total: 0 };
  const d = decisions.get(model);
  return d ? { why: d.why, where: d.where, warning: d.warning || '', numGpu: d.numGpu, total: d.total } : null;
}

module.exports = { init, planSplit, neededMB, numGpuFor, markFailed, describe, heldByLoadedMB };
