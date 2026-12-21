// Interaction functions end to end (Phase 4), against mock Ollama (scripted tool calls) and its fake /shop API.
// Usage: node tests/ui/actions.mjs <devtools port> [screenshot folder]
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock") with
// OLLAMA_HOST=127.0.0.1:11500. Screen actions are only declined here, so nothing is clicked on your screen.
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', shots = ''] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const shot = async (name) => { if (!shots) return; const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });

if (!/testdata-mock/.test(await page(async () => (await ollamaDesktop.appInfo()).dataFolder))) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 200 });
await mock('/mock/pilot', { on: true });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await loadModels(); });

// 1. Settings → Actions
await page(async () => { await openSettingsTab('actions'); await new Promise(r => setTimeout(r, 400)); });
const pane = await page(() => ({ switches: [...document.querySelectorAll('#actionSwitches .act-switch')].map(s => s.textContent), checked: [...document.querySelectorAll('#actionSwitches input:checked')].length, locked: document.querySelectorAll('#actionLocked .act-lock-row').length, allOffDisabled: $('#actionsAllOff').disabled, visible: !$('#actionsPane').classList.contains('hidden') }));
check('Actions tab shows fifteen switches (3.12: Run plans removed; 4.0: Send WhatsApp messages added; 4.1: Read WhatsApp), all off, and two always-off items', pane.visible && pane.switches.length === 15 && pane.checked === 0 && pane.locked === 2 && pane.allOffDisabled, JSON.stringify(pane).slice(0, 160));
await shot('actions-1-settings-off.png');
await page(async () => { for (const key of ['apiWrite', 'organiseFiles']) { const i = document.querySelector(`[data-action-switch="${key}"]`); i.checked = true; i.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 400)); } });
const on = await page(async () => ({ state: await ollamaDesktop.actions.get(), labels: [...document.querySelectorAll('.act-state')].map(s => s.textContent), report: (await ollamaDesktop.privacy.report()).policy.filter(p => ['api.write', 'files.organise', 'screen.actions'].includes(p.key)).map(p => `${p.key}=${p.state}`) }));
check('switching on via the toggles (after a confirmation)', on.state.apiWrite && on.state.organiseFiles && !on.state.screenActions && on.labels.filter(l => /asks every time/.test(l)).length === 2, on.labels.join(' | '));
check('Privacy Guard shows them as "asks"', on.report.slice().sort().join() === 'api.write=ask,files.organise=ask,screen.actions=disabled-by-policy', on.report.join());
await shot('actions-2-settings-on.png');
await page(() => closeModal($('#settingsModal')));

// 2. An API connection with changes allowed, attached to a new chat, with a tools model
const apiId = await page(async (base) => {
  const saved = await ollamaDesktop.data.saveApi({ name: 'Shop', baseUrl: base, authType: 'none', allowWrite: true, endpoints: [{ name: 'List orders', method: 'GET', path: '/orders' }, { name: 'Close order', method: 'PATCH', path: '/orders/{id}', body: '{"status":"closed"}' }] });
  await refreshSources(); newChat(); await new Promise(r => setTimeout(r, 200));
  attachSources([saved.id]); selectModel('thinker:14b');
  return saved.id;
}, MOCK + '/shop');
// Runs in the page: what the approval dialog shows, or false while it is closed.
const approval = () => !$('#screenActionModal').classList.contains('hidden') && ({ title: $('#screenActionTitle').textContent, detail: $('#screenActionDetail').textContent, preview: $('#screenActionPreview').textContent, risk: $('#screenActionRisk').textContent, shot: !$('#screenActionShot').classList.contains('hidden'), focus: document.activeElement?.id });
const idle = () => until(() => !state.busy, 20000);

