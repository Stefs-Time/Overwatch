// Graphics cards from every maker (3.0): NVIDIA through nvidia-smi, Intel and AMD from Windows (registry for the
// real memory size, performance counters for use), and Ollama's backend from its log. Saved samples, so the test
// runs on any PC; the last check reads this PC's cards for real and only reports what it finds.
const gpu = require('../../electron/gpu.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };

// NVIDIA (another tester's RTX card): the same detail as before.
const nv = gpu.parseNvidia('NVIDIA GeForce RTX 4070, 566.36, P2, 54, 30, 110.5, 200.0, 87, 40, 12282, 7900, 4200, 2610, 10501, 3105, 10501, 4, 16, 0, 0\n');
check('NVIDIA: name, vendor and source', nv.length === 1 && nv[0].name === 'NVIDIA GeForce RTX 4070' && nv[0].vendor === 'NVIDIA' && nv[0].source === 'nvidia-smi');
check('NVIDIA: busy, memory, temperature, power', nv[0].busyPercent === 87 && nv[0].memoryTotalMB === 12282 && nv[0].memoryFreeMB === 4200 && nv[0].temperatureC === 54 && nv[0].powerW === 110.5);

// Intel Arc B580 (this PC): the registry has the real 12 GB; WMI would have said 4 GB.
const CLASS = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
const desc = `\r\n${CLASS}\\0000\r\n    DriverDesc    REG_SZ    Intel(R) Arc(TM) B580 Graphics\r\n\r\n${CLASS}\\0001\r\n    DriverDesc    REG_SZ    Microsoft Basic Display Adapter\r\n\r\nEnd of search: 2 match(es) found.\r\n`;
const qw = `\r\n${CLASS}\\0000\r\n    HardwareInformation.qwMemorySize    REG_QWORD    0x300000000\r\n\r\nEnd of search: 1 match(es) found.\r\n`;
const adapters = gpu.parseAdapters(desc, qw, '');
check('Intel: the card is found with its real memory (12 GB), virtual adapters left out', adapters.length === 1 && adapters[0].vendor === 'Intel' && adapters[0].memoryTotalMB === 12288, JSON.stringify(adapters));
// AMD with the older DWORD memory value (REG_BINARY on some drivers).
const amd = gpu.parseAdapters(`${CLASS}\\0000\r\n    DriverDesc    REG_SZ    AMD Radeon RX 7800 XT\r\n`, '', `${CLASS}\\0000\r\n    HardwareInformation.MemorySize    REG_BINARY    00000000\r\n`);
check('AMD: recognised as AMD', amd[0]?.vendor === 'AMD');

const L = '0x00000000_0x00010505';
const head = ['(PDH-CSV 4.0)', `\\\\PC\\GPU Engine(pid_1_luid_${L}_phys_0_eng_0_engtype_3D)\\Utilization Percentage`, `\\\\PC\\GPU Engine(pid_2_luid_${L}_phys_0_eng_0_engtype_3D)\\Utilization Percentage`, `\\\\PC\\GPU Engine(pid_3_luid_${L}_phys_0_eng_1_engtype_Compute)\\Utilization Percentage`, `\\\\PC\\GPU Adapter Memory(luid_${L}_phys_0)\\Dedicated Usage`, '\\\\PC\\GPU Adapter Memory(luid_0x00000000_0x0000abcd_phys_0)\\Dedicated Usage'];
const vals = ['11/22/2026 14:07:31.435', '12.5', '10.0', '64.0', String(5 * 1048576 * 1024), '0'];
const csv = [head, vals].map(r => '"' + r.join('","') + '"').join('\r\n');
const counters = gpu.parseGpuCounters(csv);
const arc = counters.find(c => c.luid === L);
check('Intel: busy % is the busiest engine (compute 64 %), not the sum of all', arc?.busyPercent === 64, JSON.stringify(arc));
check('Intel: memory in use from Windows (5 GB)', arc?.dedicatedMB === 5120);
const combined = gpu.combine(adapters, counters);
check('Intel: total, used and free memory together', combined[0].memoryTotalMB === 12288 && combined[0].memoryUsedMB === 5120 && combined[0].memoryFreeMB === 7168 && combined[0].source === 'windows', JSON.stringify(combined[0]));

// Ollama's backend from its log.
const log = 'time=2026-11-22T12:19:15.230+02:00 level=INFO source=types.go:32 msg="inference compute" id=0 filter_id=0 library=Vulkan compute=0.0 name=Vulkan0 description="Intel(R) Arc(TM) B580 Graphics" libdirs=ollama,vulkan driver=0.0 pci_id="" type=discrete total="11.8 GiB" available="11.2 GiB"';
const b = gpu.parseOllamaLog(`older line\n${log}\n`);
check('Ollama backend read from its log: Vulkan on the Arc B580', b?.backend === 'Vulkan' && /B580/.test(b.devices[0].name) && b.devices[0].totalGB === 11.8, JSON.stringify(b));
const cuda = gpu.parseOllamaLog('time=2026-11-01T08:00:00.000+02:00 level=INFO msg="inference compute" id=GPU-1 library=CUDA variant=v12 compute=8.9 driver=12.7 name=CUDA0 description="NVIDIA GeForce RTX 4070" total="12.0 GiB"');
check('…and CUDA on an NVIDIA card', cuda?.backend === 'CUDA');
check('vendor names', gpu.vendorOf('Intel(R) Arc(TM) A770 Graphics') === 'Intel' && gpu.vendorOf('NVIDIA RTX A2000') === 'NVIDIA' && gpu.vendorOf('AMD Radeon(TM) Graphics') === 'AMD');

(async () => {
  if (process.env.OLLAMA_CHAT_TEST_NO_GPU !== '1') {
    const live = await gpu.read();
    console.log(`      this PC: ${live.map(g => `${g.name} (${g.vendor}, ${g.source}) ${g.memoryUsedMB ?? '?'}/${g.memoryTotalMB ?? '?'} MB, ${g.busyPercent ?? '?'}% busy`).join('; ') || 'no graphics card readings'}`);
    check('this PC: every card found has a name and a memory size', live.every(g => g.name && g.memoryTotalMB > 0));
  }
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})();
