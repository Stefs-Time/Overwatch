// Graphics cards from every maker (3.0). NVIDIA cards are read with NVIDIA's own tool (nvidia-smi), which gives the
// most detail: temperature, fan, power and clocks. Every other card (Intel Arc, AMD Radeon, and NVIDIA without the
// tool) is read from Windows itself, with no extra software and no administrator rights:
//   - how busy it is, from the "GPU Engine" performance counters (the busiest engine type, as Task Manager shows);
//   - memory in use, from the "GPU Adapter Memory" counters;
//   - total memory, from the driver's registry entry (HardwareInformation.qwMemorySize). The WMI value most programs
//     show stops at 4 GB, which is wrong for any modern card (the Arc B580 has 12 GB).
// Which backend Ollama runs on (CUDA, Vulkan, ROCm, or none) is read from Ollama's own log, when it is there.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const NO_GPU_FOR_TESTS = process.env.OLLAMA_CHAT_TEST_NO_GPU === '1';
const NVIDIA_FIELDS = ['name', 'driver_version', 'pstate', 'temperature.gpu', 'fan.speed', 'power.draw', 'power.limit', 'utilization.gpu', 'utilization.memory', 'memory.total', 'memory.used', 'memory.free', 'clocks.gr', 'clocks.mem', 'clocks.max.gr', 'clocks.max.mem', 'pcie.link.gen.current', 'pcie.link.width.current', 'utilization.encoder', 'utilization.decoder'];
const DISPLAY_CLASS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
const VIRTUAL_ADAPTER = /basic display|basic render|remote|virtual|parsec|citrix|vmware|hyper-v|mirror|displaylink|idd/i;
const run = (file, args, timeout = 8000) => new Promise(resolve => {
  execFile(file, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve(error && !stdout ? null : String(stdout || '')));
});
const num = (v) => { const s = String(v ?? '').trim(); const n = Number(s); return s !== '' && Number.isFinite(n) ? n : null; };
const vendorOf = (name) => /nvidia|geforce|rtx|quadro|tesla/i.test(name) ? 'NVIDIA' : /intel|arc\(tm\)|\barc\b|iris|uhd graphics/i.test(name) ? 'Intel' : /amd|radeon|ati\b/i.test(name) ? 'AMD' : /qualcomm|adreno/i.test(name) ? 'Qualcomm' : '';

