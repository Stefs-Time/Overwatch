// Graphics card / RAM split with a REAL model through the app: speed and real graphics memory in each mode, and that a
// second message does not reload the model. Needs Ollama and the app on a test profile (without OLLAMA_HOST).
// Usage: node tests/ui/gpu-split-real.mjs <devtools port> [model]
import { execSync } from 'node:child_process';
const [port = '9337', model = 'llama3.2:latest'] = process.argv.slice(2);
const H = 'http://127.0.0.1:11434';
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
const free = () => Number(execSync('nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits').toString().trim());
const unload = () => fetch(H + '/api/generate', { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }).then(r => r.text());
const ask = (text) => page(async (m, t) => { const started = Date.now(); const r = await desktop.chat(m, [{ role: 'user', content: t }], crypto.randomUUID(), null, [], [], { mode: 'chat' }); return { ms: Date.now() - started, stats: r.stats, text: r.answer.slice(0, 60) }; }, model, text);
const tps = (s) => s?.tokensPerSecond ?? (s?.eval_count && s?.eval_duration ? +(s.eval_count / (s.eval_duration / 1e9)).toFixed(1) : null);
const rows = [];
for (const mode of ['ram', 'auto', 'fit']) {
  await page(async (g) => ollamaDesktop.registry.setPrefs({ gpuSplit: g }), mode);
  await unload();
  await new Promise(r => setTimeout(r, 2500));
  const before = free();
  const first = await ask('In about sixty words, explain how a bicycle stays upright.');
  const during = free();
  const ps = await (await fetch(H + '/api/ps')).json();
  const m = (ps.models || []).find(x => x.name === model);
  const second = await ask('In about sixty words, explain why the sky is blue.');
  const split = await page(async () => { const s = await desktop.systemSnapshot(); return s.loaded.map(x => x.split?.why).filter(Boolean).join(' | '); });
  rows.push({ mode, tokensPerSec1: tps(first.stats), tokensPerSec2: tps(second.stats), firstS: +(first.ms / 1000).toFixed(1), secondS: +(second.ms / 1000).toFixed(1), reloaded: (second.stats?.load_duration ?? second.stats?.loadMs ?? 0) > 1000 * (second.stats?.loadMs !== undefined ? 1 : 1e6), realGpuMB: before - during, ollamaGpuMB: m ? Math.round(m.size_vram / 1048576) : null });
  console.log(`${mode}: ${split || 'no split recorded'}`);
}
await page(async () => ollamaDesktop.registry.setPrefs({ gpuSplit: 'fit' }));
await unload();
console.table(rows);
ws.close();
