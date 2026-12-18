// Text-to-speech worker: Kokoro 82M neural voices, running locally on the CPU (ONNX Runtime, WASM, 4 threads).
// Kokoro's small core (kokoro-js/dist/kokoro.js) is loaded against the app's own Transformers.js build, the same
// one speech recognition uses, so it gets multithreading and local-only model loading. Nothing is fetched from the
// internet: model files come from the local model folder, and Kokoro's voice-file requests to huggingface.co are
// answered from that folder too.
// Messages can arrive before the imports below finish; hold them until the worker is ready.
const early = [];
self.onmessage = (event) => early.push(event);

const modules = new URL('../node_modules/', import.meta.url).href;
const { env } = await import(`${modules}@huggingface/transformers/dist/transformers.min.js`);
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = `${modules}@huggingface/transformers/dist/`;
env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

const HF = 'https://huggingface.co/';
let localRoot = '';
const realFetch = self.fetch.bind(self);
self.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  if (url.startsWith(HF)) {
    if (!localRoot) return Promise.reject(new Error('Natural voices are not set up yet.'));
    return realFetch(localRoot + url.slice(HF.length).replace('/resolve/main/', '/'), init);
  }
  return realFetch(input, init);
};
// Kokoro tries the Cache API for voice files; file:// responses cannot be cached, so give it a cache that stores nothing.
const noCache = { match: async () => undefined, put: async () => {}, delete: async () => false, keys: async () => [] };
try { Object.defineProperty(self, 'caches', { value: { open: async () => noCache, match: async () => undefined, has: async () => false, delete: async () => false, keys: async () => [] }, configurable: true }); } catch {}

// Load Kokoro's core with its imports pointed at local files; its Node-only file reading is stubbed out.
const source = (await (await realFetch(`${modules}kokoro-js/dist/kokoro.js`)).text())
  .replace('from"@huggingface/transformers"', `from"${modules}@huggingface/transformers/dist/transformers.min.js"`)
  .replace('from"phonemizer"', `from"${modules}phonemizer/dist/phonemizer.js"`)
  .replace('import s from"path";', 'const s={};')
  .replace('import i from"fs/promises";', 'const i={};');
const { KokoroTTS } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));

let tts = null;
let loadedId = '';
let loadedDevice = '';
async function load(modelId, modelRoot, device = 'wasm') {
  if (tts && loadedId === modelId && loadedDevice === device) return;
  localRoot = modelRoot;
  env.localModelPath = modelRoot;
  // WebGPU uses the full-precision model (fast on the graphics card); the CPU uses the 8-bit model.
  tts = await KokoroTTS.from_pretrained(modelId, device === 'webgpu' ? { dtype: 'fp32', device: 'webgpu' } : { dtype: 'q8', device: 'wasm' });
  loadedId = modelId; loadedDevice = device;
}

async function handle({ data }) {
  const { id, type } = data;
  try {
    if (type === 'load') {
      const started = performance.now();
      await load(data.model, data.modelRoot, data.device);
      self.postMessage({ id, ok: true, ms: Math.round(performance.now() - started) });
    } else if (type === 'speak') {
      await load(data.model, data.modelRoot, data.device);
      const started = performance.now();
      const result = await tts.generate(data.text, { voice: data.voice, speed: data.speed || 1 });
      const samples = result.audio;
      self.postMessage({ id, ok: true, audio: samples, sampleRate: result.sampling_rate, ms: Math.round(performance.now() - started) }, [samples.buffer]);
    }
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error?.message || error) });
  }
}
// One synthesis at a time: requests are answered in the order they arrive.
let chain = Promise.resolve();
const enqueue = (event) => { chain = chain.then(() => handle(event)); };
self.onmessage = enqueue;
for (const event of early.splice(0)) enqueue(event);
