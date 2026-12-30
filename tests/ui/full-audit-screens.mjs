// 4.1 (full audit of the screens): what you type is kept, answers land where they belong, and nothing goes out that you
// did not approve, in the real window. Against mock Ollama (its /shop API), a local IMAP and SMTP test server and
// pictures drawn in the window; never a real mailbox.
// Usage: node tests/ui/full-audit-screens.mjs <devtools port> <scratch folder (path containing "test")>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { SMTPServer } = require('smtp-server');
const { start, message } = require('../imap-test-server.cjs');
const [port = '9335', scratchArg] = process.argv.slice(2);
const scratch = path.join(scratchArg || path.join(process.env.TEMP || '/tmp', 'ollama-chat-tests'), 'screens-ui');
if (!/test/i.test(scratch)) throw new Error('Use a scratch folder whose path contains "test".');
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'error'); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...args) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
const press = async (key, code, text) => { await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, text, windowsVirtualKeyCode: key === 'Enter' ? 13 : key === ' ' ? 32 : 0 }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: key === 'Enter' ? 13 : key === ' ' ? 32 : 0 }); };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
// One part that breaks is one failure; the parts after it still run.
const part = async (name, fn) => { try { await fn(); } catch (e) { check(`${name} ran to the end`, false, e.message); } };

if (!/testdata-mock/.test(await page(async () => (await ollamaDesktop.appInfo()).dataFolder))) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 1500 });
await page(async () => { window.confirm = () => true; await loadModels(); showPage('chat'); });

// ---------- chat ----------
await part('Chat', async () => {
  const md = await page(() => {
    const box = document.createElement('div');
    box.innerHTML = renderMarkdown('| A | B |\n|---|---|\n| [**x**](https://a.test) | `y` |\n\nkeep @@T9@@ this\n\n4. four\n5. five');
    return { bold: !!box.querySelector('td strong'), code: box.querySelector('td code')?.textContent, text: box.textContent, first: box.querySelector('ol li')?.value };
  });
  check('an answer’s table shows its links and code, a literal marker stays, a list keeps its numbers', md.bold && md.code === 'y' && /keep @@T9@@ this/.test(md.text) && md.first === 4, JSON.stringify(md));

  // A question asked right after Stop is sent once the stopped answer has ended.
  const asked = await page(async () => {
    newChat(); selectModel('thinker:14b');
    $('#prompt').value = 'first question'; sendMessage('first question');
    for (let i = 0; i < 40 && !state.busy; i++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 500));
    $('#prompt').value = 'second question';
    stopGenerating(); sendMessage('second question');
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 100)); if (!state.busy && activeChat().messages.some(m => m.content === 'second question') && activeChat().messages.at(-1).role === 'assistant') break; }
    return { users: activeChat().messages.filter(m => m.role === 'user').map(m => m.content), last: activeChat().messages.at(-1)?.role, box: $('#prompt').value };
  });
  check('a question asked right after Stop is sent and answered', asked.users.join() === 'first question,second question' && asked.last === 'assistant', JSON.stringify(asked));
});

// ---------- an approval is a click on Approve, never a key that was meant for the text ----------
await part('Approval', async () => {
  await page(async (base) => { const s = await ollamaDesktop.data.saveApi({ name: 'Shop', baseUrl: base, authType: 'none', allowWrite: true }); await refreshSources(); newChat(); selectModel('thinker:14b'); attachSources([s.id]); }, MOCK + '/shop');
  await mock('/mock/script', { replies: [{ tool_calls: [{ function: { name: 'api_request', arguments: { source: 'shop', method: 'POST', path: '/orders', body: { item: 'lamp' } } } }] }, { content: 'Not placed.' }] });
  await page(() => { $('#prompt').value = 'Order a lamp'; $('#prompt').focus(); sendMessage('Order a lamp'); });
  await until(() => !$('#screenActionModal').classList.contains('hidden'));
  await press(' ', 'Space', ' '); await press('Enter', 'Enter', '\r'); await wait(700);
  const posts = (await mock('/mock/shop-log')).requests.filter(r => r.method === 'POST').length;
  check('Space and Enter typed while the question appears do not approve it', posts === 0 && await page(() => !$('#screenActionModal').classList.contains('hidden')), posts);
  await page(() => { if (!$('#screenActionModal').classList.contains('hidden')) $('#cancelScreenAction').click(); });
  await until(() => !state.busy);
  const said = await page(() => VoiceEngine.spokenAnswer && ['yes', 'Yes, go ahead.', 'I’m not sure', 'that’s not okay', 'okay?', 'Are you sure', 'yes, but change it', 'no', 'don’t'].map(t => VoiceEngine.spokenAnswer(t)).join());
  check('a spoken answer in doubt is never a yes', said === 'yes,yes,unclear,unclear,unclear,unclear,unclear,no,no', said);
  check('…and what cannot be undone needs "confirm"', await page(() => VoiceEngine.spokenAnswer?.('yes', true) === 'needs-confirm' && VoiceEngine.spokenAnswer('yes, confirm', true) === 'yes'));
});

