// The email tidy-up (3.11) in the real window, against mock Ollama and a local IMAP test server (never a real
// mailbox): spam and phishing first with the reasons, marketing with Unsubscribe (asks first, names the site), a
// folder per sender (a new one named and made, an existing one used), Apply in one go, the warning on a message that
// looks wrong with Move to Junk, rules that make their folder, Run all rules, "run my rules when I open Email", and
// the assistant: tidy suggestions with the spam reasons, a folder made only when asked (and approved), a rule saved and
// rules run after approval.
// Usage: node tests/ui/email-tidy.mjs <devtools port> [shots folder]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { start, message } = require('../imap-test-server.cjs');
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
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
const nodeUntil = async (fn, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (fn()) return true; await wait(200); } return false; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies) => { await mock('/mock/script', { replies }); await page((t) => { newChat(); sendMessage(t); }, text); await until(() => state.busy, 5000); };
const settle = async () => { await until(() => !state.busy, 30000); await wait(400); };
const toolResult = async () => ((await last()).messages || []).filter(m => m.role === 'tool').pop()?.content || '';
const approval = () => until(() => !$('#screenActionModal').classList.contains('hidden') && { title: $('#screenActionTitle').textContent, detail: $('#screenActionDetail').textContent, preview: $('#screenActionPreview').textContent }, 15000);

const now = Date.now(), day = 86400000;
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: { INBOX: [
  message({ from: 'Ann Smith <ann@example.test>', subject: 'Lunch on Friday?', text: 'Are you free?' }),
  ...Array.from({ length: 6 }, (_, i) => message({ from: 'Takealot <orders@takealot.com>', subject: `Your order ${i + 1} has shipped`, date: new Date(now - i * day) })),
  ...Array.from({ length: 5 }, (_, i) => message({ from: 'Receipts Co <receipts@receipts.test>', subject: `Receipt ${i + 1}`, date: new Date(now - i * day) })),
  ...[1, 2, 3].map(i => message({ from: 'Shop Deals <deals@shop.test>', subject: `50% off this weekend ${i}`, headers: { 'List-Unsubscribe': '<https://shop.test/unsubscribe?u=1>' } })),
  message({ from: 'PayPal <security@paypa1-support.com>', subject: 'Your account has been suspended - verify your account', text: 'Click here', headers: { 'Authentication-Results': 'mx; spf=fail; dmarc=fail' } }),
  message({ from: '"FNB" <fnb.alerts@gmail.com>', subject: 'Unusual sign-in: confirm your details immediately' }),
  ...Array.from({ length: 5 }, (_, i) => message({ from: 'Bob Builder <bob@build.test>', subject: `Site photos ${i + 1}`, date: new Date(now - i * day) }))
], Sent: [], Trash: [], Archive: [], Receipts: [] } });
const box = (name) => srv.state[name]?.messages || [];

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 20 });
const me = await page(async (p) => {
  window.__confirms = []; window.confirm = (m) => { window.__confirms.push(m); return !/unsubscribe page/.test(m); };   // Unsubscribe is answered No: no real browser opens
  await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { email: true } });
  for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
  const a = await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', imap: { host: '127.0.0.1', port: p, secure: false, password: 'imap-pass' } });
  mail.view = null; mail.folders = {}; mail.tidy = null;
  return a.id;
}, srv.port);

// 1. A message that looks wrong
await page(() => { showPage('email'); return true; });
await until(() => mail.list.length >= 20, 15000);
await page(() => { const m = mail.list.find(x => /suspended/.test(x.subject)); openMessage(keyOf(m)); return true; });
const warn = await until(() => $('#mailView .mail-warn')?.textContent, 10000);
check('opening the fake PayPal shows a warning with the reasons', /looks like spam or phishing/.test(warn || '') && /DMARC/.test(warn) && /suspended/.test(warn), warn);
check('…saying not to open links or unsubscribe, with Move to Junk', /Do not open its links/.test(warn || '') && await page(() => !!document.querySelector('#mailView .mail-warn [data-m="junk"]')));
check('…and no Unsubscribe button on it', await page(() => !document.querySelector('#mailView [data-unsub]')));
await shot('email-1-warning.png');
await page(() => { document.querySelector('#mailView .mail-warn [data-m="junk"]').click(); return true; });
check('Move to Junk: Junk is made and the message moved there', await nodeUntil(() => box('Junk').length === 1));
await page(() => { const m = mail.list.find(x => /50% off/.test(x.subject)); openMessage(keyOf(m)); return true; });
check('a newsletter shows its Unsubscribe link, and no warning', !!(await until(() => document.querySelector('#mailView [data-unsub]') && !document.querySelector('#mailView .mail-warn'), 10000)));
await page(() => { document.querySelector('#mailView [data-unsub]').click(); return true; });
const askUnsub = await page(() => window.__confirms.pop() || '');
check('Unsubscribe asks first, names the site, and warns about spam', /shop\.test/.test(askUnsub) && /For spam, use Junk instead/.test(askUnsub), askUnsub);