// ---------- parsing (separate, so it can be tested on any PC) ----------
function parseNvidia(text) {
  return String(text || '').trim().split(/\r?\n/).filter(Boolean).map(line => {
    const c = line.split(',').map(s => s.trim());
    const get = (name) => c[NVIDIA_FIELDS.indexOf(name)];
    return {
      name: get('name'), vendor: 'NVIDIA', source: 'nvidia-smi', driver: get('driver_version'), powerState: get('pstate'), temperatureC: num(get('temperature.gpu')), fanPercent: num(get('fan.speed')),
      powerW: num(get('power.draw')), powerLimitW: num(get('power.limit')), busyPercent: num(get('utilization.gpu')), memoryBusyPercent: num(get('utilization.memory')),
      memoryTotalMB: num(get('memory.total')), memoryUsedMB: num(get('memory.used')), memoryFreeMB: num(get('memory.free')),
      clockMHz: num(get('clocks.gr')), memoryClockMHz: num(get('clocks.mem')), maxClockMHz: num(get('clocks.max.gr')), maxMemoryClockMHz: num(get('clocks.max.mem')),
      pcieGen: num(get('pcie.link.gen.current')), pcieWidth: num(get('pcie.link.width.current')), encoderPercent: num(get('utilization.encoder')), decoderPercent: num(get('utilization.decoder'))
    };
  }).filter(g => g.name);
}
// `reg query … /s /v <value>` output: blocks of a key line, then "    <value>    REG_x    <data>".
function parseRegistry(text, value) {
  const out = new Map();
  let key = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) { key = line.trim(); continue; }
    const m = line.match(/^\s+(\S+)\s+(REG_\w+)\s+(.*)$/);
    if (key && m && m[1].toLowerCase() === value.toLowerCase()) {
      const raw = m[3].trim();
      out.set(key.split('\\').pop(), m[2] === 'REG_QWORD' || m[2] === 'REG_DWORD' ? Number(BigInt(raw)) : m[2] === 'REG_BINARY' ? Number(BigInt('0x' + (raw.match(/../g) || []).reverse().join('') || '0')) : raw);
    }
  }
  return out;
}
// The display adapters Windows knows, with their real memory size.
function parseAdapters(descText, qwText, dwText) {
  const names = parseRegistry(descText, 'DriverDesc'), big = parseRegistry(qwText, 'HardwareInformation.qwMemorySize'), small = parseRegistry(dwText, 'HardwareInformation.MemorySize');
  return [...names].map(([id, name]) => ({ id, name, vendor: vendorOf(name), memoryTotalMB: Math.round((big.get(id) || small.get(id) || 0) / 1048576) || null }))
    .filter(a => !VIRTUAL_ADAPTER.test(a.name));
}
// typeperf CSV for the GPU counters: busy % per adapter (luid) = the busiest engine type, adding up its processes;
// memory used per adapter = Dedicated Usage.
function parseGpuCounters(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.startsWith('"'));
  if (lines.length < 2) return [];
  const cells = (l) => l.slice(1, -1).split('","');
  const head = cells(lines[0]), values = cells(lines[lines.length - 1]);
  const adapters = new Map();
  const at = (luid) => { if (!adapters.has(luid)) adapters.set(luid, { luid, engines: {}, dedicatedMB: null, sharedMB: null }); return adapters.get(luid); };
  head.forEach((h, i) => {
    const v = num(values[i]); if (v === null) return;
    const luid = (h.match(/luid_(0x[0-9a-f]+_0x[0-9a-f]+)/i) || [])[1];
    if (!luid) return;
    if (/\\GPU Engine\(/i.test(h) && /Utilization Percentage$/i.test(h)) {
      const type = (h.match(/engtype_([^)]*)\)/i) || [])[1] || 'other';
      const a = at(luid); a.engines[type || 'other'] = (a.engines[type || 'other'] || 0) + v;
    } else if (/\\GPU Adapter Memory\(/i.test(h) && /Dedicated Usage$/i.test(h)) at(luid).dedicatedMB = Math.round(v / 1048576);
    else if (/\\GPU Adapter Memory\(/i.test(h) && /Shared Usage$/i.test(h)) at(luid).sharedMB = Math.round(v / 1048576);
  });
  return [...adapters.values()].map(a => ({ luid: a.luid, busyPercent: Math.min(100, Math.round(Math.max(0, ...Object.values(a.engines)))), dedicatedMB: a.dedicatedMB, sharedMB: a.sharedMB, engines: a.engines }));
}
// Put the counters with the adapters. Windows does not say which counter belongs to which registry entry, so the
// adapter using the most dedicated memory is matched with the card with the most memory, and so on down.
function combine(adapters, counters) {
  const cards = adapters.slice().sort((a, b) => (b.memoryTotalMB || 0) - (a.memoryTotalMB || 0));
  const used = counters.filter(c => c.dedicatedMB !== null || Object.keys(c.engines).length).sort((a, b) => (b.dedicatedMB || 0) - (a.dedicatedMB || 0));
  return cards.map((card, i) => {
    const c = used[i] || null;
    const total = card.memoryTotalMB, usedMB = c?.dedicatedMB ?? null;
    return { name: card.name, vendor: card.vendor, source: 'windows', busyPercent: c ? c.busyPercent : null, memoryTotalMB: total, memoryUsedMB: usedMB, memoryFreeMB: total && usedMB !== null ? Math.max(0, total - usedMB) : null,
      temperatureC: null, fanPercent: null, powerW: null, powerLimitW: null, clockMHz: null };
  });
}
// Ollama's log names the compute device it found, e.g. library=Vulkan … description="Intel(R) Arc(TM) B580 Graphics" … total="11.8 GiB".
function parseOllamaLog(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => /msg="inference compute"/.test(l));
  if (!lines.length) return null;
  const lastStart = lines.at(-1).match(/^time=(\S+)/)?.[1]?.slice(0, 16);
  const recent = lines.filter(l => l.match(/^time=(\S+)/)?.[1]?.slice(0, 16) === lastStart);
  const devices = recent.map(l => ({
    library: (l.match(/library=(\S+)/) || [])[1] || '',
    name: (l.match(/description="([^"]+)"/) || l.match(/name=(\S+)/) || [])[1] || '',
    totalGB: num(((l.match(/total="([\d.]+) GiB"/) || [])[1]))
  }));
  const cpuOnly = devices.every(d => /^cpu$/i.test(d.library));
  return { devices, backend: cpuOnly ? 'CPU' : [...new Set(devices.map(d => d.library).filter(Boolean))].join(', '), at: lines.at(-1).match(/^time=(\S+)/)?.[1] || '' };
}

