// 4.0 (PLAN-4 phase 4): Mail → Triage in the real window, against mock Ollama and local IMAP and SMTP test servers
// (never a real mailbox): the piles (needs reply, follow up, waiting, FYI, clean up), Home's "Needs you" cards from
// what Mail read (Home does not ask the server), Draft follow-up into Write as a reply in the thread (nothing sent),
// Draft reply, Later and Done remembered, Undo, the follow-up days setting, and Ask finding who is waiting.
// Usage: node tests/ui/mail-triage.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { SMTPServer } = require('smtp-server');
const { start, message } = require('../imap-test-server.cjs');
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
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
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: {
  INBOX: [
    message({ from: 'Ann Smith <ann@example.test>', subject: 'Can you send the shoot photos?', text: 'Could you send the photos from Saturday?', date: new Date(now - 2 * 3600000), messageId: '<ann-1@example.test>' }),
    message({ from: 'Bob <bob@example.test>', to: 'team@example.test', cc: 'me@example.test', subject: 'Minutes from Monday' }),
    message({ from: 'Shop Deals <deals@shop.test>', subject: '50% off this weekend', headers: { 'List-Unsubscribe': '<https://shop.test/u>' } }),
    message({ from: 'Bank <no-reply@bank.test>', subject: 'Your statement is ready' }),
    message({ from: 'Piet <piet@plumb.test>', subject: 'Re: Geyser', headers: { 'In-Reply-To': '<sent-geyser@me>' }, date: new Date(now - 3600000) })
  ],
  Sent: [
    message({ from: 'me@example.test', to: 'quotes@builder.test', subject: 'Quote for the roof', messageId: '<sent-roof@me>', date: new Date(now - 6 * day) }),
    message({ from: 'me@example.test', to: 'piet@plumb.test', subject: 'Geyser', messageId: '<sent-geyser@me>', date: new Date(now - 5 * day) }),
    message({ from: 'me@example.test', to: 'lee@example.test', subject: 'Contract draft', messageId: '<sent-contract@me>', date: new Date(now - day) })
  ]
} });
const received = [];
const smtp = new SMTPServer({ allowInsecureAuth: true, disabledCommands: ['STARTTLS'], logger: false, onAuth: (a, _s, cb) => cb(null, { user: a.username }), onData: (stream, _s, cb) => { let d = ''; stream.on('data', c => d += c); stream.on('end', () => { received.push(d); cb(); }); } });
await new Promise(r => smtp.listen(0, '127.0.0.1', r));
const ports = { imap: srv.port, smtp: smtp.server.address().port };

await mock('/mock/reset');
const acct = await page(async (ports) => {
  for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
  localStorage.removeItem('mailFollowDays');
  // 4.1: this suite checks the header-only triage; the mail brain (Mail → Today) has its own suite.
  await ollamaDesktop.email.brainSettings({ every: 0 });
  const me = await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', smtp: { host: '127.0.0.1', port: ports.smtp, secure: false, password: 'smtp-pass' }, imap: { host: '127.0.0.1', port: ports.imap, secure: false, password: 'imap-pass' } });
  return me.id;
}, ports);

// Home before Mail was opened: no card, and the mail server is not asked from Home.
const before = await page(async () => (await ollamaDesktop.email.needs()));
check('Home does not read mail by itself (nothing known before Mail is opened)', before.checked === false && before.due === 0);

await page(() => { showPage('email'); return true; });
await until(() => desktop && true, 1000);
const counted = await until(() => !$('#mailTriageCount').classList.contains('hidden') && $('#mailTriageCount').textContent, 15000);
check('opening Mail reads Triage in the background; the tab shows 3 (2 to reply, 1 follow-up)', counted === '3', counted);
await page(() => { switchMailTab('triage'); return true; });
const piles = await until(() => { const n = (id) => document.querySelector(`[data-mt="${id}"] .mt-n`)?.textContent; return n('reply') && { reply: n('reply'), due: n('due'), waiting: n('waiting'), fyi: n('fyi'), cleanup: n('cleanup'), text: $('#mtBody').innerText }; }, 15000);
check('piles: 2 need a reply, 1 follow-up due, 1 waiting, 2 FYI, 1 to clean up', piles && piles.reply === '2' && piles.due === '1' && piles.waiting === '1' && piles.fyi === '2' && piles.cleanup === '1', JSON.stringify(piles && { ...piles, text: undefined }));
check('the follow-up is the roof quote (6 days, no answer); Piet answered the geyser mail', /Quote for the roof/.test(piles?.text || '') && /No answer for 6 days/.test(piles?.text || '') && !/To piet@plumb\.test/.test(piles?.text || ''));

// Home now has the cards, from what Mail read.
// 5.0: mail is always read by the brain too; once it has read, Home shows its "need you" card in place of the
// header count, so the count is checked where Home gets it.
const cards = await page(async () => ({ titles: (await needsItems()).map(x => x.title), n: await ollamaDesktop.email.needs() }));
check('Home: "1 follow-up due"; 2 emails to reply to are counted', cards.titles.includes('1 follow-up due') && cards.n.replies === 2 && cards.n.due === 1, JSON.stringify([cards.titles, cards.n.replies, cards.n.due]));
const opened = await page(async () => { closeModal?.($('#emailModal')); const it = (await needsItems()).find(x => /follow-up due/.test(x.title)); it.go(); await new Promise(r => setTimeout(r, 1500)); return mail.tab; });
check('the card opens Mail on Triage', opened === 'triage', opened);

