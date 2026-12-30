// Email through the user's own mail server: sending with SMTP, reading with IMAP. Full control stays with the user:
// - Nothing is sent without the "Send email" switch and an approval of the whole email; nothing is read without the
//   "Read email" switch. The approvals themselves happen in main.cjs (approveAction).
// - Rules per account: who may receive email (addresses or @domains), a daily limit, a copy to yourself, which folders
//   may be read, which senders may be read, and whether reading marks a message as read (off by default).
// - Reading never deletes or moves anything. Passwords are encrypted with Windows (safeStorage) and never returned.
// - Every connection goes through the Privacy Guard (purpose "email"); every send is in sent-mail.jsonl and the
//   privacy log. Email text is outside content: main.cjs passes it through the safety guard before the model sees it.
const fs = require('node:fs');
const path = require('node:path');
const web = require('./web.cjs');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');
const checks = require('./mail-checks.cjs');   // 3.11: spam, marketing, unsubscribe, sender folders

let deps = {};          // { privacy, encrypt, decrypt, save, dataDir, sensitive }
let accounts = [];
function init(options) { deps = options; accounts = Array.isArray(options.saved) ? options.saved.map(normalise) : []; }

const PRESETS = {
  gmail: { label: 'Gmail', smtp: { host: 'smtp.gmail.com', port: 465, secure: true }, imap: { host: 'imap.gmail.com', port: 993, secure: true }, note: 'Use an app password (Google Account → Security → App passwords).' },
  outlook: { label: 'Outlook / Microsoft 365', smtp: { host: 'smtp.office365.com', port: 587, secure: false }, imap: { host: 'outlook.office365.com', port: 993, secure: true }, note: 'Your organisation may need to allow SMTP and IMAP for your mailbox.' },
  yahoo: { label: 'Yahoo', smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true }, imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true }, note: 'Use an app password.' },
  icloud: { label: 'iCloud', smtp: { host: 'smtp.mail.me.com', port: 587, secure: false }, imap: { host: 'imap.mail.me.com', port: 993, secure: true }, note: 'Use an app-specific password.' },
  custom: { label: 'Other (enter your server)', smtp: { host: '', port: 587, secure: false }, imap: { host: '', port: 993, secure: true }, note: 'Your provider lists these settings, often under "IMAP/SMTP" or "mail client setup".' }
};
const DEFAULT_RULES = { allowTo: [], dailyLimit: 20, copyMe: true, readFolders: ['INBOX'], onlyFrom: [], markRead: false, signature: '' };
const cleanList = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map(s => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 100);
const isAddress = (s) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s);
function normalise(a = {}) {
  const server = (s = {}, d = {}) => ({ host: String(s.host || d.host || '').trim(), port: Number(s.port) || d.port || 0, secure: s.secure === undefined ? !!d.secure : s.secure === true, user: String(s.user || '').trim(), passEnc: s.passEnc || '' });
  const preset = PRESETS[a.preset] || PRESETS.custom;
  return {
    id: a.id || crypto.randomUUID(), name: String(a.name || a.address || 'Email').slice(0, 60), address: String(a.address || '').trim().toLowerCase(), preset: PRESETS[a.preset] ? a.preset : 'custom',
    smtp: server(a.smtp, preset.smtp), imap: server(a.imap, preset.imap),
    rules: { ...DEFAULT_RULES, ...(a.rules || {}), allowTo: cleanList(a.rules?.allowTo), onlyFrom: cleanList(a.rules?.onlyFrom), readFolders: cleanList(a.rules?.readFolders).length ? (Array.isArray(a.rules?.readFolders) ? a.rules.readFolders : String(a.rules.readFolders).split(/[,;\n]/)).map(s => String(s).trim()).filter(Boolean).slice(0, 20) : ['INBOX'], dailyLimit: Math.max(1, Math.min(500, Number(a.rules?.dailyLimit) || DEFAULT_RULES.dailyLimit)), copyMe: a.rules?.copyMe !== false, markRead: a.rules?.markRead === true, signature: String(a.rules?.signature || '').slice(0, 1000) },
    mailRules: Array.isArray(a.mailRules) ? a.mailRules.slice(0, 100) : [],
    autoRunRules: a.autoRunRules === true,   // 3.11: run this account's rules each time the Email page opens (off by default)
    // The email writer (3.1.1): your brand voice, the writing role, the brand check, and the model
    // ('auto' = the strongest that fits). "on" sends the assistant's emails through the writer too.
    voice: { text: String(a.voice?.text || '').slice(0, 4000), writer: /^[a-z0-9-]{2,80}$/.test(String(a.voice?.writer || '')) ? a.voice.writer : 'support-support-responder', model: String(a.voice?.model || 'auto').slice(0, 120) }
  };
}
function publicAccount(a) {
  const strip = ({ passEnc, ...rest }) => ({ ...rest, hasPassword: !!passEnc });
  return { ...a, smtp: strip(a.smtp), imap: strip(a.imap), sentToday: sentToday(a.id) };
}
function list() { return { accounts: accounts.map(publicAccount), presets: PRESETS }; }
function get(id) {
  const a = id ? accounts.find(x => x.id === id || x.address === String(id).toLowerCase() || x.name.toLowerCase() === String(id).toLowerCase()) : accounts[0];
  if (!a) throw new Error(accounts.length ? `No email account called "${id}". Accounts: ${accounts.map(x => x.address).join(', ')}.` : 'No email account is set up. Add one under Email (the mail button at the top).');
  return a;
}
async function save(input = {}) {
  const old = accounts.find(a => a.id === input.id);
  const next = normalise({ ...old, ...input, smtp: { ...old?.smtp, ...input.smtp }, imap: { ...old?.imap, ...input.imap } });
  if (!isAddress(next.address)) throw new Error('Enter the email address of this account.');
  for (const [kind, s] of [['smtp', next.smtp], ['imap', next.imap]]) {
    if (s.host && !/^[a-z0-9.-]+$/i.test(s.host)) throw new Error(`The ${kind.toUpperCase()} server name is not valid.`);
    const typed = input[kind]?.password;
    if (typed) s.passEnc = deps.encrypt(String(typed));
    else if (old) s.passEnc = old[kind].passEnc;
    if (!s.user) s.user = next.address;
  }
  if (!next.smtp.host && !next.imap.host) throw new Error('Enter at least the outgoing (SMTP) or incoming (IMAP) server.');
  accounts = old ? accounts.map(a => a.id === old.id ? next : a) : [...accounts, next];
  await deps.save(accounts);
  return publicAccount(next);
}
async function remove(id) { accounts = accounts.filter(a => a.id !== id); await deps.save(accounts); return true; }

