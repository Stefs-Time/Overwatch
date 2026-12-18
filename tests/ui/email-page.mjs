// The Email page (3.1) in the real window, against mock Ollama and local IMAP and SMTP test servers (never a real
// mailbox): folders with counts, reading without marking read, mark read and flag, archive, move, delete to Trash and
// Empty Trash, reply (In-Reply-To reaches the server), reply all, forward, drafts, tidy-up groups applied, a saved
// rule run, all inboxes with one account down, and the assistant drafting a reply and sorting mail with approval.
// Usage: node tests/ui/email-page.mjs <devtools port>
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
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
const nodeUntil = async (fn, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (fn()) return true; await wait(200); } return false; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies) => { await mock('/mock/script', { replies }); await page((t) => { sendMessage(t); }, text); await until(() => state.busy, 5000); };
const settle = async () => { await until(() => !state.busy, 30000); await wait(400); };

// The test servers.
const day = 86400000, now = Date.now();
const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: {
  INBOX: [
    message({ from: 'Ann Smith <ann@example.test>', to: 'me@example.test', cc: 'carl@example.test', subject: 'Lunch on Friday?', text: 'Are you free for lunch on Friday?', date: new Date(now - 3600000), messageId: '<lunch-1@example.test>' }),
    message({ from: 'Bob <bob@other.test>', subject: 'Quote for the roof', text: 'The quote is R12 000.', date: new Date(now - 2 * 3600000) }),
    message({ from: 'Dee <dee@example.test>', subject: 'Minutes', text: 'Minutes attached.', date: new Date(now - 3 * 3600000) }),
    ...[1, 2, 3].map(i => message({ from: 'Shop News <news@shop.example.test>', subject: `Weekly deals ${i}`, text: 'Deals.', headers: { 'List-Unsubscribe': '<mailto:unsub@shop.example.test>' }, date: new Date(now - (i + 3) * day), flags: ['\\Seen'] })),
    ...[1, 2].map(i => message({ from: 'noreply@bank.example.test', subject: `Statement ready ${i}`, text: 'Ready.', date: new Date(now - (i + 10) * day), flags: ['\\Seen'] }))
  ], Sent: [], Trash: [], Archive: [], Drafts: [], Receipts: [] } });
const second = await start({ user: 'work@example.test', pass: 'imap-pass', mailboxes: { INBOX: [message({ from: 'Boss <boss@work.example.test>', subject: 'Monday meeting', date: new Date(now - 10 * 60000) })], Trash: [] } });
const received = [];
const smtp = new SMTPServer({ allowInsecureAuth: true, disabledCommands: ['STARTTLS'], logger: false, onAuth: (a, _s, cb) => a.password === 'smtp-pass' ? cb(null, { user: a.username }) : cb(new Error('Invalid login')),
  onData(stream, session, cb) { let raw = ''; stream.on('data', d => raw += d); stream.on('end', () => { received.push({ to: session.envelope.rcptTo.map(r => r.address), raw }); cb(); }); } });
await new Promise(r => smtp.listen(0, '127.0.0.1', r));
const box = (name) => srv.state[name]?.messages || [];
const subjects = (name) => box(name).map(m => /Subject: (.*)/.exec(m.raw.toString())[1]);
const uidOf = (subject) => box('INBOX').find(m => m.raw.toString().includes(`Subject: ${subject}`))?.uid;

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 20 });
const accounts = await page(async (ports) => {
  window.confirm = () => true;
  await ollamaDesktop.actions.allOff();
  for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id);
  for (const d of await ollamaDesktop.email.drafts()) await ollamaDesktop.email.removeDraft(d.id);
  const me = await ollamaDesktop.email.save({ address: 'me@example.test', name: 'Me', preset: 'custom', smtp: { host: '127.0.0.1', port: ports.smtp, secure: false, password: 'smtp-pass' }, imap: { host: '127.0.0.1', port: ports.imap, secure: false, password: 'imap-pass' }, rules: { copyMe: false } });
  const work = await ollamaDesktop.email.save({ address: 'work@example.test', preset: 'custom', imap: { host: '127.0.0.1', port: ports.second, secure: false, password: 'imap-pass' } });
  mail.view = null; mail.folders = {}; mail.list = []; mail.tidy = null;
  return { me: me.id, work: work.id };
}, { smtp: smtp.server.address().port, imap: srv.port, second: second.port });

