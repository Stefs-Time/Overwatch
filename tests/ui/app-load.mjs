// How much the app itself uses (processor time per process) while: idle, a long answer streams in, voice mode is
// open, and the system panel is open. Run against mock Ollama with the app on a test profile (port 9335).
// Usage: node tests/ui/app-load.mjs <devtools port> [label]
import { execSync } from 'node:child_process';
const [port = '9335', label = ''] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => (await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true })).result?.result?.value;
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo()))?.dataFolder || '')) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
const wait = ms => new Promise(r => setTimeout(r, ms));
// Processor seconds used by this app's processes, by kind (main, renderer, gpu-process, utility).
const pid = execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'remote-debugging-port=${port}' -and $_.CommandLine -notmatch '--type=' }).ProcessId"`, { encoding: 'utf8' }).trim().split(/\s+/)[0];
const sample = () => JSON.parse(execSync(`powershell -NoProfile -Command "$root=${pid}; $all=Get-CimInstance Win32_Process; $ids=@($root)+@($all|Where-Object{$_.ParentProcessId -eq $root}|ForEach-Object{$_.ProcessId}); $out=@{}; foreach($i in $ids){$p=Get-Process -Id $i -ErrorAction SilentlyContinue; if($p){$c=($all|Where-Object{$_.ProcessId -eq $i}).CommandLine; $t=if($c -match '--type=(\\S+)'){$Matches[1]}else{'main'}; if($t -eq 'utility' -and $c -match 'audio'){$t='audio'}; $out[$t]=[math]::Round(($out[$t]+$p.CPU),2); $out[$t+'_mb']=[math]::Round(($out[$t+'_mb']+$p.WorkingSet64/1MB))}}; $out|ConvertTo-Json -Compress"`, { encoding: 'utf8' }));
const measure = async (name, seconds, during) => {
  const a = sample(); const t0 = Date.now();
  await during?.();
  const left = seconds * 1000 - (Date.now() - t0); if (left > 0) await wait(left);
  const b = sample(); const secs = (Date.now() - t0) / 1000;
  const cpu = {}; let total = 0;
  for (const k of Object.keys(b).filter(k => !k.endsWith('_mb'))) { cpu[k] = +((b[k] - (a[k] || 0)) / secs * 100).toFixed(1); total += cpu[k]; }
  const ram = Object.keys(b).filter(k => k.endsWith('_mb')).reduce((s, k) => s + b[k], 0);
  console.log(`${name.padEnd(34)} ${total.toFixed(1).padStart(5)} % of one core   (${Object.entries(cpu).map(([k, v]) => `${k} ${v}`).join(', ')})   RAM ${ram} MB`);
  return { name, total, cpu, ram };
};
const words = [];
for (let i = 0; i < 30; i++) words.push(`## Part ${i + 1}\n\nThis paragraph explains **step ${i + 1}** of the process in some detail, with a few points:\n\n- First point about the data and what it shows\n- Second point with a \`code\` term and a [link](https://example.com)\n- Third point that wraps up this section\n\n| Item | Value |\n|---|---|\n| A | ${i} |\n| B | ${i * 2} |\n\n`);
const long = words.join('') + '```js\nconst total = items.reduce((s, x) => s + x.value, 0);\n```\n';
console.log(label ? `== ${label}` : '==', `(${long.split(/\s+/).length} words streamed at 40 words/s)`);
await mock('/mock/reset', { delayMs: 200 });
await page(async () => { document.querySelectorAll('.help-modal').forEach(m => closeModal(m)); if (state.voiceActive) closeVoiceMode(); newChat(); selectModel('mini:1b'); document.body.classList.remove('app-inactive'); return true; });
await wait(15000);
const results = [];
results.push(await measure('Idle, start screen', 20));
await mock('/mock/script', { replies: [{ stream: long, wordsPerSecond: 40 }] });
results.push(await measure('Long answer streaming in', 50, async () => { page(() => { sendMessage('Write a long explanation'); }); }));
await page(async () => { for (let i = 0; i < 200 && state.busy; i++) await new Promise(r => setTimeout(r, 100)); return true; });
await wait(3000);
results.push(await measure('Idle, long chat on screen', 15));
await page(() => { openSystem('system'); return true; });
results.push(await measure('System panel open', 15));
await page(() => { closeModal(document.querySelector('#systemModal')); return true; });
await page(async () => { try { VoiceEngine.savePrefs({ volume: 0 }); await openVoiceMode(); } catch {} return true; });
await wait(4000);
results.push(await measure('Voice mode open, listening', 20));
await page(() => { closeVoiceMode(); return true; });
console.log(JSON.stringify(results.map(r => [r.name, +r.total.toFixed(1), r.ram])));
ws.close();
