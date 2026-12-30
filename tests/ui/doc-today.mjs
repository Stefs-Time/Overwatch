// 4.1 (PLAN-5 phase 5): Documents -> Read for you, in the real window, against mock Ollama, PDFs made here in a temporary
// folder and a local IMAP test server (never real files or a real mailbox): a folder read once, To pay / Owed to you /
// dates, a changed bank account pointed out, an invoice attached to mail not counted twice, ticks, your correction,
// the spreadsheet, the morning brief and Ask.
// Usage: node tests/ui/doc-today.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { start } = require('../imap-test-server.cjs');
const makePdf = require('../make-pdf.cjs');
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
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-doc-today-'));
const put = (name, lines) => fs.writeFileSync(path.join(tmp, name), makePdf(lines));
const bank = (n) => `Banking details: Example Bank, account number ${n}`;
put('acme.pdf', ['Issuer: Acme Plumbing; Client: Example Studio;', 'Invoice INV-1', `Date ${ymd(now - 40 * day)}`, 'Total R 1 200.00', `Due ${ymd(now - 10 * day)}`, bank('62000011111')]);
put('mine.pdf', ['Issuer: Example Studio; Client: Client Co;', 'Invoice ES-9', `Date ${ymd(now - 30 * day)}`, 'Total R 9 000.00', `Due ${ymd(now - 2 * day)}`]);
put('lease.pdf', ['Issuer: Landlord Trust; Client: Example Studio;', 'Lease agreement', `It ends on ${ymd(now + 60 * day)}`]);
fs.writeFileSync(path.join(tmp, 'notes.txt'), 'not read');
const mailPdf = makePdf(['Issuer: Acme Plumbing; Client: Example Studio;', 'Invoice INV-2', `Date ${ymd(now)}`, 'Total R 1 845.60', `Due ${ymd(now + 5 * day)}`, bank('70000099999')]);
const raw = ['From: Acme <accounts@acme.test>', 'To: me@example.test', 'Subject: Your invoice INV-2', `Date: ${new Date(now - 3600000).toUTCString().replace('GMT', '+0000')}`, 'Message-ID: <inv2@acme.test>', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b1"', '',
  '--b1', 'Content-Type: text/plain; charset=utf-8', '', `Amount due R 1 845.60 by ${ymd(now + 5 * day)}.`,
  '--b1', 'Content-Type: application/pdf; name="inv-2.pdf"', 'Content-Disposition: attachment; filename="inv-2.pdf"', 'Content-Transfer-Encoding: base64', '', mailPdf.toString('base64').replace(/(.{76})/g, '$1\r\n'), '--b1--', ''].join('\r\n');
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: { INBOX: [{ raw, internalDate: new Date(now - 3600000), flags: [] }], Sent: [] } });
await mock('/mock/reset');
await page(async () => { await ollamaDesktop.papers.forget(); await ollamaDesktop.papers.settings({ folders: [], me: 'Example Studio' }); showPage('documents'); return true; });

// ---------- a folder ----------
check('Documents explains itself and offers a folder', !!await until(() => /Your files are never changed/.test($('#docToday')?.innerText || '') && $('#dtAdd') && !$('#dtRun')));
check('a whole drive is refused', /not a whole drive/.test(await page(async () => { try { await ollamaDesktop.papers.addFolder({ dir: 'C:\\' }); return ''; } catch (e) { return e.message; } })));
await page(async (dir) => { await ollamaDesktop.papers.addFolder({ dir }); await renderDocToday(); $('#dtRun').click(); return true; }, tmp);
check('Read now: three documents read', !!await until(() => !docToday.busy && docToday.data?.counts?.docs === 3 && $('#dtStatus').textContent.includes('3 documents read'), 30000), await page(() => $('#dtStatus').textContent));
const shown = await page(() => $('#docToday').innerText);
check('To pay: Acme, R 1 200, overdue', /To pay/.test(shown) && /R 1.200.*Acme Plumbing/.test(shown) && /Overdue/.test(shown), shown.slice(200, 600));
check('your own invoice is owed to you', /Owed to you/.test(shown) && /R 9.000.*Client Co/.test(shown));
check('the end of the lease is a date to remember', /The agreement ends/.test(shown));
const again = await page(async () => ollamaDesktop.papers.scan());
check('reading again reads nothing twice', again.queued === 0);