// 1. The page: all inboxes, folders with counts.
await page(() => { showPage('email'); return true; });
const allView = await until(() => mail.view?.kind === 'all' && mail.list.length >= 9 && mail.list, 15000);
check('with two accounts, the page opens on All inboxes, newest first, from both', !!allView && allView[0].subject === 'Monday meeting' && allView.some(m => m.account === 'me@example.test'), allView?.map(m => m.subject).slice(0, 3).join(' | '));
const folders = await until(() => Array.isArray(mail.folders[Object.keys(mail.folders)[0]]) && Object.values(mail.folders).every(Array.isArray) && $('#mailFolders').innerText, 15000);
check('the folder list shows both accounts, their folders and unread counts', /All inboxes/.test(folders) && /Inbox\s*3/.test(folders) && /Receipts/.test(folders) && /Trash/.test(folders), folders?.replace(/\s+/g, ' '));
await page((id) => { selectView({ kind: 'folder', accountId: id, folder: 'INBOX' }); return true; }, accounts.me);
await until(() => mail.list.length === 8, 10000);

// 2. Reading and flags.
await page(() => { const m = mail.list.find(x => x.subject === 'Lunch on Friday?'); openMessage(keyOf(m)); return true; });
const view = await until(() => /free for lunch/.test($('#mailView').textContent) && $('#mailView').textContent, 10000);
check('opening a message shows it, with Reply, Reply all, Forward, Archive, Move and Delete', !!view && ['Reply', 'Reply all', 'Forward', 'Archive', 'Move to', 'Delete'].every(w => view.includes(w)));
check('opening does not mark it read on the server', !box('INBOX').find(m => m.uid === uidOf('Lunch on Friday?')).flags.has('\\Seen'));
await page(() => { document.querySelector('#mailView [data-m="read"]').click(); return true; });
await nodeUntil(() => box('INBOX').find(m => m.uid === uidOf('Lunch on Friday?')).flags.has('\\Seen'));
check('Mark read: marked on the server, and the button now says Mark unread', box('INBOX').find(m => m.uid === uidOf('Lunch on Friday?')).flags.has('\\Seen') && !!(await until(() => $('#mailView [data-m="unread"]'), 5000)));
await page(() => { document.querySelector('#mailView [data-m="flag"]').click(); return true; });
check('Flag: flagged on the server', await nodeUntil(() => box('INBOX').find(m => m.uid === uidOf('Lunch on Friday?')).flags.has('\\Flagged')));