// ---------- mail ----------
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: { INBOX: [message({ from: 'Ann <ann@example.test>', subject: 'Contract', text: 'Hi. Could you send the contract?', messageId: '<a1@example.test>' })], Sent: [], Drafts: [] } });
const received = [];
const smtp = new SMTPServer({ allowInsecureAuth: true, disabledCommands: ['STARTTLS'], logger: false, onAuth: (a, _s, cb) => cb(null, { user: a.username }), onData: (stream, s, cb) => { let d = ''; stream.on('data', c => d += c); stream.on('end', () => { received.push({ to: s.envelope.rcptTo.map(x => x.address), text: d }); cb(); }); } });
await new Promise(r => smtp.listen(0, '127.0.0.1', r));
let account = '';
await part('Actions', async () => {
  account = await page(async (p) => {
    for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
    const r = await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', smtp: { host: '127.0.0.1', port: p.smtp, secure: false, password: 'smtp-pass' }, imap: { host: '127.0.0.1', port: p.imap, secure: false, password: 'imap-pass' } });
    const a = (await ollamaDesktop.email.list()).accounts[0];
    await ollamaDesktop.queue.add({ kind: 'email', account: a.id, to: 'ann@example.test', cc: 'boss@example.test', subject: 'Prices', text: 'The old text' });
    showPage('actions'); await renderActionQueue();
    return a.id || r.id;
  }, { imap: srv.port, smtp: smtp.address?.()?.port || smtp.server.address().port });
  const card = await page(() => $('#actQueue .aq-item')?.textContent || '');
  check('the card names everyone who gets it and the address it leaves from', /boss@example\.test/.test(card) && /me@example\.test/.test(card), card);
  const typed = await page(async () => { $('[data-aq-edit]').click(); $('.aq-edit').value = 'The new text'; await renderActionQueue(); return $('.aq-edit')?.value; });
  check('text being edited on a card survives a redraw', typed === 'The new text', typed);
  await page(() => { if (!$('.aq-edit')) $('[data-aq-edit]').click(); $('.aq-edit').value = 'The new text'; $('[data-aq-approve]').click(); $('[data-aq-approve]')?.click(); });
  for (let i = 0; i < 50 && !received.length; i++) await wait(200);
  await wait(500);
  check('Approve while editing sends the text on screen, once', received.length === 1 && /The new text/.test(received[0].text) && !/The old text/.test(received[0].text), JSON.stringify(received.map(r => r.text.slice(-120))));
});
await part('Mail', async () => {
  const kept = await page(async (id) => {
    openEmail('write'); await new Promise(r => setTimeout(r, 1500));
    switchMailTab('write'); const f = $('#mailForm');
    f.to.value = 'carl@example.test'; f.subject.value = 'Half written'; f.body.value = 'Dear Carl, this took me ten minutes';
    await composeFrom({ accountId: id, folder: 'INBOX', uid: 1, subject: 'Contract', from: 'ann@example.test', fromName: 'Ann', to: ['me@example.test'], cc: [], replyTo: [], references: [], text: 'Hi', attachments: [], date: new Date().toISOString(), messageId: '<a1@example.test>' }, 'reply');
    await new Promise(r => setTimeout(r, 500));
    return { to: f.to.value, drafts: (await ollamaDesktop.email.drafts()).map(d => `${d.subject}: ${d.body || d.text || ''}`) };
  }, account);
  check('a reply keeps the email you were still writing, in Drafts', kept.to === 'ann@example.test' && kept.drafts.some(d => /Half written/.test(d)), JSON.stringify(kept));
});
await page(async () => { for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id); $('#mailForm').reset(); });
await new Promise(r => smtp.close(r)); await srv.close?.();

// ---------- settings ----------
await part('Settings', async () => {
  const s = await page(async () => {
    await openSettings(); await new Promise(r => setTimeout(r, 500));
    const box = $('#setSystem'), was = box.value; box.value = 'Typed and not saved'; let asked = 0;
    window.confirm = () => { asked++; return false; };
    showPage('home'); const stayed = !$('#settingsModal').classList.contains('hidden') && box.value === 'Typed and not saved';
    box.value = was; window.confirm = () => true; showPage('home');
    return { asked, stayed };
  });
  check('leaving Settings with changes that are not saved asks first, and No stays', s.asked === 1 && s.stayed, JSON.stringify(s));
});

