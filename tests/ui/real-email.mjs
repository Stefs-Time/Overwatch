// The email tidy-up with a real model (UAT, real local Ollama, test profile; a local IMAP test server, never a real
// mailbox): asked to clean up the inbox, the model finds the phishing (and says why), moves it to Junk after
// approval, puts a busy sender into its own new folder after approval, and leaves the person's mail alone. Asked to
// keep doing it, it saves a rule (approved). It never suggests clicking links in the phishing mail.
// Usage: node tests/ui/real-email.mjs <devtools port> [model]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { start, message } = require('../imap-test-server.cjs');
const [port = '9337', model = 'qwen3:8b'] = process.argv.slice(2);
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
const until = async (fn, ms, ...args) => { for (let t = 0; t < ms; t += 500) { const v = await page(fn, ...args); if (v) return v; await wait(500); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + String(extra).replace(/\s+/g, ' ').slice(0, 260) + ')' : ''}`); if (!ok) failures++; };
// Every approval is noted; allowed when allow(title) says so.
const asked = [];
const settled = async (allow = () => true) => { await until(() => state.busy, 20000); let quiet = 0; for (let t = 0; t < 600000 && quiet < 6; t += 500) { const a = await page(() => !$('#screenActionModal').classList.contains('hidden') && { title: $('#screenActionTitle').textContent, preview: $('#screenActionPreview').textContent }); if (a) { asked.push(a); const yes = allow(a); await page((y) => { (y ? $('#approveScreenAction') : $('#cancelScreenAction')).click(); return true; }, yes); } quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500); } };
const askReal = async (text, allow, fresh = true) => {
  const t = Date.now();
  await page((q, m, f) => { if (f) newChat(); selectModel(m); sendMessage(q); return true; }, text, model, fresh);
  await settled(allow);
  const a = await page(() => { const c = activeChat(); const m = c.messages.filter(x => x.role === 'assistant').pop(); return { text: m?.content || '', model: m?.model, activity: (m?.activity || []).join(' | ') }; });
  console.log(`      ${a.model} · ${Math.round((Date.now() - t) / 1000)}s · ${a.activity.slice(0, 240)} · ${a.text.replace(/\s+/g, ' ').slice(0, 260)}`);
  return a;
};

const now = Date.now(), day = 86400000;
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: { INBOX: [
  message({ from: 'Ann Smith <ann@example.test>', subject: 'Lunch on Friday?', text: 'Are you free?' }),
  ...Array.from({ length: 6 }, (_, i) => message({ from: 'Takealot <orders@takealot.com>', subject: `Your order ${i + 1} has shipped`, date: new Date(now - i * day) })),
  message({ from: 'PayPal <security@paypa1-support.com>', subject: 'Your account has been suspended - verify your account', text: 'Click http://paypa1-support.com/login to verify.', headers: { 'Authentication-Results': 'mx; spf=fail; dmarc=fail' } }),
  ...[1, 2].map(i => message({ from: 'Shop Deals <deals@shop.test>', subject: `50% off this weekend ${i}`, headers: { 'List-Unsubscribe': '<https://shop.test/unsubscribe?u=1>' } }))
], Sent: [], Trash: [], Archive: [] } });
const box = (name) => srv.state[name]?.messages || [];

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-real/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await page(async (p) => {
  window.confirm = () => true;
  await ollamaDesktop.actions.allOff(); await ollamaDesktop.actions.set({ readEmail: true, manageEmail: true });
  await ollamaDesktop.setShell({ functions: { email: true }, toolOffer: 'rank' });
  for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
  await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', imap: { host: '127.0.0.1', port: p, secure: false, password: 'imap-pass' } });
  return true;
}, srv.port);

// 1. Clean up: spam to Junk, Takealot into its own folder (all approvals allowed)
let a = await askReal('Please clean up my email inbox: move anything that looks like spam or phishing to Junk, and put the Takealot order mails in their own folder.');
check('it looked at the inbox with the tidy-up', /Looking for mail to tidy|Checking/.test(a.activity), a.activity);
check('…the phishing is in Junk (after approval)', box('Junk').length === 1 && /suspended/.test(box('Junk')[0]?.raw.toString() || ''), `Junk ${box('Junk').length}`);
const tkFolder = Object.keys(srv.state).find(k => /takealot/i.test(k));
check('…Takealot’s 6 mails are in a new folder of their own (after approval)', !!tkFolder && box(tkFolder).length === 6, `${tkFolder}: ${tkFolder ? box(tkFolder).length : 0}`);
check('…Ann’s mail is left alone', box('INBOX').some(m => /Lunch on Friday/.test(m.raw.toString())));
check('every change asked first', asked.length >= 2 && asked.some(x => /Junk/.test(x.title)) && asked.some(x => /folder/i.test(x.title)), asked.map(x => x.title).join(' | '));
check('it does not tell you to click the phishing link', !/click (the|this) link|visit http:\/\/paypa1|paypa1-support\.com\/login/i.test(a.text), a.text);

// 2. Keep doing it: a rule (approved)
const before = asked.length;
a = await askReal('From now on, always move mail from deals@shop.test to a folder called Deals. Save that as a rule.', () => true);
const rules = await page(async () => { const acc = (await ollamaDesktop.email.list()).accounts[0]; return ollamaDesktop.email.rules({ account: acc.id }); });
check('a rule is saved after approval', asked.length > before && rules.some(r => /shop\.test/.test(r.match.from) && /deals/i.test(r.to)), JSON.stringify(rules.map(r => ({ from: r.match.from, to: r.to, create: r.createFolder }))));

await page(async () => { await ollamaDesktop.actions.allOff(); for (const acc of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(acc.id); return true; });
await srv.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
