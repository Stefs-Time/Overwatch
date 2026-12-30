// Approvals in voice mode: the dialog is in front of voice mode, the question is spoken, a spoken "yes" approves,
// and a delete is not approved by a plain "yes" (it needs "confirm"). Silent: voice volume 0, fake microphone.
// Start the app with --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav saying "Yes, go ahead"
// after ~25 s of silence>, mock Ollama on 11500, voice models linked into the test profile.
// Usage: node tests/ui/voice-approval.mjs <devtools port>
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
const wait = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 220) : ''}`); if (!ok) failures++; };

await mock('/mock/reset', { delayMs: 200 });
const setup = await page(async (base) => {
  window.confirm = () => true;
  await refreshActions();
  const api = await ollamaDesktop.data.saveApi({ name: 'Shop', baseUrl: base, authType: 'none', allowWrite: true });
  await refreshSources(); await loadModels();
  newChat(); selectModel('thinker:14b'); attachSources([api.id]);
  await VoiceEngine.loadStatus(); VoiceEngine.savePrefs({ volume: 0, ttsEngine: 'system', handsFree: false, bargeIn: false });
  window.__spoken = []; VoiceEngine.on((t, d) => { if (t === 'approval' && d.asking) window.__spoken.push(d.text); });
  await openVoiceMode();
  for (let i = 0; i < 60 && !['listening', 'idle'].includes(VoiceEngine.state); i++) await new Promise(r => setTimeout(r, 250));
  window.__voiceOpenedAt = Date.now();
  return api.key;
}, MOCK + '/shop');

// 1. A change the model wants to make: approved by voice.
await mock('/mock/script', { replies: [{ tool_calls: [{ function: { name: 'api_request', arguments: { source: setup, method: 'POST', path: '/orders', body: { item: 'lamp' } } } }] }, { content: 'Done, the order is placed.' }] });
await page(() => { VoiceEngine.ask('Place an order for a lamp'); return true; });
let seen = null;
for (let i = 0; i < 40 && !seen; i++) { await wait(250); seen = await page(() => !document.querySelector('#screenActionModal').classList.contains('hidden') && (() => { const box = document.querySelector('.screen-action-dialog').getBoundingClientRect(); const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2); return { inFront: !!hit?.closest('#screenActionModal'), title: document.querySelector('#screenActionTitle').textContent, voiceOpen: state.voiceActive }; })()); }
check('the approval appears in front of voice mode (clickable)', seen?.inFront && seen.voiceOpen, JSON.stringify(seen));
let result = null;
for (let i = 0; i < 160 && !result; i++) { await wait(500); result = await page(() => document.querySelector('#screenActionModal').classList.contains('hidden') && !state.busy ? { spoken: window.__spoken, answer: activeChat().messages.at(-1)?.content, heard: activeChat().messages.filter(m => m.role === 'user').map(m => m.content) } : null); }
const shop = (await (await fetch(MOCK + '/mock/shop-log')).json()).requests;
check('the question was spoken', /Shall I go ahead\? Say yes or no\./.test(result?.spoken?.[0] || ''), result?.spoken?.[0]);
check('a spoken "yes" approved it and the change was sent', shop.some(r => r.method === 'POST' && r.url === '/orders'), JSON.stringify(shop));
check('…and the answer continued', /order is placed/.test(result?.answer || ''), result?.answer);

// 2. A delete: a plain "yes" is not enough.
await mock('/mock/script', { replies: [{ tool_calls: [{ function: { name: 'api_request', arguments: { source: setup, method: 'DELETE', path: '/orders/7' } } }] }, { content: 'Left it.' }] });
await page(() => { window.__spoken = []; VoiceEngine.ask('Delete order 7'); return true; });
let asked = null;
for (let i = 0; i < 160 && !(asked?.length >= 2); i++) { await wait(500); asked = await page(() => window.__spoken); }
await wait(8000);
const del = (await (await fetch(MOCK + '/mock/shop-log')).json()).requests.filter(r => r.method === 'DELETE');
const after = await page(() => ({ dialogOpen: !document.querySelector('#screenActionModal').classList.contains('hidden'), detail: document.querySelector('#voiceDetail').textContent, spoken: window.__spoken }));
check('a delete asks for "confirm"', /say confirm/.test(after.spoken[0] || ''), after.spoken[0]);
check('a plain "yes" does not delete', del.length === 0, JSON.stringify(del));
await page(() => { if (!document.querySelector('#screenActionModal').classList.contains('hidden')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; });
await wait(1500);
check('Esc declines it in voice mode', await page(() => document.querySelector('#screenActionModal').classList.contains('hidden') && state.voiceActive));
await page(() => { closeVoiceMode(); return true; });
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
process.exit(failures ? 1 : 0);