// 3. Reply, reply all, forward.
await page(() => { document.querySelector('#mailView [data-m="reply"]').click(); return true; });
const reply = await page(() => { const f = $('#mailForm'); return { tab: mail.tab, to: f.to.value, subject: f.subject.value, quote: /> Are you free/.test(f.body.value), inReplyTo: f.inReplyTo.value, note: $('#mailReplying').textContent }; });
check('Reply: to the sender, "Re:", the message quoted, and marked as a reply', reply.tab === 'write' && reply.to === 'ann@example.test' && reply.subject === 'Re: Lunch on Friday?' && reply.quote && reply.inReplyTo === '<lunch-1@example.test>' && /Replying to Ann/.test(reply.note), JSON.stringify(reply));
await page(() => { const f = $('#mailForm'); f.body.value = 'Yes, Friday works.' + f.body.value; f.requestSubmit(); return true; });
await nodeUntil(() => received.length === 1);
check('the reply is sent with In-Reply-To and References, so it stays in the conversation', received.length === 1 && /In-Reply-To: <lunch-1@example\.test>/i.test(received[0].raw) && /References: <lunch-1@example\.test>/i.test(received[0].raw) && /Yes, Friday works/.test(received[0].raw));
await page(() => { switchMailTab('inbox'); const m = mail.list.find(x => x.subject === 'Lunch on Friday?'); return openMessage(keyOf(m)).then(() => { document.querySelector('#mailView [data-m="replyAll"]').click(); return true; }); });
const all = await page(() => ({ to: $('#mailForm').to.value, cc: $('#mailForm').cc.value }));
check('Reply all: the others in copy, never yourself', all.to === 'ann@example.test' && /carl@example\.test/.test(all.cc) && !/me@example\.test/.test(all.cc), JSON.stringify(all));
await page(() => { switchMailTab('inbox'); const m = mail.list.find(x => x.subject === 'Lunch on Friday?'); return openMessage(keyOf(m)).then(() => { document.querySelector('#mailView [data-m="forward"]').click(); return true; }); });
const fwd = await page(() => ({ to: $('#mailForm').to.value, subject: $('#mailForm').subject.value, body: $('#mailForm').body.value, inReplyTo: $('#mailForm').inReplyTo.value }));
check('Forward: "Fwd:", empty To, the original included', fwd.subject === 'Fwd: Lunch on Friday?' && !fwd.to && /Forwarded message/.test(fwd.body) && /free for lunch/.test(fwd.body) && !fwd.inReplyTo);

// 4. Drafts.
await page(() => { const f = $('#mailForm'); f.to.value = 'dee@example.test'; f.body.value = 'Forwarding this.\n' + f.body.value; $('#mailSaveDraft').click(); return true; });
await until(() => mail.drafts.length === 1, 5000);
await page(() => { $('#mailClear').click(); switchMailTab('drafts'); return true; });
check('Save draft: it is listed under Drafts, with a count on the tab', /Fwd: Lunch on Friday\?/.test(await page(() => $('#mailDrafts').textContent)) && (await page(() => $('#mailDraftCount').textContent)) === '1');
await page(() => { document.querySelector('[data-draft-open]').click(); return true; });
check('opening a draft fills in Write again', (await page(() => ({ to: $('#mailForm').to.value, s: $('#mailForm').subject.value, t: mail.tab }))).s === 'Fwd: Lunch on Friday?');
await page(() => { $('#mailClear').click(); switchMailTab('drafts'); document.querySelector('[data-draft-del]').click(); return true; });
check('a draft can be deleted', !!(await until(() => mail.drafts.length === 0, 5000)));

// 5. Archive and move, several at once.
await page(() => { switchMailTab('inbox'); return true; });
await page(() => { for (const s of ['Quote for the roof', 'Minutes']) { const m = mail.list.find(x => x.subject === s); document.querySelector(`[data-pick="${CSS.escape(keyOf(m))}"]`).click(); } return true; });
check('ticking messages shows the bulk bar with the count', /2 selected/.test(await page(() => !$('#mailBulk').classList.contains('hidden') && $('#mailBulkCount').textContent)));
await page(() => { document.querySelector('[data-bulk="archive"]').click(); return true; });
await nodeUntil(() => box('Archive').length === 2);
check('Archive (bulk): both move to Archive on the server and leave the list', box('Archive').length === 2 && !(await page(() => mail.list.some(m => m.subject === 'Minutes'))));
await page(() => { const m = mail.list.find(x => x.subject === 'Statement ready 1'); return openMessage(keyOf(m)).then(() => { const s = document.querySelector('#mailView [data-m-move]'); s.value = 'Receipts'; s.dispatchEvent(new Event('change')); return true; }); });
check('Move to a folder from the message', await nodeUntil(() => box('Receipts').length === 1));