// ---------- sending ----------
const sentFile = () => path.join(deps.dataDir, 'sent-mail.jsonl');
// 5.0: line by line: one line cut off by closing the app made the whole list look empty, and with it the daily limit.
function sentLog(limit = 100) {
  try { return fs.readFileSync(sentFile(), 'utf8').split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } }).reverse().slice(0, limit); } catch { return []; }
}
// 5.0: your own day, from midnight. Before, it was the UTC day, so in South Africa the count started again at 02:00.
function sentToday(id) { const day = new Date().toDateString(); return sentLog(1000).filter(e => e.account === id && e.ok && new Date(e.at).toDateString() === day).length; }
// Checks an email against the account's rules before anything is shown for approval. Returns the cleaned email.
function prepare(input = {}) {
  const a = get(input.account);
  if (!a.smtp.host) throw new Error(`${a.address} has no outgoing (SMTP) server set up.`);
  const to = cleanList(input.to), cc = cleanList(input.cc);
  if (!to.length) throw new Error('Say who the email is to.');
  for (const r of [...to, ...cc]) if (!isAddress(r)) throw new Error(`"${r}" is not an email address.`);
  if (a.rules.allowTo.length) {
    const blocked = [...to, ...cc].filter(r => !a.rules.allowTo.some(rule => rule.startsWith('@') ? r.endsWith(rule) : r === rule));
    if (blocked.length) throw new Error(`Your rules for ${a.address} do not allow sending to ${blocked.join(', ')}. Allowed: ${a.rules.allowTo.join(', ')}. Change the rules under Email if you want to.`);
  }
  const count = sentToday(a.id);
  if (count >= a.rules.dailyLimit) throw new Error(`The daily limit for ${a.address} is reached (${a.rules.dailyLimit} emails). Raise it under Email if you want to.`);
  const subject = String(input.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
  if (!subject) throw new Error('Give the email a subject.');
  let text = String(input.body || input.text || '').trim().slice(0, 50000);
  if (!text) throw new Error('The email has no text.');
  const sensitive = deps.sensitive?.(`${subject}\n${text}`);
  if (sensitive) throw new Error(`Not sent: ${sensitive}`);
  if (a.rules.signature && !text.includes(a.rules.signature)) text = `${text}\n\n${a.rules.signature}`;
  const bcc = a.rules.copyMe ? [a.address] : [];
  // A reply keeps the conversation together in every mail program (In-Reply-To and References).
  const msgId = (v) => /^<[^<>\s]{3,300}>$/.test(String(v || '').trim()) ? String(v).trim() : '';
  const inReplyTo = msgId(input.inReplyTo);
  const references = [].concat(input.references || []).map(msgId).filter(Boolean).slice(-20);
  if (inReplyTo && !references.includes(inReplyTo)) references.push(inReplyTo);
  return { account: a, from: a.name && a.name !== a.address ? `"${a.name.replace(/"/g, '')}" <${a.address}>` : a.address, to, cc, bcc, subject, text, inReplyTo, references, sentToday: count };
}
async function send(mail, transportFactory) {
  const a = mail.account;
  await deps.privacy.check(`smtp://${a.smtp.host}`, 'email');
  const nodemailer = require('nodemailer');
  const transport = (transportFactory || nodemailer.createTransport)({ host: a.smtp.host, port: a.smtp.port, secure: a.smtp.secure, auth: a.smtp.user ? { user: a.smtp.user, pass: deps.decrypt(a.smtp.passEnc) } : undefined, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 30000 });
  const entry = { at: new Date().toISOString(), account: a.id, from: a.address, to: mail.to, cc: mail.cc, subject: mail.subject, chars: mail.text.length, ...(mail.references?.length ? { references: mail.references } : {}) };
  try {
    const info = await transport.sendMail({ from: mail.from, to: mail.to, cc: mail.cc.length ? mail.cc : undefined, bcc: mail.bcc.length ? mail.bcc : undefined, subject: mail.subject, text: mail.text, ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo, references: mail.references } : {}) });
    const refused = (info.rejected || []).map(r => String(r?.address || r)).filter(Boolean);
    Object.assign(entry, { ok: true, messageId: info.messageId || '', ...(refused.length ? { rejected: refused, note: `The mail server did not accept ${refused.join(', ')}; the others got it.` } : {}) });
    return entry;
  } catch (error) {
    Object.assign(entry, { ok: false, error: String(error.message || error).slice(0, 300) });
    // 5.0: a line that drops while the message is on its way is not a refusal: the server may have it already.
    if (!error.responseCode && ['ETIMEDOUT', 'ECONNECTION', 'ESOCKET'].includes(error.code) && /^timeout$|closed unexpectedly|ECONNRESET|EPIPE/i.test(entry.error)) {
      entry.maybe = true;
      throw Object.assign(new Error(`The connection to the mail server was lost while sending (${entry.error}), so it may have gone out. Look in your Sent mail first: sending again could send it twice.`), { maybeSent: true });
    }
    throw new Error(error.responseCode ? `The mail server refused it: ${entry.error}` : `Not sent: ${entry.error}`);
  } finally {
    try { fs.appendFileSync(sentFile(), JSON.stringify(entry) + '\n'); } catch {}
    transport.close?.();
  }
}

