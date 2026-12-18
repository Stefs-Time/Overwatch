// 3.11.2: the clean-up preview and plan for a very large library, in a worker thread (the app stays responsive).
// It opens the library's catalogue itself; photos.cjs loads Electron only where pictures are read, which this never does.
const { parentPort, workerData } = require('node:worker_threads');
const photos = require('./photos.cjs');
try {
  const r = workerData.kind === 'preview' ? photos.cleanupPreview(workerData.root, workerData.opts) : photos.planInPlace(workerData.root, workerData.opts);
  parentPort.postMessage({ ok: r });
} catch (e) { parentPort.postMessage({ error: e.message }); }
finally { photos.closeAll(); }