// 6. Delete to Trash, then Empty Trash.
await page(() => { const m = mail.list.find(x => x.subject === 'Statement ready 2'); return openMessage(keyOf(m)).then(() => { document.querySelector('#mailView [data-m="trash"]').click(); return true; }); });
await nodeUntil(() => box('Trash').length === 1);
check('Delete moves to Trash (not gone for good)', box('Trash').length === 1 && subjects('Trash')[0] === 'Statement ready 2');
await page((id) => { selectView({ kind: 'folder', accountId: id, folder: 'Trash', special: 'trash' }); return true; }, accounts.me);
check('in Trash: Empty Trash is offered', !!(await until(() => !$('#mailEmptyTrash').classList.contains('hidden') && mail.list.length === 1, 8000)));
await page(() => { $('#mailEmptyTrash').click(); return true; });
check('Empty Trash (after you confirm) deletes for good, only Trash', await nodeUntil(() => box('Trash').length === 0) && box('INBOX').length === 4);

// 7. Tidy up.
await page(() => { switchMailTab('tidy'); $('#mailAccount').value = mail.accounts.find(a => a.address === 'me@example.test').id; mailAccountChanged(); return true; });
await until(() => $('#tidyFolder').options.length > 1, 8000);
await page(() => { mail.tidy = null; $('#tidyFolder').value = 'INBOX'; $('#tidyScan').click(); return true; });
const groups = await until(() => mail.tidy?.groups?.length && mail.tidy.groups.map(g => `${g.kind}:${g.count}`).join(' '), 10000);
check('Tidy up suggests the newsletter group (3 messages), changing nothing', /newsletter:3/.test(groups || '') && box('INBOX').length === 4, groups);
await until(() => { const i = mail.tidy.groups.findIndex(g => g.kind === 'newsletter'); const c = document.querySelector(`[data-tidy-pick="${i}"]`); if (!c) return false; if (!c.checked) c.click(); return true; }, 8000);
check('ticking a group shows what Apply will do', !!(await until(() => /1 group, 3 messages/.test($('#tidySummary').textContent), 5000)), await page(() => $('#tidySummary').textContent));
await page(async () => { await tidyScan(); return true; });
check('the tick and the chosen action survive the list being drawn again', !!(await until(() => /1 group, 3 messages/.test($('#tidySummary').textContent), 5000)), await page(() => $('#tidySummary').textContent));
const applied = await page(async () => { const before = tidyChoices().map(x => x.g.label + ':' + x.action); await tidyApply(); return { before, status: $('#mailStatus').textContent }; });
check('Apply archives the newsletter group on the server', await nodeUntil(() => box('Archive').length === 5) && !subjects('INBOX').some(s => /Weekly deals/.test(s)), JSON.stringify({ applied, archive: subjects('Archive'), inbox: subjects('INBOX') }));

// 8. A saved rule.
await page(() => { const f = $('#ruleForm'); f.from.value = 'ann@example.test'; f.action.value = 'move'; f.to.value = 'Receipts'; f.requestSubmit(); return true; });
await until(() => document.querySelector('[data-rule-run]'), 8000);
check('a saved rule is listed', /From ann@example\.test/.test(await page(() => $('#mailRules').textContent)));
await page(() => { document.querySelector('[data-rule-run]').click(); return true; });
check('Run: the rule moves the matching mail (after you confirm)', await nodeUntil(() => box('Receipts').length === 2) && !subjects('INBOX').includes('Lunch on Friday?'));

// 9. All inboxes with one account down.
srv.add('INBOX', message({ from: 'Eve <eve@example.test>', subject: 'Still here', date: new Date() }));
await second.close();
await page(() => { switchMailTab('inbox'); selectView({ kind: 'all' }); return true; });
const warn = await until(() => $('#mailStatus').dataset.kind === 'warn' && $('#mailStatus').textContent, 15000);
check('an account that cannot be reached is named; the others still show', /work@example\.test/.test(warn || '') && (await page(() => mail.list.some(m => m.account === 'me@example.test'))), warn);

