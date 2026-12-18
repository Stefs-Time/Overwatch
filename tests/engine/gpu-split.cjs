// Graphics card / RAM split: the decision rules, without needing a graphics card.
// Run with: node tests/engine/gpu-split.cjs
const { planSplit, neededMB } = require('../../electron/gpu-split.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++; };
const llama = { fileMB: 1926, layers: 28, numCtx: 8192 };     // llama3.2 on a 4 GB GTX 1650 Super

// Measured on that card at a context of 8,192: llama3.2 really used 2,678 MB, gemma3:1b 1,025 MB.
check('estimate covers what llama3.2 really used', neededMB(1926, 8192) >= 2678 && neededMB(1926, 8192) < 2900, `${neededMB(1926, 8192)} MB`);
check('estimate covers what gemma3:1b really used', neededMB(769, 8192) >= 1025 && neededMB(769, 8192) < 1200, `${neededMB(769, 8192)} MB`);
check('a longer context needs more', neededMB(1926, 16384) > neededMB(1926, 8192) && neededMB(1926, 8192) > neededMB(1926, 4096));

let p = planSplit({ mode: 'fit', freeMB: 3400, ...llama });
check('fits: every layer on the card', p.numGpu === 29 && p.total === 29, p.why);
p = planSplit({ mode: 'fit', freeMB: 2000, ...llama });
check('partly fits: some layers on the card, the rest in RAM', p.numGpu > 10 && p.numGpu < 29, p.why);
p = planSplit({ mode: 'fit', freeMB: 40, ...llama });
check('no room at all: all in RAM', p.numGpu === 0, p.why);

// A small card and plenty of RAM: a model far bigger than the card still gets what fits.
p = planSplit({ mode: 'fit', freeMB: 3400, fileMB: 16900, layers: 40, numCtx: 8192 });
check('model much bigger than the card: a few layers on it', p.numGpu >= 1 && p.numGpu < 41, p.why);
check('never more than the model has', planSplit({ mode: 'fit', freeMB: 999999, ...llama }).numGpu === 29);

for (const [name, input] of [['no reading (not an NVIDIA card)', { freeMB: NaN }], ['unknown layer count', { freeMB: 3000, layers: 0 }], ['unknown file size', { freeMB: 3000, fileMB: 0 }]]) {
  check(`${name}: Ollama decides`, planSplit({ mode: 'fit', ...llama, ...input }).numGpu === null);
}
check('"Let Ollama decide" sends nothing', planSplit({ mode: 'auto', freeMB: 3000, ...llama }).numGpu === null);
check('"All in RAM" sends 0', planSplit({ mode: 'ram', freeMB: 3000, ...llama }).numGpu === 0);
// 3.2: memory that loaded models hold on the card counts as free for placing (the model gives its own back, Ollama
// unloads idle ones). qwen3:8b on a 12 GB Arc B580 with itself loaded (5.8 GB) and 6.8 GB reported free: all on the card.
(async () => {
  const split = require('../../electron/gpu-split.cjs');
  split.init({ ollamaFetch: async (route) => ({ json: async () => route === '/api/ps' ? { models: [{ name: 'qwen3:8b', size_vram: 5.8 * 1024 ** 3 }, { name: 'nomic-embed-text', size_vram: 320 * 1048576 }] } : {} }) });
  const held = await split.heldByLoadedMB();
  check('the memory loaded models hold is read from Ollama', held === Math.round(5.8 * 1024) + 320, held);
  const qwen = { fileMB: 4983, layers: 36, numCtx: 8192 };
  check('qwen3:8b with only the reported free memory: split (the old behaviour)', planSplit({ mode: 'fit', freeMB: 6843, ...qwen }).where === 'split');
  check('qwen3:8b with what loaded models hold added back: all on the card', planSplit({ mode: 'fit', freeMB: 6843 + held, ...qwen }).where === 'gpu');
  split.init({ ollamaFetch: async () => { throw new Error('down'); } });
  check('Ollama not answering: nothing is added', await split.heldByLoadedMB() === 0);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
