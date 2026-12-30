// 4.1 (PLAN-5 phase 2): Mail part 2 in the real window, against mock Ollama and a local IMAP test server (never a real
// mailbox): a bill's PDF saved by itself to the chosen folder (a folder per month; a program attached to it is not),
// a notification for urgent mail (test profiles record it instead of showing it), Add to calendar and Remind me
// (an .ics file), Save… on an open message, snippets in Write, and newsletters you never open first in Tidy up.
// Usage: node tests/ui/mail-extras.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { start, message } = require('../imap-test-server.cjs');
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page' && !/^devtools/.test(t.url)).webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...args) => { const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }); if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text); return res.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };

const day = 86400000, now = Date.now();
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
// A bill with a PDF and a program attached (multipart, as a real billing system sends it).
const billRaw = (() => {
  const b = 'b1', d = new Date(now - 2 * 3600000);
  const lines = ['From: City <no-reply@city.test>', 'To: me@example.test', 'Subject: Your December invoice', `Date: ${d.toUTCString().replace('GMT', '+0000')}`, 'Message-ID: <bill-dec@city.test>', 'Auto-Submitted: auto-generated', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${b}"`, '',
    `--${b}`, 'Content-Type: text/plain; charset=utf-8', '', `Amount due R 1 845.60 by ${ymd(now + 6 * day)}.`,
    `--${b}`, 'Content-Type: application/pdf; name="invoice-dec.pdf"', 'Content-Disposition: attachment; filename="invoice-dec.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 the December invoice').toString('base64'),
    `--${b}`, 'Content-Type: application/octet-stream; name="viewer.exe"', 'Content-Disposition: attachment; filename="viewer.exe"', 'Content-Transfer-Encoding: base64', '', Buffer.from('MZ').toString('base64'), `--${b}--`, ''];
  return { raw: Buffer.from(lines.join('\r\n')), internalDate: d, flags: [] };
})();
const news = (n) => message({ from: 'Weekly Deals <news@deals.test>', subject: `Deals week ${n}`, text: 'Sale!', headers: { 'List-Unsubscribe': '<https://deals.test/unsub>' }, date: new Date(now - n * day) });
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: {
  INBOX: [
    message({ from: 'Piet <piet@plumb.test>', subject: 'URGENT: water everywhere', text: `The pipe burst. Can we meet on ${ymd(now + 1 * day)} at 08:00?`, date: new Date(now - 3600000), messageId: '<piet-u@plumb.test>' }),
    billRaw, news(1), news(2), news(3),
    message({ from: 'Ann <ann@example.test>', subject: 'Lunch', text: 'Lunch on Friday?', date: new Date(now - 5 * 3600000) })
  ], Sent: []
} });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-mail-extras-ui-'));
const bills = path.join(tmp, 'Bills'), picked = path.join(tmp, 'Picked');
fs.mkdirSync(bills); fs.mkdirSync(picked);
await mock('/mock/reset');
const acct = await page(async (p) => {
  for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
  await ollamaDesktop.email.brainSettings({ every: 0, billFolder: p.bills });
  return (await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', smtp: { host: '127.0.0.1', port: 1, secure: false, password: 'x' }, imap: { host: '127.0.0.1', port: p.imap, secure: false, password: 'imap-pass' } })).id;
}, { bills, imap: srv.port });
check('a folder that does not exist is refused for bills', /does not exist/.test(await page(async () => { try { await ollamaDesktop.email.brainSettings({ billFolder: 'C:\\no\\such\\folder\\here' }); return ''; } catch (e) { return e.message; } })));

// ---------- reading: the bill's PDF saved by itself, an alert for urgent mail ----------
// (Earlier suites on this profile may have left notices: only the new ones count.)
const before = (await page(async () => ollamaDesktop.notices())).length;
const st = await page(async () => ollamaDesktop.email.brainRun({}));
const month = path.join(bills, `${new Date(now - 2 * 3600000).getFullYear()}-${String(new Date(now - 2 * 3600000).getMonth() + 1).padStart(2, '0')}`);
check('read: the bill, Piet and Ann (newsletters never reach the model)', st.byModel === 3 && st.waiting === 0, JSON.stringify(st));
check('the bill\'s PDF is saved by itself, in a folder for the month', fs.existsSync(path.join(month, 'invoice-dec.pdf')) && fs.readFileSync(path.join(month, 'invoice-dec.pdf'), 'utf8') === '%PDF-1.4 the December invoice', fs.existsSync(month) ? fs.readdirSync(month).join(',') : 'no month folder');
check('…the program attached to it is not', !fs.existsSync(path.join(month, 'viewer.exe')));
if (process.platform === 'win32') check('…and the PDF is marked as downloaded', /ZoneId=3/.test(fs.readFileSync(path.join(month, 'invoice-dec.pdf:Zone.Identifier'), 'utf8')));
const notices = (await page(async () => ollamaDesktop.notices())).slice(before);
check('urgent mail that needs you: a notification (recorded on test profiles), opening Mail → Today', notices.length === 1 && /Urgent: Piet/.test(notices[0].title) && notices[0].open?.tab === 'today', JSON.stringify(notices));
await page(async () => ollamaDesktop.email.brainRun({}));
check('reading again: no second notification, nothing saved twice', (await page(async () => ollamaDesktop.notices())).length === before + 1 && fs.readdirSync(month).filter(f => !f.includes(':')).length === 1);

// ---------- Today: calendar, settings shown ----------
await page(() => { showPage('email'); return true; });
await until(() => mail.tab === 'today' && document.querySelectorAll('#tdBody .td-card').length >= 1, 15000);
const bar = await page(() => ({ folder: $('#tdBillFolder').textContent, open: !$('#tdBillOpen').classList.contains('hidden'), notify: !$('#tdNotify') }));
check('Today shows the bills folder; alerts have no off switch', bar.folder === bills && bar.open && bar.notify, JSON.stringify(bar));
const cal = await page(async () => { const d = mailToday.brief.dates[0]; const r = await ollamaDesktop.email.calendar({ id: d.id }); return { file: r.file, due: d.due }; });
const ics = fs.existsSync(cal.file) ? fs.readFileSync(cal.file, 'utf8') : '';
check('Add to calendar: an .ics file for the meeting, at 08:00 for an hour', /BEGIN:VEVENT/.test(ics) && ics.includes(`DTSTART:${cal.due.replace(/[-:]/g, '')}00`) && /DTEND:\d{8}T090000/.test(ics), cal.file);
await page(() => { document.querySelector('[data-td="dates"] [data-td-cal]').click(); return true; });
check('…the button says it opened in your calendar app', !!await until(() => /calendar app/.test($('#mailStatus').textContent), 5000));
const remind = await page(async () => { const b = mailToday.brief.bills[0]; return { has: !!document.querySelector(`[data-td="bills"] [data-td-cal="${b.id}"]`), file: (await ollamaDesktop.email.calendar({ id: b.id })).file }; });
check('Remind me on a bill: a reminder the evening before, with the amount', remind.has && /SUMMARY:Pay R 1 845\.60/.test(fs.readFileSync(remind.file, 'utf8')) && /TRIGGER:-PT16H/.test(fs.readFileSync(remind.file, 'utf8')), remind.file);

// ---------- Save… on an open message ----------
await page(() => { switchMailTab('inbox'); selectView({ kind: 'folder', accountId: mailAccount().id, folder: 'INBOX' }); return true; });
await until(() => mail.list.some(m => m.subject === 'Your December invoice'), 10000);
await page(() => { openMessage(keyOf(mail.list.find(m => m.subject === 'Your December invoice'))); return true; });
check('an open message with attachments offers Save…', !!await until(() => document.querySelector('#mailView [data-m="save-attach"]'), 10000));
const saved = await page(async (dir) => { const m = mail.open; return ollamaDesktop.email.saveAttachments({ account: m.accountId, folder: m.folder, uid: m.uid, dir }); }, picked);
check('Save…: the PDF is saved where you chose; the program is not, and it says why', saved.saved.length === 1 && fs.existsSync(path.join(picked, 'invoice-dec.pdf')) && saved.skipped.some(s => s.name === 'viewer.exe' && /run code/.test(s.why)), JSON.stringify(saved));
const again = await page(async (dir) => { const m = mail.open; return ollamaDesktop.email.saveAttachments({ account: m.accountId, folder: m.folder, uid: m.uid, dir }); }, picked);
check('…saving again keeps both (invoice-dec (2).pdf)', again.saved.length === 1 && path.basename(again.saved[0]) === 'invoice-dec (2).pdf');

// ---------- snippets in Write ----------
await page(async () => { for (const s of await ollamaDesktop.email.snippets()) await ollamaDesktop.email.removeSnippet(s.id); await ollamaDesktop.email.saveSnippet({ name: 'Banking details', text: 'Our banking details are on the invoice.' }); clearForm(); switchMailTab('write'); return true; });
await until(() => [...$('#mailSnippet').options].some(o => o.textContent === 'Banking details'), 5000);
const inserted = await page(() => { const f = $('#mailForm'); f.body.value = 'Hi Ann,\n\n'; f.body.setSelectionRange(9, 9); const sel = $('#mailSnippet'); sel.value = [...sel.options].find(o => o.textContent === 'Banking details').value; sel.dispatchEvent(new Event('change')); return f.body.value; });
check('a snippet is inserted where the cursor is', inserted === 'Hi Ann,\n\nOur banking details are on the invoice.', JSON.stringify(inserted));
await page(async () => { window.confirm = () => true; $('#mailSnippetRemove').click(); await new Promise(r => setTimeout(r, 800)); return true; });
check('Remove this snippet', (await page(async () => (await ollamaDesktop.email.snippets()).length)) === 0);

// ---------- Tidy up: newsletters you never open ----------
const tidy = await page(async (id) => (await ollamaDesktop.email.tidy({ account: id })).groups.filter(g => g.kind === 'newsletter').map(g => ({ label: g.label, never: g.neverOpened, unsub: !!g.unsubscribe?.https })), acct);
check('Tidy up: newsletters you never open are named so, with Unsubscribe', tidy[0] && tidy[0].never && /you never open these/.test(tidy[0].label) && tidy[0].unsub, JSON.stringify(tidy));

// ---------- clean up ----------
await page(async (id) => { await ollamaDesktop.email.brainSettings({ billFolder: '' }); closeModal?.($('#emailModal')); await ollamaDesktop.email.remove(id); showPage('home'); return true; }, acct);
check('no script errors', errors.length === 0, errors.join(' | '));
await srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failures ? 1 : 0);
