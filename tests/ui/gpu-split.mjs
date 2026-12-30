// Graphics card / RAM split in the real app, against mock Ollama (nothing is really loaded):
// the setting, what is sent to Ollama, no change between messages, the fallback, and "Let Ollama decide".
// Usage: node tests/ui/gpu-split.mjs <devtools port>   (app on a testdata-mock profile, mock on 11500)
// The card's free memory is read for real, so "fit" is only checked when nvidia-smi answers.
import { execSync } from 'node:child_process';
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 200)})` : ''}`); if (!ok) failed++; };
const hasNvidia = (() => { try { return Number.isFinite(Number(execSync('nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n')[0])); } catch { return false; } })();
const send = (model, text = 'Hello') => page(async (m, t) => { const r = await desktop.chat(m, [{ role: 'user', content: t }], crypto.randomUUID(), null, [], [], { mode: 'chat' }); return r.answer; }, model, text);
const lastOptions = async () => (await (await fetch(MOCK + '/mock/last')).json()).options || {};
const setMode = (gpuSplit) => page(async (g) => (await ollamaDesktop.registry.setPrefs({ gpuSplit: g })).gpuSplit, gpuSplit);

await mock('/mock/reset', { delayMs: 20 });
const defaults = await page(async () => (await ollamaDesktop.registry.list()).prefs.gpuSplit);
check('default is "Fit to the graphics card"', defaults === 'fit', defaults);

// The setting in the window.
const shown = await page(async () => { openSystem('models'); await new Promise(r => setTimeout(r, 500)); const s = $('#prefGpuSplit'); const before = s.value; s.value = 'ram'; s.onchange(); await new Promise(r => setTimeout(r, 300)); const saved = (await ollamaDesktop.registry.list()).prefs.gpuSplit; s.value = 'fit'; s.onchange(); await new Promise(r => setTimeout(r, 300)); return { before, saved, options: [...s.options].map(o => o.value) }; });
check('the setting shows and saves', shown.before === 'fit' && shown.saved === 'ram' && shown.options.length === 3, JSON.stringify(shown));

if (hasNvidia) {
  await setMode('fit');
  await send('thinker:14b');
  const first = (await lastOptions()).num_gpu;
  check('fit: a split is sent (mock model has 29 layers, 9 GB)', Number.isInteger(first) && first >= 0 && first < 29, `num_gpu ${first}`);
  await send('thinker:14b', 'And again');
  check('fit: the same split on the next message (no reload)', (await lastOptions()).num_gpu === first, `num_gpu ${(await lastOptions()).num_gpu}`);
  await send('mini:1b');
  check('fit: a small model goes fully on the card when it fits', (await lastOptions()).num_gpu === 29, `num_gpu ${(await lastOptions()).num_gpu}`);
} else console.log('SKIP  fit checks: no NVIDIA card here');

await setMode('auto');
await send('seer:4b');
check('"Let Ollama decide": nothing is sent', (await lastOptions()).num_gpu === undefined, JSON.stringify(await lastOptions()));
await setMode('ram');
await send('seer:4b');
check('"All in RAM": 0 layers on the card', (await lastOptions()).num_gpu === 0);

// A split that will not load: the same message is answered with Ollama's own choice, and it stays that way.
if (hasNvidia) {
  await setMode('fit');
  await mock('/mock/reset', { delayMs: 20 });
  await mock('/mock/fail-split', { model: 'seer:4b', on: true });
  const answer = await send('seer:4b', 'Does this still answer?').catch(e => `ERROR ${e.message}`);
  check('a split that will not load still gets an answer', /Answer from seer/.test(answer), answer);
  check('…with Ollama deciding', (await lastOptions()).num_gpu === undefined, JSON.stringify(await lastOptions()));
  const calls = (await mock('/mock/state')).log.length;
  await send('seer:4b', 'And the next one');
  const after = (await mock('/mock/state')).log.length;
  check('…and the next message does not try the split again', after - calls === 1, `${after - calls} request(s)`);
}

// The System monitor says what was decided.
await setMode('fit');
await mock('/mock/reset', { delayMs: 20 });
await send('mini:1b');
const monitor = await page(async () => { openSystem('system'); await new Promise(r => setTimeout(r, 1200)); return $('#loadedList').innerText; });
if (hasNvidia) check('the System monitor shows the split', /graphics card|RAM/i.test(monitor), monitor);
await page(async () => { closeModal(document.querySelector('.modal:not(.hidden)')); return true; }).catch(() => {});
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
