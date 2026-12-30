// The hardware monitor and the RAM only switch in the real window, against mock Ollama (no model is really loaded).
// Usage: node tests/ui/hardware.mjs <devtools port> [screenshot.png] [--no-gpu]
// --no-gpu: for an app started with OLLAMA_CHAT_TEST_NO_GPU=1, which behaves as a PC with no usable graphics card.
import fs from 'node:fs';
const args = process.argv.slice(2), noGpu = args.includes('--no-gpu');
const [port = '9335', shotFile] = args.filter(a => a !== '--no-gpu');
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 190)})` : ''}`); if (!ok) failed++; };
const send = (model, text = 'Hello') => page(async (m, t) => (await desktop.chat(m, [{ role: 'user', content: t }], crypto.randomUUID(), null, [], [], { mode: 'chat' })).answer, model, text);
const numGpu = async () => (await (await fetch(MOCK + '/mock/last')).json()).options?.num_gpu;

await mock('/mock/reset', { delayMs: 20 });
await page(async () => { await ollamaDesktop.registry.setPrefs({ gpuSplit: 'fit' }); return true; });
const shown = await page(async () => {
  openSystem('system');
  for (let i = 0; i < 80 && !document.querySelector('#hwGrid .hw-card'); i++) await new Promise(r => setTimeout(r, 250));
  await new Promise(r => setTimeout(r, 6000));   // a second reading, so every thread has a percentage
  await renderHardware();
  return { titles: [...document.querySelectorAll('#hwGrid .hw-card h4')].map(e => e.textContent), text: $('#hwGrid').innerText, cores: document.querySelectorAll('.hw-core').length, where: $('#hwWhere').innerText, checked: $('#ramModeSwitch')?.checked };
});
check('monitor shows processor, memory, activity, this app and this PC', ['Processor', 'Memory', 'Right now', 'This app', 'System'].every(t => shown.titles.some(x => x.includes(t))), shown.titles.join(' | '));
check('every processor thread has its own bar', shown.cores >= 1, `${shown.cores} bars`);
check('memory modules and speed are shown', /Modules/.test(shown.text) && /MT\/s/.test(shown.text));
check('what cannot be read is listed with the reason', /Not available on this PC/.test(shown.text) && /Drive temperature and wear/.test(shown.text) && /administrator/.test(shown.text));
if (noGpu) {
  check('no usable card: the monitor says models run in RAM', /No usable graphics card/.test(shown.where), shown.where);
  check('no usable card: no live graphics readings claimed', !/Fan/.test(shown.text));
  await send('mini:1b');
  check('no usable card: nothing forced on Ollama, and it answers', (await numGpu()) === undefined);
  const placed = await page(async () => (await desktop.systemSnapshot()).loaded.map(m => m.split?.why).join());
  check('no usable card: the loaded model is shown as in RAM', /no usable graphics card/.test(placed), placed);
} else {
  // NVIDIA (read with nvidia-smi): every reading. Intel, AMD and others (read from Windows, 3.0): use and memory, the
  // maker and where it was read, and the rest listed as not available with the reason; never "null" or "undefined".
  if (/NVIDIA's tool/.test(shown.text)) check('NVIDIA card: temperature, fan, power, clock and connection', ['Temperature', 'Fan', 'Power', 'Clock', 'Connection'].every(w => shown.text.includes(w)), shown.titles.find(t => /Graphics/.test(t)));
  else check('Intel/AMD card: use, memory, maker and "read from Windows", with temperature and the rest explained', ['Busy', 'Memory', 'Maker', 'Read from'].every(w => shown.text.includes(w)) && /Windows/.test(shown.text) && /Temperature, fan, power and clocks of/.test(shown.text), shown.text.slice(shown.text.indexOf('Maker'), shown.text.indexOf('Maker') + 160));
  check('no "null" or "undefined" shown for the graphics card', !/\b(null|undefined|NaN)\b/.test(shown.text));
  check('Automatic is the starting point', shown.checked === false && /Automatic/.test(shown.where), shown.where);
}

// The RAM only switch.
const turnedOn = await page(async () => { const s = $('#ramModeSwitch'); s.checked = true; s.onchange({ target: s }); await new Promise(r => setTimeout(r, 900)); return { saved: (await ollamaDesktop.registry.prefs()).gpuSplit, where: $('#hwWhere').innerText, still: $('#ramModeSwitch').checked }; });
check('RAM only switch turns on and is saved', turnedOn.saved === 'ram' && turnedOn.still, turnedOn.where);
await send('seer:4b');
check('RAM only: the model gets 0 layers on the card', (await numGpu()) === 0, `num_gpu ${await numGpu()}`);
const select = await page(async () => { switchSysTab('models'); await new Promise(r => setTimeout(r, 500)); const v = $('#prefGpuSplit').value; switchSysTab('system'); await new Promise(r => setTimeout(r, 500)); return v; });
check('the Models tab shows the same setting', select === 'ram', select);
const turnedOff = await page(async () => { const s = $('#ramModeSwitch'); s.checked = false; s.onchange({ target: s }); await new Promise(r => setTimeout(r, 900)); return (await ollamaDesktop.registry.prefs()).gpuSplit; });
check('off again: back to Automatic', turnedOff === 'fit');

// Asking in chat gets the same figures.
await mock('/mock/reset', { delayMs: 20 });
await send('mini:1b', 'What hardware does my PC have?');
const told = await (await fetch(MOCK + '/mock/last')).json();
const facts = (told.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
check('a hardware question hands the model the real figures', /Processor:/.test(facts) && /Memory \(RAM\):/.test(facts), facts.split('\n').find(l => l.startsWith('Memory')));
await mock('/mock/reset', { delayMs: 20 });
await send('mini:1b', 'What is the capital of France?');
const plain = await (await fetch(MOCK + '/mock/last')).json();
check('a plain question does not', !(plain.messages || []).some(m => m.role === 'system' && /Processor:/.test(m.content)));

const report = await page(async () => { $('#copyHardware').click(); await new Promise(r => setTimeout(r, 400)); return lastHardwareText; });
check('Copy report has the full text', /Processor:/.test(report) && /Not available:/.test(report));
if (shotFile) { await page(async () => { const b = document.querySelector('#systemModal .modal-body, #systemModal section'); if (b) b.scrollTop = 0; return true; }); const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(shotFile, Buffer.from(shot.result.data, 'base64')); }
await page(async () => { closeModal(document.querySelector('#systemModal')); return true; }).catch(() => {});
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
