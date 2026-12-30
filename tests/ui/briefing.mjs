// Spoken briefings (scheduled tasks read aloud), in the real window against mock Ollama. The voice is replaced by a silent
// stand-in, so nothing plays through the speakers.
// Usage: node tests/ui/briefing.mjs <devtools port>
const [port = '9335'] = process.argv.slice(2);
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

// Silent stand-in for the voice.
await page(async () => { window.__spoken = []; window.__realRead = VoiceEngine.readAloud; VoiceEngine.readAloud = (text, onEnd) => { window.__spoken.push(text); setTimeout(() => onEnd?.(), 300); }; return true; });
await mock('/mock/reset', { delayMs: 1500 });
const made = await page(async () => {
  newChat(); openHubTask();
  $('#taskPrompt').value = 'Give me my morning briefing'; $('#taskName').value = 'Morning briefing'; $('#taskReadAloud').checked = true;
  $('#hubTaskForm').requestSubmit(); await new Promise(r => setTimeout(r, 500));
  return { list: $('#hubTasks').innerText, task: hub.tasks.find(t => t.title === 'Morning briefing') };
});
check('a task can be set to read aloud', made.task?.readAloud === true && /read aloud/.test(made.list), made.list.slice(0, 120));
await page(async (id) => { await runHubTask(hub.tasks.find(t => t.id === id)); await new Promise(r => setTimeout(r, 100)); return true; }, made.task.id);
const sent = await (await fetch(MOCK + '/mock/last')).json();
const spoken = await page(async () => window.__spoken);
check('the model is asked for speakable text', (sent.messages || []).some(m => m.role === 'system' && /spoken conversation/.test(m.content)));
check('the result is read aloud', spoken.length === 1 && /Answer from/.test(spoken[0]), spoken[0]);
const notWhileVoice = await page(async (id) => { state.voiceActive = true; window.__spoken = []; readHubTask(hub.tasks.find(t => t.id === id), 'x'); const n = window.__spoken.length; state.voiceActive = false; return n; }, made.task.id);
check('not read aloud while voice mode is open', notWhileVoice === 0);

// 3.12: energy per answer was removed (it measured NVIDIA cards only).
const usage = await page(async () => await ollamaDesktop.assistant.usage(7));
check('token use is still counted, with no energy fields', usage.answers >= 1 && !('energyMeasured' in usage) && !('energyPrice' in usage), JSON.stringify(usage).slice(0, 160));

await page(async (id) => { VoiceEngine.readAloud = window.__realRead; await ollamaDesktop.assistant.removeTask(id); await renderHubTasks(); return true; }, made.task.id);
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
