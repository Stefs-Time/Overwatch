// Full audit 5.0, engine: data files are written in one go and a damaged one is kept; the Actions queue never sends
// one message twice (closed while sending, list not saved, not confirmed) and sends only the words you approved.
// Usage: node tests/engine/full-audit-engine-files.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };
const fails = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message || String(e); } };
console.error = () => {};

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-files-'));
  const safe = require('../../electron/safe-file.cjs');
  const f = path.join(dataDir, 'x.json');
  check('no file: the fallback, nothing written', safe.readJson(f, []).length === 0 && !fs.existsSync(f));
  safe.writeJson(f, { a: 1 });
  check('written and read back, no temporary file left', safe.readJson(f, {}).a === 1 && !fs.existsSync(`${f}.tmp`));
  fs.writeFileSync(f, '\uFEFF{"a":2}'); check('a byte-order mark is no damage', safe.readJson(f, {}).a === 2);
  fs.writeFileSync(f, '{"a":'); const back = safe.readJson(f, { empty: true });
  const kept = fs.readdirSync(dataDir).filter(n => /^x\.unreadable-\d+\.json$/.test(n));
  check('a damaged file is put aside with its contents, not replaced', back.empty && kept.length === 1 && fs.readFileSync(path.join(dataDir, kept[0]), 'utf8') === '{"a":');

  // Modules that keep a small file: a damaged one stays findable after the next save.
  const folders = require('../../electron/folders.cjs'), site = require('../../electron/site-test.cjs'), extras = require('../../electron/mail-extras.cjs'), brief = require('../../electron/morning-brief.cjs');
  const aside = (name) => fs.readdirSync(dataDir).some(n => n.startsWith(`${name}.unreadable-`));
  fs.writeFileSync(path.join(dataDir, 'folders.json'), '[{"path":"C:\\\\Work"'); folders.init({ dataDir });
  check('folders: a damaged list is kept aside', aside('folders'));
  fs.writeFileSync(path.join(dataDir, 'mail-snippets.json'), 'broken'); extras.initSnippets(dataDir); extras.saveSnippet({ name: 'Hi', text: 'Hello' });
  check('snippets: kept aside, and the new one saved', aside('mail-snippets') && extras.snippets().length === 1);
  fs.writeFileSync(path.join(dataDir, 'site-tests.json'), '{'); site.init({ dataDir }); site.saved();
  check('site tests: kept aside', aside('site-tests'));
  brief.init(dataDir); brief.setSettings({ time: '07:30' }); check('morning brief settings are saved', brief.settings().time === '07:30');

  // errors.jsonl: one broken line does not hide the rest; the file does not grow for ever.
  const line = (i) => JSON.stringify({ at: new Date().toISOString(), module: 'app', message: `e${i}`, detail: '' });
  fs.writeFileSync(path.join(dataDir, 'errors.jsonl'), Array.from({ length: 900 }, (_, i) => i === 890 ? '{"at":"2026' : line(i)).join('\n') + '\n');
  const modules = require('../../electron/modules.cjs'); modules.init({ dataDir });
  check('errors: a broken line is skipped, the file is trimmed', modules.recentErrors()[0].message === 'e899' && fs.readFileSync(path.join(dataDir, 'errors.jsonl'), 'utf8').trim().split('\n').length < 201);

  // Actions
  const q = require('../../electron/action-queue.cjs');
  const file = path.join(dataDir, 'action-queue.json');
  let sent = 0, during = null, after = () => {};
  const init = () => q.init({ dataDir, privacy: { record() {} }, executors: { email: async () => { during = JSON.parse(fs.readFileSync(file, 'utf8')); sent++; after(); return { note: 'Sent' }; } } });
  init();
  const a = q.add('email', { to: 'ann@example.test', subject: 'A', text: 'Hello' });
  await q.approve(a.id);
  check('"being sent" is on disk before the message leaves, gone when it is done', !!during.find(x => x.id === a.id).trying && q.list({ all: true }).find(x => x.id === a.id).status === 'sent');
  const b = q.add('email', { to: 'ann@example.test', subject: 'B', text: 'Hello' });
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).map(x => x.id === b.id ? { ...x, trying: new Date().toISOString() } : x)));   // the app closed here
  init();
  check('closed while sending: it says it may have gone out', /may have gone out/.test(q.list().find(x => x.id === b.id).error));
  q.reject(b.id);
  const c = q.add('email', { to: 'ann@example.test', subject: 'C', text: 'Hello' });
  sent = 0; after = () => { fs.mkdirSync(`${file}.tmp`); };   // the list can not be saved after the send
  const done = await q.approve(c.id);
  const again = await fails(() => q.approve(c.id));
  check('sent but the list could not be saved: shown as sent, never sent again', done.status === 'sent' && sent === 1 && /already sent/.test(again) && !q.list().some(x => x.id === c.id), again);
  fs.rmdirSync(`${file}.tmp`);

  // WhatsApp Web: only the approved words, one chat with that name, and an unconfirmed send is not "try again".
  const item = { to: ['+27821234567'], name: 'Piet', text: 'Yes *sure* 👍 at 9' };
  const page = (typed, confirmed = true) => { const clicks = []; return { clicks, open: async () => {}, wait: async () => {}, run: async (code) => {
    if (code === q.WA_STATE) return 'ready';
    if (/\.click\(\)/.test(code)) { clicks.push(1); return true; }
    if (/box\.innerText : null/.test(code)) return typed;
    return confirmed; } }; };
  let p = page('Yes sure  at 9'); check('emoji and formatting do not get in the way', /Sent on WhatsApp/.test((await q.whatsappSend(item, p)).note) && p.clicks.length === 1);
  p = page('old draft Yes sure at 9'); let err = await fails(() => q.whatsappSend(item, p));
  check('other words in the message box: Send is not pressed', /does not hold exactly/.test(err) && !p.clicks.length, err);
  p = page('Yes sure at 9', false); err = await fails(() => q.whatsappSend(item, p));
  check('not confirmed: says it may have gone out', /may have gone out/.test(err) && p.clicks.length === 1, err);
  err = await fails(() => q.whatsappSendToChat({ chat: 'Piet', to: ['Piet'], text: 'x' }, { open: async () => {}, wait: async () => {}, insert: async () => {}, run: async (code) => code === q.WA_LIST ? 'ready' : 'two' }));
  check('two chats with the same name: nothing is sent', /more than one chat/.test(err), err);

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
