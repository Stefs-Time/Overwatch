// Hardware monitoring: reading what Windows and nvidia-smi report, warnings, and where a model runs.
// The sample text stands in for any PC. The last checks read this PC for real.
// Run with: node tests/engine/hardware.cjs
const hw = require('../../electron/hardware.cjs');
const { planSplit } = require('../../electron/gpu-split.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };

(async () => {
  const [g] = hw.parseNvidia('NVIDIA GeForce GTX 1650 SUPER, 621.01, P5, 39.20, 23, 18.92, 100.00, 25, 18, 4096, 944, 2987, 885, 810, 2115, 6001, 3, 16, 0, 0\n');
  check('graphics card line is read', g.name === 'NVIDIA GeForce GTX 1650 SUPER' && g.temperatureC === 39.2 && g.fanPercent === 23 && g.powerW === 18.92 && g.memoryFreeMB === 2987 && g.pcieWidth === 16, JSON.stringify(g));
  const [laptop] = hw.parseNvidia('NVIDIA GeForce MX450, 500.00, P8, 45, [N/A], [N/A], [N/A], 0, 0, 2048, 10, 2038, 300, 400, 1500, 3500, 3, 4, [N/A], [N/A]');
  check('values a card cannot report stay empty, not 0', laptop.fanPercent === null && laptop.powerW === null && laptop.temperatureC === 45);
  check('no output means no cards', hw.parseNvidia(null).length === 0);

  const c = hw.parseCounters(['', '"(PDH-CSV 4.0)","\\\\PC\\Processor Information(_Total)\\% Processor Performance","\\\\PC\\PhysicalDisk(_Total)\\Disk Read Bytes/sec","\\\\PC\\Network Interface(A)\\Bytes Received/sec","\\\\PC\\Network Interface(B)\\Bytes Received/sec","\\\\PC\\Memory\\Commit Limit"', '"11/05/2026 12:29:58.481","109.6","445541.8","100","250","41554251776"'].join('\n'));
  check('Windows counters are read, and network cards added up', c.cpuPerformance === 109.6 && c.diskRead === 445541.8 && c.netIn === 350 && c.commitLimit === 41554251776, JSON.stringify(c));
  check('a counter this PC lacks stays empty', c.diskWrite === null);
  check('no counters at all (other language, or blocked)', hw.parseCounters('Error: no valid counters') === null);

  check('real and virtual display adapters are told apart', hw.isRealAdapter('AMD Radeon RX 580') && hw.isRealAdapter('Intel(R) UHD Graphics') && !hw.isRealAdapter('Microsoft Basic Display Adapter') && !hw.isRealAdapter('Parsec Virtual Display Adapter') && !hw.isRealAdapter(''));

  const s = hw.shapeStatic({ cpu: { Name: ' AMD Ryzen 7 ', NumberOfCores: 8, NumberOfLogicalProcessors: 16, MaxClockSpeed: 3700 }, memory: [{ Capacity: 8589934592, ConfiguredClockSpeed: 2133, Speed: 3200, SMBIOSMemoryType: 26, PartNumber: 'ABC ' }], slots: { MemoryDevices: 4, MaxCapacity: 134217728 } });
  check('processor and memory modules are shaped', s.cpu.name === 'AMD Ryzen 7' && s.ram.modules[0].gb === 8 && s.ram.modules[0].type === 'DDR4' && s.ram.modules[0].speedMTs === 2133 && s.ram.slots === 4 && s.ram.maxGB === 128, JSON.stringify(s.ram));
  const empty = hw.shapeStatic({});
  check('a PC that reports nothing still works', empty.cpu === null && empty.ram.modules.length === 0 && empty.battery === null);

  const none = hw.warningsFor({ ramUsedPercent: 50, gpus: [g], drives: [{ letter: 'C', health: 'Healthy', totalGB: 500, freeGB: 200 }], commitPercent: 50, pagesPerSec: 10 });
  check('nothing to warn about', none.length === 0, none.join());
  const many = hw.warningsFor({ ramUsedPercent: 95, gpus: [{ name: 'Card', temperatureC: 90, memoryTotalMB: 4096, memoryUsedMB: 4090 }], drives: [{ letter: 'D', health: 'Warning', totalGB: 1000, freeGB: 10 }], commitPercent: 95, pagesPerSec: 5000 });
  check('every warning fires', many.length === 7, many.join(' | '));

  // Where a model runs.
  const llama = { fileMB: 1926, layers: 28, numCtx: 8192 };
  let p = planSplit({ mode: 'fit', freeMB: 3400, freeRamMB: 16000, ...llama });
  check('fits on the card: graphics card, no warning', p.where === 'gpu' && !p.warning, p.why);
  p = planSplit({ mode: 'fit', freeMB: 2000, freeRamMB: 16000, ...llama });
  check('partly fits: the rest in RAM', p.where === 'split' && !p.warning, p.why);
  p = planSplit({ mode: 'fit', freeMB: NaN, freeRamMB: 60000, hasGraphics: false, ...llama });
  check('no usable card: RAM, and nothing forced', p.where === 'ram' && p.numGpu === null, p.why);
  p = planSplit({ mode: 'ram', freeMB: 3400, freeRamMB: 16000, ...llama });
  check('RAM only: 0 layers on the card, even with room', p.numGpu === 0 && p.where === 'ram', p.why);
  p = planSplit({ mode: 'fit', freeMB: 3000, freeRamMB: 2000, fileMB: 16900, layers: 40, numCtx: 8192 });
  check('too big for what is free: says so', /may run very slowly/.test(p.warning || ''), p.warning);
  p = planSplit({ mode: 'ram', freeMB: 3000, freeRamMB: 2000, ...llama });
  check('RAM only with too little RAM: says so', /may run very slowly/.test(p.warning || ''), p.warning);
  p = planSplit({ mode: 'ram', freeMB: 3000, freeRamMB: 128000, fileMB: 40000, layers: 60, numCtx: 8192 });
  check('lots of RAM, large model, no card needed: fine', p.numGpu === 0 && !p.warning, p.why);

  // This PC, for real (the processor's name comes from Windows).
  const windows = process.platform === 'win32';
  if (!windows) console.log('SKIP the processor name and the summary with it: they are asked of Windows');
  const r = await hw.report({ drives: [] });
  check('this PC: processor and memory read', (!windows || !!r.info.cpu?.name) && r.live.ram.totalGB > 0, `${r.info.cpu?.name}, ${r.live.ram.totalGB} GB`);
  check('this PC: per-thread list', r.live.cpu.cores.length === require('node:os').cpus().length, `${r.live.cpu.cores.length} threads`);
  check('this PC: drive wear and temperature are listed as not available', r.unavailable.some(u => /Drive temperature/.test(u.what)));
  const text = hw.describe(r);
  check('this PC: plain summary', (!windows || /Processor:/.test(text)) && /Memory \(RAM\):/.test(text), text.split('\n')[0]);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
