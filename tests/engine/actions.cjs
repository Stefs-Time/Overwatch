// Run with: npx electron tests/engine/actions.cjs   (see tests/README.md)
// Interaction functions (Phase 4): switches, approvals, refusals, the audit trail, API changes against a local
// test server. (3.12: plan step statuses went with Plan mode.) Nothing here reaches the internet.
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const P = ROOT + '/electron/';
const privacy = require(P + 'privacy.cjs');
const actions = require(P + 'actions.cjs');
const data = require(P + 'data.cjs');

app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 160) : ''}`); if (!ok) failures++; };
  const blocked = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
  // A local service that records every request it gets.
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, body });
      res.writeHead(req.method === 'DELETE' ? 200 : 201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(req.method === 'GET' ? [{ id: 1, status: 'open' }, { id: 2, status: 'open' }] : { ok: true, method: req.method, received: body ? JSON.parse(body) : null }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actions-test-'));
  try {
    privacy.init({ mode: 'lan', dataDir: dir, save: async () => {} });
    // 1. switches start off and map onto the Privacy Guard
    let savedPrefs = null;
    let answer = false;
    const asked = [];
    actions.init({ privacy, prefs: {}, save: async p => { savedPrefs = p; }, ask: async (request) => { asked.push(request); return answer; } });
    const s0 = actions.state();
    check('all fifteen interaction functions start off (3.12: Run plans removed; 4.0: Send WhatsApp messages added; 4.1: Read WhatsApp)', s0.switches.length === 15 && !s0.switches.some(s => s.key === 'runPlans') && s0.switches.every(s => !s.on) && !s0.on);
    check('guard reports them off', ['api.write', 'screen.actions', 'files.organise'].every(c => privacy.capability(c) === 'disabled-by-policy'));
    check('operating websites and moving money are listed as always off', s0.locked.map(l => l.capability).join() === 'web.automation,transactions');
    check('switched-off capability names the setting', /Settings → Actions/.test(await blocked(() => privacy.assertCapability('api.write'))));
    check('locked capabilities cannot be switched on', /cannot be switched on/.test(await blocked(() => privacy.setCapability('transactions', true))));
    await actions.set({ apiWrite: true, runPlans: true, transactions: true });
    check('switching on means "asks every time", never "allowed"', privacy.capability('api.write') === 'ask' && privacy.capability('workflow.execute') !== 'ask' && privacy.capability('screen.actions') === 'disabled-by-policy');
    check('unknown keys ignored and choices saved', savedPrefs && savedPrefs.apiWrite === true && !('runPlans' in savedPrefs) && !('transactions' in savedPrefs));
    check('moving money still blocked after trying to switch it on', privacy.capability('transactions') === 'blocked');

    // 2. card numbers are refused, ordinary numbers are not
    check('card number refused', !!actions.sensitive('Pay with 4111 1111 1111 1111 please'));
    check('card number without spaces refused', !!actions.sensitive('{"card":"5555555555554444"}'));
    check('security code refused', !!actions.sensitive('cvv: 123'));
    check('order numbers and phone numbers pass', !actions.sensitive('Order 12345678 for +27 82 555 0199, invoice 2024-11-03'));

    // 3. approvals: only an explicit yes counts, and everything is logged
    answer = true;
    check('approve → true on yes', await actions.approve({ kind: 'api', title: 'T1', summary: 's' }) === true);
    answer = false;
    check('approve → false on no', await actions.approve({ kind: 'api', title: 'T2', summary: 's' }) === false);
    const thrower = actions;
    actions.init({ privacy, prefs: { apiWrite: true, runPlans: true }, save: async () => {}, ask: async () => { throw new Error('window closed'); } });
    check('a failed dialog counts as no', await thrower.approve({ kind: 'screen', title: 'T3', summary: 's' }) === false);
    actions.init({ privacy, prefs: { apiWrite: true, runPlans: true }, save: async () => {}, ask: async (request) => { asked.push(request); return answer; } });
    const recent = privacy.report().recent.filter(e => e.purpose === 'action');
    check('approvals and refusals reach the audit log', ['T1', 'T2', 'T3'].every(t => recent.some(e => e.destination === t)) && recent.find(e => e.destination === 'T1').allowed && !recent.find(e => e.destination === 'T2').allowed);
    await new Promise(r => setTimeout(r, 300));
    check('action log reads them back, newest first', actions.log().slice(0, 3).map(e => e.destination).join() === 'T3,T2,T1', actions.log().slice(0, 3).map(e => e.destination).join());

    // 4. API changes through the data engine
    data.init({ saved: [], save: async () => {}, ollamaFetch: fetch, visionModel: async () => '', saveExport: async () => null, privacy, actions });
    const ro = await data.saveApi({ name: 'Shop RO', baseUrl: base });
    const rw = await data.saveApi({ name: 'Shop', baseUrl: base, allowWrite: true, endpoints: [{ name: 'Close order', method: 'PATCH', path: '/orders/{id}', body: '{"status":"closed"}' }, { name: 'List orders', method: 'GET', path: '/orders' }] });
    const artifacts = [];
    const ctx = (src) => ({ dataSourceIds: [src.id], chatId: 'a1', model: 'x', activity: () => {}, artifact: a => artifacts.push(a), signal: undefined });
    check('a connection without "Allow changes" stays read-only', /read-only/.test(await blocked(() => data.runTool('api_request', { source: ro.key, method: 'POST', path: '/orders', body: { item: 'x' } }, ctx(ro)))));
    const before = received.length;
    asked.length = 0; answer = false;
    const declined = await data.runTool('api_request', { source: rw.key, method: 'POST', path: '/orders', body: { item: 'chair', qty: 2 } }, ctx(rw));
    check('declined change: nothing sent', /declined/.test(declined) && received.length === before, declined);
    check('the approval shows the exact request', asked[0]?.preview.startsWith(`POST ${base}/orders`) && asked[0].preview.includes('"item": "chair"') && asked[0].risk === 'medium', asked[0]?.preview);
    answer = true;
    const sent = await data.runTool('api_request', { source: rw.key, method: 'POST', path: '/orders', body: { item: 'chair', qty: 2 } }, ctx(rw));
    check('approved change is sent once, as shown', /Sent \(approved by the user\)/.test(sent) && received.length === before + 1 && received.at(-1).method === 'POST' && JSON.parse(received.at(-1).body).qty === 2, sent.split('\n')[0]);
    check('the response is shown in the chat', artifacts.at(-1)?.columns.join() === 'status,response' && artifacts.at(-1).rows[0][0] === 201);
    asked.length = 0;
    await data.runTool('api_request', { source: rw.key, method: 'DELETE', path: '/orders/7' }, ctx(rw));
    check('DELETE is marked high risk', asked[0]?.risk === 'high' && /deletes data/.test(asked[0].summary));
    const n = received.length;
    check('card numbers in a body are refused before asking', /Refused by the app/.test(await blocked(() => data.runTool('api_request', { source: rw.key, method: 'POST', path: '/pay', body: { card: '4111111111111111' } }, ctx(rw)))) && received.length === n);
    const full = data.list().find(s => s.id === rw.id);
    const close = full.endpoints.find(e => e.name === 'Close order');
    answer = false;
    check('explorer change declined → { declined }', (await data.runEndpoint(rw.id, close.id, { id: '9' }, '{"status":"closed"}')).declined === true);
    answer = true;
    const r = await data.runEndpoint(rw.id, close.id, { id: '9' }, '{"status":"closed"}');
    check('explorer change sent with the typed body', r.change && r.ok && received.at(-1).method === 'PATCH' && received.at(-1).url === '/orders/9' && JSON.parse(received.at(-1).body).status === 'closed', JSON.stringify(received.at(-1)));
    const ui = await data.apiForUi({ id: rw.id }, { method: 'PUT', path: '/orders/3', body: '{"qty":1}' });
    check('request builder change sent after approval', ui.ok && received.at(-1).method === 'PUT');
    const prompt = await data.promptFor([rw.id], 'a1', () => {});
    check('model is told changes ask the user, and sees the change requests', /approves or declines the exact request/.test(prompt) && /"Close order": PATCH/.test(prompt));
    const roPrompt = await data.promptFor([ro.id], 'a1', () => {});
    check('read-only connection: model sees GET only', /Read-only: only GET/.test(roPrompt));
    await actions.set({ apiWrite: false });
    check('switching off stops changes at once', /switched off/.test(await blocked(() => data.runTool('api_request', { source: rw.key, method: 'POST', path: '/orders', body: {} }, ctx(rw)))));
    const offPrompt = await data.promptFor([rw.id], 'a1', () => {});
    check('…and the model is told so', /changes are switched off in Settings → Actions/.test(offPrompt) && !/"Close order": PATCH/.test(offPrompt));
    await actions.set({ apiWrite: true });

    await actions.allOff();
    check('switch everything off', ['api.write', 'screen.actions', 'files.organise'].every(c => privacy.capability(c) === 'disabled-by-policy') && !actions.state().on);
  } catch (error) { console.log('FAIL crashed —', error.stack); failures++; }
  server.close();
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  app.exit(failures ? 1 : 0);
});