// ---------- reading ----------
async function withImap(a, fn, clientFactory) {
  if (!a.imap.host) throw new Error(`${a.address} has no incoming (IMAP) server set up.`);
  await deps.privacy.check(`imap://${a.imap.host}`, 'email');
  const { ImapFlow } = require('imapflow');
  const client = clientFactory ? clientFactory(a) : new ImapFlow({ host: a.imap.host, port: a.imap.port, secure: a.imap.secure, auth: { user: a.imap.user, pass: deps.decrypt(a.imap.passEnc) }, logger: false, socketTimeout: 30000 });
  await client.connect();
  try { return await fn(client); } finally { try { await client.logout(); } catch {} }
}
// 5.0: the mail library answers "false" (no error) when the server refuses a change or a search; that counted as done.
const accepted = (result, what) => { if (result === false) throw new Error(`The mail server did not ${what}. Look at the folder before you try again.`); return result; };
const searchUids = async (client, query) => accepted(await client.search(query, { uid: true }), 'answer the search') || [];
function folderAllowed(a, folder) { return a.rules.readFolders.some(f => f.toLowerCase() === String(folder).toLowerCase()); }
function senderAllowed(a, from) { if (!a.rules.onlyFrom.length) return true; const f = String(from || '').toLowerCase(); return a.rules.onlyFrom.some(rule => rule.startsWith('@') ? f.endsWith(rule) : f === rule); }
// Who is asking. The folder and sender rules limit the assistant; you, on the Email page, see your whole mailbox
// (3.1). The default is the assistant, so a call that does not say is the limited one.
const limited = (by) => by !== 'user';
const iso = (d) => { try { return (d instanceof Date ? d : new Date(d)).toISOString(); } catch { return ''; } };
const SORTS = { date: (x, y) => String(y.date).localeCompare(String(x.date)), from: (x, y) => (x.fromName || x.from).localeCompare(y.fromName || y.from) || SORTS.date(x, y), subject: (x, y) => x.subject.replace(/^(re|fwd?):\s*/i, '').localeCompare(y.subject.replace(/^(re|fwd?):\s*/i, '')) || SORTS.date(x, y), size: (x, y) => (y.size || 0) - (x.size || 0) };
const MAX_LIST = 200;
function row(m) {
  return { uid: m.uid, date: iso(m.internalDate || m.envelope?.date || new Date()), from: m.envelope?.from?.[0]?.address || '', fromName: m.envelope?.from?.[0]?.name || '', subject: m.envelope?.subject || '(no subject)', unread: !m.flags?.has?.('\\Seen'), flagged: !!m.flags?.has?.('\\Flagged'), answered: !!m.flags?.has?.('\\Answered'), size: m.size || 0 };
}
// Messages in a folder (envelopes only): newest first by default, or by sender, subject or size; unread or flagged
// only; matching words; a page at a time (offset).
async function inbox({ account, folder = 'INBOX', limit = 15, unreadOnly = false, flaggedOnly = false, search = '', sort = 'date', offset = 0, by } = {}, clientFactory) {
  const a = get(account);
  if (limited(by) && !folderAllowed(a, folder)) throw new Error(`Reading "${folder}" is not allowed for ${a.address}. Allowed folders: ${a.rules.readFolders.join(', ')}.`);
  const max = Math.max(1, Math.min(limited(by) ? 50 : MAX_LIST, Number(limit) || 15));
  return withImap(a, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const query = {};
      if (unreadOnly) query.seen = false;
      if (flaggedOnly) query.flagged = true;
      if (search) query.or = [{ subject: String(search) }, { from: String(search) }, { body: String(search) }];
      const all = (await searchUids(client, Object.keys(query).length ? query : { all: true })).sort((x, y) => x - y);
      // UIDs grow with arrival, so the newest are at the end. Sorting by anything else looks at the newest 1,000.
      const window = sort === 'date' ? all.slice(Math.max(0, all.length - (Number(offset) || 0) - max * (limited(by) ? 3 : 1)), all.length - (Number(offset) || 0)) : all.slice(-1000);
      const rows = [];
      if (window.length) for await (const m of client.fetch(window, { envelope: true, flags: true, internalDate: true, size: true }, { uid: true })) {
        const r = row(m);
        if (limited(by) && !senderAllowed(a, r.from)) continue;
        rows.push(r);
      }
      rows.sort(SORTS[sort] || SORTS.date);
      const page = sort === 'date' ? rows.slice(0, max) : rows.slice(Number(offset) || 0, (Number(offset) || 0) + max);
      return { account: a.address, accountId: a.id, folder, total: all.length, offset: Number(offset) || 0, messages: page };
    } finally { lock.release(); }
  }, clientFactory);
}
// One message: headers and plain text (HTML turned into text), at most 20,000 characters. The headers that a reply
// needs (Message-ID, References) and whether it is a mailing list come along.
async function read({ account, folder = 'INBOX', uid, by, markSeen } = {}, clientFactory) {
  const a = get(account);
  if (limited(by) && !folderAllowed(a, folder)) throw new Error(`Reading "${folder}" is not allowed for ${a.address}.`);
  if (!uid) throw new Error('Say which message (its number from the list).');
  const mark = markSeen === undefined ? a.rules.markRead : markSeen === true;
  return withImap(a, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: !mark });
    try {
      const msg = await client.fetchOne(String(uid), { source: true, envelope: true, flags: true }, { uid: true });
      if (!msg) throw new Error(`No message ${uid} in ${folder}.`);
      const from = msg.envelope?.from?.[0]?.address || '';
      if (limited(by) && !senderAllowed(a, from)) throw new Error(`Your rules for ${a.address} do not allow reading mail from ${from}.`);
      const { simpleParser } = require('mailparser');
      const parsed = await simpleParser(msg.source);
      if (mark) await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => {});
      const text = (parsed.text || (parsed.html ? web.inTags(web.dropBlocks(web.dropComments(String(parsed.html)), ['style', 'script']), (h) => h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ') : '')).trim();
      // mailparser files List-* headers under "list", so look at the raw header lines.
      const isList = (parsed.headerLines || []).some(h => /^list-(unsubscribe|id)$/i.test(h.key));
      // 3.11: signs of spam or phishing, and how to unsubscribe, from the headers (nothing is opened or contacted).
      const rawHead = (parsed.headerLines || []).map(h => h.line).join('\r\n');
      const replyTo = (parsed.replyTo?.value || []).map(v => v.address);
      const check = checks.spamCheck({ from, fromName: parsed.from?.value?.[0]?.name || '', replyTo: replyTo[0] || '', subject: parsed.subject || '', attachments: (parsed.attachments || []).map(x => x.filename || '') }, rawHead);
      return { checks: check, marketing: checks.isMarketing({ from, subject: parsed.subject || '' }, rawHead), unsubscribe: checks.unsubscribe(rawHead), uid, folder, account: a.address, accountId: a.id, from, fromName: parsed.from?.value?.[0]?.name || '', replyTo: (parsed.replyTo?.value || []).map(v => v.address), to: (parsed.to?.value || []).map(v => v.address), cc: (parsed.cc?.value || []).map(v => v.address), date: parsed.date?.toISOString?.() || '', subject: parsed.subject || '', text: text.slice(0, 20000), truncated: text.length > 20000,
        attachments: (parsed.attachments || []).map(x => ({ name: x.filename || 'attachment', size: x.size || 0 })), messageId: parsed.messageId || '', references: [].concat(parsed.references || []).filter(Boolean), list: isList, flagged: !!msg.flags?.has?.('\\Flagged'), unread: !mark && !msg.flags?.has?.('\\Seen') };
    } finally { lock.release(); }
  }, clientFactory);
}

