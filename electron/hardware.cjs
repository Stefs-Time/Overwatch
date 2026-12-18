// Hardware monitoring: everything Windows reports without administrator rights. It has no off switch, and it only reads
// while the System monitor is open (or a question asks), so it costs nothing the rest of the time.
// What this PC cannot report is listed with the reason, rather than left out.
const os = require('node:os');
const { execFile } = require('node:child_process');
const gpu = require('./gpu.cjs');

const NO_GPU_FOR_TESTS = process.env.OLLAMA_CHAT_TEST_NO_GPU === '1';
const NVIDIA_FIELDS = ['name', 'driver_version', 'pstate', 'temperature.gpu', 'fan.speed', 'power.draw', 'power.limit', 'utilization.gpu', 'utilization.memory', 'memory.total', 'memory.used', 'memory.free', 'clocks.gr', 'clocks.mem', 'clocks.max.gr', 'clocks.max.mem', 'pcie.link.gen.current', 'pcie.link.width.current', 'utilization.encoder', 'utilization.decoder'];
const COUNTERS = {
  cpuPerformance: '\\Processor Information(_Total)\\% Processor Performance',
  cpuBaseMHz: '\\Processor Information(_Total)\\Processor Frequency',
  diskRead: '\\PhysicalDisk(_Total)\\Disk Read Bytes/sec',
  diskWrite: '\\PhysicalDisk(_Total)\\Disk Write Bytes/sec',
  diskBusy: '\\PhysicalDisk(_Total)\\% Disk Time',
  netIn: '\\Network Interface(*)\\Bytes Received/sec',
  netOut: '\\Network Interface(*)\\Bytes Sent/sec',
  committed: '\\Memory\\Committed Bytes',
  commitLimit: '\\Memory\\Commit Limit',
  cache: '\\Memory\\Cache Bytes',
  pagesPerSec: '\\Memory\\Pages/sec',
  processes: '\\System\\Processes',
  threads: '\\System\\Threads',
  graphicsMemory: '\\GPU Adapter Memory(*)\\Dedicated Usage'
};
const run = (file, args, timeout = 12000) => new Promise(resolve => {
  execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : String(stdout)));
});

