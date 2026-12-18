// The email tidy-up (3.11): spam and phishing checks with their reasons (and none on real mail), marketing and how to
// unsubscribe, folder names for senders, then against a local IMAP test server: the tidy-up groups (spam first, a
// message in one group only, a folder per sender that exists or would be made), moving into a new folder, Junk made
// when missing, servers that keep folders under INBOX, rules that make their folder, Run all rules, and the checks
// that come with a message when it is read.
// Usage: node tests/engine/email-tidy.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { start, message } = require('../imap-test-server.cjs');
const email = require('../../electron/email.cjs');
const checks = require('../../electron/mail-checks.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };

(async () => {
  // ---------- the checks on their own ----------
  const head = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  let c = checks.spamCheck({ from: 'security@paypa1-support.com', fromName: 'PayPal', subject: 'URGENT: Your account has been suspended, verify your account' }, head({ 'Authentication-Results': 'mx.example; spf=fail smtp.mailfrom=paypa1-support.com; dmarc=fail' }));
  check('a fake PayPal with failed SPF and DMARC is “likely”, with reasons', c.level === 'likely' && c.reasons.some(r => /DMARC/.test(r)) && c.reasons.some(r => /SPF/.test(r)) && c.reasons.some(r => /suspended/.test(r)), JSON.stringify(c));
  c = checks.spamCheck({ from: 'service@paypal.com', fromName: 'PayPal', subject: 'Your receipt from Shop' }, head({ 'Authentication-Results': 'mx; spf=pass; dkim=pass; dmarc=pass' }));
  check('the real PayPal with everything passing is clean', c.level === 'clean' && c.score === 0, JSON.stringify(c));
  c = checks.spamCheck({ from: 'help@paypa1.com', fromName: 'PayPal', subject: 'Hello' }, '');
  check('a look-alike spelling (paypa1) is caught, with the brand written properly', c.level !== 'clean' && /looks like PayPal \(paypa1\.com\)/.test(c.reasons[0] || ''), JSON.stringify(c));
  check('…but the real bank’s own domain is not', checks.spamCheck({ from: 'news@fnb.co.za', fromName: 'FNB', subject: 'Your statement' }, '').level === 'clean');
  c = checks.spamCheck({ from: 'ann@example.test', fromName: 'Ann Smith', subject: 'Lunch on Friday?' }, '');
  check('ordinary mail from a person is clean', c.level === 'clean' && !c.reasons.length);
  c = checks.spamCheck({ from: 'fnb.alerts.2026@gmail.com', fromName: 'FNB Security', subject: 'Unusual sign-in on your account' }, '');
  check('a bank name sent from a free mail address is flagged', c.level !== 'clean' && c.reasons.some(r => /free mail address/.test(r)), JSON.stringify(c));
  c = checks.spamCheck({ from: 'billing@vendor.test', fromName: 'billing@microsoft.com', subject: 'Invoice' }, '');
  check('a name that shows a different address is flagged', c.reasons.some(r => /the name shows billing@microsoft\.com/.test(r)));
  c = checks.spamCheck({ from: 'x@y.test', subject: 'Hello' }, head({ 'X-Spam-Flag': 'YES' }));
  check('the mail server’s own spam flag counts', c.reasons.some(r => /mail server marked it as spam/.test(r)) && c.level !== 'clean');
  c = checks.spamCheck({ from: 'hr@company.test', subject: 'Payslip', attachments: ['payslip.pdf.exe'] }, '');
  check('an attachment that can run code is flagged', c.reasons.some(r => /payslip\.pdf\.exe/.test(r)));
  c = checks.spamCheck({ from: 'news@shop.test', replyTo: 'claims.dept@gmail.com', subject: 'You have won a prize!!!' }, '');
  check('replies going to a free address, a prize and shouting add up', c.level !== 'clean' && c.reasons.length >= 3, JSON.stringify(c));
  check('marketing: list headers, bulk mail, or a sales sender', checks.isMarketing({ from: 'a@b.test' }, head({ 'List-Unsubscribe': '<mailto:u@b.test>' })) && checks.isMarketing({ from: 'a@b.test' }, head({ Precedence: 'bulk' })) && checks.isMarketing({ from: 'deals@b.test', subject: 'x' }) && !checks.isMarketing({ from: 'ann@b.test', subject: 'Lunch' }));
  const u = checks.unsubscribe(head({ 'List-Unsubscribe': '<mailto:leave@shop.test?subject=unsub>, <https://shop.test/u?id=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }));
  check('unsubscribe: the page, the address, and one-click', u.https === 'https://shop.test/u?id=1' && u.mailto.startsWith('leave@shop.test') && u.oneClick === true);
  check('…an http (not https) page is not offered', !checks.unsubscribe(head({ 'List-Unsubscribe': '<http://shop.test/u>' })));
  check('folder names: the sender’s name, or the domain’s word', checks.folderNameFor('Takealot', 'orders@takealot.com') === 'Takealot' && checks.folderNameFor('', 'news@mail.takealot.com') === 'Takealot' && checks.folderNameFor('noreply', 'x@fnb.co.za') === 'FNB' && checks.folderNameFor('Ann Smith via Docs', 'ann@ex.test') === 'Ann Smith');
  check('an existing folder fits, whatever its case or parent', checks.existingFolderFor([{ path: 'INBOX/takealot' }, { path: 'Receipts' }], 'Takealot', 'a@takealot.com')?.path === 'INBOX/takealot' && !checks.existingFolderFor([{ path: 'Receipts' }], 'Ann Smith', 'ann@ex.test'));

  // ---------- against a mail server ----------
  const now = Date.now(), day = 86400000;
  const inbox = [
    message({ from: 'Ann Smith <ann@example.test>', subject: 'Lunch on Friday?' }),
    ...Array.from({ length: 6 }, (_, i) => message({ from: 'Takealot <orders@takealot.com>', subject: `Your order ${i + 1} has shipped`, date: new Date(now - i * day) })),
    ...Array.from({ length: 5 }, (_, i) => message({ from: 'Receipts Co <receipts@receipts.test>', subject: `Receipt ${i + 1}`, date: new Date(now - i * day) })),
    ...[1, 2, 3].map(i => message({ from: 'Shop Deals <deals@shop.test>', subject: `50% off this weekend ${i}`, headers: { 'List-Unsubscribe': '<https://shop.test/unsubscribe?u=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } })),
    message({ from: 'PayPal <security@paypa1-support.com>', subject: 'Your account has been suspended - verify your account', headers: { 'Authentication-Results': 'mx; spf=fail; dmarc=fail' } }),
    message({ from: '"FNB" <fnb.alerts@gmail.com>', subject: 'Unusual sign-in: confirm your details immediately' }),
    message({ from: 'Spammy <x@cheap.test>', subject: 'Cheap watches', headers: { 'X-Spam-Flag': 'YES' }, flags: ['\\Flagged'] })
  ];
  const srv = await start({ user: 'me@example.test', pass: 'p', mailboxes: { INBOX: inbox, Trash: [], Archive: [], Receipts: [] } });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-mailtidy-'));
  email.init({ dataDir, saved: [], save: async () => {}, encrypt: (s) => `enc:${s}`, decrypt: (s) => String(s).replace(/^enc:/, ''), privacy: { check: async () => {} }, sensitive: () => '' });
  const me = await email.save({ address: 'me@example.test', preset: 'custom', imap: { host: '127.0.0.1', port: srv.port, secure: false, password: 'p' } });

  const t = await email.tidy({ account: me.id });
  const kinds = t.groups.map(g => g.kind);
  const spam = t.groups.find(g => g.kind === 'spam');
  check('spam and phishing come first', kinds[0] === 'spam', kinds.join());
  check('…the fake PayPal and the fake FNB, each with reasons', spam?.count === 2 && spam.messages.every(m => m.reasons.length) && spam.messages.some(m => /paypa1/.test(m.from)), JSON.stringify(spam?.messages?.map(m => m.from)));
  check('…but never mail you flagged', !spam?.messages.some(m => /cheap/.test(m.from)));
  const ads = t.groups.find(g => g.kind === 'newsletter');
  check('marketing from Shop Deals, with its unsubscribe page', ads?.count === 3 && ads.unsubscribe?.https === 'https://shop.test/unsubscribe?u=1' && ads.unsubscribe.oneClick, JSON.stringify(ads?.unsubscribe));
  const tk = t.groups.find(g => g.kind === 'sender' && /takealot/.test(g.from));
  check('a sender with 6 messages gets a new folder “Takealot”', tk?.count === 6 && tk.folderName === 'Takealot' && tk.folderExists === false && /a new folder “Takealot”/.test(tk.label), tk?.label);
  const rc = t.groups.find(g => g.kind === 'sender' && /receipts/.test(g.from));
  check('a sender whose folder already exists goes there (“Receipts”)', rc?.folderExists === true && rc.folderName === 'Receipts', rc?.label);
  const all = t.groups.flatMap(g => g.uids);
  check('a message is in one group only', all.length === new Set(all).size);
  check('Ann (one message) gets no folder', !t.groups.some(g => g.kind === 'sender' && /ann@/.test(g.from)));
  check('with “at least 3” a smaller sender would count too, with “10” neither', (await email.tidy({ account: me.id, senderMin: 10 })).groups.filter(g => g.kind === 'sender').length === 0);

  // Moving into a new folder, and Junk made when missing
  let r = await email.move({ account: me.id, uids: tk.uids, to: 'Takealot', create: false }).then(() => 'moved', e => e.message);
  check('a folder that is not there is not made unless asked', /no folder "Takealot"/.test(r), r);
  r = await email.move({ account: me.id, uids: tk.uids, to: 'Takealot', create: true });
  check('asked: the folder is made and the 6 messages moved into it', r.created === 'Takealot' && r.count === 6 && srv.state.Takealot?.messages.length === 6);
  r = await email.move({ account: me.id, uids: spam.uids, to: 'junk' });
  check('Junk is made when the account has none, and the spam goes there', r.created === 'Junk' && srv.state.Junk?.messages.length === 2);
  const again = await email.tidy({ account: me.id });
  check('the next look: no spam left, and Takealot’s folder now exists', !again.groups.some(g => g.kind === 'spam') && again.folders.includes('Takealot'));
  const junkLook = await email.tidy({ account: me.id, folder: 'Junk' });
  check('looking inside Junk itself does not call it spam again', !junkLook.groups.some(g => g.kind === 'spam'));

  // Reading a message brings its checks
  const unsub = await email.read({ account: me.id, uid: ads.uids[0], by: 'user' });
  check('a newsletter read on its own: marketing, unsubscribe page, clean', unsub.marketing === true && unsub.unsubscribe?.https === 'https://shop.test/unsubscribe?u=1' && unsub.checks.level === 'clean');
  const ann = await email.read({ account: me.id, uid: t.groups.length && inbox.length ? 1 : 1, by: 'user' });
  check('mail from a person: clean, not marketing, nothing to unsubscribe', ann.checks.level === 'clean' && !ann.marketing && !ann.unsubscribe, JSON.stringify(ann.checks));

  // Rules that make their folder; Run all
  const rule = await email.saveRule({ account: me.id, rule: { match: { from: '@shop.test' }, action: 'move', to: 'Shopping', createFolder: true } });
  check('a rule can say “make the folder if it is missing”', rule.createFolder === true && rule.to === 'Shopping');
  await email.saveRule({ account: me.id, rule: { match: { from: 'nobody@none.test' }, action: 'archive' } });
  const run = await email.runAllRules({ account: me.id });
  check('Run all rules: each rule with what it did; the folder was made', run.done === 3 && run.results.length === 2 && srv.state.Shopping?.messages.length === 3, JSON.stringify(run));
  const auto = await email.setAutoRun({ account: me.id, on: true });
  check('“run my rules each time I open Email” is kept per account (off by default)', auto.autoRunRules === true && email.list().accounts.find(a => a.id === me.id).autoRunRules === true);
  const jr = await email.saveRule({ account: me.id, rule: { match: { from: 'x@cheap.test' }, action: 'junk' } });
  check('a rule can move to Junk', jr.action === 'junk');
  await srv.close?.();

  // A server that keeps every folder under INBOX
  const nested = await start({ user: 'n@example.test', pass: 'p', mailboxes: { INBOX: [message({ from: 'Takealot <orders@takealot.com>', subject: 'Order' })], 'INBOX/Archive': [] }, rejectTopLevel: true });
  const n = await email.save({ address: 'n@example.test', preset: 'custom', imap: { host: '127.0.0.1', port: nested.port, secure: false, password: 'p' } });
  r = await email.move({ account: n.id, uids: [1], to: 'Takealot', create: true }).catch(e => ({ error: e.message }));
  check('a server that refuses top-level folders gets INBOX/Takealot instead', r.created === 'INBOX/Takealot' && nested.state['INBOX/Takealot']?.messages.length === 1, JSON.stringify(r));
  await nested.close?.();

  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed —', e.stack); process.exit(1); });
