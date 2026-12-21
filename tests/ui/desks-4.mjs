// 4.0 (PLAN-4 phases 5–7) in the real window, against mock Ollama and local test servers (never real WhatsApp or a
// real site): System → PC report (read-only, from this PC), the Actions queue (Overwatch prepares a WhatsApp message,
// it waits; Edit; Approve while not signed in keeps it waiting; signed in, it is sent once through a stand-in
// WhatsApp Web page; Reject), Documents (Word text attached; tracked writing suggestions; a site test that passes and
// one that fails, with pictures).
// Usage: node tests/ui/desks-4.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile started with OLLAMA_CHAT_WHATSAPP_URL=http://127.0.0.1:11620
// (tests\run\restart-mock.ps1 sets it).
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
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
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 250) { const v = await page(fn, ...args).catch(() => null); if (v) return v; await wait(250); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };

// A stand-in for WhatsApp Web (port 11620) and a small site to test (port 11621).
let signedIn = false; const waSent = [];
const wa = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/sent') { let b = ''; req.on('data', c => b += c); req.on('end', () => { waSent.push({ phone: u.searchParams.get('phone'), text: b }); res.end('ok'); }); return; }
  res.setHeader('Content-Type', 'text/html');
  if (!signedIn) return res.end('<title>WhatsApp</title><p>Use WhatsApp on your computer</p><canvas aria-label="Scan this QR code to link a device!" width="200" height="200"></canvas>');
  res.end(`<title>WhatsApp</title><footer><div contenteditable="true" id="box">${u.searchParams.get('text').replace(/</g, '&lt;')}</div><button aria-label="Send" onclick="fetch('/sent?phone=${u.searchParams.get('phone')}',{method:'POST',body:document.getElementById('box').innerText}).then(()=>{document.getElementById('box').innerText=''})">Send</button></footer>`);
});
await new Promise(r => wa.listen(11620, '127.0.0.1', r));
const site = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  if (req.url.startsWith('/welcome')) return res.end(`<h1>Welcome ${new URL(req.url, 'http://x').searchParams.get('email') || ''}</h1>`);
  res.end('<h1>Sign up</h1><form action="/welcome"><label for="e">Email</label><input id="e" name="email"><button type="submit">Sign up</button></form><a href="http://partner.test:11622/">Partner</a>');
});
await new Promise(r => site.listen(11621, '127.0.0.1', r));

await mock('/mock/reset');
await page(async () => { await ollamaDesktop.actions.set({ sendWhatsApp: true }); return true; });

// ---------- PC report ----------
await page(() => { openSystem('report'); return true; });
const rep = await until(() => document.querySelector('[data-pcr="disks"]') && { head: $('#pcrBody .mt-head')?.innerText || '', disks: document.querySelector('[data-pcr="disks"]').innerText, apps: document.querySelector('[data-pcr="apps"] summary').innerText, startup: !!document.querySelector('[data-pcr="startup"]'), every: $('#pcrEvery').value }, 90000);
check('PC report: first report read from this PC (disks, apps, startup), daily by default', !!rep && /Checked/.test(rep.head) && /GB free/.test(rep.disks) && /Installed apps \(\d+\)/.test(rep.apps) && rep.startup && rep.every === 'daily', JSON.stringify(rep).slice(0, 200));
const hwText = await page(() => document.querySelector('[data-pcr="hardware"]')?.textContent || '');
check('PC report: hardware from this PC (processor, memory, graphics, temperatures line)', /Processor/.test(hwText) && /Memory/.test(hwText) && /Graphics/.test(hwText) && /Temperatures/.test(hwText), hwText.slice(0, 200));
const kept = await page(async () => { const v = await ollamaDesktop.pc.report(); return { kept: v.kept, first: /first report/.test(v.text) }; });
check('…kept, and the plain report says it is the first one', kept.kept === 1 && kept.first);
await page(async () => { $('#pcrEvery').value = 'weekly'; $('#pcrEvery').dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 300)); return true; });
check('the schedule setting is kept', (await page(async () => (await ollamaDesktop.pc.settings()).every)) === 'weekly');
const askPc = await page(async () => { await ollamaDesktop.ask.refresh(); return (await ollamaDesktop.ask.search('which apps start with windows', ['pc'])).map(h => h.title); });
check('Ask finds the startup apps from the report', askPc.includes('Startup apps'), JSON.stringify(askPc));
await page(() => { closeModal($('#systemModal')); return true; });

