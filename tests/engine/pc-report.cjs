// PC report (4.0, PLAN-4 phase 5): snapshots from a stand-in for Windows (no real PC is read), events grouped,
// crashes found, what changed since last week, warnings, the plain report, one kept per day, settings and when one
// is due, and winget's update table parsed. Usage: node tests/engine/pc-report.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const r = require('../../electron/pc-report.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-pcreport-'));
  let windows = {};
  let asked = '';
  r.init({ dataDir, run: async (script) => { asked = script; return 'noise\n' + JSON.stringify(windows); } });
  const base = {
    system: { os: 'Windows 11 Pro', ramGb: 32, freeRamGb: 12 },
    apps: [{ name: 'Steam', version: '1.0' }, { name: 'GIMP', version: '2.10' }, { name: 'steam', version: '1.0' }],
    startup: [{ name: 'Steam', command: 'steam.exe', where: 'HKCU Run' }],
    events: [
      { log: 'Application', source: 'Application Error', id: 1000, at: '2026-12-01T10:00:00Z', app: 'game.exe', text: 'Faulting application name: game.exe' },
      { log: 'Application', source: 'Application Error', id: 1000, at: '2026-12-02T10:00:00Z', app: 'game.exe', text: 'Faulting application name: game.exe' },
      { log: 'System', source: 'Disk', id: 7, at: '2026-12-02T11:00:00Z', app: '', text: 'The device has a bad block.' }
    ],
    disks: [{ name: 'SSD 1', health: 'Healthy', media: 'SSD', gb: 477 }],
    volumes: [{ drive: 'C:', gb: 476, freeGb: 160 }],
    memory: [{ name: 'chrome', mb: 1800, count: 20 }]
  };
  windows = base;
  const s1 = r.tidy(base, '2026-12-03T08:00:00.000Z'); r.keep(s1);
  check('duplicate apps are merged (Steam once)', s1.apps.length === 2);
  check('crashes are grouped per app with a count', s1.events[0].kind === 'crash' && s1.events[0].app === 'game.exe' && s1.events[0].count === 2);
  check('other errors are kept by source', s1.events.some(e => e.kind === 'error' && e.source === 'Disk'));
  let w = r.warnings(s1, null);
  check('a crash is worth a look; a healthy disk and free space are not', w.length === 1 && /game\.exe/.test(w[0].text));

  windows = { ...base, apps: [{ name: 'Steam', version: '1.1' }, { name: 'Blender', version: '4.2' }], startup: [...base.startup, { name: 'Updater', command: 'u.exe', where: 'HKLM Run' }], events: [{ log: 'System', source: 'Kernel-Power', id: 41, at: '2026-12-09T07:00:00Z', app: '', text: 'The system rebooted without cleanly shutting down.' }], disks: [{ name: 'SSD 1', health: 'Warning', media: 'SSD', gb: 477 }], volumes: [{ drive: 'C:', gb: 476, freeGb: 30 }] };
  const s2 = await r.snapshot();
  check('a snapshot asks Windows once, read-only (no Remove/Set/Stop commands)', /Get-ItemProperty/.test(asked) && !/Remove-|Set-Item|Stop-Process|Uninstall-/.test(asked));
  check('snapshots are kept one per day', r.list().length === 2);
  const d = r.diff(r.before(s2), s2);
  check('changes: Blender installed, GIMP removed, Steam updated 1.0 → 1.1', d.appsAdded.map(a => a.name).join() === 'Blender' && d.appsRemoved.map(a => a.name).join() === 'GIMP' && d.appsUpdated[0]?.from === '1.0' && d.appsUpdated[0]?.version === '1.1');
  check('changes: a new startup item, a new error, 130 GB less free on C:', d.startupAdded[0]?.name === 'Updater' && d.newProblems[0]?.source === 'Kernel-Power' && d.space[0]?.change === -130);
  w = r.warnings(s2, d);
  check('warnings: the disk health, the new startup item (C: at 6% free is nearly full)', w.some(x => x.tone === 'bad' && /SSD 1/.test(x.text)) && w.some(x => /Updater/.test(x.text)) && w.some(x => /C: is nearly full/.test(x.text)), JSON.stringify(w));
  const text = r.report(s2, d);
  check('the report says what changed, in plain words', /Changes since/.test(text) && /Installed: Blender/.test(text) && /Steam 1\.0 → 1\.1/.test(text) && /New at startup: Updater/.test(text) && /C: free space down 130 GB/.test(text), text);
  check('a first report says so', /first report/.test(r.report(s1, null)));

  check('settings: daily by default; weekly and off kept; nonsense refused', r.settings().every === 'daily' && r.setSettings({ every: 'weekly' }).every === 'weekly' && r.setSettings({ every: 'hourly' }).every === 'daily');
  r.setSettings({ every: 'daily' });
  check('not due right after a snapshot; due a day later', !r.due(Date.parse(s2.at) + 3600e3) && r.due(Date.parse(s2.at) + 86400e3));
  r.setSettings({ every: 'off' }); check('off: never due', !r.due(Date.parse(s2.at) + 30 * 86400e3)); r.setSettings({ every: 'daily' });

  const wg = r.parseWinget(`   - \\ |\nName                 Id                     Version   Available  Source\n-----------------------------------------------------------------------\nGit                  Git.Git                2.44.0    2.47.1     winget\nMozilla Firefox (x64 Mozilla.Firefox        131.0     133.0      winget\n2 upgrades available.\n`);
  check('winget: the update table is read', wg.length === 2 && wg[0].id === 'Git.Git' && wg[0].available === '2.47.1' && wg[1].version === '131.0', JSON.stringify(wg));
  check('winget: nothing to update reads as none', r.parseWinget('No installed package found matching input criteria.').length === 0);

  // 4.0.0: hardware (processor, graphics, temperatures and disk wear where Windows gives them)
  check('a first report from before 4.0.0 (no hardware) still reads', !!r.report(s1, null) && Array.isArray(s1.hardware.gpus) && s1.hardware.temps.length === 0);
  check('the snapshot asks for the processor, graphics, temperatures and disk wear', /Win32_Processor/.test(r.SNAPSHOT_PS) && /Win32_VideoController/.test(r.SNAPSHOT_PS) && /MSAcpi_ThermalZoneTemperature/.test(r.SNAPSHOT_PS) && /Get-StorageReliabilityCounter/.test(r.SNAPSHOT_PS));
  const hot = r.tidy({ ...base, hardware: { cpu: { name: 'Ryzen 7', cores: 8, threads: 16, load: 12 }, gpus: { name: 'Intel(R) Arc(TM) B580 Graphics', driver: '32.0.101.9261', driverDate: '2026-11-27' }, temps: [{ zone: 'TZ00_0', c: 95 }, { zone: 'bad', c: 'x' }], diskWear: [{ name: 'SSD 1', wear: 85, c: 41, readErrors: 2 }] } }, '2026-12-05T08:00:00.000Z');
  check('one graphics card (not a list) is read as a list; nonsense temperatures dropped', hot.hardware.gpus.length === 1 && hot.hardware.temps.length === 1);
  const hw = r.warnings(hot, null);
  check('hot parts, a worn disk and uncorrected read errors are worth a look', hw.some(x => /Running hot: TZ00_0 at 95/.test(x.text)) && hw.some(x => /85% worn/.test(x.text)) && hw.some(x => /2 read errors/.test(x.text)));
  const ht = r.report(hot, null);
  check('the report names the processor, graphics driver and temperatures', /Processor: Ryzen 7, 8 cores, 12% busy/.test(ht) && /Arc\(TM\) B580 Graphics \(driver 32\.0\.101\.9261, 2026-11-27\)/.test(ht) && /TZ00_0 95 °C/.test(ht) && /Disk wear: SSD 1 85%/.test(ht), ht);
  check('no temperatures: says Windows does not share them', /Windows does not share them/.test(r.report(s1, null)));

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
