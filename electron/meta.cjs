// 5.0: Instagram and Facebook, through Meta's official API (never by reading their web pages). For the owner's own
// accounts only: an Instagram professional account ("Instagram API with Instagram Login", graph.instagram.com) and a
// Facebook Page (Messenger Platform, graph.facebook.com). docs/META-SETUP.md is the owner's step-by-step guide.
//
// What it does:
//   - connect: you paste the access token you made in Meta's App Dashboard; it is checked against Meta, then kept
//     encrypted by Windows (safeStorage). It is never shown again, never given to a model, never written in plain text.
//   - read: the list of conversations, and for each one that changed, its newest message (two small requests). A
//     message from the other person is read ONCE by the local model (the same card as WhatsApp); the card is kept
//     in meta-brain.db, and Today, Home and Follow up read that store. Reading through the API does not mark a
//     message as read at Meta.
//   - send: only from Actions, after your approval, and only inside Meta's 24-hour window (checked here first, so a
//     late reply says so plainly without a request being made).
// Every request goes through the privacy guard (purpose 'meta': only Meta's two API hosts) and is in the privacy log.
//
// The requests follow Meta's documentation as read on 26 December 2026 (Graph API v27.0). They are tested against a
// stand-in (tests/meta-test-server.cjs), never a real account: the first run with a real token is the owner's.
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const VERSION = 'v27.0';
const HOSTS = { instagram: 'https://graph.instagram.com', facebook: 'https://graph.facebook.com' };
const LABEL = { instagram: 'Instagram', facebook: 'Facebook' };
const DAY = 86400000, WINDOW = 24 * 3600e3;
const MAX_THREADS = 25;        // conversations looked at per read, newest first
const REFRESH_AFTER = 7 * DAY; // an Instagram token is renewed once it is a week old (Meta: at least 24 hours old)

