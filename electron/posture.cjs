// PC privacy check (Privacy & system → Privacy Guard): how safe this computer is for private data. Read-only, no
// administrator rights, run only when asked (it takes several seconds). Inspired by OpenJarvis's host scan, which
// covers macOS and Linux; these checks are written for Windows.
const { execFile } = require('node:child_process');

const SCRIPT = [
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  '$r=@{}',
  'try { $r.bitlocker = (New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive + "\\").Self.ExtendedProperty("System.Volume.BitLockerProtection") } catch {}',
  '$r.listen = @(Get-NetTCPConnection -LocalPort 11434 -ErrorAction SilentlyContinue | Where-Object { $_.RemotePort -eq 0 } | ForEach-Object { [string]$_.LocalAddress } | Select-Object -Unique)',
  '$r.ollamaHostUser = [Environment]::GetEnvironmentVariable("OLLAMA_HOST","User"); $r.ollamaHostMachine = [Environment]::GetEnvironmentVariable("OLLAMA_HOST","Machine")',
  'try { $r.firewall = @(Get-NetFirewallProfile -ErrorAction Stop | ForEach-Object { @{ name = [string]$_.Name; on = [bool]$_.Enabled } }) } catch {}',
  'try { $d = Get-MpComputerStatus -ErrorAction Stop; $r.defender = @{ realtime = [bool]$d.RealTimeProtectionEnabled; antivirus = [bool]$d.AntivirusEnabled } } catch {}',
  'try { $r.rdpDenied = (Get-ItemProperty "HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server" -ErrorAction Stop).fDenyTSConnections } catch {}',
  '$r.remote = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match "^(TeamViewer|AnyDesk|rustdesk|remoting_host|parsecd|tvnserver|winvnc|vncserver|ScreenConnect|LogMeIn|Splashtop|SRServer|Chrome Remote)" } | Select-Object -ExpandProperty ProcessName -Unique)',
  '$r.sync = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match "^(OneDrive|Dropbox|GoogleDriveFS|iCloudDrive|pCloud|MEGAsync|Box)$" } | Select-Object -ExpandProperty ProcessName -Unique)',
  '$r.documents = [Environment]::GetFolderPath("MyDocuments"); $r.desktop = [Environment]::GetFolderPath("Desktop")',
  '$r | ConvertTo-Json -Depth 4 -Compress'
].join('\n');
const SYNCED = /\\(OneDrive[^\\]*|Dropbox|Google Drive|My Drive|iCloudDrive|iCloud Drive|pCloud Drive|MEGA|Box)\\/i;
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
// Checks from what PowerShell reported. Each: { id, title, status: ok | warn | info, detail, advice }.
function assess(r, { dataFolder = '', ollamaAddress = '' } = {}) {
  const out = [];
  const add = (id, title, status, detail, advice = '') => out.push({ id, title, status, detail, advice });
  const bl = Number(r.bitlocker);
  if (r.bitlocker === undefined || r.bitlocker === null || r.bitlocker === '') add('encryption', 'Drive encryption', 'info', 'Windows did not say whether the system drive is encrypted.', 'Check Settings → Privacy & security → Device encryption, or BitLocker in the Control Panel.');
  else if ([1, 3, 5].includes(bl)) add('encryption', 'Drive encryption', 'ok', 'The system drive is encrypted with BitLocker, so your chats and data stay private if the PC is lost or stolen.');
  else add('encryption', 'Drive encryption', 'warn', 'The system drive is not encrypted. Anyone with the PC or its drive can read your chats, documents and the app\'s data.', 'Turn on Device encryption or BitLocker (Settings → Privacy & security). Keep the recovery key safe.');
  const listen = list(r.listen), wide = listen.filter(a => !/^(127\.|\[::1\]|::1)/.test(a));
  const configured = [r.ollamaHostUser, r.ollamaHostMachine].filter(Boolean).join(', ');
  if (wide.length || /0\.0\.0\.0/.test(configured)) add('ollama', 'Ollama on the network', 'warn', `Ollama accepts connections from other computers (${[...wide, configured].filter(Boolean).join(', ')}). Anyone on your network could use your models.`, 'Remove OLLAMA_HOST=0.0.0.0 from your environment variables unless you share Ollama on purpose, then restart Ollama.');
  else if (listen.length) add('ollama', 'Ollama on the network', 'ok', 'Ollama only accepts connections from this computer.');
  else add('ollama', 'Ollama on the network', 'info', /127\.0\.0\.1|localhost/.test(ollamaAddress) ? 'Ollama is not running right now, so its network setting could not be checked.' : `The app uses Ollama at ${ollamaAddress}, on another computer.`);
  const fw = list(r.firewall);
  if (!fw.length) add('firewall', 'Firewall', 'info', 'Windows did not report the firewall.');
  else if (fw.every(p => p.on)) add('firewall', 'Firewall', 'ok', 'Windows Firewall is on for all networks.');
  else add('firewall', 'Firewall', 'warn', `Windows Firewall is off for: ${fw.filter(p => !p.on).map(p => p.name).join(', ')}.`, 'Turn it on in Windows Security → Firewall & network protection.');
  if (!r.defender) add('antivirus', 'Virus protection', 'info', 'Microsoft Defender did not report its state (another antivirus may be in charge).');
  else if (r.defender.realtime && r.defender.antivirus) add('antivirus', 'Virus protection', 'ok', 'Microsoft Defender real-time protection is on.');
  else add('antivirus', 'Virus protection', 'warn', 'Microsoft Defender real-time protection is off.', 'Turn it on in Windows Security, unless another antivirus is installed.');
  if (r.rdpDenied === 0) add('rdp', 'Remote Desktop', 'warn', 'Remote Desktop is switched on, so others can sign in to this PC over the network.', 'Switch it off in Settings → System → Remote Desktop if you do not use it.');
  else if (r.rdpDenied === 1) add('rdp', 'Remote Desktop', 'ok', 'Remote Desktop is off.');
  const remote = list(r.remote);
  if (remote.length) add('remote', 'Remote-access apps', 'info', `Running now: ${remote.join(', ')}. Someone connected through it can see the screen, including your chats.`, 'Fine if you use it on purpose. Close it when you do not need it.');
  else add('remote', 'Remote-access apps', 'ok', 'No remote-access app is running.');
  const synced = [['The app\'s data folder', dataFolder], ['Documents', r.documents], ['Desktop', r.desktop]].filter(([, p]) => p && SYNCED.test(p + '\\'));
  const syncing = list(r.sync);
  if (synced.length) add('sync', 'Cloud-synced folders', syncing.length ? 'warn' : 'info', `${synced.map(([n, p]) => `${n} (${p})`).join(', ')} ${synced.length === 1 ? 'is' : 'are'} inside a cloud folder${syncing.length ? `, and ${syncing.join(', ')} is running` : ''}. Files you give the app from there${synced.some(([n]) => n.startsWith('The app')) ? ', and the app\'s own data,' : ''} can be copied to the cloud.`, 'Keep private files you use with the app in a folder that is not synced, or pause syncing for them.');
  else add('sync', 'Cloud-synced folders', 'ok', 'The app\'s data folder, Documents and Desktop are not in a cloud folder.');
  return out;
}
let cache = null;
function check({ dataFolder, ollamaAddress, fresh = false } = {}) {
  if (cache && !fresh) return Promise.resolve(cache);
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      let raw = {};
      try { raw = JSON.parse(stdout || '{}'); } catch {}
      cache = { at: new Date().toISOString(), checks: assess(raw, { dataFolder, ollamaAddress }), failed: !!error && !stdout };
      resolve(cache);
    });
  });
}

module.exports = { check, assess };
