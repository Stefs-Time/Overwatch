// 3.11.2: the near-copy search in a worker thread, so the app stays responsive on very large libraries.
const { parentPort, workerData } = require('node:worker_threads');
const { nearGroups } = require('./photo-near.cjs');
const groups = nearGroups(workerData.items, workerData.threshold, (done, total) => parentPort.postMessage({ progress: { done, total } }));
parentPort.postMessage({ groups: groups.map(g => g.map(x => x.rel)) });