// ---------- photos ----------
await part('Photos', async () => {
  fs.rmSync(scratch, { recursive: true, force: true }); fs.mkdirSync(scratch, { recursive: true });
  for (let i = 1; i <= 3; i++) fs.writeFileSync(path.join(scratch, `P_${i}.jpg`), Buffer.from(await page((i) => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const x = c.getContext('2d'); for (let a = 0; a < 900; a += 30) { x.fillStyle = `hsl(${a + i * 90},70%,50%)`; x.fillRect(a, 0, 30, 600); } return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }, i), 'base64'));
  const r = await page(async (dir) => {
    const nap = ms => new Promise(r => setTimeout(r, ms));
    const s = await ollamaDesktop.photos.addLibrary(dir); await refreshSources(); await ollamaDesktop.photos.scan(s.id);
    for (let i = 0; i < 40; i++) { await nap(400); if (!(await ollamaDesktop.photos.job(s.id))?.running) break; }
    openPhotos(s.id); await nap(800);
    openViewer(['P_1.jpg', 'P_2.jpg', 'P_3.jpg'], 0); await nap(1500);
    // Straight on to the second one, and X at once.
    const key = (k) => $('#photoViewer').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    key('ArrowRight'); key('x'); await nap(2000);
    const out = {}; for (const f of ['P_1.jpg', 'P_2.jpg']) out[f] = (await ollamaDesktop.photos.view(s.id, f))?.label || null;
    closeViewer(); closeModal($('#photosModal')); await ollamaDesktop.data.remove(s.id); await refreshSources();
    return out;
  }, scratch);
  check('X right after → marks the photo you went to, not the one before', !r['P_1.jpg'] && r['P_2.jpg'] === 'Red', JSON.stringify(r));
});

// ---------- how it looks ----------
await part('Looks', async () => {
  const plain = await page(async () => {
    const out = []; for (const p of ['folders', 'data', 'learning']) { showPage(p); await new Promise(r => setTimeout(r, 500)); for (const b of document.querySelectorAll('.page-head-actions button')) if (b.offsetParent && getComputedStyle(b).borderStyle === 'outset') out.push(b.textContent.trim()); }
    return out;
  });
  check('no button on a page is left in the browser’s own grey', plain.length === 0, plain.join(', '));
  const log = await page(async () => { await ollamaDesktop.queue.add({ kind: 'whatsapp', phone: '27820000000', name: 'Test', text: 'Waits' }); showPage('actions'); await renderActionsDesk(); const li = $('#actLog li'), c = getComputedStyle(li.querySelector('strong'), '::after').content; for (const x of await ollamaDesktop.queue.list()) await ollamaDesktop.queue.reject(x.id); return { text: li.textContent, c }; });
  check('a message that waits for you is not logged as declined', /Waiting for your approval/.test(log.text) && !/declined/.test(log.c), JSON.stringify(log));
  await cdp('Emulation.setDeviceMetricsOverride', { width: 720, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(700);
  const nav = await page(() => $('.app-nav').getBoundingClientRect().width);
  await cdp('Emulation.clearDeviceMetricsOverride');
  check('in a small window the menu is only as wide as its icons', nav <= 80, nav);
});

// ---------- dates ----------
await part('Dates', async () => {
  const d = await page(() => { const n = new Date(); const s = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; return { local: typeof localDay === 'function' && localDay() === s, due: tdDue(s) }; });
  const v = await page(async () => { if (await ollamaDesktop.voice?.status?.().then(s => s.ready).catch(() => false)) return 'ready'; await openVoiceMode().catch(() => {}); await new Promise(r => setTimeout(r, 600)); const s = $('#voiceStatus').textContent; document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await closeVoiceMode?.(); return s; });
  check('voice that is not downloaded yet says so, not "Something went wrong"', v !== 'Something went wrong', v);
  const plain = await page(() => cleanError(new Error("Error invoking remote method 'voice:download': TypeError: fetch failed")));
  check('being offline is told in plain words', !/TypeError|fetch failed/.test(plain), plain);
  check('today is today in your own time zone', d.local && /today/i.test(typeof d.due === 'string' ? d.due : JSON.stringify(d.due)), JSON.stringify(d));
});
check('no script errors on the way', errors.length === 0, errors.join(' | '));
await page(() => { showPage('home'); });
console.log(failures ? `${failures} FAILED` : 'All screen checks passed');
process.exit(failures ? 1 : 0);
