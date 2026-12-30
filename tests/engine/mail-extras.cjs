// Mail part 2 (4.1, PLAN-5 phase 2): calendar files, attachments saved (never run, marked as downloaded), snippets,
// and a message's attachments read from the local IMAP test server (never a real mailbox).
// Usage: node tests/engine/mail-extras.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const x = require('../../electron/mail-extras.cjs');
const email = require('../../electron/email.cjs');
const { start } = require('../imap-test-server.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-mail-extras-'));

  // ---------- calendar ----------
  const timed = x.ics({ type: 'date', text: 'Geyser repair, Piet', due: '2026-12-20T09:30', subject: 'Geyser', from: 'Piet' });
  check('a timed date: a one-hour event in local time, CRLF lines, one VEVENT', /DTSTART:20261220T093000\r\n/.test(timed) && /DTEND:20261220T103000\r\n/.test(timed) && timed.split('BEGIN:VEVENT').length === 2 && /^BEGIN:VCALENDAR\r\n/.test(timed) && !/\n(?<!\r\n)/.test(timed.replace(/\r\n/g, '')), timed.slice(0, 200));
  check('…commas and semicolons escaped; no reminder for a plain date', /SUMMARY:Geyser repair\\, Piet/.test(timed) && !/VALARM/.test(timed));
  const bill = x.ics({ type: 'bill', text: 'December account', amount: 1845.6, currency: 'ZAR', due: '2026-12-31' });
  check('a bill: an all-day event the day it is due, with the amount, and a reminder the evening before', /DTSTART;VALUE=DATE:20261231/.test(bill) && /DTEND;VALUE=DATE:20270101/.test(bill) && /SUMMARY:Pay R 1 845.60: December account/.test(bill) && /TRIGGER:-PT16H/.test(bill), bill.match(/SUMMARY:.*/)?.[0]);
  const long = x.ics({ type: 'date', text: 'A'.repeat(200), due: '2026-12-20' });
  check('long lines are folded at 75 octets', long.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
  check('the same item gets the same UID (adding it twice does not make two events)', x.ics({ type: 'date', text: 'x', due: '2026-12-20' }).match(/UID:.*/)[0] === x.ics({ type: 'date', text: 'x', due: '2026-12-20' }).match(/UID:.*/)[0]);
  check('no date, no calendar file', (() => { try { x.ics({ type: 'task', text: 'x', due: '' }); return false; } catch (e) { return /no date/.test(e.message); } })());
  const f = x.writeIcs({ type: 'date', text: 'Site visit: "roof"', due: '2026-12-22' }, path.join(dir, 'calendar'));
  check('the file name is safe for Windows', fs.existsSync(f) && /2026-12-22 Site visit roof\.ics$/.test(f), f);

  // ---------- attachments ----------
  const out = path.join(dir, 'saved');
  const r = x.saveAttachments([{ name: 'invoice.pdf', content: Buffer.from('%PDF-1.4') }, { name: 'invoice.pdf', content: Buffer.from('%PDF-1.4 b') }, { name: 'update.exe', content: Buffer.from('MZ') }, { name: process.platform === 'win32' ? '..\\..\\evil.pdf' : '../../evil.pdf', content: Buffer.from('x') }, { name: 'photo.jpg', content: Buffer.alloc(0) }], out);
  check('attachments saved; a second "invoice.pdf" becomes "invoice (2).pdf"', r.saved.map(p => path.basename(p)).join('|') === 'invoice.pdf|invoice (2).pdf|evil.pdf', r.saved.map(p => path.basename(p)).join('|'));
  check('a file that can run code is not saved, and says why', r.skipped.some(s => s.name === 'update.exe' && /run code/.test(s.why)) && !fs.existsSync(path.join(out, 'update.exe')));
  check('a name cannot climb out of the folder', r.saved.every(p => path.dirname(p) === out));
  if (process.platform === 'win32') check('saved files are marked as downloaded (Mark of the Web)', /ZoneId=3/.test(fs.readFileSync(`${r.saved[0]}:Zone.Identifier`, 'utf8')));
  check('bills go in a folder per month', x.monthFolder('C:\\Bills', '2026-12-18T10:00:00Z').endsWith(path.join('Bills', '2026-12')));
  check('only documents and pictures are saved by themselves', x.AUTO_SAVE.test('a.pdf') && x.AUTO_SAVE.test('slip.JPG') && !x.AUTO_SAVE.test('a.zip') && !x.AUTO_SAVE.test('a.exe'));

  // ---------- snippets ----------
  x.initSnippets(dir);
  check('no snippets at first', x.snippets().length === 0);
  const s1 = x.saveSnippet({ name: 'Banking details', text: 'Our banking details are on the invoice.' });
  x.saveSnippet({ name: 'Address', text: '1 Example Street' });
  check('saved, sorted by name', x.snippets().map(s => s.name).join('|') === 'Address|Banking details');
  x.saveSnippet({ name: 'banking details', text: 'Changed.' });
  check('the same name replaces the old text (no duplicate)', x.snippets().length === 2 && x.snippets().find(s => s.id === s1.id).text === 'Changed.');
  check('a snippet needs a name and text', (() => { try { x.saveSnippet({ name: '', text: 'x' }); return false; } catch (e) { return /name/.test(e.message); } })() && (() => { try { x.saveSnippet({ name: 'x', text: ' ' }); return false; } catch (e) { return /no text/.test(e.message); } })());
  x.removeSnippet(s1.id);
  check('removed', x.snippets().map(s => s.name).join('|') === 'Address');

  // ---------- attachments from the IMAP test server ----------
  const boundary = 'b1';
  const raw = Buffer.from([`From: City <billing@city.test>`, 'To: me@example.test', 'Subject: Your December account', `Date: ${new Date().toUTCString()}`, 'Message-ID: <bill-1@city.test>', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', '', 'Your account is attached.', `--${boundary}`, 'Content-Type: application/pdf; name="account.pdf"', 'Content-Disposition: attachment; filename="account.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 test').toString('base64'), `--${boundary}--`, ''].join('\r\n'));
  const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: { INBOX: [{ raw, internalDate: new Date(), flags: [] }] } });
  email.init({ saved: [], dataDir: dir, privacy: { guardedFetch: fetch, record: () => {}, check: async () => {} }, save: async () => {}, encrypt: (s) => 'plain:' + Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(String(s).slice(6), 'base64').toString(), sensitive: () => false });
  const acct = await email.save({ address: 'me@example.test', preset: 'custom', smtp: { host: '127.0.0.1', port: 1, secure: false, password: 'x' }, imap: { host: '127.0.0.1', port: srv.port, secure: false, password: 'imap-pass' } });
  const list = await email.attachments({ account: acct.id, folder: 'INBOX', uid: 1 });
  check('a message\'s attachment comes with its contents', list.length === 1 && list[0].name === 'account.pdf' && list[0].content.toString() === '%PDF-1.4 test', JSON.stringify(list.map(a => ({ ...a, content: a.content?.length }))));
  check('…and reading it does not mark the message read', !srv.state.INBOX.messages[0].flags.has('\\Seen'));
  await srv.close?.();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