// 2. Tidy up
await page((id) => { switchMailTab('tidy'); $('#mailAccount').value = id; mailAccountChanged(); return true; }, me);
await until(() => $('#tidyFolder').options.length > 1, 8000);
await page(() => { mail.tidy = null; $('#tidyFolder').value = 'INBOX'; $('#tidyScan').click(); return true; });
const kinds = await until(() => mail.tidy?.groups?.length && mail.tidy.groups.map(g => `${g.kind}:${g.count}`).join(' '), 15000);
check('Tidy up: spam first, then marketing, then a folder per sender', /^spam:1 newsletter:3 sender:\d sender:\d sender:\d/.test(kinds || ''), kinds);
const ui = await page(() => ({
  spam: document.querySelector('.tidy-group.kind-spam')?.textContent || '',
  spamAction: document.querySelector('.tidy-group.kind-spam [data-tidy-action]')?.value,
  unsub: !!document.querySelector('[data-tidy-unsub]'),
  folders: [...document.querySelectorAll('.tidy-group.kind-sender')].map(g => ({ label: g.querySelector('strong').textContent, name: g.querySelector('[data-tidy-name]')?.value, ro: g.querySelector('[data-tidy-name]')?.readOnly, action: g.querySelector('[data-tidy-action]').value }))
}));
check('the spam group says why, and starts on “Move to Junk”', /Why each one looks wrong/.test(ui.spam) && /fnb/i.test(ui.spam) && ui.spamAction === 'junk', ui.spam.slice(0, 160));
check('the marketing group offers Unsubscribe', ui.unsub);
const tk = ui.folders.find(f => /Takealot/.test(f.label)), rc = ui.folders.find(f => /Receipts Co/.test(f.label));
check('Takealot: a new folder “Takealot”, its name editable', /a new folder “Takealot”/.test(tk?.label || '') && tk.name === 'Takealot' && !tk.ro && tk.action === 'folder', JSON.stringify(tk));
check('Receipts Co: the existing folder “Receipts”, not editable', rc?.name === 'Receipts' && rc.ro === true, JSON.stringify(rc));
await shot('email-2-tidy.png');
// Tick spam, Takealot (renamed "Shopping/Takealot" → kept simple: "Online orders") and Receipts Co, then Apply.
await page(() => {
  for (const [i, g] of mail.tidy.groups.entries()) {
    if (g.kind === 'spam' || (g.kind === 'sender' && /takealot|receipts/.test(g.from))) document.querySelector(`[data-tidy-pick="${i}"]`).click();
    if (g.kind === 'sender' && /takealot/.test(g.from)) { const x = document.querySelector(`[data-tidy-name="${i}"]`); x.value = 'Online orders'; x.dispatchEvent(new Event('input')); }
  }
  return true;
});
check('the summary counts the ticked groups', /3 groups, 12 messages/.test(await page(() => $('#tidySummary').textContent)), await page(() => $('#tidySummary').textContent));
await page(async () => { await tidyApply(); return true; });
const confirmText = await page(() => window.__confirms.pop() || '');
check('Apply asks once, saying which folder will be made', /“Online orders” \(a new folder, made first\)/.test(confirmText) && /move to Junk/.test(confirmText) && /to “Receipts”/.test(confirmText), confirmText);
check('done: the folder “Online orders” made with Takealot’s 6, Receipts got 5, Junk has 2', await nodeUntil(() => box('Online orders').length === 6 && box('Receipts').length === 5 && box('Junk').length === 2), `${box('Online orders').length}/${box('Receipts').length}/${box('Junk').length}`);
const after = await until(() => !$('#tidyScan').disabled && mail.tidy?.groups && mail.tidy.groups.map(g => `${g.kind}:${g.from || ''}`).join(' '), 10000);
check('the next look no longer shows spam or those senders', after !== null && !/spam|takealot|receipts/.test(after), after);