// 4.1: a message's attachments with their contents, for saving to a folder you chose (never opened here). The
// owner's own action, like reading the message on the Email page; the message is not marked read.
async function attachments({ account, folder = 'INBOX', uid } = {}, clientFactory) {
  const a = get(account);
  if (!uid) throw new Error('Say which message (its number from the list).');
  return withImap(a, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg) throw new Error(`No message ${uid} in ${folder}.`);
      const { simpleParser } = require('mailparser');
      const parsed = await simpleParser(msg.source);
      return (parsed.attachments || []).filter(x => x.contentDisposition !== 'inline' || x.filename).map(x => ({ name: x.filename || 'attachment', size: x.size || 0, type: x.contentType || '', content: x.content }));
    } finally { lock.release(); }
  }, clientFactory);
}

// ---------- managing mail (3.1): folders, flags, moving, Trash, all inboxes ----------
// Your own actions on the Email page; the assistant can only suggest them, and with "Sort and tidy email" switched
// on it can do them after you approve each one (main.cjs). Nothing is ever deleted for good except by Empty Trash.
const SPECIAL = {
  trash: { use: '\\Trash', names: /^(trash|deleted( items| messages)?|bin|\[gmail\]\/(trash|bin)|inbox[./]trash)$/i, make: 'Trash' },
  archive: { use: '\\Archive', names: /^(archive|archives|\[gmail\]\/all mail|inbox[./]archive)$/i, make: 'Archive' },
  junk: { use: '\\Junk', names: /^(junk|spam|junk e-?mail|\[gmail\]\/spam|inbox[./](junk|spam))$/i, make: 'Junk' },
  sent: { use: '\\Sent', names: /^(sent|sent items|sent mail|\[gmail\]\/sent mail)$/i },
  drafts: { use: '\\Drafts', names: /^(drafts|\[gmail\]\/drafts)$/i }
};
function findSpecial(list, kind) {
  const s = SPECIAL[kind];
  return list.find(f => f.specialUse === s.use) || list.find(f => s.names.test(f.path)) || null;
}
async function listFolders(client) {
  const list = await client.list();
  return list.filter(f => !f.flags?.has?.('\\Noselect') && !f.flags?.has?.('\\NonExistent')).map(f => ({ path: f.path, name: f.name || f.path, delimiter: f.delimiter, specialUse: f.specialUse || '' }));
}
// The folders of an account, with how many messages and how many unread (the special ones first).
async function folders({ account, counts = true } = {}, clientFactory) {
  const a = get(account);
  return withImap(a, async (client) => {
    const list = await listFolders(client);
    const kindOf = (f) => f.path.toUpperCase() === 'INBOX' ? 'inbox' : Object.keys(SPECIAL).find(k => findSpecial([f], k)) || '';
    const order = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash'];
    const out = list.map(f => ({ ...f, kind: kindOf(f) })).sort((x, y) => ((order.indexOf(x.kind) + 1) || 99) - ((order.indexOf(y.kind) + 1) || 99) || x.path.localeCompare(y.path));
    if (counts) for (const f of out.slice(0, 40)) { try { const s = await client.status(f.path, { messages: true, unseen: true }); f.messages = s.messages ?? null; f.unread = s.unseen ?? null; } catch { f.messages = null; f.unread = null; } }
    return { account: a.address, accountId: a.id, folders: out };
  }, clientFactory);
}
const uidList = (uids) => { const list = [].concat(uids || []).map(Number).filter(n => Number.isInteger(n) && n > 0); if (!list.length) throw new Error('Choose at least one message.'); if (list.length > 5000) throw new Error('At most 5,000 messages at a time.'); return list; };
// Read / unread, flagged / not flagged.
async function setFlags({ account, folder = 'INBOX', uids, seen, flagged } = {}, clientFactory) {
  const a = get(account), list = uidList(uids);
  return withImap(a, async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const set = list.join(',');
      const mark = async (did) => accepted(await did, 'mark the messages');
      if (seen === true) await mark(client.messageFlagsAdd(set, ['\\Seen'], { uid: true }));
      if (seen === false) await mark(client.messageFlagsRemove(set, ['\\Seen'], { uid: true }));
      if (flagged === true) await mark(client.messageFlagsAdd(set, ['\\Flagged'], { uid: true }));
      if (flagged === false) await mark(client.messageFlagsRemove(set, ['\\Flagged'], { uid: true }));
      return { account: a.address, folder, count: list.length };
    } finally { lock.release(); }
  }, clientFactory);
}
// Move messages to another folder; "trash" and "archive" find the account's own folder for it (made if missing).
// create: true makes the folder first when it does not exist (3.11: a folder per sender).
async function move({ account, folder = 'INBOX', uids, to, create = false } = {}, clientFactory) {
  const a = get(account), list = uidList(uids);
  if (!to) throw new Error('Choose the folder to move to.');
  return withImap(a, async (client) => {
    const all = await listFolders(client);
    let target = String(to), created = '';
    if (SPECIAL[target]) {
      let f = findSpecial(all, target);
      if (!f && SPECIAL[target].make) { f = { path: await makeFolder(client, all, SPECIAL[target].make) }; created = f.path; }
      if (!f) throw new Error(`${a.address} has no ${target} folder.`);
      target = f.path;
    } else if (!all.some(f => f.path === target)) {
      const same = all.find(f => f.path.toLowerCase() === target.toLowerCase());
      if (same) target = same.path;
      else if (create) { target = await makeFolder(client, all, target); created = target; }
      else throw new Error(`There is no folder "${target}" in ${a.address}.`);
    }
    if (target === folder) throw new Error(`Those messages are already in ${target}.`);
    const lock = await client.getMailboxLock(folder);
    try {
      const moved = accepted(await client.messageMove(list.join(','), target, { uid: true }), 'move the messages (or not all of them)');
      return { account: a.address, folder, to: target, count: moved?.uidMap instanceof Map ? moved.uidMap.size : list.length, created };
    } finally { lock.release(); }
  }, clientFactory);
}
// The sender and subject of given messages, so an approval can show exactly what a change touches.
async function peek({ account, folder = 'INBOX', uids } = {}, clientFactory) {
  const a = get(account), list = uidList(uids);
  return withImap(a, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const rows = [];
      for await (const m of client.fetch(list.slice(0, 500), { envelope: true, flags: true, internalDate: true, size: true }, { uid: true })) rows.push(row(m));
      return { account: a.address, folder, messages: rows.sort(SORTS.date), missing: list.length - rows.length };
    } finally { lock.release(); }
  }, clientFactory);
}
// Delete = move to Trash. Mail already in Trash stays there until Empty Trash.
async function trash({ account, folder = 'INBOX', uids } = {}, clientFactory) {
  const a = get(account);
  return withImap(a, async (client) => {
    const t = findSpecial(await listFolders(client), 'trash');
    if (t && t.path === folder) throw new Error('These are already in Trash. Use Empty Trash to delete them for good.');
    return null;
  }, clientFactory).then(() => move({ account, folder, uids, to: 'trash' }, clientFactory));
}
const archive = ({ account, folder = 'INBOX', uids } = {}, clientFactory) => move({ account, folder, uids, to: 'archive' }, clientFactory);
// Empty Trash: the only thing that deletes mail for good. The window asks first (main.cjs adds Windows' own question).
async function emptyTrash({ account } = {}, clientFactory) {
  const a = get(account);
  return withImap(a, async (client) => {
    const t = findSpecial(await listFolders(client), 'trash');
    if (!t) return { account: a.address, count: 0 };
    const lock = await client.getMailboxLock(t.path);
    try {
      const uids = await searchUids(client, { all: true });
      if (uids.length) accepted(await client.messageDelete(uids.join(','), { uid: true }), 'empty Trash completely');
      return { account: a.address, folder: t.path, count: uids.length };
    } finally { lock.release(); }
  }, clientFactory);
}
const cleanFolderName = (name) => String(name || '').replace(/[\r\n"*%\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
// Makes a folder. Some servers keep every folder under INBOX ("INBOX.Receipts"); when the plain name is refused, the
// folder is made there instead. Returns the path it got.
async function makeFolder(client, all, name) {
  const clean = cleanFolderName(name);
  if (!clean) throw new Error('Give the folder a name.');
  const existing = all.find(f => f.path.toLowerCase() === clean.toLowerCase());
  if (existing) return existing.path;
  try { await client.mailboxCreate(clean); return clean; }
  catch (first) {
    const delim = all.find(f => f.delimiter)?.delimiter || '.';
    const under = `INBOX${delim}${clean}`;
    try { await client.mailboxCreate(under); return under; } catch { throw first; }
  }
}
async function createFolder({ account, name } = {}, clientFactory) {
  const a = get(account);
  if (!cleanFolderName(name)) throw new Error('Give the folder a name.');
  return withImap(a, async (client) => ({ account: a.address, path: await makeFolder(client, await listFolders(client), name) }), clientFactory);
}
// Every account's inbox in one list, newest first. An account that cannot be reached is reported, not fatal.
async function allInboxes({ limit = 60, unreadOnly = false, flaggedOnly = false, search = '' } = {}, clientFactory) {
  const withImapHost = accounts.filter(a => a.imap.host);
  const results = await Promise.all(withImapHost.map(a => inbox({ account: a.id, folder: 'INBOX', limit, unreadOnly, flaggedOnly, search, by: 'user' }, clientFactory)
    .then(r => ({ ok: true, r }), e => ({ ok: false, account: a.address, error: String(e.message || e).slice(0, 200) }))));
  const messages = results.filter(x => x.ok).flatMap(x => x.r.messages.map(m => ({ ...m, account: x.r.account, accountId: x.r.accountId, folder: 'INBOX' })));
  return { messages: messages.sort(SORTS.date).slice(0, Math.min(MAX_LIST, Number(limit) || 60)), errors: results.filter(x => !x.ok).map(({ account, error }) => ({ account, error })), accounts: withImapHost.length };
}

// ---------- tidy-up suggestions and saved rules ----------
const NOTIFY = /^(no-?reply|do-?not-?reply|donotreply|notifications?|alerts?|updates?|news(letter)?|mailer-daemon|info|hello|team|marketing|support)@/i;
const DAY = 86400000;
// Looks at the newest messages in a folder and suggests groups to clean up. It changes nothing.
// 3.11: first what looks like spam or phishing (with the reasons, to Junk), then marketing per sender (with how to
// unsubscribe), then a folder per sender who writes often (an existing folder that fits, or a new one to make),
// automatic notifications, old read mail and large messages. A message is in one group only.
const TIDY_HEADERS = ['list-unsubscribe', 'list-unsubscribe-post', 'list-id', 'precedence', 'auto-submitted', 'authentication-results', 'received-spf', 'x-spam-flag', 'x-spam-status', 'reply-to'];
async function tidy({ account, folder = 'INBOX', scan = 500, olderThanDays = 90, largeMB = 5, senderMin = 5 } = {}, clientFactory) {
  const a = get(account);
  return withImap(a, async (client) => {
    const folderList = await listFolders(client);
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const all = (await searchUids(client, { all: true })).sort((x, y) => x - y).slice(-Math.max(50, Math.min(2000, Number(scan) || 500)));
      const rows = [];
      if (all.length) for await (const m of client.fetch(all, { envelope: true, flags: true, internalDate: true, size: true, headers: TIDY_HEADERS }, { uid: true })) {
        const h = Buffer.isBuffer(m.headers) ? m.headers.toString('utf8') : String(m.headers || '');
        const r = row(m);
        r.replyTo = m.envelope?.replyTo?.[0]?.address || '';
        r.list = /^(list-unsubscribe|list-id):/im.test(h) || /^precedence:\s*(bulk|list)/im.test(h);
        r.auto = /^auto-submitted:\s*auto/im.test(h);
        r.marketing = checks.isMarketing(r, h);
        r.unsubscribe = checks.unsubscribe(h);
        r.check = checks.spamCheck(r, h);
        rows.push(r);
      }
      const inSpecial = ['junk', 'trash'].find(k => findSpecial(folderList.filter(f => f.path === folder), k));
      const groups = [], used = new Set();
      const add = (g) => { const list = g.rows.filter(r => !used.has(r.uid)); if (!list.length) return; list.forEach(r => used.add(r.uid)); const { rows: _, ...rest } = g; groups.push({ ...rest, uids: list.map(r => r.uid), count: list.length, size: list.reduce((n, r) => n + r.size, 0), sizeMB: +(list.reduce((n, r) => n + r.size, 0) / 1048576).toFixed(1), samples: list.slice(0, 3).map(r => r.subject) }); };
      // 1. Spam and phishing (not when looking at Junk or Trash itself; never flagged mail).
      if (!inSpecial) {
        const bad = rows.filter(r => r.check.level !== 'clean' && !r.flagged).sort((x, y) => y.check.score - x.check.score);
        add({ id: 'spam', kind: 'spam', label: `Looks like spam or phishing`, action: 'junk', rows: bad, messages: bad.slice(0, 40).map(r => ({ uid: r.uid, from: r.from, fromName: r.fromName, subject: r.subject, level: r.check.level, reasons: r.check.reasons })) });
      }
      const bySender = new Map();
      for (const r of rows) { const k = r.from.toLowerCase(); if (!bySender.has(k)) bySender.set(k, []); bySender.get(k).push(r); }
      // 2. Marketing and newsletters, one group per sender, with how to unsubscribe.
      for (const [from, list] of bySender) {
        const ads = list.filter(r => (r.list || r.marketing) && !r.flagged);
        if (ads.length >= 2 || (ads.length === 1 && ads[0].unsubscribe)) {
          const unsub = ads.find(r => r.unsubscribe)?.unsubscribe || null;
          // 4.1: the ones you never open come first: those are the ones to unsubscribe from.
          const neverOpened = ads.length >= 3 && ads.every(r => r.unread);
          add({ id: `list:${from}`, kind: 'newsletter', neverOpened, label: `${ads.some(r => r.list) ? 'Newsletter' : 'Marketing'} from ${ads[0].fromName || from}${neverOpened ? ': you never open these' : ''}`, from, action: 'archive', unsubscribe: unsub, rows: ads });
        }
      }
      // 3. Automatic notifications (no-reply senders, auto-submitted), together.
      add({ id: 'notifications', kind: 'notifications', label: 'Automatic notifications (no-reply senders)', action: 'archive', rows: rows.filter(r => !r.list && (r.auto || NOTIFY.test(r.from)) && !r.flagged) });
      // 4. A folder per sender who writes often: the folder that already fits, or a new one to make.
      const min = Math.max(2, Math.min(50, Number(senderMin) || 5));
      for (const [from, list] of bySender) {
        const left = list.filter(r => !used.has(r.uid));
        if (left.length < min || NOTIFY.test(from)) continue;
        const name = checks.folderNameFor(left[0].fromName, from);
        const fits = checks.existingFolderFor(folderList.filter(f => f.path !== folder), name, from);
        add({ id: `sender:${from}`, kind: 'sender', from, action: 'move', folderName: fits ? fits.path : name, folderExists: !!fits,
          label: fits ? `${left.length} messages from ${left[0].fromName || from} → the folder “${fits.path}”` : `${left.length} messages from ${left[0].fromName || from} → a new folder “${name}”`, rows: left });
      }
      // 5. Old mail you have read, not flagged.
      const cut = Date.now() - Math.max(7, Number(olderThanDays) || 90) * DAY;
      add({ id: 'old-read', kind: 'old', label: `Read mail older than ${Math.max(7, Number(olderThanDays) || 90)} days`, action: 'archive', rows: rows.filter(r => !r.unread && !r.flagged && Date.parse(r.date) < cut) });
      // 6. Large messages.
      add({ id: 'large', kind: 'large', label: `Messages over ${largeMB} MB`, action: 'review', rows: rows.filter(r => r.size > largeMB * 1048576) });
      const order = { spam: 0, newsletter: 1, sender: 2, notifications: 3, old: 4, large: 5 };
      return { account: a.address, accountId: a.id, folder, scanned: rows.length, folders: folderList.map(f => f.path), groups: groups.sort((x, y) => order[x.kind] - order[y.kind] || (y.neverOpened ? 1 : 0) - (x.neverOpened ? 1 : 0) || y.count - x.count) };
    } finally { lock.release(); }
  }, clientFactory);
}
// Saved rules: "always move mail from X to Receipts". They run only when you press Run (never by themselves).
function cleanRule(r = {}) {
  const action = ['archive', 'trash', 'read', 'flag', 'move', 'junk'].includes(r.action) ? r.action : 'archive';
  const match = { from: String(r.match?.from || '').trim().toLowerCase().slice(0, 200), subject: String(r.match?.subject || '').trim().slice(0, 200), newsletter: r.match?.newsletter === true, olderThanDays: Math.max(0, Math.min(3650, Number(r.match?.olderThanDays) || 0)) };
  if (!match.from && !match.subject && !match.newsletter && !match.olderThanDays) throw new Error('A rule needs something to match: a sender, words in the subject, newsletters, or an age.');
  if (action === 'move' && !String(r.to || '').trim()) throw new Error('Choose the folder this rule moves mail to.');
  return { createFolder: action === 'move' && r.createFolder === true, id: r.id || crypto.randomUUID(), name: String(r.name || '').trim().slice(0, 80) || [match.from && `From ${match.from}`, match.subject && `"${match.subject}"`, match.newsletter && 'Newsletters', match.olderThanDays && `older than ${match.olderThanDays} days`].filter(Boolean).join(', '), match, action, to: action === 'move' ? String(r.to).trim().slice(0, 200) : '', folder: String(r.folder || 'INBOX').slice(0, 200) };
}
async function saveRule({ account, rule } = {}) {
  const a = get(account);
  const clean = cleanRule(rule);
  a.mailRules = [...(a.mailRules || []).filter(r => r.id !== clean.id), clean].slice(0, 100);
  await deps.save(accounts);
  return clean;
}
async function removeRule({ account, id } = {}) { const a = get(account); a.mailRules = (a.mailRules || []).filter(r => r.id !== id); await deps.save(accounts); return true; }
function rules({ account } = {}) { return get(account).mailRules || []; }
// Which messages a rule matches now (nothing is changed).
async function ruleMatches({ account, id } = {}, clientFactory) {
  const a = get(account);
  const r = (a.mailRules || []).find(x => x.id === id);
  if (!r) throw new Error('That rule no longer exists.');
  return withImap(a, async (client) => {
    const lock = await client.getMailboxLock(r.folder, { readOnly: true });
    try {
      const query = {};
      if (r.match.from) query.from = r.match.from;
      if (r.match.subject) query.subject = r.match.subject;
      if (r.match.olderThanDays) query.before = new Date(Date.now() - r.match.olderThanDays * DAY);
      if (r.match.newsletter) query.header = { 'list-unsubscribe': '' };
      const uids = (await searchUids(client, Object.keys(query).length ? query : { all: true })).slice(-5000);
      return { rule: r, uids, count: uids.length };
    } finally { lock.release(); }
  }, clientFactory);
}
async function runRule({ account, id } = {}, clientFactory) {
  const m = await ruleMatches({ account, id }, clientFactory);
  if (!m.count) return { ...m, done: 0 };
  const base = { account, folder: m.rule.folder, uids: m.uids };
  if (m.rule.action === 'read') await setFlags({ ...base, seen: true }, clientFactory);
  else if (m.rule.action === 'flag') await setFlags({ ...base, flagged: true }, clientFactory);
  else if (m.rule.action === 'trash') await trash(base, clientFactory);
  else await move({ ...base, to: m.rule.action === 'archive' ? 'archive' : m.rule.action === 'junk' ? 'junk' : m.rule.to, create: m.rule.createFolder === true }, clientFactory);
  return { ...m, done: m.count };
}
// 3.11: every rule of an account, one after another (each says how many it matched and moved). Used by "Run all
// rules" and, when you switched it on, each time the Email page opens.
async function runAllRules({ account } = {}, clientFactory) {
  const out = [];
  for (const r of rules({ account })) {
    try { const x = await runRule({ account, id: r.id }, clientFactory); out.push({ id: r.id, name: r.name, done: x.done }); }
    catch (e) { out.push({ id: r.id, name: r.name, done: 0, error: String(e.message || e).slice(0, 200) }); }
  }
  return { results: out, done: out.reduce((n, x) => n + x.done, 0) };
}
async function setAutoRun({ account, on } = {}) { const a = get(account); a.autoRunRules = on === true; await deps.save(accounts); return { autoRunRules: a.autoRunRules }; }

// ---------- drafts (kept on this computer) ----------
const draftsFile = () => path.join(deps.dataDir, 'mail-drafts.json');
function drafts() { return safe.readJson(draftsFile(), [], Array.isArray); }
function saveDraft(input = {}) {
  const d = { id: input.id || crypto.randomUUID(), account: String(input.account || ''), to: String(input.to || '').slice(0, 2000), cc: String(input.cc || '').slice(0, 2000), subject: String(input.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 300), body: String(input.body || '').slice(0, 50000), inReplyTo: String(input.inReplyTo || '').slice(0, 500), references: [].concat(input.references || []).map(String).slice(0, 50), by: input.by === 'assistant' ? 'assistant' : 'user', updated: new Date().toISOString() };
  if (!d.to && !d.subject && !d.body.trim()) throw new Error('The draft is empty.');
  const list = [d, ...drafts().filter(x => x.id !== d.id)].slice(0, 200);
  safe.writeJson(draftsFile(), list, 2);
  return d;
}
function removeDraft(id) { safe.writeJson(draftsFile(), drafts().filter(x => x.id !== id), 2); return true; }
// Checks the settings without sending or reading anything: logs in to each server and logs out.
async function test(id, factories = {}) {
  const a = get(id);
  const out = { smtp: null, imap: null };
  if (a.smtp.host) {
    try {
      await deps.privacy.check(`smtp://${a.smtp.host}`, 'email');
      const nodemailer = require('nodemailer');
      const t = (factories.smtp || nodemailer.createTransport)({ host: a.smtp.host, port: a.smtp.port, secure: a.smtp.secure, auth: a.smtp.user ? { user: a.smtp.user, pass: deps.decrypt(a.smtp.passEnc) } : undefined, connectionTimeout: 15000 });
      await t.verify(); t.close?.(); out.smtp = { ok: true };
    } catch (e) { out.smtp = { ok: false, error: String(e.message || e).slice(0, 200) }; }
  }
  if (a.imap.host) {
    try { await withImap(a, async (c) => { await c.list?.(); }, factories.imap); out.imap = { ok: true }; }
    catch (e) { out.imap = { ok: false, error: String(e.message || e).slice(0, 200) }; }
  }
  return out;
}

// ---------- 4.0 (PLAN-4 phase 4): triage and follow-ups ----------
// Headers only (who, to whom, subject, date, flags, list and spam signs, threading), read-only. Your Sent folder and
// the mail this app sent tell what is waiting on others. Follow-ups you mark done or snooze are remembered here.
const triageRules = require('./mail-triage.cjs');
const followFile = () => path.join(deps.dataDir, 'mail-followups.json');
function followState() { return safe.readJson(followFile(), {}, (v) => typeof v === 'object' && !Array.isArray(v)); }
function setFollow(messageId, value) {
  const id = String(messageId || '');
  if (!/^<[^<>\s]{3,300}>$/.test(id)) throw new Error('That sent message has no Message-ID.');
  const st = followState();
  if (value) st[id] = { ...value, at: new Date().toISOString() }; else delete st[id];
  // Old entries (over 120 days) are dropped.
  for (const [k, v] of Object.entries(st)) if (Date.now() - new Date(v.at) > 120 * 86400000) delete st[k];
  safe.writeJson(followFile(), st);
  return true;
}
const followDone = (messageId) => setFollow(messageId, { done: true });
const followSnooze = (messageId, days = 3) => setFollow(messageId, { until: new Date(Date.now() + Math.max(1, Math.min(60, Number(days) || 3)) * 86400000).toISOString() });
const followReset = (messageId) => setFollow(messageId, null);
const addrs = (list) => (list || []).map(x => x?.address || '').filter(Boolean);
async function triage({ account, scan = 200, sentScan = 150, days = 3, now = Date.now() } = {}, clientFactory) {
  const a = get(account);
  const me = [a.address, a.imap.user].filter(Boolean);
  return withImap(a, async (client) => {
    const folderList = await listFolders(client);
    const fetchRows = async (folder, n, inbox) => {
      const lock = await client.getMailboxLock(folder, { readOnly: true });
      try {
        const all = (await searchUids(client, { all: true })).sort((x, y) => x - y).slice(-Math.max(20, Math.min(1000, Number(n) || 200)));
        const out = [];
        if (all.length) for await (const m of client.fetch(all, { envelope: true, flags: true, internalDate: true, size: true, headers: [...TIDY_HEADERS, 'references'] }, { uid: true })) {
          const h = Buffer.isBuffer(m.headers) ? m.headers.toString('utf8') : String(m.headers || '');
          const r = row(m);
          Object.assign(r, { accountId: a.id, folder, to: addrs(m.envelope?.to), cc: addrs(m.envelope?.cc), messageId: m.envelope?.messageId || '', inReplyTo: m.envelope?.inReplyTo || '', references: (h.match(/^references:\s*((?:.*(?:\r?\n[ \t]+.*)*))/im)?.[1] || '').match(/<[^<>\s]+>/g) || [] });
          if (inbox) { r.list = /^(list-unsubscribe|list-id):/im.test(h) || /^precedence:\s*(bulk|list)/im.test(h); r.auto = /^auto-submitted:\s*auto/im.test(h); r.marketing = checks.isMarketing(r, h); r.check = checks.spamCheck(r, h); }
          out.push(r);
        }
        return out;
      } finally { lock.release(); }
    };
    const inbox = await fetchRows('INBOX', scan, true);
    const sentFolder = findSpecial(folderList, 'sent');
    const sent = sentFolder ? await fetchRows(sentFolder.path, sentScan, false) : [];
    // Mail this app sent (it may not be in a Sent folder on every server).
    const known = new Set(sent.map(s => s.messageId).filter(Boolean));
    for (const e of sentLog(500)) if (e.ok && e.account === a.id && e.messageId && !known.has(e.messageId)) { sent.push({ uid: 0, date: e.at, to: e.to || [], cc: e.cc || [], subject: e.subject, messageId: e.messageId, references: e.references || [], folder: '' }); known.add(e.messageId); }
    const piles = triageRules.piles(inbox, me, { now });
    const follow = triageRules.followUps(sent, inbox, me, { days, now, state: followState() });
    const strip = ({ check, ...r }) => ({ ...r, spam: check?.level !== 'clean' ? check?.level : '' });
    return { account: a.id, address: a.address, at: new Date(now).toISOString(), days, sentFolder: sentFolder?.path || '', scanned: { inbox: inbox.length, sent: sent.length },
      reply: piles.reply.map(strip), fyi: piles.fyi.map(strip), cleanup: piles.cleanup.map(strip), due: follow.due, waiting: follow.waiting };
  }, clientFactory);
}

module.exports = { attachments, triage, followDone, followSnooze, followReset, followState, init, list, get, save, remove, prepare, send, inbox, read, test, sentLog, sentToday, PRESETS, normalise,
  folders, peek, setFlags, move, trash, archive, emptyTrash, createFolder, allInboxes, tidy, rules, saveRule, removeRule, ruleMatches, runRule, runAllRules, setAutoRun, drafts, saveDraft, removeDraft, findSpecial };