// 2a. declined
await mock('/mock/script', { replies: [toolCall('api_request', { source: 'shop', method: 'POST', path: '/orders', body: { item: 'lamp', qty: 3 }, title: 'new order' }), { content: 'Understood, I did not create the order.' }] });
await page(() => { sendMessage('Create an order for 3 lamps'); });
const ask1 = await until(approval);
check('the model’s POST opens the approval with the exact request', ask1 && ask1.title === 'POST to Shop' && ask1.preview.startsWith(`POST ${MOCK}/shop/orders`) && ask1.preview.includes('"qty": 3') && /Medium/.test(ask1.risk) && !ask1.shot, JSON.stringify(ask1));
await shot('actions-3-api-approval.png');
await page(() => $('#cancelScreenAction').click());
await idle();
let shop = (await mock('/mock/shop-log')).requests;
check('declined: nothing reached the API', !shop.some(r => r.method === 'POST'), JSON.stringify(shop));
const reply1 = await page(() => activeChat().messages.at(-1).content);
check('the model was told it was declined', /did not create/.test(reply1), reply1);

// 2b. approved
await mock('/mock/script', { replies: [toolCall('api_request', { source: 'shop', method: 'POST', path: '/orders', body: { item: 'lamp', qty: 3 }, title: 'new order' }), { content: 'Order created.' }] });
await page(() => { sendMessage('Yes, create it'); });
await until(approval);
await page(() => $('#approveScreenAction').click());
await idle();
shop = (await mock('/mock/shop-log')).requests;
const post = shop.find(r => r.method === 'POST');
check('approved: sent once, exactly as shown', shop.filter(r => r.method === 'POST').length === 1 && post.url === '/orders' && post.body.qty === 3, JSON.stringify(post));
const art = await page(() => activeChat().messages.at(-1).artifacts?.[0]);
check('the response is shown under the reply', art && art.columns.join() === 'status,response' && art.rows[0][0] === 201, JSON.stringify(art)?.slice(0, 120));

