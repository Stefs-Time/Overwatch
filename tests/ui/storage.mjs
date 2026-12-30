// Storage in the real window (mock Ollama, test profile): the storage question shows the drives table, and the
// Storage section in Privacy & system → System lists every drive with its health. (3.12: the weather half of the old
// weather-storage.mjs went with the weather service; a weather question now gets no lookup.)
// Usage: node tests/ui/storage.mjs <devtools port>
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
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ask = async (text) => page(async (t) => { $('#prompt').value = t; $('#prompt').dispatchEvent(new Event('input')); $('#composer').requestSubmit(); for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 250)); if (!state.busy) break; } const last = [...document.querySelectorAll('.message.assistant')].at(-1); return { text: last?.innerText || '', cards: [...(last?.querySelectorAll('.artifact-title, .artifact h4, .artifact strong') || [])].map(e => e.textContent).slice(0, 4) }; }, text);

await mock('/mock/reset', { delayMs: 50 });
await page(async () => { newChat(); selectModel('thinker:14b'); return true; });
const w = await ask('Will it rain tomorrow?');
check('weather (removed in 3.12): no forecast table with the reply', !w.cards.some(c => /Weather/.test(c)), w.cards.join(' | '));
check('…and nothing in the audit log asks for a weather service', (await page(async () => (await ollamaDesktop.privacy.report()).recent.filter(e => e.purpose === 'weather' && e.allowed).length)) === 0);

const st = await ask('How much storage do I have left?');
check('drives table shown with the reply', st.cards.some(c => /Drives/.test(c)), st.cards.join(' | '));

const panel = await page(async () => { openSystem('system'); for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 250)); if (document.querySelectorAll('#driveList .drive-row').length) break; } return { rows: document.querySelectorAll('#driveList .drive-row').length, total: $('#driveList .drive-total')?.textContent || '', health: [...document.querySelectorAll('#driveList .drive-health')].map(e => e.textContent) }; });
check('Storage section lists every drive', panel.rows >= 1, `${panel.rows} drives · ${panel.total}`);
check('each drive shows its health', panel.health.length === panel.rows && panel.health.every(Boolean), panel.health.join(', '));
const shot = await cdp('Page.captureScreenshot', { format: 'png' });
if (process.argv[3]) (await import('node:fs')).writeFileSync(process.argv[3], Buffer.from(shot.result.data, 'base64'));
await page(async () => { closeModal(document.querySelector('.modal:not(.hidden)')); return true; }).catch(() => {});
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
