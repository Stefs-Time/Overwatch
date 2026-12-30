// 4.0 (PLAN-4 phase 5): PC monitor and reporter. Read-only: a snapshot of installed apps, startup items, errors and
// crashes from the Event Log (last 7 days), disk health and free space, and what is using memory. Snapshots are kept
// (one a day at most, the last 40) so a report can say what changed since last week. Nothing here changes the PC;
// fixes are for you (Windows Settings) or go through Actions.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

let dir = '', runPs = null;
function init({ dataDir, run } = {}) {
  dir = path.join(dataDir, 'pc-report');
  fs.mkdirSync(dir, { recursive: true });
  runPs = run || powershell;
}
function powershell(script, timeout = 60000) {
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (e, out) => e ? reject(new Error('Windows did not answer in time.')) : resolve(String(out))));
}

// One PowerShell pass, JSON out. Each part is wrapped so one failing part leaves the rest.
const SNAPSHOT_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$o = [ordered]@{}
$keys = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
$o.apps = @(Get-ItemProperty $keys | Where-Object { $_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName } | ForEach-Object { [ordered]@{ name = [string]$_.DisplayName; version = [string]$_.DisplayVersion; publisher = [string]$_.Publisher; installed = [string]$_.InstallDate; mb = [int]([double]$_.EstimatedSize / 1024) } })
$o.startup = @(Get-CimInstance Win32_StartupCommand | ForEach-Object { [ordered]@{ name = [string]$_.Name; command = [string]$_.Command; where = [string]$_.Location } })
$since = (Get-Date).AddDays(-7)
$o.events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System','Application'; Level = 1,2; StartTime = $since } -MaxEvents 600 | ForEach-Object {
  $app = ''; if ($_.ProviderName -eq 'Application Error' -or $_.Id -eq 1000) { $app = [string]$_.Properties[0].Value }
  [ordered]@{ log = $_.LogName; source = [string]$_.ProviderName; id = $_.Id; level = $_.Level; at = $_.TimeCreated.ToString('o'); app = $app; text = ([string]$_.Message).Split([char]10)[0].Trim() } })