// 2c. DELETE is high risk and Decline has the focus
await mock('/mock/script', { replies: [toolCall('api_request', { source: 'shop', method: 'DELETE', path: '/orders/2' }), { content: 'Left it.' }] });
await page(() => { sendMessage('Delete order 2'); });
const ask3 = await until(approval);
check('DELETE: high risk, Decline focused', ask3 && /High/.test(ask3.risk) && ask3.focus === 'cancelScreenAction' && /deletes data/.test(ask3.detail), JSON.stringify(ask3));
await page(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
await idle();
check('Escape declines', !(await mock('/mock/shop-log')).requests.some(r => r.method === 'DELETE'));

// 3. Data explorer: send a change with a typed body
await page(async (id) => { await openExplorer(id); await new Promise(r => setTimeout(r, 600)); }, apiId);
// The endpoint list loads after the explorer opens; wait for it rather than a fixed time (flaky under load).
const xp = (await until(() => { const l = [...document.querySelectorAll('#xpList [data-endpoint]')].map(b => b.textContent.trim()); return l.some(t => /^PATCH/.test(t)) && l; }, 10000)) || [];
check('explorer lists the change request with its method', xp.some(t => /^PATCH\s+Close order/.test(t)) && xp.some(t => /^GET\s+List orders/.test(t)), xp.join(' | '));
await page(() => { [...document.querySelectorAll('#xpList [data-endpoint]')].find(b => /Close order/.test(b.textContent)).click(); });
await page(() => { const f = $('#xpForm'); f.querySelector('[name="id"]').value = '1'; f.querySelector('[name="__body"]').value = '{"status":"closed","note":"done"}'; f.requestSubmit(); });
const ask4 = await until(approval);
check('explorer change shows the body you typed', ask4 && ask4.preview.includes('/shop/orders/1') && ask4.preview.includes('"note":"done"'), ask4?.preview);
await page(() => $('#approveScreenAction').click());
await until(() => /HTTP 200/.test($('#explorerResult').textContent));
shop = (await mock('/mock/shop-log')).requests;
check('…and sends it after approval', shop.at(-1).method === 'PATCH' && shop.at(-1).url === '/orders/1' && shop.at(-1).body.note === 'done', JSON.stringify(shop.at(-1)));
await shot('actions-4-explorer-sent.png');
await page(() => closeModal($('#explorerModal')));

// 4. 3.12: Plan mode and running plans step by step were removed. A forged plan step runs as an ordinary message,
// never as an approved step.
const forged = await page(async () => { try { await ollamaDesktop.chat('thinker:14b', [{ role: 'user', content: 'x' }], 'forge', null, [], [], { planStep: { id: 1, title: 'x' } }); return 'ran'; } catch (e) { return e.message; } });
const forgedLog = await page(async () => (await ollamaDesktop.privacy.report()).recent.some(e => /Plan step/.test(e.destination || '')));
check('an old plan-step request is not treated as an approved step', !forgedLog, forged);

// 6. Screen actions: tools only offered when switched on; the approval shows the screenshot (declined here)
const jpeg = fs.readFileSync(new URL('../assets/d1.png', import.meta.url)).toString('base64');
await page(async () => { newChat(); selectModel('pilot:8b'); });
await page((img) => { state.pendingScreen = { image: img, width: 40, height: 40 }; sendMessage('What is on my screen?'); }, jpeg);
await idle();
let last = (await (await fetch(MOCK + '/mock/state')).json()).log.at(-1);
check('screen actions off: no click/type tools offered', !last.toolNames.some(n => /^screen_|open_app/.test(n)), last.toolNames.join());
await page(async () => { await ollamaDesktop.actions.set({ screenActions: true }); await refreshActions(); });
await mock('/mock/script', { replies: [toolCall('screen_click', { x: 20, y: 10 }), { content: 'OK, I will not click.' }] });
await page((img) => { state.pendingScreen = { image: img, width: 40, height: 40 }; sendMessage('Click the button'); }, jpeg);
const ask5 = await until(approval);
last = (await (await fetch(MOCK + '/mock/state')).json()).log.at(-1);
check('screen actions on: tools offered', ['screen_click', 'screen_type', 'screen_key', 'open_app'].every(n => last.toolNames.includes(n)), last.toolNames.join());
const marker = await page(() => ({ left: $('#screenActionCrosshair').style.left, top: $('#screenActionCrosshair').style.top, hidden: $('#screenActionCrosshair').classList.contains('hidden') }));
check('click approval shows the screenshot with the click point', ask5 && ask5.shot && !marker.hidden && marker.left === '50%' && marker.top === '25%', JSON.stringify({ ask5, marker }));
await shot('actions-7-screen-approval.png');
await page(() => $('#cancelScreenAction').click());
await idle();
await mock('/mock/script', { replies: [toolCall('screen_type', { text: 'card 4111 1111 1111 1111' }), { content: 'I cannot type that.' }] });
await page((img) => { state.pendingScreen = { image: img, width: 40, height: 40 }; sendMessage('Type my card'); }, jpeg);
await idle();
const typed = await page(() => !$('#screenActionModal').classList.contains('hidden'));
check('card numbers are refused without asking', !typed);

// 7. The log lists what happened; switch everything off
await page(async () => { await openSettingsTab('actions'); await new Promise(r => setTimeout(r, 500)); });
const log = await page(() => [...document.querySelectorAll('#actionLog .act-log-row')].map(r => r.textContent));
check('recent actions list approvals, refusals and results', log.some(t => /Declined/.test(t)) && log.some(t => /Approved by you/.test(t)) && log.some(t => /Done: HTTP 201/.test(t)) && log.some(t => /Refused by the app/.test(t)), log.slice(0, 6).join(' || '));
await shot('actions-8-log.png');
await page(async () => { $('#actionsAllOff').click(); await new Promise(r => setTimeout(r, 500)); });
const offState = await page(async () => ollamaDesktop.actions.get());
check('Switch everything off', !offState.on);
await page(() => closeModal($('#settingsModal')));
await mock('/mock/pilot', { on: false });
await mock('/mock/reset', {}); // default reply delay again, for the other mock tests
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
process.exit(failures ? 1 : 0);