// ---------- an invoice attached to mail, with other bank details ----------
const before = (await page(async () => ollamaDesktop.notices())).length;
const acct = await page(async (p) => {
  for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
  await ollamaDesktop.email.brainSettings({ every: 0, billFolder: '' });
  const id = (await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', smtp: { host: '127.0.0.1', port: 1, secure: false, password: 'x' }, imap: { host: '127.0.0.1', port: p, secure: false, password: 'imap-pass' } })).id;
  await ollamaDesktop.email.brainRun({}); return id;
}, srv.port);
check('the invoice in the mail is read by itself, and the page follows', !!await until(() => /INV-2/.test($('#docToday').innerText), 30000));
const warn = await page(() => $('#docToday').innerText);
check('other bank details than last time: said, with what to do', /ending 9999/.test(warn) && /ending 1111/.test(warn) && /Phone them/.test(warn));
check('…and a notification', (await page(async () => ollamaDesktop.notices())).slice(before).some(n => /Check before you pay Acme/.test(n.title) && n.open?.page === 'documents'));
const mb = await page(async () => { const b = await ollamaDesktop.email.brief({}); return { bills: b.bills.length, papers: b.papers }; });
check('the bill is counted once: in Documents, not again in Today', mb.bills === 0 && mb.papers === 2, JSON.stringify(mb));
await page(() => { showPage('email'); switchMailTab('today'); return true; });
check('Today points to Documents', !!await until(() => /2 more to pay in Documents/.test($('#tdPapers')?.innerText || ''), 10000));
await page(() => { $('#tdPapers').click(); return true; });
check('…and goes there', !!await until(() => shell.page === 'documents'));

// ---------- the morning brief, Ask ----------
const brief = await page(async () => (await ollamaDesktop.brief.today()).sections.map(s => ({ id: s.id, text: s.text, page: s.go?.page })));
check('the morning brief: bills, bank details, late payers', brief.find(s => s.id === 'bills')?.page === 'documents' && /Phone them first/.test(brief.find(s => s.id === 'bank')?.text) && /Client Co/.test(brief.find(s => s.id === 'owed')?.text), JSON.stringify(brief));
const hit = await page(async () => { await ollamaDesktop.ask.refresh(); return (await ollamaDesktop.ask.search('Acme Plumbing INV-1', ['papers'])); });
const hits = Array.isArray(hit) ? hit : hit.hits || [];
check('Ask finds the invoice', hits.some(h => h.desk === 'papers' && /INV-1/.test(h.title) && h.link.type === 'docfile'), JSON.stringify(hits).slice(0, 200));
const open = await page(async (id) => ollamaDesktop.papers.open({ id }), hits.find(h => /INV-1/.test(h.title))?.link.id);
check('…and opens the file', open.file === path.join(tmp, 'acme.pdf'), JSON.stringify(open));

// ---------- ticks, a correction, the spreadsheet ----------
await page(() => { showPage('documents'); return true; });
await until(() => [...document.querySelectorAll('#docToday [data-dt-done]')].length === 3);
await page(() => { const d = docToday.data.pay.find(x => x.number === 'INV-1'); document.querySelector(`[data-dt-done="${d.id}"]`).click(); return true; });
check('ticked: out of To pay', !!await until(() => docToday.data.pay.length === 1 && docToday.data.docs.find(d => d.number === 'INV-1').done, 8000));
await page(async () => { const d = docToday.data.owed[0]; await ollamaDesktop.papers.change({ id: d.id, to: 'none' }); return true; });
check('your correction is kept', !!await until(() => docToday.data.owed.length === 0, 8000));
const csv = path.join(tmp, 'list.csv');
await page(async (file) => ollamaDesktop.papers.csv({ file }), csv);
// ---------- 4.1 beta 3: Chase… (an invoice someone owes you) ----------
await page(async () => { const d = docToday.data.docs.find(x => x.number === 'ES-9'); await ollamaDesktop.papers.change({ id: d.id, to: 'owed' }); return true; });
await until(() => document.querySelector('#docToday [data-dt-chase]'), 8000);
await page(() => { document.querySelector('#docToday [data-dt-chase]').click(); return true; });
check('Chase… opens with the invoice, from your account', !!await until(() => !$('#chaseModal').classList.contains('hidden') && /Client Co/.test($('#chaseSub').textContent) && /R 9.000/.test($('#chaseSub').textContent) && $('#chaseFrom').options.length === 1, 8000));
await mock('/mock/script', { replies: [{ json: { subject: 'Invoice ES-9', body: 'Hi,\n\nA reminder that invoice ES-9 for R 9 000.00 is still open. Could you pay it, or tell me if something is wrong?\n\nKind regards' } }] });
await page(() => { $('#chaseTo').value = 'accounts@client.example'; $('#chaseWrite').click(); return true; });
check('Write it for me: a reminder with the amount and number', !!await until(() => /R 9 000\.00/.test($('#chaseText').value) && /ES-9/.test($('#chaseText').value), 15000), await page(() => $('#chaseNote').textContent));
const asked = await mock('/mock/last');
check('…the writer was given the facts, not asked to guess them', /ES-9/.test(JSON.stringify(asked.messages || [])) && /R 9000\.00/.test(JSON.stringify(asked.messages || [])));
await page(() => { $('#chaseText').value += '\nOr R 50 extra for the late payment.'; window.confirm = () => false; $('#chaseGo').click(); return true; });
await wait(800);
check('an amount that is not on the invoice is stopped (you decide)', await page(() => !$('#chaseModal').classList.contains('hidden')));
await page(() => { $('#chaseText').value = $('#chaseText').value.replace('\nOr R 50 extra for the late payment.', ''); $('#chaseGo').click(); return true; });
check('Put it in Actions: it waits there, and the row says a reminder was prepared', !!await until(() => $('#chaseModal').classList.contains('hidden') && /Reminder prepared/.test($('#docToday').innerText), 8000));
const q = await page(async () => (await ollamaDesktop.queue.list()).filter(x => /Reminder for invoice ES-9/.test(x.why)));
check('…an email to them, waiting for your approval', q.length === 1 && q[0].kind === 'email' && q[0].to[0] === 'accounts@client.example' && q[0].status === 'waiting', JSON.stringify(q));
await page(async (id) => ollamaDesktop.queue.reject(id), q[0]?.id);

// ---------- Your week ----------
await page(() => { showPage('home'); return true; });
await until(() => $('#hbWeek'), 10000);
await page(() => { $('#hbWeek').click(); return true; });
check('Your week opens from Home, with what you paid', !!await until(() => !$('#weekModal').classList.contains('hidden') && /Money this week/.test($('#weekBody').innerText) && /You paid 1 bill \(R 1 200\)/.test($('#weekBody').innerText), 8000), await page(() => $('#weekBody').innerText));
await page(() => { $('#weekWhen').value = 'fri-16:00'; $('#weekWhen').dispatchEvent(new Event('change')); return true; });
await wait(500);
check('…and a weekly notification can be chosen', (await page(async () => (await ollamaDesktop.brief.settings({})).week)) === 'fri-16:00');
await page(async () => { await ollamaDesktop.brief.settings({ week: '' }); closeModal($('#weekModal')); showPage('documents'); return true; });
await until(() => docToday.data, 5000);
check('the spreadsheet has every document', fs.readFileSync(csv, 'utf8').trim().split('\r\n').length === 5);
const cal = await page(async () => ollamaDesktop.papers.calendar({ id: docToday.data.pay[0].id }));
check('Remind me: a reminder with the amount', /SUMMARY:Pay R 1 845\.60/.test(fs.readFileSync(cal.file, 'utf8')));
check('nothing in the folder was changed', fs.readdirSync(tmp).sort().join() === 'acme.pdf,lease.pdf,list.csv,mine.pdf,notes.txt');

// ---------- clean up ----------
await page(async (id) => { await ollamaDesktop.papers.forget(); await ollamaDesktop.papers.settings({ folders: [], me: '' }); await ollamaDesktop.email.remove(id); showPage('home'); return true; }, acct);
check('forgotten', (await page(async () => (await ollamaDesktop.papers.brief()).counts.docs)) === 0);
check('no script errors', errors.length === 0, errors.join(' | '));
await srv.close?.();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failures ? 1 : 0);
