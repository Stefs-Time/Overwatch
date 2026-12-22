// Speech-to-text worker: Whisper running locally (ONNX Runtime). Whisper small runs on the processor (WASM);
// 4.1 beta 6: Whisper large v3 turbo runs on the graphics card (WebGPU) when the caller asks for it with gpu: true.
// Runs off the UI thread so animation and conversation stay independent. Never fetches from the internet:
// remote models are disabled and the runtime files are loaded from the app's own folder.
import { pipeline, env } from '../node_modules/@huggingface/transformers/dist/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.useBrowserCache = false;
// One thread per physical core (up to 8): on an 8-core CPU this roughly halves the time per sentence compared with 4.
env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
env.backends.onnx.wasm.wasmPaths = new URL('../node_modules/@huggingface/transformers/dist/', import.meta.url).href;

let recognizer = null;
let loadedId = '';
let device = '';

async function load(modelId, modelRoot, gpu = false) {
  if (recognizer && loadedId === modelId) return { device, threads: env.backends.onnx.wasm.numThreads };
  env.localModelPath = modelRoot;
  recognizer = null;
  // q8 weights are only reliable on the WASM (CPU) backend; WebGPU produced garbage with them in testing.
  // On WebGPU the encoder is half precision and the decoder 4-bit (the published WebGPU pair for large v3 turbo).
  const attempts = [gpu ? 'webgpu' : 'wasm'];
  let lastError;
  for (const target of attempts) {
    try {
      recognizer = await pipeline('automatic-speech-recognition', modelId, {
        device: target,
        dtype: target === 'webgpu' ? { encoder_model: 'fp16', decoder_model_merged: 'q4' } : 'q8',
        local_files_only: true,
        // 4.1 beta 6: no progress reports for the graphics-card model. With a progress callback the library reads the
        // 1.3 GB file piece by piece and loading took about 100 s; without it, about 6 s (measured on an Arc B580).
        ...(target === 'webgpu' ? {} : { progress_callback: p => { if (p.status === 'progress') self.postMessage({ type: 'load-progress', file: p.file, progress: p.progress }); } })
      });
      device = target;
      loadedId = modelId;
      return { device, threads: env.backends.onnx.wasm.numThreads };
    } catch (error) { lastError = error; }
  }
  throw lastError;
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    // Tests can set the thread count before the first model loads (it cannot change afterwards).
    if (data.threads && !recognizer) env.backends.onnx.wasm.numThreads = data.threads;
    if (type === 'load') {
      const info = await load(data.model, data.modelRoot, !!data.gpu);
      self.postMessage({ id, ok: true, ...info });
    } else if (type === 'transcribe') {
      await load(data.model, data.modelRoot, !!data.gpu);
      const started = performance.now();
      // A spoken turn is under 30 s, so one pass is enough (chunking only adds work); cap the words so a
      // confused decode cannot run on.
      const options = { return_timestamps: false, max_new_tokens: 160 };
      if (data.language && data.language !== 'auto') { options.language = data.language; options.task = 'transcribe'; }
      const result = await recognizer(data.audio, options);
      self.postMessage({ id, ok: true, text: String(result.text || '').trim(), ms: Math.round(performance.now() - started), device });
    }
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error?.message || error) });
  }
};