// 3. Rules
await page(() => { const f = $('#ruleForm'); f.from.value = '@shop.test'; f.action.value = 'move'; f.to.value = '__new'; f.to.dispatchEvent(new Event('change')); f.newFolder.value = 'Deals'; f.requestSubmit(); return true; });
check('a rule can move to a new folder (made when it first runs)', /made if missing/.test(await until(() => /made if missing/.test($('#mailRules').textContent) && $('#mailRules').textContent, 8000) || ''));
await page(() => { const f = $('#ruleForm'); f.from.value = 'bob@build.test'; f.action.value = 'archive'; f.requestSubmit(); return true; });
await until(() => !$('#ruleRunAll').classList.contains('hidden'), 8000);
await page(() => { $('#ruleRunAll').click(); return true; });
check('Run all rules: Deals made with the 3 offers, Bob’s 5 archived', await nodeUntil(() => box('Deals').length === 3 && box('Archive').length === 5), `${box('Deals').length}/${box('Archive').length}`);
check('…and the page says what each did', /Deals|shop\.test/.test(await until(() => /rules changed 8 messages/.test($('#mailStatus').textContent) && $('#mailStatus').textContent, 8000) || ''));
await page(() => { $('#ruleAutoRun').click(); return true; });
check('“Run my rules each time I open Email” is saved for the account', !!(await until(async () => (await ollamaDesktop.email.list()).accounts[0].autoRunRules === true, 5000)));
srv.add('INBOX', message({ from: 'Shop Deals <deals@shop.test>', subject: 'One more offer', headers: { 'List-Unsubscribe': '<https://shop.test/unsubscribe?u=1>' } }));
await page(async () => { showPage('home'); await new Promise(r => setTimeout(r, 300)); showPage('email'); return true; });
check('…and opening Email runs them: the new offer goes to Deals', await nodeUntil(() => box('Deals').length === 4), box('Deals').length);
await page(async (id) => { await ollamaDesktop.email.setAutoRun({ account: id, on: false }); for (const r of await ollamaDesktop.email.rules({ account: id })) await ollamaDesktop.email.removeRule({ account: id, id: r.id }); return true; }, me);

// 4. The assistant
srv.add('INBOX', message({ from: '"Apple Support" <apple.id@secure-login.test>', subject: 'Your Apple ID is locked - verify your account', headers: { 'Authentication-Results': 'mx; dmarc=fail' } }));
await page(async () => { await ollamaDesktop.actions.set({ readEmail: true, manageEmail: true }); showPage('chat'); return true; });
await ask('Tidy my inbox: what is spam?', [toolCall('email_tidy_suggest', { account: 'me@example.test' }), { content: 'One looks like phishing.' }]); await settle();
const tidyOut = await toolResult();
check('the assistant’s tidy-up lists spam with the reasons', /"kind":"spam"/.test(tidyOut) && /Apple/.test(tidyOut) && /DMARC/.test(tidyOut), tidyOut.slice(0, 200));
const offered = ((await last()).tools || []).map(t => t.function.name);
check('…and it has the rule tools when sorting is on', offered.includes('email_rule_save') && offered.includes('email_rules_run'), offered.join());
const annUid = box('INBOX').find(m => /Lunch on Friday/.test(m.raw.toString())).uid;
await ask('Put Ann’s mail in a folder called Friends', [toolCall('email_manage', { account: 'me@example.test', uids: [annUid], action: 'move', to: 'Friends' }), { content: 'That folder does not exist.' }]); await settle();
check('a folder that is not there is not made unless asked (the model is told how)', /no folder "Friends".*createFolder: true/.test(await toolResult()) && !srv.state.Friends);
await ask('Yes, make the folder Friends and move it', [toolCall('email_manage', { account: 'me@example.test', uids: [annUid], action: 'move', to: 'Friends', createFolder: true }), { content: 'Done.' }]);
const ap = await approval();
check('asked to make it: the approval says the folder will be made', /Make the folder “Friends” and move/.test(ap?.title || '') && /Lunch on Friday/.test(ap?.preview || ''), JSON.stringify(ap));
await page(() => { $('#approveScreenAction').click(); return true; }); await settle();
check('approved: Friends made, Ann’s mail in it', await nodeUntil(() => box('Friends').length === 1));
await ask('Always move mail from @build.test to Projects', [toolCall('email_rule_save', { account: 'me@example.test', from: '@build.test', action: 'move', to: 'Projects', createFolder: true }), { content: 'Saved.' }]);
const ap2 = await approval();
check('saving a rule asks first, saying what it will do', /Save this email rule/.test(ap2?.title || '') && /from @build\.test/.test(ap2?.detail || '') && /made if missing/.test(ap2?.preview || ''), JSON.stringify(ap2));
await page(() => { $('#approveScreenAction').click(); return true; }); await settle();
check('approved: the rule is saved (nothing moved yet)', await page(async (id) => (await ollamaDesktop.email.rules({ account: id })).some(r => r.to === 'Projects' && r.createFolder), me) && !srv.state.Projects);
srv.add('INBOX', message({ from: 'Bob Builder <bob@build.test>', subject: 'More photos' }));
await ask('Run my email rules', [toolCall('email_rules_run', { account: 'me@example.test' }), { content: 'Ran them.' }]);
const ap3 = await approval();
check('running rules asks first, with how many each would move', /Run 1 email rule/.test(ap3?.title || '') && /1 message/.test(ap3?.detail || ''), JSON.stringify(ap3));
await page(() => { $('#approveScreenAction').click(); return true; }); await settle();
check('approved: Projects made with Bob’s new mail', await nodeUntil(() => box('Projects').length === 1));
await page(async (id) => { await ollamaDesktop.actions.allOff(); for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id); mail.view = null; mail.list = []; mail.folders = {}; mail.tidy = null; showPage('home'); return true; }, me);
await srv.close();

console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
