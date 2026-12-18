// Run with: node tests/engine/ask-sources.cjs   (see tests/README.md)
// What each desk puts in the Ask index (4.0): code files (skipping node_modules, hidden and binary files, with a
// cap), PC lines and apps, business sources and tables, chat summaries, mail headers from the allowed folders only.
// Test data only, in a temp folder; the mail reader gets a stand-in, never a real mailbox.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const src = require(path.join(__dirname, '..', '..', 'electron', 'ask-sources.cjs'));

(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-sources-testdata-'));
  const put = (rel, data) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  put('app/src/billing.js', 'function totalDue(lines) { return lines.reduce((a, b) => a + b, 0); }\n');
  put('app/README.md', '# Billing\nWorks out what each customer owes.\n');
  put('app/node_modules/lib/index.js', 'module.exports = 1;\n');
  put('app/.git/config', '[core]\n');
  put('app/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  put('app/data.bin.txt', Buffer.from('abc\u0000def'));
  for (let i = 0; i < 12; i++) put(`many/f${i}.js`, `// file ${i}\n`);

  const code = await src.codeRows([{ id: 'r1', name: 'app', path: path.join(dir, 'app') }]);
  const rels = code.map(r => r.link.rel).sort();
  check('code: source and text files are indexed with their first lines', rels.includes('src/billing.js') && rels.includes('README.md') && /totalDue/.test(code.find(r => r.link.rel === 'src/billing.js').text), rels.join(','));
  check('code: node_modules, .git and images are skipped', !rels.some(r => /node_modules|\.git|logo\.png/.test(r)));
  check('code: a file with binary content keeps its path but not its content', code.find(r => r.link.rel === 'data.bin.txt')?.text.includes('\u0000') === false);
  check('code: each row links to the file', code.every(r => r.link.type === 'file' && fs.existsSync(r.link.path)));
  const capped = await src.codeRows([{ id: 'r2', name: 'many', path: path.join(dir, 'many') }], { perRoot: 5 });
  check('code: a cap per folder', capped.length === 5, capped.length);
  check('code: a folder that is gone gives nothing, not an error', (await src.codeRows([{ id: 'x', name: 'gone', path: path.join(dir, 'nope') }])).length === 0);

  const pc = src.pcRows('Processor: Intel Core i7, 8 cores\nMemory (RAM): 10 GB used of 32 GB\nWarning: Drive C: is 95% full', [{ name: 'Visual Studio Code' }]);
  check('pc: one row per reading line, plus installed apps', pc.length === 4 && pc.some(r => /95% full/.test(r.text)) && pc.some(r => r.title === 'Visual Studio Code'));
  check('pc: rows open the PC desk', pc.every(r => r.link.type === 'page' && r.link.page === 'system'));

  const biz = await src.businessRows([
    { id: 's1', type: 'sqlite', name: 'Shop', typeLabel: 'SQLite database', key: 'shop', created: Date.UTC(2026, 0, 2) },
    { id: 's2', type: 'api', name: 'Helpdesk', typeLabel: 'REST API', endpoints: [{ name: 'Open tickets' }] },
    { id: 's3', type: 'photos', name: 'Holiday' }, { id: 's4', type: 'note', name: 'Note' }
  ], async (id) => ({ tables: id === 's1' ? [{ name: 'invoices', rows: 120, columns: [{ name: 'customer' }, { name: 'total' }] }] : [] }));
  check('business: sources and their tables, not photos or notes', biz.length === 3 && biz.some(r => r.title === 'Shop · invoices' && /customer, total/.test(r.text) && /120 rows/.test(r.text)) && biz.some(r => /Open tickets/.test(r.text)) && !biz.some(r => /Holiday|Note/.test(r.title)), JSON.stringify(biz.map(r => r.title)));
  const slow = await src.businessRows([{ id: 's1', type: 'sqlite', name: 'Slow' }], () => new Promise(() => {}));
  check('business: a schema that never answers does not hold up the index (source still listed)', slow.length === 1);

  const chats = src.chatRows([{ key: 'chat:abc', title: 'Geyser plumber', l0: 'Booked a plumber for the geyser.', l1: 'Quote R2,400, Tuesday.', at: '2026-11-03T10:00:00Z' }, { key: 'chat:def', title: 'Budget', l0: '', l1: '', at: String(Date.UTC(2026, 4, 1)) }]);
  check('chats: title, summary, date and a link to open it', chats[0].key === 'chat:abc' && /R2,400/.test(chats[0].text) && chats[0].date === '2026-11-03' && chats[0].link.id === 'abc' && chats[1].date === '2026-05-01');

  const asked = [];
  const email = {
    list: () => ({ accounts: [{ id: 'a1', address: 'me@example.test', rules: { readFolders: ['INBOX', 'Work'] } }, { id: 'a2', address: 'other@example.test', rules: { readFolders: [] } }] }),
    inbox: async (o) => { asked.push(`${o.account}:${o.folder}:${o.by}`); if (o.account === 'a2') throw new Error('login failed'); return { messages: [{ uid: 9, subject: 'Quote for the roof', from: 'builder@example.test', fromName: 'Ben Builder', date: '2026-12-01T08:00:00Z', unread: true }] }; }
  };
  const mail = await src.mailRows(email);
  check('mail: only the folders the account allows, asked as the assistant', asked.join(',') === 'a1:INBOX:assistant,a1:Work:assistant,a2:INBOX:assistant', asked.join(','));
  check('mail: headers only, with a link to the message', mail.length === 2 && mail[0].title === 'Quote for the roof' && /Ben Builder/.test(mail[0].text) && /Unread/.test(mail[0].text) && mail[0].link.uid === 9 && mail[0].date === '2026-12-01');
  const tri = await src.mailRows(email, { triage: [{ account: 'a1', address: 'me@example.test', reply: [{ folder: 'INBOX', uid: 9, why: 'asks you something' }], fyi: [], due: [{ messageId: '<s1@me>', to: ['quotes@builder.test'], subject: 'Roof quote', days: 5, date: '2026-12-01T08:00:00Z' }], waiting: [] }] });
  check('mail: Triage marks what needs your reply and adds sent mail waiting on others', /Needs your reply \(asks you something\)\. Not replied yet/.test(tri.find(r => r.link.uid === 9)?.text || '') && tri.some(r => r.title === 'Roof quote' && /No answer yet after 5 days/.test(r.text) && /Follow-up due/.test(r.text)), JSON.stringify(tri.map(r => r.text)));
  check('mail: an account that fails is skipped, not fatal', mail.every(r => r.link.account === 'a1'));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