// ---------- Actions queue ----------
await mock('/mock/script', { replies: [{ tool_calls: [{ function: { name: 'message_prepare', arguments: { channel: 'whatsapp', to: '+27 82 555 0101', name: 'Piet', text: 'Running 10 minutes late, sorry!' } } }] }, { content: 'It is waiting in Actions for your approval.' }] });
await page(() => { showPage('chat'); newChat(); sendMessage('WhatsApp Piet on +27 82 555 0101 that I am running 10 minutes late'); return true; });
await until(() => !state.busy, 30000);
const queued = await page(async () => ollamaDesktop.queue.list());
check('Overwatch prepares the WhatsApp message; it waits, nothing sent', queued.length === 1 && queued[0].to[0] === '+27825550101' && queued[0].by === 'assistant' && waSent.length === 0, JSON.stringify(queued));
const card = await page(async () => (await needsItems()).find(x => /waiting for your approval/.test(x.title))?.title);
check('Home: "1 message waiting for your approval"', card === '1 message waiting for your approval', card);
await page(() => { showPage('actions'); return true; });
const shown = await until(() => document.querySelector('#actQueue [data-aq]') && { text: $('#actQueue').innerText, badge: $('#actQueueCount').textContent });
check('Actions shows exactly what will be sent and to whom', shown && /WhatsApp/.test(shown.text) && /Piet \(\+27825550101\)/.test(shown.text) && /Running 10 minutes late/.test(shown.text) && shown.badge === '1', JSON.stringify(shown));
await page(() => { document.querySelector('[data-aq-edit]').click(); document.querySelector('.aq-edit').value = 'Running 15 minutes late, sorry!'; document.querySelector('[data-aq-edit]').click(); return true; });
check('Edit changes the text; still waiting', !!await until(async () => (await ollamaDesktop.queue.list())[0]?.text === 'Running 15 minutes late, sorry!'));
await until(() => !!document.querySelector('[data-aq-approve]'));
await page(() => { document.querySelector('[data-aq-approve]').click(); return true; });
const notSigned = await until(() => /Sign in to WhatsApp Web first|not signed in to WhatsApp yet/.test($('#actQueue').innerText) && $('#actQueue').innerText, 40000);
check('not signed in to WhatsApp Web: it says so, nothing sent, still waiting', !!notSigned && waSent.length === 0);
signedIn = true;
await page(() => { showPage('actions'); return true; });
await until(() => !!document.querySelector('[data-aq-approve]'));
await page(() => { document.querySelector('[data-aq-approve]').click(); return true; });
const sentOk = await until(() => /Nothing is waiting/.test($('#actQueue').innerText) && !$('#actDoneCard').classList.contains('hidden') && $('#actDone').innerText, 40000);
check('signed in: Approve sends it once, with the edited text, to that number', !!sentOk && waSent.length === 1 && waSent[0].text === 'Running 15 minutes late, sorry!' && waSent[0].phone === '27825550101', JSON.stringify(waSent));
check('…and it is in Done, and in the log', /Sent: WhatsApp to \+27825550101/.test(sentOk || '') && await page(async () => (await ollamaDesktop.actions.log()).some(e => /Approved by you in Actions/.test(e.reason))));
await page(async () => { await ollamaDesktop.queue.add({ kind: 'whatsapp', phone: '+27825550102', text: 'Test' }); return true; });
await until(() => !!document.querySelector('[data-aq-reject]'));
await page(() => { document.querySelector('[data-aq-reject]').click(); return true; });
check('Reject drops it; nothing sent', !!await until(() => /Nothing is waiting/.test($('#actQueue').innerText)) && waSent.length === 1);
await page(async () => { await ollamaDesktop.actions.set({ sendWhatsApp: false }); await ollamaDesktop.queue.add({ kind: 'whatsapp', phone: '+27825550103', text: 'Off' }); return true; });
const off = await page(async () => { const id = (await ollamaDesktop.queue.list())[0].id; try { await ollamaDesktop.queue.approve(id); return 'sent'; } catch (e) { return e.message; } });
check('switched off in Settings → Actions: Approve does not send', /switched off/.test(off) && waSent.length === 1, off);