// 10. The assistant: a draft reply (nothing sent), and sorting with your approval.
await page(async () => { await ollamaDesktop.actions.set({ readEmail: true }); newChat(); selectModel('auto'); return true; });
await ask('Draft a reply to the email from Bob about the roof', [toolCall('email_draft', { account: 'me@example.test', to: 'bob@other.test', subject: 'Re: Quote for the roof', body: 'Thanks Bob, the quote looks fine.' }), { json: { subject: 'Re: Quote for the roof', body: 'Hi Bob,\n\nThanks, the quote looks fine.' } }, { content: 'I saved a draft.' }]);   // the email writer always writes it (one pass: no brand voice yet)
await settle();
const tools = ((await last()).tools || []).map(t => t.function.name);
check('the assistant gets the draft and tidy tools; sorting stays off until you switch it on', tools.includes('email_draft') && tools.includes('email_tidy_suggest') && !tools.includes('email_manage'), tools.join());
check('its draft waits in Email → Drafts, marked as the assistant\'s; nothing was sent', !!(await until(() => mail.drafts.some(d => d.by === 'assistant' && /roof/.test(d.subject)), 5000)) && received.length === 1);
await page(async () => { await ollamaDesktop.actions.set({ readEmail: true, manageEmail: true }); return true; });
const minutes = box('Archive').find(m => /Subject: Minutes/.test(m.raw.toString()));
await ask('Move the newsletters back... actually just flag the mail from Dee in my archive', [toolCall('email_manage', { account: 'me@example.test', folder: 'Archive', uids: [minutes.uid], action: 'flag' }), { content: 'Flagged.' }]);
const approval = await until(() => !$('#screenActionModal').classList.contains('hidden') && { title: $('#screenActionTitle').textContent, preview: $('#screenActionPreview').textContent }, 15000);
check('sorting by the assistant asks you first, showing exactly which messages', approval?.title === 'Flag: 1 message' && /Dee: Minutes/.test(approval.preview), JSON.stringify(approval));
await page(() => $('#approveScreenAction').click()); await settle();
check('approved: flagged on the server', box('Archive').find(m => m.uid === minutes.uid).flags.has('\\Flagged'));
const bob = box('Archive').find(m => /Subject: Quote/.test(m.raw.toString()));
await ask('Move Bob\'s quote to Trash', [toolCall('email_manage', { account: 'me@example.test', folder: 'Archive', uids: [bob.uid], action: 'trash' }), { content: 'Not moved.' }]);
await until(() => !$('#screenActionModal').classList.contains('hidden'), 15000);
await page(() => $('#cancelScreenAction').click()); await settle();
check('declined: nothing changes', box('Archive').some(m => m.uid === bob.uid) && box('Trash').length === 0);

