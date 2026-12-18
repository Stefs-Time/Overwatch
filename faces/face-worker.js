// Face worker (3.16): finds faces and their fingerprints in a picture, on this PC (ONNX Runtime in WebAssembly, the
// same runtime build the voice models use). Gets the picture as JPEG bytes from the main process; nothing leaves.
const early = [];
self.onmessage = (event) => early.push(event);
const modules = new URL('../node_modules/', import.meta.url).href;
const ort = await import(`${modules}onnxruntime-web/dist/ort.webgpu.min.mjs`);
const core = await import('./face-core.mjs');
ort.env.wasm.wasmPaths = `${modules}@huggingface/transformers/dist/`;
ort.env.wasm.numThreads = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
let detector = null, recogniser = null, root = '';

async function load(modelRoot) {
  if (detector && root === modelRoot) return;
  const bytes = async (name) => new Uint8Array(await (await fetch(`${modelRoot}${name}`)).arrayBuffer());
  detector = await ort.InferenceSession.create(await bytes('face_detection_yunet_2023mar.onnx'), { executionProviders: ['wasm'] });
  recogniser = await ort.InferenceSession.create(await bytes('face_recognition_sface_2021dec.onnx'), { executionProviders: ['wasm'] });
  root = modelRoot;
}
async function pixels(jpeg) {
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  return { data, width: bitmap.width, height: bitmap.height };
}
async function handle({ data: msg }) {
  const { id, type } = msg;
  try {
    if (type === 'load') { await load(msg.modelRoot); self.postMessage({ id, ok: true }); return; }
    if (type === 'faces') {
      await load(msg.modelRoot);
      const started = performance.now();
      const px = await pixels(msg.jpeg);
      const faces = await core.facesIn(ort, detector, recogniser, px.data, px.width, px.height, { threshold: msg.threshold || 0.7, minSize: msg.minSize || 28 });
      self.postMessage({ id, ok: true, width: px.width, height: px.height, ms: Math.round(performance.now() - started), faces: faces.map(f => ({ x: f.x, y: f.y, w: f.w, h: f.h, score: f.score, points: f.points, embedding: Array.from(f.embedding) })) });
    }
  } catch (error) { self.postMessage({ id, ok: false, error: String(error?.message || error) }); }
}
let chain = Promise.resolve();
const enqueue = (event) => { chain = chain.then(() => handle(event)); };
self.onmessage = enqueue;
for (const e of early.splice(0)) enqueue(e);