// ---------- Documents ----------
function zip(files) { const L = [], C = []; let off = 0; for (const [n0, t] of Object.entries(files)) { const raw = Buffer.from(t), d = zlib.deflateRawSync(raw), n = Buffer.from(n0); const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26); const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(d.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42); L.push(lh, n, d); C.push(ch, n); off += 30 + n.length + d.length; } const cd = Buffer.concat(C), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16); return Buffer.concat([...L, cd, e]); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-desks4-'));
const docx = path.join(tmp, 'Quote.docx');
fs.writeFileSync(docx, zip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Their quote for the roof is R12 000.</w:t></w:r></w:p></w:body></w:document>' }));
const wordText = await page(async (p) => (await ollamaDesktop.docs.text(p)).text, docx);
check('a Word file is read on this computer', wordText === 'Their quote for the roof is R12 000.', wordText);
await mock('/mock/script', { replies: [{ json: { suggestions: [{ original: 'Their quote', replacement: 'The quote', why: 'wrong word', type: 'grammar' }, { original: 'is R12 000', replacement: 'is R12 000 plus VAT', why: 'made up', type: 'flow' }, { original: 'never there', replacement: 'x', why: 'not in the text' }] } }] });
await page(() => { showPage('documents'); $('#docQuestion').value = 'Their quote for the roof is R12 000.'; document.querySelector('[data-doc-task="spelling"]').click(); return true; });
const marks = await until(() => document.querySelectorAll('#dcText [data-dc]').length && { n: document.querySelectorAll('#dcText [data-dc]').length, sum: $('#dcSum').textContent });
check('tracked suggestions: only those that quote the text are shown', marks && marks.n === 2 && /2 suggestions · 0 accepted/.test(marks.sum), JSON.stringify(marks));
await page(() => { document.querySelector('#dcText [data-dc="1"] .dc-yes').click(); return true; });
const result = await page(async () => ({ sum: $('#dcSum').textContent, text: await docCheckResult() }));
check('accept one, leave the other: only that change is made', /1 accepted/.test(result.sum) && result.text === 'The quote for the roof is R12 000.', JSON.stringify(result));

// Site test: passes, then one that fails, then one that leaves the named site.
await page(() => { $('#stName').value = 'Sign-up'; $('#stSteps').value = 'open http://127.0.0.1:11621/\ntype "ann@example.test" into "Email"\nclick "Sign up"\nexpect "Welcome ann@example.test"\nexpect no "Error"'; $('#stSave').click(); return true; });
await until(() => [...$('#stSaved').options].some(o => o.value === 'Sign-up'));
await page(() => { $('#stRun').click(); return true; });
const passed = await until(() => /^Passed: all 5 steps/.test($('#stStatus').textContent) && { n: document.querySelectorAll('#stResults li.ok').length, imgs: document.querySelectorAll('#stResults img').length }, 60000);
check('site test: all 5 steps passed in the built-in browser, a picture after each', passed && passed.n === 5 && passed.imgs === 5, JSON.stringify(passed) + ' ' + await page(() => $('#stStatus').textContent));
check('…and the saved test remembers it passed', !!await until(() => /Sign-up — passed/.test($('#stSaved').innerText)));
await page(() => { showPage('documents'); $('#stSaved').value = ''; $('#stName').value = ''; $('#stSteps').value = 'open http://127.0.0.1:11621/\nexpect "Goodbye"\nclick "Sign up"'; $('#stRun').click(); return true; });
const failed = await until(() => /^Failed at line 2; 1 step not run/.test($('#stStatus').textContent) && $('#stResults').innerText, 60000);
check('a failing step stops the test and says why', !!failed && /"Goodbye" is not on the page/.test(failed), await page(() => $('#stStatus').textContent));
await page(() => { $('#stSteps').value = 'open http://127.0.0.1:11621/\nclick "Partner"\nexpect "x"'; $('#stRun').click(); return true; });
const left = await until(() => /^Failed at line 2/.test($('#stStatus').textContent) && $('#stResults').innerText, 60000);
check('a page leaving the named sites stops the test', !!left && /partner\.test:11622, which this test does not open/i.test(left), left);

// ---------- Business desk ----------
const csv = path.join(tmp, 'invoices.csv');
fs.writeFileSync(csv, 'customer,owed,days_overdue\nAcme,12000,45\nBolt,800,12\nCobalt,3000,31\n');
const src = await page(async (f) => { const r = await ollamaDesktop.data.addPaths([f]); const list = await ollamaDesktop.data.list(); const s = list.find(x => /invoices/i.test(x.name)); const sc = await ollamaDesktop.data.schema(s.id); return { id: s.id, table: sc.tables[0].name }; }, csv);
await page(() => { showPage('data'); return true; });
await until(() => !!$('#bizNew') && !$('#businessPage').classList.contains('hidden'));
await page((src) => { $('#bizNew').click(); $('#bizName').value = 'Overdue customers'; $('#bizSource').value = src.id; $('#bizSql').value = `SELECT customer, owed, days_overdue FROM "${src.table}" ORDER BY owed DESC`; $('#bizChart').value = 'bar'; $('#bizLimCol').value = 'owed'; $('#bizLimOp').value = '>'; $('#bizLimVal').value = '5000'; $('#bizTry').click(); return true; }, src);
const tried = await until(() => $('#bizResult .biz-table') && { rows: document.querySelectorAll('#bizResult tbody tr').length, sum: $('#bizResult .biz-sum').textContent.replace(/\s/g, ' '), chart: !!$('#bizResult canvas') }, 20000);
check('Business: Try it shows the rows, a chart and the summary from the numbers', tried && tried.rows === 3 && tried.chart && /Total owed: 15 800/.test(tried.sum) && /1 row with owed > 5 000/.test(tried.sum), JSON.stringify(tried));
await page(() => { $('#bizSql').value = `DELETE FROM x`; $('#bizSave').click(); return true; });
check('a query that changes data cannot be saved', !!await until(() => /read-only|cannot use/i.test($('#bizStatus').textContent)));
await page((src) => { $('#bizSql').value = `SELECT customer, owed, days_overdue FROM "${src.table}" ORDER BY owed DESC`; $('#bizSave').click(); return true; }, src);
const savedView = await until(() => document.querySelector('#bizViews .biz-view.over') && $('#bizViews').innerText.replace(/\s/g, ' '), 20000);
check('saved: the view card shows it is over the limit', !!savedView && /Overdue customers/.test(savedView) && /Needs you when owed > 5000/.test(savedView), savedView);
const bizCard = await page(async () => (await needsItems()).find(x => /over your limit/.test(x.title))?.title);
check('Home: "Overdue customers: 1 over your limit"', bizCard === 'Overdue customers: 1 over your limit', bizCard);
const askBiz = await page(async () => { await ollamaDesktop.ask.refresh(); return (await ollamaDesktop.ask.search('overdue customers', ['business'])).map(h => h.title); });
check('Ask finds the saved view', askBiz.includes('Overdue customers'), JSON.stringify(askBiz));

// ---------- Code → Work on code ----------
const repo = path.join(tmp, 'shop');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...a], { stdio: 'pipe' }).toString();
fs.writeFileSync(path.join(repo, 'src', 'cart.js'), 'function total(items) { return items.reduce((s, i) => s + i.price, 0); }\n');
git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'Cart total'); git('tag', 'v0.1');
git('commit', '-q', '--allow-empty', '-m', 'Add discounts');
fs.writeFileSync(path.join(repo, 'src', 'cart.js'), 'function total(items) { return items.reduce((s, i) => s + i.price * i.qty, 0); }\n');
const folderKey = await page(async (p) => (await ollamaDesktop.folders.addPath(p, 'read')).key, repo);
await page(() => { showPage('code'); return true; });
const codeInfo = await until(() => /1 files · JavaScript · git: main, 1 changed, last tag v0\.1 · no README · read only/.test($('#codeInfo').textContent) && $('#codeInfo').textContent, 15000);
check('Code → Work on code: the project is described (files, language, git, changes, tag)', !!codeInfo, await page(() => $('#codeInfo').textContent));
await mock('/mock/script', { replies: [{ content: 'Looks fine: quantity is now counted.' }] });
await page(() => { document.querySelector('[data-code="diff"]').click(); return true; });
await until(() => state.busy, 8000); await until(() => !state.busy, 30000);
const sentDiff = await page(() => activeChat().messages.filter(m => m.role === 'user').at(-1)?.content || '');
check('Review my changes: a chat naming the folder, with the real diff', new RegExp(`^@${folderKey} Review the changes not committed yet`).test(sentDiff) && /\+function total\(items\) \{ return items\.reduce\(\(s, i\) => s \+ i\.price \* i\.qty, 0\); \}/.test(sentDiff), sentDiff.slice(0, 200));
await page(() => { showPage('code'); return true; });
await until(() => !!$('#codeProject').value);
const cl = await page(async () => { try { return await ollamaDesktop.code.task({ id: $('#codeProject').value, task: 'changelog' }); } catch (e) { return e.message; } });
check('Changelog from commits: only since the last tag; read-only folder → shown, not written', /Add discounts/.test(cl) && !/Cart total/.test(cl) && /do not change files/.test(cl), cl.slice(0, 200));
const ro = await page(async () => { try { await ollamaDesktop.code.task({ id: $('#codeProject').value, task: 'readme' }); return 'allowed'; } catch (e) { return e.message; } });
check('writing a README in a read-only folder is refused, with what to do', /read-only for Overwatch/.test(ro), ro);

await page(async () => { await ollamaDesktop.actions.set({ sendWhatsApp: false }); showPage('home'); return true; });
check('no script errors', errors.length === 0, errors.join(' | '));
wa.close(); site.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failures ? 1 : 0);