// 11. The email writer (3.1.1): your brand voice, Support Responder writing, Brand Guardian checking.
await page(async (id) => { const a = (await ollamaDesktop.email.list()).accounts.find(x => x.id === id); await ollamaDesktop.email.save({ id, address: a.address, voice: { text: 'Warm and short. Say "we". Close with "Cheers, Jordan".', writer: 'support-support-responder', check: true, on: true } }); await mailLoad(); return true; }, accounts.me);
srv.add('INBOX', message({ from: 'Eve <eve@example.test>', subject: 'Pricing question', text: 'What does the monthly plan cost?', messageId: '<price-1@example.test>' }));
await page((id) => { switchMailTab('inbox'); selectView({ kind: 'folder', accountId: id, folder: 'INBOX' }); return true; }, accounts.me);
await until(() => mail.list.some(m => m.subject === 'Pricing question'), 10000);
await mock('/mock/script', { replies: [{ json: { subject: 'Re: Pricing question', body: 'Hi Eve,\n\nThe monthly plan is R199.\n\nKind regards' } }, { json: { body: 'Hi Eve,\n\nWe charge R199 a month for the plan.\n\nCheers, Jordan', changes: ['closing to "Cheers, Jordan"'] } }] });
await page(() => { const m = mail.list.find(x => x.subject === 'Pricing question'); return openMessage(keyOf(m)).then(() => { document.querySelector('#mailView [data-m="write"]').click(); return true; }); });
await until(() => !$('#textModal').classList.contains('hidden'), 5000);
await page(() => { $('#textModalInput').value = 'It is R199 a month'; $('#textForm').requestSubmit(); return true; });
const drafted = await until(() => mail.tab === 'write' && /R199/.test($('#mailForm').body.value) && { to: $('#mailForm').to.value, body: $('#mailForm').body.value, note: $('#mailWriterNote').textContent, inReplyTo: $('#mailForm').inReplyTo.value }, 15000);
check('Draft reply: the writer\'s checked version lands in Write, as a reply to the sender, with the original quoted', !!drafted && drafted.to === 'eve@example.test' && drafted.body.startsWith('Hi Eve,\n\nWe charge R199') && /> What does the monthly plan cost/.test(drafted.body) && drafted.inReplyTo === '<price-1@example.test>', JSON.stringify(drafted).slice(0, 200));
check('…and says who wrote it, on which model, and what Brand Guardian changed', /Support Responder/.test(drafted?.note || '') && /Brand Guardian/.test(drafted?.note || '') && /Cheers, Jordan/.test(drafted?.note || ''), drafted?.note);
check('nothing was sent by drafting', received.length === 1);
await mock('/mock/script', { replies: [{ json: { subject: 'Re: Pricing question', body: 'Hi Eve,\n\nOur plan is R199 monthly, and we include support.\n\nKind regards' } }, { json: { body: 'Hi Eve,\n\nWe include support in the R199 monthly plan.\n\nCheers, Jordan', changes: [] } }] });
await page(() => { const f = $('#mailForm'); const cut = f.body.value.indexOf('\n\n— On '); f.body.value = 'plan R199, support included' + f.body.value.slice(cut); $('#mailVoiceWrite').click(); return true; });
const rewritten = await until(() => /We include support/.test($('#mailForm').body.value) && $('#mailForm').body.value, 15000);
check('Write it in my brand voice: your points rewritten, the quote kept', !!rewritten && rewritten.startsWith('Hi Eve,\n\nWe include support') && /> What does the monthly plan cost/.test(rewritten));
await page(() => { $('#mailClear').click(); return true; });
// The assistant's draft from a chat goes through the same writer.
await mock('/mock/script', { replies: [toolCall('email_draft', { account: 'me@example.test', to: 'eve@example.test', subject: 'Re: Pricing question', body: 'tell her it is R199 a month', inReplyTo: '<price-1@example.test>' }), { json: { subject: 'Re: Pricing question', body: 'Hi Eve, it is R199.' } }, { json: { body: 'Hi Eve,\n\nWe charge R199 a month.\n\nCheers, Jordan', changes: ['tone'] } }, { content: 'Saved a draft.' }] });
await page(() => { newChat(); selectModel('auto'); sendMessage('Draft a reply to Eve about the price'); return true; });
await until(() => state.busy, 5000); await settle();
const toolOut = ((await last()).messages || []).filter(m => m.role === 'tool').pop()?.content || '';
const asstDraft = await page(async () => (await ollamaDesktop.email.drafts()).find(d => d.by === 'assistant' && /Pricing/.test(d.subject)));
check('the assistant\'s draft is written by the email writer in your voice, not the chat model\'s raw text', asstDraft?.body === 'Hi Eve,\n\nWe charge R199 a month.\n\nCheers, Jordan' && /Written by Support Responder/.test(toolOut) && /Brand Guardian/.test(toolOut), (asstDraft?.body || '') + ' | ' + toolOut.slice(0, 120));
check('the voice settings are kept on the account', (await page(async (id) => (await ollamaDesktop.email.list()).accounts.find(a => a.id === id).voice.text, accounts.me)).includes('Cheers, Jordan'));

check('the test IMAP server understood every command', !srv.unknown.length, srv.unknown.join(' | '));
await page(async () => { await ollamaDesktop.actions.allOff(); for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id); for (const d of await ollamaDesktop.email.drafts()) await ollamaDesktop.email.removeDraft(d.id); mail.view = null; mail.folders = {}; newChat(); return true; });
await srv.close(); smtp.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