let deps = {};   // { dataDir, privacy, encrypt, decrypt, readCard(c, label), isBusy(), onUpdate(), onCard(row, card), now(), pause(ms) }
let file = '', state = { accounts: [], every: 30 }, db = null, testBase = '', testing = false;
let reading = null, lastError = '', lastRead = '';
const queue = new Map();   // thread key → row waiting for the model
let working = false, timer = null;
const now = () => (deps.now ? deps.now() : Date.now());
const iso = (t) => new Date(t).toISOString();
const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
// Meta writes times as 2026-12-10T08:00:00+0000; read as a moment, never compared as text.
const ts = (s) => Date.parse(String(s || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) || 0;

function init(options) {
  try { db?.close(); } catch {}
  clearTimeout(timer);
  deps = options;
  file = path.join(options.dataDir, 'meta.json');
  state = { accounts: [], every: 30 };
  state = { ...state, ...safe.readJson(file, {}) };
  if (!Array.isArray(state.accounts)) state.accounts = [];
  testing = /testdata/i.test(options.dataDir); testBase = '';
  queue.clear(); working = false; reading = null; lastError = ''; lastRead = '';
  try {
    db = new DatabaseSync(path.join(options.dataDir, 'meta-brain.db'));
    db.exec(`CREATE TABLE IF NOT EXISTS threads (key TEXT PRIMARY KEY, channel TEXT, account TEXT, conv TEXT, who TEXT, whoId TEXT, text TEXT, lastAt TEXT, fromMe INTEGER, updated TEXT, hash TEXT,
        needsReply INTEGER, priority INTEGER, summary TEXT, replies TEXT, model TEXT, flagged INTEGER DEFAULT 0, state TEXT DEFAULT 'open', seen TEXT, stateAt TEXT);
      CREATE INDEX IF NOT EXISTS threads_account ON threads(account);`);
  } catch { db = null; }
}
function close() { try { db?.close(); } catch {} db = null; clearTimeout(timer); queue.clear(); }
function save() { safe.writeJson(file, state, 2); }
// Test profiles only: a stand-in for Meta's API (one address for both hosts).
function setTest({ api } = {}) { if (!testing) throw new Error('Only on test profiles.'); testBase = String(api || ''); return status(); }

// ---------- talking to Meta ----------
class MetaError extends Error { constructor(message, code = 0, sub = 0) { super(message); this.code = code; this.sub = sub; } }
// Meta's error, in words the owner can act on. Codes from Meta's error reference.
function explain(e, channel) {
  const code = Number(e?.code) || 0, sub = Number(e?.error_subcode) || 0, raw = clip(e?.error_user_msg || e?.message || e?.error_message, 200), name = LABEL[channel];
  if (code === 190 || code === 102) return new MetaError(`${name} no longer accepts the access token (it expired or was withdrawn). Make a new one in Meta's App Dashboard and connect again.`, code, sub);
  if (sub === 2018278 || sub === 2534022 || sub === 2018065) return new MetaError(`Meta only lets you reply within 24 hours of the person's last message, and that time has passed. Answer in the ${name} app instead.`, code, sub);
  if (sub === 2018028) return new MetaError(`Meta refused it: until your app has Advanced Access for messaging, it can only talk to people who have a role on the app or the Page. See "Real customers" in docs/META-SETUP.md.`, code, sub);
  if (sub === 2534041) return new MetaError('Message access is switched off for this Instagram account. In the Instagram app: Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages.', code, sub);
  if ([4, 17, 32, 613, 80006].includes(code)) return new MetaError(`Meta says there were too many requests. Overwatch will try again later.`, code, sub);
  if (code === 10 || (code >= 200 && code <= 299)) return new MetaError(`Meta refused it: the access token does not have the permission this needs. ${raw}`.trim(), code, sub);
  return new MetaError(raw ? `${name} answered: ${raw}` : `${name} did not answer as expected.`, code, sub);
}
async function call(channel, token, route, { method = 'GET', query = {}, body } = {}) {
  const base = testBase || HOSTS[channel];
  const url = new URL(`${base}/${route.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  await deps.privacy.check(base, 'meta');
  let res;
  // The token travels in a header, so it is in no address, log line or error text.
  try { res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) }); }
  catch (e) {
    // 5.0: a message that got no answer in time may have arrived; "could not reach" invited sending it again.
    if (method === 'POST' && !/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(String(e?.cause?.code || ''))) throw Object.assign(new MetaError(`${LABEL[channel]} did not confirm it, so it may have gone out. Look at the conversation there first: sending again could send it twice.`), { maybeSent: true });
    throw new MetaError(`Could not reach ${LABEL[channel]} (${e?.name === 'TimeoutError' ? 'no answer in 20 seconds' : 'no connection'}).`);
  }
  const j = await res.json().catch(() => null);
  if (!res.ok || j?.error) throw explain(j?.error || { message: `HTTP ${res.status}` }, channel);
  return j || {};
}
const v = (route) => `${VERSION}/${route}`;

// ---------- accounts ----------
const tokenOf = (a) => { const t = deps.decrypt(a.tokenEnc); if (!t) throw new Error(`${LABEL[a.channel]} is not connected on this computer. Connect it again.`); return t; };
const accountOut = (a) => ({ id: a.id, channel: a.channel, label: LABEL[a.channel], name: a.name, accountType: 'business', connectedAt: a.connectedAt, expires: a.expires || '', daysLeft: a.expires ? Math.floor((Date.parse(a.expires) - now()) / DAY) : null, lastError: a.lastError || '' });
function status() {
  return { accounts: state.accounts.map(accountOut), every: state.every, reading: !!reading, waiting: queue.size + (working ? 1 : 0), lastRead, lastError, test: !!testBase };
}
function cleanToken(t) { const s = String(t || '').trim(); if (!/^[A-Za-z0-9_\-|.]{20,600}$/.test(s)) throw new Error('That does not look like an access token. Copy the whole token from Meta\'s App Dashboard, with nothing before or after it.'); return s; }
// Connect: the token is tried against Meta first; only a token that works is kept.
async function connect({ channel, token, pageId } = {}) {
  if (!LABEL[channel]) throw new Error('Choose Instagram or Facebook.');
  const t = cleanToken(token);
  let me, expires = '';
  if (channel === 'instagram') {
    const r = await call('instagram', t, v('me'), { query: { fields: 'user_id,username' } });
    const d = Array.isArray(r.data) ? r.data[0] || {} : r;   // Meta's own example wraps it in data[]; both are taken
    if (!d.user_id && !d.id) throw new Error('Instagram accepted the token but did not say which account it is for. Make the token under "API setup with Instagram login" for your professional account.');
    me = { uid: String(d.user_id || d.id), name: d.username ? `@${d.username}` : 'Instagram account' };
    expires = iso(now() + 60 * DAY);   // a dashboard token lasts 60 days; renewed by itself while Overwatch is used
  } else {
    const id = String(pageId || '').trim();
    const r = await call('facebook', t, v(/^\d{5,25}$/.test(id) ? id : 'me'), { query: { fields: 'id,name' } });
    if (!r.id) throw new Error('Facebook accepted the token but did not say which Page it is for. Use the Page access token, not your own user token.');
    me = { uid: String(r.id), name: r.name || 'Facebook Page' };
    // Proof that it is a Page token with messaging rights: a user token cannot list a Page's conversations.
    await call('facebook', t, v(`${me.uid}/conversations`), { query: { platform: 'messenger', limit: '1' } });
  }
  const id = `${channel}:${me.uid}`;
  const a = { id, channel, uid: me.uid, name: me.name, tokenEnc: deps.encrypt(t), tokenAt: iso(now()), expires, connectedAt: iso(now()), lastError: '' };
  state.accounts = [...state.accounts.filter(x => x.id !== id), a];
  save();
  deps.privacy.record({ purpose: 'meta', destination: new URL(HOSTS[channel]).host, allowed: true, reason: `Connected ${LABEL[channel]} as ${me.name} (access token stored encrypted)`, kind: channel });
  deps.onUpdate?.();
  return accountOut(a);
}
// Disconnect: the token and everything read from that account leave this computer. The token itself stays valid at
// Meta until it expires or you delete it there (the guide says where).
function disconnect(id) {
  const a = state.accounts.find(x => x.id === id); if (!a) return status();
  state.accounts = state.accounts.filter(x => x.id !== id); save();
  if (db) db.prepare('DELETE FROM threads WHERE account = ?').run(id);
  for (const k of [...queue.keys()]) if (k.startsWith(`${id}:`)) queue.delete(k);
  deps.privacy.record({ purpose: 'meta', destination: new URL(HOSTS[a.channel]).host, allowed: true, reason: `Disconnected ${LABEL[a.channel]} (${a.name}); the token and what was read are removed from this computer`, kind: a.channel });
  deps.onUpdate?.();
  return status();
}
function setSettings(input = {}) {
  if ('every' in input) { const n = Number(input.every); if (![0, 15, 30, 60].includes(n)) throw new Error('Check every 15, 30 or 60 minutes, or only when you ask.'); state.every = n; save(); }
  return status();
}
// An Instagram token lasts 60 days and can be renewed while it is still valid. Done on a read, about once a week.
async function refresh(a) {
  if (a.channel !== 'instagram' || now() - Date.parse(a.tokenAt || a.connectedAt) < REFRESH_AFTER) return false;
  const r = await call('instagram', tokenOf(a), 'refresh_access_token', { query: { grant_type: 'ig_refresh_token' } });
  if (!r.access_token) return false;
  a.tokenEnc = deps.encrypt(String(r.access_token)); a.tokenAt = iso(now()); a.expires = iso(now() + (Number(r.expires_in) > 0 ? Number(r.expires_in) * 1000 : 60 * DAY));
  save();
  deps.privacy.record({ purpose: 'meta', destination: 'graph.instagram.com', allowed: true, reason: `Renewed the Instagram access token for ${a.name}; valid for another ${Math.round((Date.parse(a.expires) - now()) / DAY)} days`, kind: 'instagram' });
  return true;
}

// ---------- reading ----------
const pause = (ms) => (deps.pause ? deps.pause(ms) : new Promise(r => setTimeout(r, ms)));
const keyOf = (a, conv) => `${a.id}:${conv}`;
async function readAccount(a) {
  const t = tokenOf(a), ch = a.channel;
  const list = await call(ch, t, v(ch === 'instagram' ? 'me/conversations' : `${a.uid}/conversations`), { query: { platform: ch === 'instagram' ? 'instagram' : 'messenger', fields: 'id,updated_time', limit: String(MAX_THREADS) } });
  const convs = (Array.isArray(list.data) ? list.data : []).filter(c => c?.id).slice(0, MAX_THREADS);
  let looked = 0, fresh = 0;
  for (const c of convs) {
    const key = keyOf(a, c.id), old = db.prepare('SELECT updated FROM threads WHERE key = ?').get(key);
    if (old && old.updated === String(c.updated_time || '')) continue;   // nothing new there: no request spent
    looked++;
    await pause(550);   // Meta allows two conversation requests a second for an account
    const msgs = await call(ch, t, v(String(c.id)), { query: { fields: 'messages' } });
    const newest = (msgs.messages?.data || []).filter(m => m?.id).sort((x, y) => ts(y.created_time) - ts(x.created_time))[0];
    if (!newest) { remember(a, c, null); continue; }
    await pause(550);
    const m = await call(ch, t, v(String(newest.id)), { query: { fields: 'id,created_time,from,to,message' } });
    if (remember(a, c, m)) fresh++;
  }
  return { conversations: convs.length, looked, fresh };
}
// What the newest message of a conversation means for the store. Returns true when it is queued for the model.
function remember(a, c, m) {
  const key = keyOf(a, c.id), updated = String(c.updated_time || ''), at = iso(now());
  const old = db.prepare('SELECT hash, state FROM threads WHERE key = ?').get(key);
  if (!m) { if (old) db.prepare('UPDATE threads SET updated = ? WHERE key = ?').run(updated, key); return false; }
  const from = m.from || {}, fromMe = String(from.id || '') === a.uid;
  const other = fromMe ? ((m.to?.data || []).find(p => String(p?.id || '') !== a.uid) || {}) : from;
  const who = clip(other.username ? `@${other.username}` : other.name || other.email || 'Someone', 120), whoId = String(other.id || '');
  // A message with no text is a picture, a voice note or a reaction: said as that, never guessed at.
  const text = clip(m.message, 1500) || '(a picture, voice message or reaction: open the app to see it)';
  const hash = crypto.createHash('sha1').update(`${m.id}\n${text}`).digest('hex').slice(0, 16);
  const lastAt = iso(ts(m.created_time) || now());
  if (fromMe) {
    // You answered (here or in the app): it no longer waits for you.
    db.prepare(`INSERT INTO threads (key, channel, account, conv, who, whoId, text, lastAt, fromMe, updated, hash, needsReply, priority, summary, replies, model, flagged, state, seen, stateAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, '', '[]', '', 0, 'replied', ?, ?)
        ON CONFLICT(key) DO UPDATE SET text = excluded.text, lastAt = excluded.lastAt, fromMe = 1, updated = excluded.updated, hash = excluded.hash, needsReply = 0,
          state = CASE WHEN threads.state = 'done' THEN 'done' ELSE 'replied' END, stateAt = excluded.stateAt`)
      .run(key, a.channel, a.id, String(c.id), who, whoId, text, lastAt, updated, hash, at, at);
    queue.delete(key);
    return false;
  }
  if (old && old.hash === hash) { db.prepare('UPDATE threads SET updated = ? WHERE key = ?').run(updated, key); return false; }
  queue.set(key, { key, channel: a.channel, account: a.id, conv: String(c.id), who, whoId, text, lastAt, updated, hash });
  return true;
}
async function readNow() {
  if (reading) return reading;
  if (!db) throw new Error('The Instagram and Facebook store is not open.');
  if (!state.accounts.length) throw new Error('Nothing is connected yet. Connect Instagram or Facebook first.');
  reading = (async () => {
    const out = { accounts: 0, conversations: 0, looked: 0, fresh: 0, errors: [] };
    for (const a of state.accounts) {
      try {
        await refresh(a).catch(() => false);   // a renewal that fails is not a reason to skip the read; the token still works until it expires
        const r = await readAccount(a);
        out.accounts++; out.conversations += r.conversations; out.looked += r.looked; out.fresh += r.fresh;
        a.lastError = '';
        deps.privacy.record({ purpose: 'meta', destination: new URL(HOSTS[a.channel]).host, allowed: true, reason: `Read ${LABEL[a.channel]} (${a.name}): ${r.conversations} conversation(s), ${r.looked} changed, ${r.fresh} new for the model`, kind: a.channel });
      } catch (e) { a.lastError = clip(e.message || e, 240); out.errors.push(`${LABEL[a.channel]}: ${a.lastError}`); }
    }
    save();
    lastRead = iso(now()); lastError = out.errors.join(' ');
    if (queue.size) schedule(300);
    deps.onUpdate?.();
    return out;
  })().finally(() => { reading = null; });
  return reading;
}

// ---------- the model reads each new message once ----------
function schedule(ms = 3000) { clearTimeout(timer); timer = setTimeout(work, ms); timer.unref?.(); }
function put(c, f) {
  const at = iso(now());
  db.prepare(`INSERT INTO threads (key, channel, account, conv, who, whoId, text, lastAt, fromMe, updated, hash, needsReply, priority, summary, replies, model, flagged, state, seen, stateAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)
      ON CONFLICT(key) DO UPDATE SET who = excluded.who, whoId = excluded.whoId, text = excluded.text, lastAt = excluded.lastAt, fromMe = 0, updated = excluded.updated, hash = excluded.hash,
        needsReply = excluded.needsReply, priority = excluded.priority, summary = excluded.summary, replies = excluded.replies, model = excluded.model, flagged = excluded.flagged, state = 'open', seen = excluded.seen, stateAt = NULL`)
    .run(c.key, c.channel, c.account, c.conv, c.who, c.whoId, c.text, c.lastAt, c.updated, c.hash, f.needsReply ? 1 : 0, f.priority, f.summary, JSON.stringify(f.replies || []), f.model || '', f.flagged ? 1 : 0, at);
}
async function work() {
  if (working || !queue.size || !db) return;
  if (deps.isBusy?.()) { schedule(15000); return; }
  working = true;
  const [key, c] = queue.entries().next().value;
  try {
    const f = await deps.readCard({ name: c.who, preview: c.text, unread: 1, time: new Date(c.lastAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) }, LABEL[c.channel]);
    if (db && queue.get(key) === c) { put(c, f); lastError = ''; deps.onUpdate?.(); try { await deps.onCard?.(c, f); } catch {} }
    if (queue.get(key) === c) queue.delete(key);
  } catch (e) {
    lastError = clip(e.message || e, 160);
    c.tries = (c.tries || 0) + 1;
    // No model or no Ollama: wait and try again. A message the model cannot make a card for is still shown, unsummed.
    if (/model|ECONNREFUSED|fetch failed|Ollama/i.test(lastError) && !/usable/.test(lastError)) { working = false; schedule(120000); return; }
    if (c.tries >= 3) { queue.delete(key); if (db) put(c, { needsReply: true, priority: 1, summary: '', replies: [], model: '' }); deps.onUpdate?.(); }
  } finally { working = false; }
  if (queue.size) schedule(500);
}
async function drain(timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  while ((queue.size || working) && Date.now() < end) { if (!working) await work(); await new Promise(r => setTimeout(r, 30)); }
  return status();
}

// ---------- reading the store (no model, no network) ----------
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
function rowOut(r) {
  const acct = state.accounts.find(a => a.id === r.account);
  const left = Date.parse(r.lastAt) + WINDOW - now();
  return { key: r.key, channel: r.channel, label: LABEL[r.channel], account: acct?.name || '', accountType: 'business', who: r.who, text: r.text, lastAt: r.lastAt, needsReply: !!r.needsReply, priority: r.priority || 1,
    summary: r.summary, replies: parse(r.replies, []), flagged: !!r.flagged, state: r.state, seen: r.seen, canReply: !r.fromMe && left > 0 && !!r.whoId, hoursLeft: left > 0 ? Math.max(1, Math.floor(left / 3600e3)) : 0 };
}
function thread(key) { if (!db) return null; const r = db.prepare('SELECT * FROM threads WHERE key = ?').get(String(key)); return r ? rowOut(r) : null; }
function brief() {
  const empty = { needs: [], other: [], queued: [], counts: { needs: 0, urgent: 0, queued: 0 } };
  if (!db) return { ...empty, ...status() };
  const open = db.prepare("SELECT * FROM threads WHERE state = 'open' ORDER BY priority DESC, lastAt DESC").all().map(rowOut);
  const needs = open.filter(r => r.needsReply || r.flagged), other = open.filter(r => !r.needsReply && !r.flagged);
  const queued = db.prepare("SELECT * FROM threads WHERE state = 'queued' ORDER BY lastAt DESC").all().map(rowOut);
  return { needs, other, queued, counts: { needs: needs.length, urgent: needs.filter(r => r.priority >= 3).length, queued: queued.length }, ...status() };
}
// The rows Follow up shows (electron/follow-up.cjs, src.social).
function followRows() {
  return brief().needs.map(r => ({ channel: r.channel, id: r.key, who: r.who, text: r.summary || r.text, since: r.lastAt, priority: r.priority, account: r.account, accountType: r.accountType, kind: 'answer' }));
}
// Done: it no longer asks for you until a new message comes. Queued: your reply waits in Actions. Replied: it was sent.
function setState(key, st) {
  if (!db) return null;
  if (!['open', 'done', 'queued', 'replied'].includes(st)) throw new Error('Unknown state.');
  db.prepare('UPDATE threads SET state = ?, stateAt = ? WHERE key = ?').run(st, iso(now()), String(key));
  deps.onUpdate?.(); return thread(key);
}

// ---------- sending (only from Actions, after your approval) ----------
const bytes = (s) => Buffer.byteLength(String(s), 'utf8');
// What Actions keeps for a reply: checked here, so a reply that cannot be sent is refused before it waits.
function replyTarget(key, text) {
  const r = db ? db.prepare('SELECT * FROM threads WHERE key = ?').get(String(key)) : null;
  if (!r) throw new Error('That conversation is not in the list any more.');
  const t = String(text || '').trim();
  if (!t) throw new Error('The message is empty.');
  if (bytes(t) > 1000) throw new Error(`${LABEL[r.channel]} takes at most 1,000 characters in one message. Shorten it.`);
  if (!r.whoId) throw new Error('Meta did not say who this conversation is with, so a reply cannot be addressed. Answer in the app.');
  return { thread: r.key, channel: r.channel, name: r.who, text: t };
}
async function send(key, text) {
  const r = db ? db.prepare('SELECT * FROM threads WHERE key = ?').get(String(key)) : null;
  if (!r) throw new Error('That conversation is not in the list any more.');
  const a = state.accounts.find(x => x.id === r.account);
  if (!a) throw new Error(`${LABEL[r.channel]} is not connected any more.`);
  if (r.fromMe || Date.parse(r.lastAt) + WINDOW <= now()) throw new Error(`Meta only lets you reply within 24 hours of the person's last message, and that time has passed. Answer in the ${LABEL[r.channel]} app instead.`);
  const t = replyTarget(key, text).text;
  const body = { recipient: { id: r.whoId }, message: { text: t }, ...(r.channel === 'facebook' ? { messaging_type: 'RESPONSE' } : {}) };
  await call(r.channel, tokenOf(a), v(r.channel === 'instagram' ? 'me/messages' : `${a.uid}/messages`), { method: 'POST', body });
  setState(key, 'replied');
  return { note: `Sent on ${LABEL[r.channel]} to ${r.who}` };
}
function forgetAll() { if (db) db.exec('DELETE FROM threads'); queue.clear(); deps.onUpdate?.(); return status(); }

// main.cjs passes its wrapped ipcMain; replies are put in Actions there (d.queueReply), where the approval is.
function registerIpc(ipcMain, d = {}) {
  const meta = module.exports;
  ipcMain.handle('meta:status', () => meta.status());
  ipcMain.handle('meta:brief', () => meta.brief());
  ipcMain.handle('meta:connect', (_e, q = {}) => meta.connect({ channel: q.channel, token: q.token, pageId: q.pageId }));
  ipcMain.handle('meta:disconnect', (_e, id) => meta.disconnect(String(id || '')));
  ipcMain.handle('meta:settings', (_e, s = {}) => meta.setSettings(s));
  ipcMain.handle('meta:read', async (_e, q = {}) => { const r = await meta.readNow(); return q.wait === false ? { ...r, ...meta.status() } : { ...r, ...await meta.drain(10 * 60e3) }; });
  ipcMain.handle('meta:mark', (_e, q = {}) => meta.setState(String(q.key || ''), q.state));
  ipcMain.handle('meta:reply', (_e, q = {}) => d.queueReply(meta.replyTarget(q.key, q.text)));
  ipcMain.handle('meta:forget', () => meta.forgetAll());
  ipcMain.handle('meta:test-base', (_e, api) => meta.setTest({ api }));   // refused unless this is a test profile
}
module.exports = { init, close, setTest, status, connect, disconnect, setSettings, refresh, readNow, drain, brief, thread, followRows, setState, replyTarget, send, forgetAll, registerIpc, explain, LABEL, HOSTS, VERSION };