// ---------- parsing (separate, so it can be tested on any PC) ----------
const num = (v) => { const n = Number(String(v ?? '').trim()); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
function parseNvidia(text) {
  return String(text || '').trim().split(/\r?\n/).filter(Boolean).map(line => {
    const c = line.split(',').map(s => s.trim());
    const get = (name) => c[NVIDIA_FIELDS.indexOf(name)];
    return {
      name: get('name'), driver: get('driver_version'), powerState: get('pstate'), temperatureC: num(get('temperature.gpu')), fanPercent: num(get('fan.speed')),
      powerW: num(get('power.draw')), powerLimitW: num(get('power.limit')), busyPercent: num(get('utilization.gpu')), memoryBusyPercent: num(get('utilization.memory')),
      memoryTotalMB: num(get('memory.total')), memoryUsedMB: num(get('memory.used')), memoryFreeMB: num(get('memory.free')),
      clockMHz: num(get('clocks.gr')), memoryClockMHz: num(get('clocks.mem')), maxClockMHz: num(get('clocks.max.gr')), maxMemoryClockMHz: num(get('clocks.max.mem')),
      pcieGen: num(get('pcie.link.gen.current')), pcieWidth: num(get('pcie.link.width.current')), encoderPercent: num(get('utilization.encoder')), decoderPercent: num(get('utilization.decoder'))
    };
  }).filter(g => g.name);
}
// typeperf prints a header row of counter paths and one row of values, as CSV. Wildcards (several network cards) are added up.
function parseCounters(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.startsWith('"'));
  if (lines.length < 2) return null;
  const cells = (l) => l.slice(1, -1).split('","');
  const head = cells(lines[0]), values = cells(lines[1]);
  const out = {};
  for (const [key, path] of Object.entries(COUNTERS)) {
    const [object, counter] = path.slice(1).split('\\');
    const family = object.replace(/\(.*$/, '').toLowerCase();
    let total = null;
    head.forEach((h, i) => {
      const parts = h.toLowerCase().split('\\');
      if (parts.at(-1) === counter.toLowerCase() && parts.at(-2)?.replace(/\(.*$/, '') === family) { const v = num(values[i]); if (v !== null) total = (total || 0) + v; }
    });
    out[key] = total;
  }
  return out;
}
const VIRTUAL_ADAPTER = /basic display|basic render|remote|virtual|parsec|citrix|vmware|hyper-v|mirror|displaylink/i;
function isRealAdapter(name) { return !!name && !VIRTUAL_ADAPTER.test(name); }
// What deserves attention right now.
function warningsFor({ ramUsedPercent, gpus = [], drives = [], commitPercent, pagesPerSec }) {
  const out = [];
  if (ramUsedPercent >= 90) out.push(`RAM is ${ramUsedPercent}% full. Models and apps may slow down.`);
  if (commitPercent >= 90) out.push(`Memory is nearly used up, including the page file (${commitPercent}%). Close something before loading a large model.`);
  if (pagesPerSec >= 2000) out.push('Windows is swapping memory to disk heavily, which slows everything down.');
  for (const g of gpus) {
    if (g.temperatureC !== null && g.temperatureC >= 85) out.push(`${g.name} is hot: ${g.temperatureC} °C.`);
    if (g.memoryTotalMB && g.memoryUsedMB / g.memoryTotalMB >= 0.97) out.push(`${g.name} memory is full. A model that does not fit runs partly from RAM.`);
  }
  for (const d of drives) {
    if (d.health && !/healthy/i.test(d.health)) out.push(`Drive ${d.letter}: reports ${d.health}. Back up what is on it.`);
    if (d.totalGB && d.freeGB / d.totalGB < 0.05) out.push(`Drive ${d.letter}: is nearly full (${d.freeGB} GB free).`);
  }
  return out;
}

// ---------- what does not change: read once ----------
const STATIC_SCRIPT = [
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  '$p=@(Get-CimInstance Win32_Processor | Select-Object Name,Manufacturer,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed,L2CacheSize,L3CacheSize,SocketDesignation)',
  '$m=@(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed,ConfiguredClockSpeed,PartNumber,DeviceLocator,SMBIOSMemoryType)',
  '$a=@(Get-CimInstance Win32_PhysicalMemoryArray | Select-Object MemoryDevices,MaxCapacity)',
  '$v=@(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate)',
  '$b=Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer,Product',
  '$o=Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,LastBootUpTime',
  '$t=$null; try { $t=@(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object { [math]::Round($_.CurrentTemperature/10-273.15,1) }) } catch {}',
  '$w=@(Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining,BatteryStatus,EstimatedRunTime)',
  '@{ cpu=$p; memory=$m; slots=$a; video=$v; board=$b; os=$o; cpuTemperature=$t; battery=$w } | ConvertTo-Json -Depth 4 -Compress'
].join('\n');
const MEMORY_TYPE = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 34: 'DDR5', 35: 'LPDDR5' };
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
function shapeStatic(raw) {
  const memory = list(raw.memory);
  return {
    cpu: list(raw.cpu).map(c => ({ name: String(c.Name || '').trim(), maker: c.Manufacturer || '', cores: c.NumberOfCores, threads: c.NumberOfLogicalProcessors, baseMHz: c.MaxClockSpeed, l2KB: c.L2CacheSize, l3KB: c.L3CacheSize, socket: c.SocketDesignation || '' }))[0] || null,
    ram: {
      modules: memory.map(m => ({ gb: Math.round(Number(m.Capacity) / 1024 ** 3), speedMTs: m.ConfiguredClockSpeed || m.Speed || null, ratedMTs: m.Speed || null, part: String(m.PartNumber || '').trim(), slot: m.DeviceLocator || '', type: MEMORY_TYPE[m.SMBIOSMemoryType] || '' })),
      slots: list(raw.slots).reduce((n, a) => n + (Number(a.MemoryDevices) || 0), 0) || null,
      maxGB: list(raw.slots).reduce((n, a) => n + (Number(a.MaxCapacity) || 0), 0) / 1024 ** 2 || null
    },
    video: list(raw.video).map(v => ({ name: v.Name || '', driver: v.DriverVersion || '', width: v.CurrentHorizontalResolution || null, height: v.CurrentVerticalResolution || null, refresh: v.CurrentRefreshRate || null, real: isRealAdapter(v.Name) })),
    board: raw.board ? `${raw.board.Manufacturer || ''} ${raw.board.Product || ''}`.trim() : '',
    os: raw.os ? `${raw.os.Caption || ''} (${raw.os.Version || ''})`.trim() : '',
    cpuTemperatureC: list(raw.cpuTemperature).map(Number).filter(t => t > 0 && t < 130),
    battery: list(raw.battery).map(b => ({ percent: b.EstimatedChargeRemaining ?? null, charging: [2, 6, 7, 8, 9].includes(b.BatteryStatus), minutesLeft: b.EstimatedRunTime && b.EstimatedRunTime < 71582788 ? b.EstimatedRunTime : null }))[0] || null
  };
}
let staticCache = null, staticPending = null;
async function staticInfo() {
  if (staticCache) return staticCache;
  if (!staticPending) staticPending = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', STATIC_SCRIPT], 25000).then(out => {
    staticPending = null;
    try { staticCache = shapeStatic(JSON.parse(out)); } catch { staticCache = shapeStatic({}); }
    if (NO_GPU_FOR_TESTS) staticCache.video = [{ name: 'Microsoft Basic Display Adapter', driver: '', real: false }];
    return staticCache;
  });
  return staticPending;
}