$o.disks = @(Get-PhysicalDisk | ForEach-Object { [ordered]@{ name = [string]$_.FriendlyName; health = [string]$_.HealthStatus; media = [string]$_.MediaType; gb = [int]($_.Size / 1GB) } })
$o.volumes = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.Size -gt 0 } | ForEach-Object { [ordered]@{ drive = [string]$_.DriveLetter + ':'; label = [string]$_.FileSystemLabel; gb = [math]::Round($_.Size / 1GB, 1); freeGb = [math]::Round($_.SizeRemaining / 1GB, 1); health = [string]$_.HealthStatus } })
$o.memory = @(Get-Process | Group-Object ProcessName | ForEach-Object { [ordered]@{ name = $_.Name; mb = [int](($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB); count = $_.Count } } | Sort-Object { $_.mb } -Descending | Select-Object -First 10)
$os = Get-CimInstance Win32_OperatingSystem
$o.system = [ordered]@{ os = [string]$os.Caption; build = [string]$os.BuildNumber; bootedAt = $os.LastBootUpTime.ToString('o'); ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1); freeRamGb = [math]::Round($os.FreePhysicalMemory / 1MB, 1) }
$cpu = @(Get-CimInstance Win32_Processor)
$hw = [ordered]@{ cpu = [ordered]@{ name = ([string]$cpu[0].Name).Trim(); cores = [int](($cpu | Measure-Object NumberOfCores -Sum).Sum); threads = [int](($cpu | Measure-Object NumberOfLogicalProcessors -Sum).Sum); load = [int](($cpu | Measure-Object LoadPercentage -Average).Average) } }
$hw.gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic Display|Remote|Virtual|Parsec|Meta' } | ForEach-Object { [ordered]@{ name = [string]$_.Name; driver = [string]$_.DriverVersion; driverDate = $(if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { '' }) } })
$hw.temps = @(Get-CimInstance -Namespace root/wmi MSAcpi_ThermalZoneTemperature | ForEach-Object { [ordered]@{ zone = ([string]$_.InstanceName).Split('\')[-1]; c = [math]::Round($_.CurrentTemperature / 10 - 273.15, 0) } } | Where-Object { $_.c -gt 0 -and $_.c -lt 130 })
$hw.diskWear = @(Get-PhysicalDisk | ForEach-Object { $r = $_ | Get-StorageReliabilityCounter; if ($r) { [ordered]@{ name = [string]$_.FriendlyName; wear = $r.Wear; c = $r.Temperature; readErrors = $r.ReadErrorsUncorrected } } } | Where-Object { $_ })
$o.hardware = $hw
$o | ConvertTo-Json -Depth 5 -Compress
`;

const arr = (x) => Array.isArray(x) ? x : x ? [x] : [];
// Tidy what Windows returned: duplicates out, events grouped by source (one line each, with a count).
function tidy(raw, at = new Date().toISOString()) {
  const seen = new Set();
  const apps = arr(raw.apps).filter(a => a?.name && !seen.has(a.name.toLowerCase()) && seen.add(a.name.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const groups = new Map();
  for (const e of arr(raw.events)) {
    const crash = !!e.app || /crash|stopped working|faulting/i.test(e.text || '');
    const k = crash ? `crash:${(e.app || e.source).toLowerCase()}` : `${e.log}:${e.source}:${e.id}`;
    const g = groups.get(k) || { key: k, kind: crash ? 'crash' : 'error', source: e.source, app: e.app || '', id: e.id, log: e.log, count: 0, last: '', text: e.text || '' };
    g.count++; if (!g.last || e.at > g.last) { g.last = e.at; g.text = e.text || g.text; }
    groups.set(k, g);
  }
  const events = [...groups.values()].sort((a, b) => (b.kind === 'crash') - (a.kind === 'crash') || b.count - a.count);
  const hw = raw.hardware || {};
  const hardware = { cpu: hw.cpu || null, gpus: arr(hw.gpus).filter(g => g?.name), temps: arr(hw.temps).filter(t => Number.isFinite(t?.c)), diskWear: arr(hw.diskWear).filter(w => w?.name) };
  return { at, system: raw.system || {}, hardware, apps, startup: arr(raw.startup).filter(s => s?.name), events, disks: arr(raw.disks), volumes: arr(raw.volumes), memory: arr(raw.memory) };
}

async function snapshot({ save = true } = {}) {
  const out = await runPs(SNAPSHOT_PS, 90000);
  const json = String(out).trim().split('\n').reverse().find(l => l.trim().startsWith('{'));
  if (!json) throw new Error('Windows returned nothing to report.');
  const snap = tidy(JSON.parse(json));
  if (save) keep(snap);
  return snap;
}
// One snapshot per day is kept (the newest of that day); the last 40 days.
function keep(snap) {
  // 5.0: your own day, not the UTC one (a report made after midnight was filed under yesterday and replaced it).
  const d = new Date(snap.at), file = path.join(dir, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`);
  fs.writeFileSync(file, JSON.stringify(snap));
  const all = list();
  for (const f of all.slice(40)) fs.rmSync(path.join(dir, f), { force: true });
}
const list = () => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().reverse() : [];
function load(f) { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } }
const latest = () => { const f = list()[0]; return f ? load(f) : null; };
// The snapshot closest to N days before `snap` (at least one day older).
function before(snap, days = 7) {
  const want = Date.parse(snap.at) - days * 86400000;
  let best = null;
  for (const f of list()) { const s = load(f); if (!s || s.at.slice(0, 10) >= snap.at.slice(0, 10)) continue; if (!best || Math.abs(Date.parse(s.at) - want) < Math.abs(Date.parse(best.at) - want)) best = s; }
  return best;
}

function diff(prev, cur) {
  if (!prev) return null;
  const by = (l, k) => new Map(l.map(x => [String(x[k]).toLowerCase(), x]));
  const pa = by(prev.apps, 'name'), ca = by(cur.apps, 'name');
  const ps = by(prev.startup, 'name'), cs = by(cur.startup, 'name');
  const pe = new Set(prev.events.map(e => e.key));
  const pv = by(prev.volumes, 'drive');
  return {
    since: prev.at,
    appsAdded: cur.apps.filter(a => !pa.has(a.name.toLowerCase())),
    appsRemoved: prev.apps.filter(a => !ca.has(a.name.toLowerCase())),
    appsUpdated: cur.apps.filter(a => pa.has(a.name.toLowerCase()) && a.version && pa.get(a.name.toLowerCase()).version && pa.get(a.name.toLowerCase()).version !== a.version).map(a => ({ ...a, from: pa.get(a.name.toLowerCase()).version })),
    startupAdded: cur.startup.filter(s => !ps.has(s.name.toLowerCase())),
    startupRemoved: prev.startup.filter(s => !cs.has(s.name.toLowerCase())),
    newProblems: cur.events.filter(e => !pe.has(e.key)),
    space: cur.volumes.map(v => { const p = pv.get(v.drive.toLowerCase()); return p ? { drive: v.drive, freeGb: v.freeGb, change: Math.round((v.freeGb - p.freeGb) * 10) / 10 } : null; }).filter(x => x && Math.abs(x.change) >= 1)
  };
}

// What deserves a look: crashes, failing disks, a nearly full drive, new startup items.
function warnings(snap, d) {
  const out = [];
  for (const k of snap.disks.filter(k => k.health && !/healthy/i.test(k.health))) out.push({ tone: 'bad', text: `Disk ${k.name} reports "${k.health}". Back up what matters on it.` });
  for (const v of snap.volumes) if (v.gb > 0 && v.freeGb / v.gb < 0.1) out.push({ tone: 'warn', text: `${v.drive} is nearly full (${v.freeGb} GB free of ${v.gb} GB).` });
  const crashes = snap.events.filter(e => e.kind === 'crash');
  if (crashes.length) out.push({ tone: 'warn', text: `${crashes.length} app${crashes.length === 1 ? '' : 's'} crashed this week: ${crashes.slice(0, 3).map(c => c.app || c.source).join(', ')}.` });
  const hw = snap.hardware || {};
  for (const t of hw.temps || []) if (t.c >= 90) out.push({ tone: 'bad', text: `Running hot: ${t.zone} at ${t.c} °C. Check the fans and airflow.` });
  for (const w of hw.diskWear || []) {
    if (w.wear >= 80) out.push({ tone: 'bad', text: `Disk ${w.name} is ${w.wear}% worn. Plan to replace it and keep backups current.` });
    if (w.readErrors > 0) out.push({ tone: 'bad', text: `Disk ${w.name} has ${w.readErrors} read error${w.readErrors === 1 ? '' : 's'} it could not correct. Back up what matters on it.` });
  }
  if (d?.startupAdded.length) out.push({ tone: 'warn', text: `New at startup: ${d.startupAdded.map(s => s.name).join(', ')}.` });
  return out;
}

function bySource(list) { const m = new Map(); for (const e of list) { const g = m.get(e.source) || { source: e.source, count: 0, last: '', text: e.text }; g.count += e.count; if (e.last > g.last) { g.last = e.last; g.text = e.text; } m.set(e.source, g); } return [...m.values()].sort((a, b) => b.count - a.count); }
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short' });
// A plain report, readable on its own (also what Ask reads).
function report(snap, d = diff(before(snap), snap)) {
  const L = [`PC report, ${fmtDay(snap.at)}`];
  const w = warnings(snap, d);
  L.push(w.length ? 'Worth a look:\n' + w.map(x => `- ${x.text}`).join('\n') : 'Nothing needs your attention.');
  if (d) {
    L.push(`Changes since ${fmtDay(d.since)}:`);
    const ch = [];
    if (d.appsAdded.length) ch.push(`- Installed: ${d.appsAdded.map(a => a.name).join(', ')}`);
    if (d.appsRemoved.length) ch.push(`- Removed: ${d.appsRemoved.map(a => a.name).join(', ')}`);
    if (d.appsUpdated.length) ch.push(`- Updated: ${d.appsUpdated.map(a => `${a.name} ${a.from} → ${a.version}`).join(', ')}`);
    if (d.startupAdded.length) ch.push(`- New at startup: ${d.startupAdded.map(s => s.name).join(', ')}`);
    if (d.startupRemoved.length) ch.push(`- No longer at startup: ${d.startupRemoved.map(s => s.name).join(', ')}`);
    if (d.newProblems.length) ch.push(`- New errors: ${d.newProblems.slice(0, 5).map(e => e.app || e.source).join(', ')}`);
    for (const s of d.space) ch.push(`- ${s.drive} free space ${s.change > 0 ? 'up' : 'down'} ${Math.abs(s.change)} GB (now ${s.freeGb} GB)`);
    L.push(ch.length ? ch.join('\n') : '- Nothing changed.');
  } else L.push('This is the first report; next week it will say what changed.');
  const errs = bySource(snap.events.filter(e => e.kind === 'error'));
  L.push(`Errors in the last 7 days: ${errs.length ? errs.slice(0, 5).map(e => `${e.source} (${plural(e.count, 'time')})`).join(', ') : 'none'}.`);
  L.push(`Startup: ${snap.startup.length ? snap.startup.map(s => s.name).join(', ') : 'nothing'}.`);
  L.push(`Using most memory now: ${snap.memory.slice(0, 5).map(m => `${m.name} ${m.mb >= 1024 ? (m.mb / 1024).toFixed(1) + ' GB' : m.mb + ' MB'}`).join(', ')}.`);
  L.push(`Drives: ${snap.volumes.map(v => `${v.drive} ${v.freeGb} GB free of ${v.gb} GB`).join(', ')}. Disks: ${snap.disks.map(k => `${k.name} ${k.health || 'unknown'}`).join(', ')}.`);
  const hw = snap.hardware || {};
  if (hw.cpu?.name) L.push(`Processor: ${hw.cpu.name}, ${hw.cpu.cores} cores, ${hw.cpu.load}% busy when checked. Memory: ${snap.system.ramGb || '?'} GB (${snap.system.freeRamGb ?? '?'} GB free).`);
  if (hw.gpus?.length) L.push(`Graphics: ${hw.gpus.map(g => `${g.name}${g.driver ? ` (driver ${g.driver}${g.driverDate ? `, ${g.driverDate}` : ''})` : ''}`).join('; ')}.`);
  L.push(hw.temps?.length ? `Temperatures: ${hw.temps.map(t => `${t.zone} ${t.c} °C`).join(', ')}.` : 'Temperatures: Windows does not share them on this PC without extra tools.');
  if (hw.diskWear?.length) L.push(`Disk wear: ${hw.diskWear.map(w => `${w.name} ${w.wear ?? '?'}%${Number.isFinite(w.c) && w.c > 0 ? `, ${w.c} °C` : ''}`).join('; ')}.`);
  L.push(`${plural(snap.apps.length, 'app')} installed.`);
  return L.join('\n');
}

// Settings: how often a snapshot is taken in the background (daily is the default; weekly also fine; off).
const setFile = () => path.join(dir, 'settings.json');
function settings() { try { return { every: 'daily', ...JSON.parse(fs.readFileSync(setFile(), 'utf8')) }; } catch { return { every: 'daily' }; } }
function setSettings(s) { const every = ['daily', 'weekly', 'off'].includes(s?.every) ? s.every : 'daily'; fs.writeFileSync(setFile(), JSON.stringify({ every })); return { every }; }
function due(now = Date.now()) {
  const { every } = settings(); if (every === 'off') return false;
  const last = latest(); if (!last) return true;
  return now - Date.parse(last.at) >= (every === 'weekly' ? 7 : 1) * 86400000 - 3600000;
}

// Updates waiting (asks winget; uses the internet, so only when you press the button).
async function updates() {
  const out = await runPs('winget upgrade --accept-source-agreements --disable-interactivity 2>$null | Out-String -Width 400', 120000);
  return parseWinget(out);
}
function parseWinget(text) {
  const lines = String(text).split(/\r?\n/);
  const h = lines.findIndex(l => /^Name\s+Id\s+Version\s+Available/.test(l.replace(/^[^A-Za-z]*/, '')));
  if (h < 0) return [];
  const head = lines[h].replace(/^[^A-Za-z]*/, '');
  const offset = lines[h].length - head.length;
  const cols = ['Id', 'Version', 'Available', 'Source'].map(c => head.indexOf(c) + offset);
  const out = [];
  for (const l of lines.slice(h + 2)) {
    if (!l.trim() || /upgrades? available|^-+$/.test(l.trim())) continue;
    if (l.length < cols[2]) continue;
    const cut = (a, b) => l.slice(a, b > 0 ? b : undefined).trim();
    out.push({ name: cut(0, cols[0]), id: cut(cols[0], cols[1]), version: cut(cols[1], cols[2]), available: cut(cols[2], cols[3] > 0 ? cols[3] : undefined) });
  }
  return out.filter(x => x.name && x.id);
}

module.exports = { bySource, init, snapshot, tidy, diff, warnings, report, latest, before, list, settings, setSettings, due, updates, parseWinget, keep, SNAPSHOT_PS };
