// PC privacy check: what each Windows reading means. The last check runs it on this PC for real.
// Run with: node tests/engine/posture.cjs
const p = require('../../electron/posture.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };
const status = (checks, id) => checks.find(c => c.id === id)?.status;

const safe = p.assess({ bitlocker: 1, listen: ['127.0.0.1'], firewall: [{ name: 'Domain', on: true }, { name: 'Public', on: true }], defender: { realtime: true, antivirus: true }, rdpDenied: 1, remote: [], sync: [], documents: 'C:\\Users\\x\\Documents', desktop: 'C:\\Users\\x\\Desktop' }, { dataFolder: 'C:\\Users\\x\\AppData\\Roaming\\app', ollamaAddress: 'http://127.0.0.1:11434' });
check('a well-kept PC: everything ok', safe.every(c => c.status === 'ok'), safe.filter(c => c.status !== 'ok').map(c => c.id).join());

const risky = p.assess({ bitlocker: 2, listen: ['0.0.0.0'], firewall: [{ name: 'Public', on: false }], defender: { realtime: false, antivirus: true }, rdpDenied: 0, remote: ['TeamViewer'], sync: ['OneDrive'], documents: 'C:\\Users\\x\\OneDrive\\Documents', desktop: 'C:\\Users\\x\\Desktop' }, { dataFolder: 'C:\\Users\\x\\OneDrive\\AppData\\app', ollamaAddress: 'http://127.0.0.1:11434' });
for (const id of ['encryption', 'ollama', 'firewall', 'antivirus', 'rdp', 'sync']) check(`a risky PC: ${id} warns`, status(risky, id) === 'warn', risky.find(c => c.id === id)?.detail);
check('a remote-access app is pointed out, not judged', status(risky, 'remote') === 'info' && /TeamViewer/.test(risky.find(c => c.id === 'remote').detail));
check('every warning says what to do', risky.filter(c => c.status === 'warn').every(c => c.advice.length > 10));
check('the app\'s own data in a cloud folder is named', /app's own data/.test(risky.find(c => c.id === 'sync').detail));
const env = p.assess({ listen: ['127.0.0.1'], ollamaHostUser: '0.0.0.0:11434' }, {});
check('OLLAMA_HOST=0.0.0.0 in the settings warns, even if Ollama is local right now', status(env, 'ollama') === 'warn');
const unknown = p.assess({}, { ollamaAddress: 'http://127.0.0.1:11434' });
check('nothing reported: "info", never a false "ok" or "warn"', ['encryption', 'firewall', 'antivirus'].every(id => status(unknown, id) === 'info'), unknown.map(c => `${c.id}:${c.status}`).join(' '));
const synced = p.assess({ sync: [], documents: 'C:\\Users\\x\\Documents', desktop: 'C:\\Users\\x\\OneDrive\\Desktop' }, {});
check('a synced folder with OneDrive not running: info, not a warning', status(synced, 'sync') === 'info');

(async () => {
  if (process.platform !== 'win32') console.log('SKIP this PC: every check reported (the readings come from Windows)');
  else {
  const r = await p.check({ dataFolder: `${process.env.APPDATA}\\ollama-chat-desktop`, ollamaAddress: 'http://127.0.0.1:11434', fresh: true });
  check('this PC: every check reported', r.checks.length === 7 && r.checks.every(c => ['ok', 'warn', 'info'].includes(c.status)), r.checks.map(c => `${c.id}:${c.status}`).join(' '));
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