// ---------- reading ----------
let adapterCache = null;
async function adapters() {
  if (adapterCache) return adapterCache;
  const [desc, qw, dw] = await Promise.all([
    run('reg', ['query', DISPLAY_CLASS, '/s', '/v', 'DriverDesc']),
    run('reg', ['query', DISPLAY_CLASS, '/s', '/v', 'HardwareInformation.qwMemorySize']),
    run('reg', ['query', DISPLAY_CLASS, '/s', '/v', 'HardwareInformation.MemorySize'])
  ]);
  adapterCache = parseAdapters(desc, qw, dw);
  return adapterCache;
}
let cache = { at: 0, value: null, pending: null };
// All graphics cards with live readings. NVIDIA through nvidia-smi when it is there; the rest from Windows.
async function read() {
  if (NO_GPU_FOR_TESTS) return [];
  if (cache.value && Date.now() - cache.at < 2500) return cache.value;
  if (cache.pending) return cache.pending;
  cache.pending = (async () => {
    const [nv, list, counters] = await Promise.all([
      run('nvidia-smi', [`--query-gpu=${NVIDIA_FIELDS.join(',')}`, '--format=csv,noheader,nounits'], 4000).then(parseNvidia),
      adapters().catch(() => []),
      run('typeperf', ['\\GPU Engine(*)\\Utilization Percentage', '\\GPU Adapter Memory(*)\\Dedicated Usage', '-sc', '1'], 9000).then(parseGpuCounters)
    ]);
    const others = list.filter(a => !(a.vendor === 'NVIDIA' && nv.length));
    const fromWindows = combine(others, counters).filter(g => g.memoryTotalMB || g.busyPercent !== null);
    // NVIDIA's own readings first; an Intel or AMD card next to it is read from Windows. When both are there, the
    // counters of the NVIDIA card would be matched to the other card, so only add Windows readings without NVIDIA.
    const value = nv.length ? [...nv, ...fromWindows.map(g => ({ ...g, busyPercent: null, memoryUsedMB: null, memoryFreeMB: null }))] : fromWindows;
    cache = { at: Date.now(), value, pending: null };
    return value;
  })().catch(() => { cache.pending = null; return []; });
  return cache.pending;
}
// The card models run on: the one with the most memory.
async function main() { const all = await read(); return all.slice().sort((a, b) => (b.memoryTotalMB || 0) - (a.memoryTotalMB || 0))[0] || null; }
async function freeMB() { const g = await main(); return g && Number.isFinite(g.memoryFreeMB) ? g.memoryFreeMB : NaN; }
function ollamaBackend() {
  try {
    const file = path.join(process.env.LOCALAPPDATA || '', 'Ollama', 'server.log');
    const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
    return parseOllamaLog(buf.toString('utf8'));
  } catch { return null; }
}

module.exports = { read, main, freeMB, adapters, ollamaBackend, parseNvidia, parseRegistry, parseAdapters, parseGpuCounters, combine, parseOllamaLog, vendorOf, NVIDIA_FIELDS };