// ---------- what changes: read on request, at most every few seconds ----------
let previousCores = null;
function corePercents() {
  const now = os.cpus().map(c => c.times);
  const prev = previousCores;
  previousCores = now;
  if (!prev || prev.length !== now.length) return now.map(() => null);
  return now.map((t, i) => {
    const sum = (x) => x.user + x.nice + x.sys + x.idle + x.irq;
    const total = sum(t) - sum(prev[i]);
    return total > 0 ? Math.round(100 * (1 - (t.idle - prev[i].idle) / total)) : 0;
  });
}
async function readGpus() {
  if (NO_GPU_FOR_TESTS) return [];
  return gpu.read();   // NVIDIA through nvidia-smi; Intel, AMD and the rest from Windows
}
let liveCache = { at: 0, value: null, pending: null };
async function liveInfo() {
  if (liveCache.value && Date.now() - liveCache.at < 4000) return liveCache.value;
  if (liveCache.pending) return liveCache.pending;
  liveCache.pending = (async () => {
    const [gpus, counters] = await Promise.all([readGpus(), run('typeperf', [...Object.values(COUNTERS), '-sc', '1'], 8000).then(parseCounters)]);
    const coresNow = corePercents(), known = coresNow.filter(v => v !== null);
    const totalMem = os.totalmem(), freeMem = os.freemem();
    const value = {
      at: new Date().toISOString(),
      cpu: { percent: known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null, cores: coresNow, performancePercent: counters?.cpuPerformance === null || counters?.cpuPerformance === undefined ? null : Math.round(counters.cpuPerformance), baseMHz: counters?.cpuBaseMHz ?? null },
      ram: { totalGB: +(totalMem / 1024 ** 3).toFixed(1), usedGB: +((totalMem - freeMem) / 1024 ** 3).toFixed(1), freeGB: +(freeMem / 1024 ** 3).toFixed(1), usedPercent: Math.round(100 * (1 - freeMem / totalMem)), cacheGB: counters?.cache === null || counters?.cache === undefined ? null : +(counters.cache / 1024 ** 3).toFixed(1), committedGB: counters?.committed ? +(counters.committed / 1024 ** 3).toFixed(1) : null, commitLimitGB: counters?.commitLimit ? +(counters.commitLimit / 1024 ** 3).toFixed(1) : null, pagesPerSec: counters?.pagesPerSec ?? null },
      gpus,
      disk: counters ? { readMBs: +((counters.diskRead || 0) / 1048576).toFixed(1), writeMBs: +((counters.diskWrite || 0) / 1048576).toFixed(1), busyPercent: Math.min(100, Math.round(counters.diskBusy || 0)) } : null,
      network: counters ? { inMbps: +((counters.netIn || 0) * 8 / 1e6).toFixed(2), outMbps: +((counters.netOut || 0) * 8 / 1e6).toFixed(2) } : null,
      system: { uptimeHours: +(os.uptime() / 3600).toFixed(1), processes: counters?.processes ?? null, threads: counters?.threads ?? null },
      graphicsMemoryUsedMB: counters?.graphicsMemory === null || counters?.graphicsMemory === undefined ? null : Math.round(counters.graphicsMemory / 1048576)
    };
    liveCache = { at: Date.now(), value, pending: null };
    return value;
  })().catch(error => { liveCache.pending = null; throw error; });
  return liveCache.pending;
}
// What this PC cannot report, and why.
function unavailable(info, live) {
  const out = [];
  if (!info.cpuTemperatureC.length) out.push({ what: 'Processor temperature', why: 'This PC does not report it to Windows without a vendor tool or driver.' });
  if (!live.gpus.length && info.video.some(v => v.real)) out.push({ what: 'Graphics card readings', why: 'Windows did not report this card\'s use or memory.' });
  else if (live.gpus.some(g => g.source === 'windows')) out.push({ what: `Temperature, fan, power and clocks of ${live.gpus.filter(g => g.source === 'windows').map(g => g.name).join(', ')}`, why: 'Windows does not report these for this card without the maker\'s own tool. Use and memory are read from Windows.' });
  if (!live.disk) out.push({ what: 'Disk and network activity', why: 'Windows performance counters did not answer.' });
  out.push({ what: 'Drive temperature and wear', why: 'Windows only reports these to programs run as administrator.' });
  if (!info.battery) out.push({ what: 'Battery', why: 'No battery found.' });
  return out;
}
async function report(extra = {}) {
  const [info, live] = await Promise.all([staticInfo(), liveInfo()]);
  const drives = extra.drives || [];
  const commitPercent = live.ram.committedGB && live.ram.commitLimitGB ? Math.round(100 * live.ram.committedGB / live.ram.commitLimitGB) : 0;
  return { info, live, warnings: warningsFor({ ramUsedPercent: live.ram.usedPercent, gpus: live.gpus, drives, commitPercent, pagesPerSec: live.ram.pagesPerSec || 0 }), unavailable: unavailable(info, live), backend: gpu.ollamaBackend(), hasRealGraphics: info.video.some(v => v.real) };
}
// Plain text for questions such as "what hardware do I have?" and for Copy report.
function describe(r) {
  const { info, live } = r;
  const lines = [];
  if (info.cpu) lines.push(`Processor: ${info.cpu.name}, ${info.cpu.cores} cores, ${info.cpu.threads} threads, ${info.cpu.baseMHz} MHz base${live.cpu.percent !== null ? `, ${live.cpu.percent}% busy` : ''}.`);
  const mods = info.ram.modules;
  lines.push(`Memory (RAM): ${live.ram.usedGB} GB used of ${live.ram.totalGB} GB, ${live.ram.freeGB} GB free${mods.length ? `; ${mods.length} modules${info.ram.slots ? ` in ${info.ram.slots} slots` : ''}${mods[0].type ? `, ${mods[0].type}` : ''}${mods[0].speedMTs ? ` at ${mods[0].speedMTs} MT/s` : ''}` : ''}.`);
  if (r.backend) lines.push(`Ollama runs on: ${r.backend.backend}${r.backend.devices?.[0]?.name ? ` (${r.backend.devices.map(d => d.name).join(', ')})` : ''}.`);
  for (const g of live.gpus) lines.push(`Graphics card: ${g.name}, ${g.memoryUsedMB ?? '?'} MB of ${g.memoryTotalMB ?? '?'} MB memory used, ${g.busyPercent ?? '?'}% busy${g.temperatureC !== null ? `, ${g.temperatureC} °C` : ''}${g.fanPercent !== null ? `, fan ${g.fanPercent}%` : ''}${g.powerW !== null ? `, ${g.powerW} W of ${g.powerLimitW} W` : ''}${g.clockMHz !== null ? `, ${g.clockMHz} MHz` : ''}.`);
  if (!live.gpus.length) { const names = info.video.filter(v => v.real).map(v => v.name); lines.push(names.length ? `Graphics: ${names.join(', ')} (no live readings).` : 'Graphics: no usable graphics card found, so models run in RAM.'); }
  if (live.disk) lines.push(`Disk activity: ${live.disk.readMBs} MB/s read, ${live.disk.writeMBs} MB/s write, ${live.disk.busyPercent}% busy.`);
  if (live.network) lines.push(`Network: ${live.network.inMbps} Mbit/s in, ${live.network.outMbps} Mbit/s out.`);
  if (info.board) lines.push(`Motherboard: ${info.board}.`);
  if (info.os) lines.push(`Windows: ${info.os}, on for ${live.system.uptimeHours} hours.`);
  if (info.battery) lines.push(`Battery: ${info.battery.percent}%${info.battery.charging ? ', charging' : ''}.`);
  for (const w of r.warnings) lines.push(`Warning: ${w}`);
  for (const u of r.unavailable) lines.push(`Not available: ${u.what}. ${u.why}`);
  return lines.join('\n');
}

module.exports = { report, staticInfo, describe, parseNvidia, parseCounters, warningsFor, isRealAdapter, shapeStatic, NO_GPU_FOR_TESTS };
