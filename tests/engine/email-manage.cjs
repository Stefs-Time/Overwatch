// Email as a full function (3.1), against a local IMAP test server and a local SMTP test server: folders with counts,
// sorting and filtering, your whole mailbox on the Email page while the assistant stays within its rules, read and
// flag, move, archive (the folder made if missing), Trash and Empty Trash, all inboxes together (one account down),
// tidy-up groups, saved rules, drafts, and replies that keep the conversation together (In-Reply-To, References).
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { start, message } = require('../imap-test-server.cjs');
const { SMTPServer } = require('smtp-server');
const email = require('../../electron/email.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const throws = async (fn) => { try { await fn(); return ''; } catch (e) { return String(e.message || e); } };

(async () => {
  const day = 86400000, now = Date.now();
  const inbox = [
    message({ from: 'Ann Smith <ann@example.test>', subject: 'Lunch on Friday?', text: 'Are you free for lunch?', date: new Date(now - 1 * 3600000), messageId: '<lunch-1@example.test>' }),
    message({ from: 'Bob <bob@other.test>', subject: 'Quote for the roof', text: 'The quote is R12 000.', date: new Date(now - 5 * 3600000), flags: ['\\Seen', '\\Flagged'] }),
    message({ from: 'Big Files <files@example.test>', subject: 'Scans attached', text: 'Here are the scans.', date: new Date(now - 2 * day), sizePad: 6 * 1048576, flags: ['\\Seen'] }),
    ...[1, 2, 3].map(i => message({ from: 'Shop News <news@shop.example.test>', subject: `Weekly deals ${i}`, text: 'Deals.', headers: { 'List-Unsubscribe': '<mailto:unsub@shop.example.test>' }, date: new Date(now - (i + 3) * day), flags: ['\\Seen'] })),
    ...[1, 2].map(i => message({ from: 'noreply@bank.example.test', subject: `Statement ready ${i}`, text: 'Your statement is ready.', date: new Date(now - (i + 10) * day), flags: ['\\Seen'] })),
    ...Array.from({ length: 8 }, (_, i) => message({ from: 'Team Chat <alerts-team@work.example.test>', subject: `Thread update ${i + 1}`, text: 'Update.', date: new Date(now - (i + 20) * day), flags: ['\\Seen'] })),
    message({ from: 'Old Friend <friend@example.test>', subject: 'Photos from 2025', text: 'Old photos.', date: new Date(now - 200 * day), flags: ['\\Seen'] })
  ];
  const srv = await start({ user: 'me@example.test', pass: 'imap-pass', mailboxes: { INBOX: inbox, Sent: [], Trash: [], Drafts: [], Receipts: [] } });
  const second = await start({ user: 'work@example.test', pass: 'imap-pass', mailboxes: { INBOX: [message({ from: 'Boss <boss@work.example.test>', subject: 'Monday meeting', date: new Date(now - 30 * 60000) })], Trash: [] } });
  const received = [];
  const smtp = new SMTPServer({ authOptional: true, allowInsecureAuth: true, onAuth: (a, _s, cb) => a.password === 'smtp-pass' ? cb(null, { user: a.username }) : cb(new Error('Invalid login')), disabledCommands: ['STARTTLS'], logger: false, onData(stream, _s, cb) { let d = ''; stream.on('data', c => d += c); stream.on('end', () => { received.push(d); cb(); }); } });
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-mail-'));
  let saved = [];
  const logged = [];
  email.init({ dataDir, saved: [], save: async (a) => { saved = JSON.parse(JSON.stringify(a)); }, encrypt: (s) => `enc:${s}`, decrypt: (s) => String(s).replace(/^enc:/, ''), privacy: { check: async (url, purpose) => { logged.push(`${purpose} ${url}`); } }, sensitive: () => '' });
  const me = await email.save({ address: 'me@example.test', preset: 'custom', smtp: { host: '127.0.0.1', port: smtp.server.address().port, secure: false, password: 'smtp-pass' }, imap: { host: '127.0.0.1', port: srv.port, secure: false, password: 'imap-pass' }, rules: { readFolders: 'INBOX', onlyFrom: '@example.test' } });
  const work = await email.save({ address: 'work@example.test', preset: 'custom', imap: { host: '127.0.0.1', port: second.port, secure: false, password: 'imap-pass' } });

  // Folders.
  const f = await email.folders({ account: me.id });
  check('folders: the special ones first (Inbox, Drafts, Sent, Trash), then the rest', f.folders.map(x => x.path).join() === 'INBOX,Drafts,Sent,Trash,Receipts', f.folders.map(x => x.path).join());
  check('folders: message and unread counts', f.folders[0].messages === inbox.length && f.folders[0].unread === 1, `${f.folders[0].messages}/${f.folders[0].unread}`);
  check('every connection goes through the Privacy Guard (purpose email)', logged.every(l => /^email imap:\/\/127\.0\.0\.1/.test(l)) && logged.length > 0);

  // The Email page sees everything; the assistant stays within its rules.
  const mine = await email.inbox({ account: me.id, limit: 100, by: 'user' });
  const asst = await email.inbox({ account: me.id, limit: 50 });
  check('Email page (you): every sender, including ones outside the assistant\'s rules', mine.messages.some(m => m.from === 'bob@other.test') && mine.messages.length === inbox.length, mine.messages.length);
  check('assistant: only the senders its rules allow (@example.test)', !asst.messages.some(m => m.from === 'bob@other.test') && asst.messages.length > 0);
  check('assistant: folders outside its rules are refused', /not allowed/.test(await throws(() => email.inbox({ account: me.id, folder: 'Receipts' }))));
  check('Email page (you): any folder', (await email.inbox({ account: me.id, folder: 'Receipts', by: 'user' })).total === 0);
  check('newest first, with flagged, unread and size', mine.messages[0].subject === 'Lunch on Friday?' && mine.messages[0].unread && mine.messages.find(m => m.from === 'bob@other.test').flagged && mine.messages.find(m => /Scans/.test(m.subject)).size > 6e6);
  const bySize = await email.inbox({ account: me.id, sort: 'size', limit: 3, by: 'user' });
  const byFrom = await email.inbox({ account: me.id, sort: 'from', limit: 100, by: 'user' });
  check('sort by size and by sender', /Scans/.test(bySize.messages[0].subject) && byFrom.messages[0].fromName.startsWith('Ann'), `${bySize.messages[0].subject} / ${byFrom.messages[0].fromName}`);
  check('unread only and flagged only', (await email.inbox({ account: me.id, unreadOnly: true, by: 'user' })).messages.length === 1 && (await email.inbox({ account: me.id, flaggedOnly: true, by: 'user' })).messages[0]?.from === 'bob@other.test');
  check('search over subject, sender and text', (await email.inbox({ account: me.id, search: 'roof', by: 'user' })).messages.map(m => m.from).join() === 'bob@other.test');
  const page2 = await email.inbox({ account: me.id, limit: 5, offset: 5, by: 'user' });
  check('a page at a time (offset)', page2.messages.length === 5 && page2.total === inbox.length && !page2.messages.some(m => m.subject === 'Lunch on Friday?'));

  // Reading.
  const lunch = mine.messages.find(m => m.subject === 'Lunch on Friday?');
  const r = await email.read({ account: me.id, uid: lunch.uid, by: 'user' });
  check('read: text, Message-ID for replies, and not marked read by itself', /free for lunch/.test(r.text) && r.messageId === '<lunch-1@example.test>' && srv.state.INBOX.messages.find(m => m.uid === lunch.uid).flags.has('\\Seen') === false);
  const news = mine.messages.find(m => /Weekly deals/.test(m.subject));
  check('read: a mailing list is recognised', (await email.read({ account: me.id, uid: news.uid, by: 'user' })).list === true);

  // Tidy-up suggestions.
  const t = await email.tidy({ account: me.id, olderThanDays: 15 });
  const kinds = t.groups.map(g => g.kind);
  check('tidy: newsletters, notifications, a busy sender and old read mail are suggested', ['newsletter', 'notifications', 'sender', 'old'].every(k => kinds.includes(k)), t.groups.map(g => `${g.kind}:${g.count}`).join(' '));
  check('tidy: the busy sender group has their 8 messages', t.groups.find(g => g.kind === 'sender')?.count === 8);
  check('tidy: large messages are found', t.groups.find(g => g.kind === 'large')?.count === 1);
  check('tidy: automatic notifications (no-reply senders) are grouped', t.groups.find(g => g.kind === 'notifications')?.count === 2);
  check('tidy changes nothing', srv.state.INBOX.messages.length === inbox.length);

  // Flags.
  await email.setFlags({ account: me.id, uids: [lunch.uid], seen: true, flagged: true });
  const after = srv.state.INBOX.messages.find(m => m.uid === lunch.uid).flags;
  check('mark read and flag', after.has('\\Seen') && after.has('\\Flagged'));
  await email.setFlags({ account: me.id, uids: [lunch.uid], seen: false, flagged: false });
  check('mark unread and unflag', !srv.state.INBOX.messages.find(m => m.uid === lunch.uid).flags.has('\\Seen') && !srv.state.INBOX.messages.find(m => m.uid === lunch.uid).flags.has('\\Flagged'));

  // Move, archive (made when missing), Trash, Empty Trash.
  const bank = mine.messages.filter(m => /Statement/.test(m.subject)).map(m => m.uid);
  const mv = await email.move({ account: me.id, uids: bank, to: 'Receipts' });
  check('move to a folder', mv.count === 2 && srv.state.Receipts.messages.length === 2 && !srv.state.INBOX.messages.some(m => /Statement/.test(m.raw.toString())));
  check('moving to a folder that does not exist is refused', /no folder/.test(await throws(() => email.move({ account: me.id, uids: [lunch.uid], to: 'Nowhere' }))));
  const ar = await email.archive({ account: me.id, uids: [mine.messages.find(m => m.subject === 'Photos from 2025').uid] });
  check('archive: the Archive folder is made when the account has none, and the message moves there', ar.to === 'Archive' && srv.state.Archive?.messages.length === 1);
  const tr = await email.trash({ account: me.id, uids: [news.uid] });
  check('delete moves to Trash (nothing deleted for good)', tr.to === 'Trash' && srv.state.Trash.messages.length === 1);
  check('deleting again inside Trash is refused: only Empty Trash deletes', /Empty Trash/.test(await throws(() => email.trash({ account: me.id, folder: 'Trash', uids: [srv.state.Trash.messages[0].uid] }))));
  const et = await email.emptyTrash({ account: me.id });
  check('Empty Trash deletes for good, only what is in Trash', et.count === 1 && srv.state.Trash.messages.length === 0 && srv.state.INBOX.messages.length === inbox.length - 4);
  check('create a folder', (await email.createFolder({ account: me.id, name: 'Projects' })).path === 'Projects' && !!srv.state.Projects);

  // All inboxes together, one account unreachable.
  const all = await email.allInboxes({ limit: 50 });
  check('all inboxes: both accounts, newest first, each message says its account', all.messages[0].subject === 'Monday meeting' && all.messages[0].account === 'work@example.test' && all.messages.some(m => m.account === 'me@example.test'));
  await second.close();
  const down = await email.allInboxes({ limit: 50 });
  check('all inboxes: an account that cannot be reached is reported, the rest still shows', down.errors.length === 1 && down.errors[0].account === 'work@example.test' && down.messages.length > 0, JSON.stringify(down.errors));

  // Saved rules.
  const rule = await email.saveRule({ account: me.id, rule: { match: { from: 'alerts-team@work.example.test' }, action: 'move', to: 'Projects' } });
  await email.save({ id: me.id, address: 'me@example.test', name: 'Me' });
  check('a saved rule is kept when the account is saved again', email.rules({ account: me.id }).some(x => x.id === rule.id) && saved.find(a => a.id === me.id)?.mailRules?.length === 1);
  check('a rule needs something to match', /needs something to match/.test(await throws(() => email.saveRule({ account: me.id, rule: { action: 'trash' } }))));
  const m1 = await email.ruleMatches({ account: me.id, id: rule.id });
  check('a rule shows what it matches first, changing nothing', m1.count === 8 && srv.state.Projects.messages.length === 0);
  const ran = await email.runRule({ account: me.id, id: rule.id });
  check('run the rule: the matching messages move', ran.done === 8 && srv.state.Projects.messages.length === 8);
  const nl = await email.saveRule({ account: me.id, rule: { match: { newsletter: true }, action: 'archive' } });
  check('a newsletter rule matches mailing-list mail', (await email.ruleMatches({ account: me.id, id: nl.id })).count === 2);

  // Drafts.
  const d = email.saveDraft({ account: me.id, to: 'ann@example.test', subject: 'Re: Lunch', body: 'Yes, Friday works.', inReplyTo: '<lunch-1@example.test>', references: ['<lunch-1@example.test>'] });
  check('drafts are kept on this computer', email.drafts().some(x => x.id === d.id) && fs.existsSync(path.join(dataDir, 'mail-drafts.json')));
  email.removeDraft(d.id);
  check('a draft can be removed', !email.drafts().some(x => x.id === d.id));
  check('an empty draft is refused', /empty/.test(await throws(() => email.saveDraft({ account: me.id }))));

  // A reply keeps the conversation together.
  const mail = email.prepare({ account: me.id, to: 'ann@example.test', subject: 'Re: Lunch on Friday?', body: 'Yes!', inReplyTo: '<lunch-1@example.test>', references: ['<earlier@example.test>', 'not an id'] });
  check('reply: In-Reply-To kept, References cleaned and ending with the message replied to', mail.inReplyTo === '<lunch-1@example.test>' && mail.references.join() === '<earlier@example.test>,<lunch-1@example.test>');
  await email.send(mail);
  const sentRaw = received.at(-1) || '';
  check('reply: the sent email carries In-Reply-To and References', /In-Reply-To: <lunch-1@example\.test>/i.test(sentRaw) && /References: <earlier@example\.test> <lunch-1@example\.test>/i.test(sentRaw), sentRaw.slice(0, 200));

  check('the test server understood every command', !srv.unknown.length, srv.unknown.join(' | '));
  await srv.close(); smtp.close();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed —', e.stack); process.exit(1); });
