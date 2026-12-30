// Mail triage and follow-ups (4.0, PLAN-4 phase 4): the rules on their own, then against the local IMAP test server
// (never a real mailbox): needs reply / FYI / clean-up, sent mail waiting on others, follow-ups due after N days,
// replies found by thread or by sender and subject, mail this app sent, done and snooze remembered.
// Usage: node tests/engine/mail-triage.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { start, message } = require('../imap-test-server.cjs');
const email = require('../../electron/email.cjs');
const t = require('../../electron/mail-triage.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

(async () => {
  const now = Date.parse('2026-12-10T09:00:00Z'), day = 86400000, me = ['me@example.test'];
  const base = { date: new Date(now - day).toISOString(), to: ['me@example.test'], cc: [], subject: 'Hello' };
  // ---------- the rules ----------
  const c = (r) => t.classify({ ...base, ...r }, me, { now });
  check('a person writing to you directly with a question needs a reply', c({ from: 'ann@example.test', subject: 'Lunch on Friday?' }).pile === 'reply' && /asks you something/.test(c({ from: 'ann@example.test', subject: 'Lunch on Friday?' }).why));
  check('…once you replied, it is FYI', c({ from: 'ann@example.test', answered: true }).pile === 'fyi');
  check('copied in (Cc) is FYI', c({ from: 'bob@example.test', to: ['team@example.test'], cc: ['me@example.test'] }).why === 'you are copied in');
  check('a no-reply sender is FYI (automatic)', c({ from: 'no-reply@bank.test' }).why === 'an automatic message' && c({ from: 'notifications@github.test' }).pile === 'fyi');
  check('info@ is not treated as automatic (small businesses write from it)', c({ from: 'info@plumber.test' }).pile === 'reply');
  check('newsletters and spam go to clean-up', c({ from: 'deals@shop.test', marketing: true }).pile === 'cleanup' && c({ from: 'x@y.test', check: { level: 'likely' } }).why === 'looks like spam or phishing');
  check('…but flagged mail is never called spam', c({ from: 'x@y.test', check: { level: 'likely' }, flagged: true }).pile === 'reply');
  check('your own mail is in no pile', c({ from: 'ME@example.test' }).pile === null);
  check('old unanswered mail (over 14 days) drops to FYI', c({ from: 'ann@example.test', date: new Date(now - 20 * day).toISOString() }).pile === 'fyi');
  check('sent to many people is FYI', c({ from: 'ann@example.test', to: Array.from({ length: 8 }, (_, i) => `p${i}@x.test`).concat('me@example.test') }).pile === 'fyi');

  const sent = [
    { uid: 1, date: new Date(now - 5 * day).toISOString(), to: ['quotes@builder.test'], subject: 'Quote for the roof', messageId: '<s1@me>' },
    { uid: 2, date: new Date(now - 4 * day).toISOString(), to: ['ann@example.test'], subject: 'Lunch?', messageId: '<s2@me>' },
    { uid: 3, date: new Date(now - 1 * day).toISOString(), to: ['piet@plumb.test'], subject: 'Geyser', messageId: '<s3@me>' },
    { uid: 4, date: new Date(now - 6 * day).toISOString(), to: ['sam@example.test'], subject: 'Invoice 12', messageId: '<s4@me>' },
    { uid: 5, date: new Date(now - 5 * day).toISOString(), to: ['no-reply@service.test'], subject: 'Re: your ticket', messageId: '<s5@me>' },
    { uid: 6, date: new Date(now - 9 * day).toISOString(), to: ['lee@example.test'], subject: 'Contract', messageId: '<s6@me>' },
    { uid: 7, date: new Date(now - 4 * day).toISOString(), to: ['lee@example.test'], subject: 'Re: Contract', messageId: '<s7@me>' },
    { uid: 8, date: new Date(now - 90 * day).toISOString(), to: ['old@example.test'], subject: 'Ancient', messageId: '<s8@me>' }
  ];
  const inbox = [
    { date: new Date(now - 3 * day).toISOString(), from: 'ann@example.test', subject: 'Re: Lunch?', inReplyTo: '<s2@me>' },
    { date: new Date(now - 2 * day).toISOString(), from: 'sam@example.test', subject: 'RE: Invoice 12' }
  ];
  let f = t.followUps(sent, inbox, me, { now, days: 3 });
  const subj = (l) => l.map(x => x.subject).join(' | ');
  check('a reply in the thread answers it (Ann)', !subj([...f.due, ...f.waiting]).includes('Lunch?'));
  check('a reply by sender and subject answers it (Sam, "RE: Invoice 12")', !subj([...f.due, ...f.waiting]).includes('Invoice 12'));
  check('no answer after 5 days: a follow-up is due', subj(f.due).includes('Quote for the roof') && f.due.find(x => x.subject === 'Quote for the roof').days === 5);
  check('sent yesterday: waiting on them, not due yet', subj(f.waiting) === 'Geyser');
  check('a follow-up you already sent replaces the first (one Contract item, the newer one)', f.due.filter(x => /Contract/.test(x.subject)).length === 1 && f.due.find(x => /Contract/.test(x.subject)).messageId === '<s7@me>');
  check('mail to a no-reply address and very old mail are not tracked', !/your ticket|Ancient/.test(subj([...f.due, ...f.waiting])));
  f = t.followUps(sent, inbox, me, { now, days: 3, state: { '<s1@me>': { done: true }, '<s7@me>': { until: new Date(now + 2 * day).toISOString() } } });
  check('done is remembered; snoozed moves to waiting until its date', !subj([...f.due, ...f.waiting]).includes('roof') && f.waiting.some(x => x.messageId === '<s7@me>' && x.snoozedUntil));

  // ---------- against the local IMAP test server ----------
  const real = Date.now();
  const srv = await start({ user: 'me@example.test', pass: 'p', mailboxes: {
    INBOX: [
      message({ from: 'Ann Smith <ann@example.test>', subject: 'Can you send the photos?', date: new Date(real - 2 * 3600000) }),
      message({ from: 'Bob <bob@example.test>', to: 'team@example.test', cc: 'me@example.test', subject: 'Minutes' }),
      message({ from: 'Shop Deals <deals@shop.test>', subject: '50% off', headers: { 'List-Unsubscribe': '<https://shop.test/u>' } }),
      message({ from: 'Bank <no-reply@bank.test>', subject: 'Your statement' }),
      message({ from: 'Piet <piet@plumb.test>', subject: 'Re: Geyser', headers: { 'In-Reply-To': '<sent-geyser@me>' }, date: new Date(real - 3600000) })
    ],
    Sent: [
      message({ from: 'me@example.test', to: 'quotes@builder.test', subject: 'Quote for the roof', messageId: '<sent-roof@me>', date: new Date(real - 6 * 86400000) }),
      message({ from: 'me@example.test', to: 'piet@plumb.test', subject: 'Geyser', messageId: '<sent-geyser@me>', date: new Date(real - 5 * 86400000) })
    ]
  } });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-mailtriage-'));
  fs.writeFileSync(path.join(dataDir, 'sent-mail.jsonl'), '');
  email.init({ dataDir, saved: [], save: async () => {}, encrypt: (s) => `enc:${s}`, decrypt: (s) => String(s).replace(/^enc:/, ''), privacy: { check: async () => {} }, sensitive: () => '' });
  const acct = await email.save({ address: 'me@example.test', preset: 'custom', imap: { host: '127.0.0.1', port: srv.port, secure: false, password: 'p' } });
  // Mail this app sent, kept in its own log (a server may not file it in Sent).
  fs.appendFileSync(path.join(dataDir, 'sent-mail.jsonl'), JSON.stringify({ at: new Date(real - 4 * 86400000).toISOString(), account: acct.id, from: 'me@example.test', to: ['sam@example.test'], subject: 'Invoice 12', ok: true, messageId: '<app-sent@me>' }) + '\n');
  const onServer = () => JSON.stringify(Object.entries(srv.state).map(([box, b]) => [box, b.messages.map(m => [m.uid, [...m.flags]])]));
  const before = onServer();
  let r = await email.triage({ account: acct.id, days: 3 });
  check('server: Ann\'s question and Piet\'s answer need a reply, newest first', r.reply.length === 2 && r.reply[0].from === 'piet@plumb.test' && r.reply[1].from === 'ann@example.test' && r.reply[1].folder === 'INBOX' && r.reply[1].uid > 0, JSON.stringify(r.reply.map(x => x.subject)));
  check('server: Cc and the bank are FYI, the newsletter is clean-up', r.fyi.some(x => x.subject === 'Minutes') && r.fyi.some(x => x.subject === 'Your statement') && r.cleanup.some(x => x.subject === '50% off'));
  check('server: the Sent folder is read', r.sentFolder === 'Sent' && r.scanned.sent >= 2, JSON.stringify(r.scanned));
  check('server: Piet answered the geyser mail (In-Reply-To), so it is not due', !r.due.some(x => x.subject === 'Geyser'));
  check('server: the roof quote (6 days, no answer) and the app-sent invoice (4 days) are due', r.due.some(x => x.subject === 'Quote for the roof') && r.due.some(x => x.subject === 'Invoice 12' && x.messageId === '<app-sent@me>'), JSON.stringify(r.due.map(x => x.subject)));
  check('server: no message body was needed (headers only) and nothing changed on the server', !('text' in (r.reply[0] || {})) && onServer() === before && !srv.log.some(l => /BODY(\.PEEK)?\[(TEXT)?\]/i.test(l)), srv.log.filter(l => /BODY/i.test(l)).join(' | '));
  email.followSnooze('<sent-roof@me>', 3); email.followDone('<app-sent@me>');
  r = await email.triage({ account: acct.id, days: 3 });
  check('server: snoozed and done are remembered', !r.due.length && r.waiting.some(x => x.subject === 'Quote for the roof' && x.snoozedUntil) && !r.waiting.some(x => x.subject === 'Invoice 12'));
  email.followReset('<sent-roof@me>');
  r = await email.triage({ account: acct.id, days: 3 });
  check('server: Undo brings it back', r.due.some(x => x.subject === 'Quote for the roof'));
  let bad = ''; try { email.followDone('not an id'); } catch (e) { bad = e.message; }
  check('a follow-up without a Message-ID is refused', /Message-ID/.test(bad));
  r = await email.triage({ account: acct.id, days: 10 });
  check('a longer wait (10 days) puts them back to waiting', !r.due.length && r.waiting.some(x => x.subject === 'Quote for the roof'));

  await srv.close?.();
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
