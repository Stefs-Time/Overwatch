// Drives and their health, for the system monitor and for questions such as "how much storage do I have?".
// Read with Windows' own storage commands, which need no administrator rights. Temperature and wear need
// administrator rights, so they are not shown. Reading takes a few seconds, so the result is kept for two minutes.
const { execFile } = require('node:child_process');

// One row per drive letter: the volume (size, free, health) with the physical disk it lives on (name, SSD/HDD, bus, health).
const SCRIPT = [
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  '$d=@{}; Get-PhysicalDisk | ForEach-Object { $d[[string]$_.DeviceId]=$_ }',
  '$p=@{}; Get-Partition | Where-Object { $_.DriveLetter } | ForEach-Object { $p[[string]$_.DriveLetter]=$_.DiskNumber }',
  'Get-Volume | Where-Object { $_.DriveLetter } | ForEach-Object { $n=$p[[string]$_.DriveLetter]; $k=$null; if ($n -ne $null) { $k=$d[[string]$n] };',
  '[pscustomobject]@{ letter=[string]$_.DriveLetter; label=$_.FileSystemLabel; fs=$_.FileSystem; type=[string]$_.DriveType; size=$_.Size; free=$_.SizeRemaining; volumeHealth=[string]$_.HealthStatus;',
  'disk=$k.FriendlyName; media=[string]$k.MediaType; bus=[string]$k.BusType; diskHealth=[string]$k.HealthStatus; status=[string]($k.OperationalStatus -join \', \') } } | Sort-Object letter | ConvertTo-Json -Compress'
].join('\n');

let cache = { at: 0, value: null, pending: null };
const GB = 1024 ** 3;
function readDrives() {
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve({ drives: [], error: 'Windows did not report the drives.' });
      try {
        const raw = JSON.parse(stdout || '[]');
        const drives = (Array.isArray(raw) ? raw : [raw]).filter(Boolean).map(v => ({
          letter: v.letter, label: v.label || '', fileSystem: v.fs || '', type: v.type || '',
          totalGB: +(Number(v.size || 0) / GB).toFixed(1), freeGB: +(Number(v.free || 0) / GB).toFixed(1),
          usedPercent: v.size ? Math.round(100 * (1 - Number(v.free || 0) / Number(v.size))) : 0,
          disk: (v.disk || '').trim(), media: v.media && v.media !== 'Unspecified' ? v.media : '', bus: v.bus || '',
          health: [v.volumeHealth, v.diskHealth].filter(Boolean).some(h => h !== 'Healthy') ? [v.volumeHealth, v.diskHealth].find(h => h && h !== 'Healthy') : (v.volumeHealth || v.diskHealth || 'Unknown'),
          status: v.status || ''
        })).filter(d => d.totalGB > 0);
        resolve({ drives });
      } catch { resolve({ drives: [], error: 'The drive list could not be read.' }); }
    });
  });
}
async function storage(fresh = false) {
  if (!fresh && cache.value && Date.now() - cache.at < 120000) return cache.value;
  if (!cache.pending) cache.pending = readDrives().then(value => { cache = { at: Date.now(), value: { ...value, readAt: new Date().toISOString() }, pending: null }; return cache.value; });
  return cache.pending;
}
// Questions about this computer (only these get the system tool).
// "drive" alone is too common ("drive me to the shops"), so only drives, or a drive with a letter or kind.
const ASKS_SYSTEM = /\b(storage|disk|disks|drives|(?:[a-z]:?|hard|ssd|hdd|nvme|external|usb|my|which|each|system) drive|ssds?|hdds?|free space|space left|disk space|ram|vram|cpu|processor|gpu|graphics card|hardware|motherboard|battery|fan speed|pc specs?|system (info|status|health|specs?|resources)|my (pc|computer|laptop)('s)?\s+(specs?|health|storage|memory)|how much memory)\b/i;

// A plain-language summary for the model.
function describeSystem(snapshot, store) {
  const lines = [];
  if (snapshot?.loaded?.length) lines.push(`AI models in memory: ${snapshot.loaded.map(m => `${m.name} (${m.sizeGB} GB)`).join(', ')}.`);
  if (store?.drives?.length) {
    const total = store.drives.reduce((s, d) => s + d.totalGB, 0), free = store.drives.reduce((s, d) => s + d.freeGB, 0);
    lines.push(`Storage: ${store.drives.length} drives, ${free.toFixed(0)} GB free of ${total.toFixed(0)} GB in total.`);
    for (const d of store.drives) lines.push(`- ${d.letter}:${d.label ? ` "${d.label}"` : ''} ${d.freeGB} GB free of ${d.totalGB} GB (${d.usedPercent}% used), ${[d.media, d.bus].filter(Boolean).join(' ')}${d.disk ? ` on ${d.disk}` : ''}, health: ${d.health}${d.status && d.status !== 'OK' ? ` (${d.status})` : ''}.`);
    lines.push('Drive temperature and wear are not shown: Windows only reports them with administrator rights.');
  } else if (store?.error) lines.push(`Storage: ${store.error}`);
  return lines.join('\n');
}

module.exports = { storage, describeSystem, ASKS_SYSTEM };
