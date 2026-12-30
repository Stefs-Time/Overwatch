// Full audit 5.0, engine: mail, WhatsApp, Meta and documents: what the server refused is not "done", a lost connection
// is not "refused", your own day, brand look-alikes, bank details by date, nothing lost when the app closes.
// Usage: node tests/engine/full-audit-engine-mail.cjs
process.env.TZ = 'Africa/Johannesburg';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };
const fails = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message || String(e); } };

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-mail-'));
  // ---------- email ----------
  const email = require('../../electron/email.cjs');
  email.init({ saved: [{ id: 'a1', address: 'me@example.test', smtp: { host: '127.0.0.1', port: 1, secure: false }, imap: { host: 'imap.example.test', port: 993, secure: true, user: 'me' }, rules: {} }], privacy: { check: async () => ({}), record() {} }, dataDir, save: async () => {}, encrypt: s => s, decrypt: s => s });
  const refuse = () => ({ connect: async () => {}, logout: async () => {}, list: async () => [{ path: 'INBOX', name: 'INBOX' }, { path: 'Archive', name: 'Archive', specialUse: '\\Archive' }, { path: 'Trash', name: 'Trash', specialUse: '\\Trash' }], getMailboxLock: async () => ({ release() {} }), messageMove: async () => false, messageFlagsAdd: async () => false, messageFlagsRemove: async () => false, search: async () => [1, 2], messageDelete: async () => false });
  check('a move the server refused is an error, not "moved"', /did not move/.test(await fails(() => email.archive({ account: 'a1', uids: [1, 2] }, refuse))));
  check('marking that was refused is an error', /did not mark/.test(await fails(() => email.setFlags({ account: 'a1', uids: [1], seen: true }, refuse))));
  check('Empty Trash that was refused is an error', /did not empty Trash/.test(await fails(() => email.emptyTrash({ account: 'a1' }, refuse))));
  const some = () => ({ ...refuse(), messageMove: async () => ({ uidMap: new Map([[1, 9]]) }) });
  check('the count is what the server moved', (await email.archive({ account: 'a1', uids: [1, 2, 3] }, some)).count === 1);

  const mail = () => email.prepare({ account: 'a1', to: 'ann@example.test, bob@example.test', subject: 'Hi', body: 'Hello' });
  const e1 = await email.send(mail(), () => ({ sendMail: async () => ({ messageId: '<1@x>', rejected: ['bob@example.test'] }) }));
  check('an address the server did not accept is named', /did not accept bob@example\.test/.test(e1.note));
  // A real server that takes the whole message and hangs up without answering.
  const srv = net.createServer((s) => { let data = false; s.write('220 test\r\n'); s.on('error', () => {}); s.on('data', (d) => { const t = d.toString(); if (data) { if (/\r\n\.\r\n$/.test(t)) s.destroy(); return; } if (/^(EHLO|HELO|MAIL|RCPT)/i.test(t)) s.write('250 ok\r\n'); else if (/^DATA/i.test(t)) { data = true; s.write('354 go\r\n'); } }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const nm = require('nodemailer');
  const lost = await fails(() => email.send(mail(), () => nm.createTransport({ host: '127.0.0.1', port: srv.address().port, ignoreTLS: true })));
  srv.close();
  check('the line drops after the message went over: "may have gone out", not "refused"', /may have gone out/.test(lost), lost);
  const nobody = await fails(() => email.send(mail(), () => nm.createTransport({ host: '127.0.0.1', port: 1 })));
  check('no connection at all: not sent', /^Not sent/.test(nobody), nobody);
  const before = email.sentToday('a1');
  fs.appendFileSync(path.join(dataDir, 'sent-mail.jsonl'), '{"at":"20\n');
  check('one broken line does not reset the daily limit', before === 1 && email.sentToday('a1') === 1);

  // ---------- spam check ----------
  const { spamCheck } = require('../../electron/mail-checks.cjs');
  const score = (d) => spamCheck({ from: `a@${d}`, fromName: 'x', subject: 'hello' }).score;
  check('a brand inside another word is no phishing', ['pineapple.co.za', 'caesars.com', 'applebees.com'].every(d => score(d) === 0));
  check('look-alikes still are', ['paypa1.com', 'paypalsecure.com', 'rnicrosoft.com', 'g00gle-login.com', 'fnb-online.co.za', 'login.paypal.com.evil.test'].every(d => score(d) >= 3));

  // ---------- pages and mail that never close a tag ----------
  const web = require('../../electron/web.cjs'), guard = require('../../electron/guard.cjs');
  const t0 = Date.now(); for (const x of ['<svg', '<!--', '<script>', '<title>', '<']) web.htmlToText(x.repeat(100000)); guard.scanInjection('\n'.repeat(200000));
  check('a page of tags that never close is read in a moment', Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  const page = web.htmlToText('<html><head><title>T &amp; U</title></head><body><script>x</script><h1>Big</h1><p>a<!-- c -->b</p><nav>menu</nav></body></html>');
  check('…and an ordinary page reads as before', page.title === 'T & U' && page.text === '# Big\na b', JSON.stringify(page));
  check('closed files under their other names', ['.env.', '.env ', '.env::$DATA', 'id_rsa'].every(n => guard.closedFile(n)) && !guard.closedFile('notes.txt'));

  // ---------- calendar ----------
  const { ics } = require('../../electron/mail-extras.cjs');
  const cal = ics({ type: 'date', text: '😀'.repeat(60), due: '2026-12-24' });
  check('a long title with emoji is folded without breaking one', !cal.replace(/\r\n /g, '').includes('\uFFFD') && !/[\uD800-\uDBFF]\r\n/.test(cal) && /DTEND;VALUE=DATE:20261225/.test(cal));

  // ---------- mail brain ----------
  const mb = require('../../electron/mail-brain.cjs');
  let at = Date.parse('2026-12-24T22:30:00Z');   // 00:30 on the 25th here
  let offline = true, prompts = [];
  const card = { kind: 'person', needs_reply: true, priority: 'high', summary: 'Ann asks about the photos.', tasks: [], bills: [], dates: [], replies: [] };
  mb.init({ dataDir, now: () => at, pickModel: async () => 'm', guard, onUpdate() {}, readMessage: async () => { if (offline) throw Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.test'), { code: 'ENOTFOUND' }); return { from: 'ann@example.test', subject: 'Photos', text: 'Could you send the photos?' }; }, ollamaFetch: async (_u, o) => { prompts.push(o.body); return { ok: true, json: async () => ({ message: { content: JSON.stringify(card) } }) }; } });
  mb.ingest([{ accountId: 'a1', uid: 5, messageId: '<5@x>', from: 'ann@example.test', subject: 'Photos', date: '2026-12-24T20:00:00Z', pile: 'reply' }]);
  if (mb.status().waiting) {
    for (let i = 0; i < 5; i++) await mb.work();
    check('no line to the mail server: the email keeps waiting', mb.status().waiting === 1 && mb.status().stored === 0);
    offline = false; await mb.work();
    check('…and is read when the line is back, with your own day as "today"', mb.status().stored === 1 && /Today is 2026-12-25/.test(prompts[0] || ''));
  } else check('mail brain queue', false, 'nothing queued');
  mb.close();

  // ---------- WhatsApp ----------
  const wb = require('../../electron/wa-brain.cjs');
  wb.init({ dataDir, now: () => at, guard, pickModel: async () => 'm', onUpdate() {}, ollamaFetch: async () => ({ ok: true, json: async () => ({ message: { content: JSON.stringify({ summary: 'Piet says ok.', needs_reply: true, priority: 'normal', tasks: [], replies: [] }) } }) }) });
  wb.ingest([{ name: 'Piet', preview: 'ok?', unread: 1, time: '10:00' }]); await wb.drain(5000);
  wb.setState('Piet', 'done');
  wb.ingest([{ name: 'Piet', preview: 'ok?', unread: 1, time: '10:00' }]);
  const still = wb.chat('Piet').state;
  wb.ingest([{ name: 'Piet', preview: 'ok?', unread: 2, time: '10:05' }]); await wb.drain(5000);
  check('the same words again are a new message: the chat asks for you again', still === 'done' && wb.chat('Piet').state === 'open');
  wb.close?.();

  // ---------- documents ----------
  const dbn = require('../../electron/doc-brain.cjs');
  const docs = path.join(dataDir, 'docs'); fs.mkdirSync(docs);
  const invoice = (n, date, acc) => `Tax invoice ${n}\nAcme Supplies\nDate ${date}\nTotal due R 500.00\nBank: FNB account number ${acc}\n`;
  fs.writeFileSync(path.join(docs, 'old.docx'), invoice('INV1', '2026-10-01', '62001112223')); fs.utimesSync(path.join(docs, 'old.docx'), 1000, 1000);
  fs.writeFileSync(path.join(docs, 'new.docx'), invoice('INV2', '2026-11-01', '62999888777'));
  const opt = { dataDir, now: () => at, guard, pickModel: async () => 'm', onUpdate() {}, readText: async (p) => ({ text: fs.readFileSync(p, 'utf8') }),
    ollamaFetch: async (_u, o) => { const t = JSON.parse(o.body).messages[1].content; return { ok: true, json: async () => ({ message: { content: JSON.stringify({ kind: 'invoice', issued_by: 'Acme Supplies', addressed_to: '', number: t.match(/INV\d/)[0], date: t.match(/20\d\d-\d\d-\d\d/)[0], total: 500, currency: 'ZAR', due: '', already_paid: false, summary: 'Invoice from Acme.', dates: [] }) } }) }; } };
  dbn.init(opt); dbn.setSettings({ folders: [docs] });
  dbn.scan(); dbn.close?.();   // the app is killed while both wait
  dbn.init(opt); const again = dbn.scan();
  check('documents that were waiting when the app was killed are found again', again.queued === 2, JSON.stringify(again));
  await dbn.drain(8000);
  const by = Object.fromEntries(dbn.brief().docs.map(d => [d.number, d]));
  check('changed bank details: the warning is on the newer invoice, whatever was read first', by.INV2?.bankChanged === true && by.INV1?.bankChanged === false, JSON.stringify([by.INV1?.note, by.INV2?.note]));
  for (const n of [1, 2]) fs.writeFileSync(path.join(docs, `copy${n}.docx`), invoice('INV2', '2026-11-01', '62999888777') + `copy ${n}`);
  dbn.scan(); await dbn.drain(8000);
  dbn.setDone(by.INV2.id); dbn.forget(by.INV2.id);
  const left = dbn.brief().docs.filter(d => d.number === 'INV2');
  check('removing one of three copies: still one payment, still paid', left.length === 2 && left.filter(d => !d.sameAs).length === 1 && left.find(d => !d.sameAs).done && !dbn.brief().pay.some(d => d.number === 'INV2'), JSON.stringify(left.map(d => [d.sameAs, d.done])));
  dbn.close?.();

  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