// Draft follow-up: a reply in the thread, written by the email writer, in Write; nothing sent.
await mock('/mock/script', { replies: [{ json: { subject: 'Re: Quote for the roof', body: 'Hi,\n\nJust checking whether you had a chance to look at the roof quote.\n\nThanks' } }] });
await until(() => !!document.querySelector('[data-mt-follow="0"]'), 10000);
await page(() => { document.querySelector('[data-mt-follow="0"]').click(); return true; });
const drafted = await until(() => mail.tab === 'write' && /roof quote/.test($('#mailForm').body.value) && { to: $('#mailForm').to.value, subject: $('#mailForm').subject.value, inReplyTo: $('#mailForm').inReplyTo.value, refs: $('#mailForm').references.value }, 15000);
check('Draft follow-up: in Write, to the builder, "Re: Quote for the roof", in the same thread', drafted && drafted.to === 'quotes@builder.test' && drafted.subject === 'Re: Quote for the roof' && drafted.inReplyTo === '<sent-roof@me>' && /sent-roof/.test(drafted.refs), JSON.stringify(drafted || await page(() => ({ tab: mail.tab, status: $('#mailStatus').textContent, to: $('#mailForm').to.value, body: $('#mailForm').body.value.slice(0, 120) }))));
check('…and nothing was sent', received.length === 0);

// Later and Done are remembered; Undo brings it back.
await page(() => { switchMailTab('triage'); return true; });
await until(() => !!document.querySelector('[data-mt-snooze="0"]'), 10000);
await page(() => { document.querySelector('[data-mt-snooze="0"]').click(); return true; });
const snoozed = await until(() => document.querySelector('[data-mt="due"] .mt-n')?.textContent === '0' && /put off until/.test($('#mtBody').innerText), 10000);
check('Later (3 days): it leaves Follow up and waits, marked "put off until"', !!snoozed);
await page(() => { [...document.querySelectorAll('[data-mt-undo]')][0].click(); return true; });
check('Undo brings it back to Follow up', !!await until(() => document.querySelector('[data-mt="due"] .mt-n')?.textContent === '1', 10000));
await page(() => { document.querySelector('[data-mt-done="0"]').click(); return true; });
check('Done removes it, and it stays done after Refresh', !!await until(() => document.querySelector('[data-mt="due"] .mt-n')?.textContent === '0', 10000) && await page(async () => { await renderTriage(true); return !/Quote for the roof/.test($('#mtBody').innerText); }));

// The days setting: a week means the 5-day-old geyser… already answered; the contract (1 day) stays waiting.
await page(async () => { $('#mtDays').value = '7'; $('#mtDays').dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 1500)); return true; });
check('the follow-up days setting is kept', await page(() => localStorage.getItem('mailFollowDays') === '7' && $('#mtDays').value === '7'));

// Draft reply from Triage: the message is read and the writer drafts a reply in Write.
await mock('/mock/script', { replies: [{ json: { subject: 'Re: Can you send the shoot photos?', body: 'Hi Ann,\n\nI will send them tonight.\n\nThanks' } }] });
await until(() => !!document.querySelector('[data-mt-draft]'), 10000);
await page(() => { const i = mail.triage.reply.findIndex(m => /shoot photos/.test(m.subject)); document.querySelector(`[data-mt-draft="${i}"]`).click(); return true; });
await until(() => !$('#textModal').classList.contains('hidden'), 8000);
await page(() => { $('#textModalInput').value = 'Tonight'; $('#textForm').requestSubmit(); return true; });
const reply = await until(() => mail.tab === 'write' && /send them tonight/.test($('#mailForm').body.value) && { to: $('#mailForm').to.value, inReplyTo: $('#mailForm').inReplyTo.value }, 15000);
check('Draft reply from Triage: Ann, in her thread, in Write', reply && reply.to === 'ann@example.test' && reply.inReplyTo === '<ann-1@example.test>', JSON.stringify(reply || await page(() => ({ tab: mail.tab, status: $('#mailStatus').textContent, to: $('#mailForm').to.value, body: $('#mailForm').body.value.slice(0, 120) }))));
check('still nothing sent', received.length === 0);

// Ask finds who is waiting (the index gets Triage's findings).
const found = await page(async () => { await ollamaDesktop.ask.refresh(); return (await ollamaDesktop.ask.search('which emails have I not replied to', ['mail'])).map(h => h.title); });
check('Ask: "which emails have I not replied to" finds the mail that needs a reply', found.some(t => /shoot photos/.test(t)), JSON.stringify(found));

await page(async (id) => { closeModal?.($('#emailModal')); await ollamaDesktop.email.remove(id); localStorage.removeItem('mailFollowDays'); showPage('home'); return true; }, acct);
check('no script errors', errors.length === 0, errors.join(' | '));
smtp.close(); await srv.close?.();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failures ? 1 : 0);
