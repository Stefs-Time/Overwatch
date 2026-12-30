// 4.0 (PLAN-4 phase 6): Actions, one approval queue. Messages Overwatch prepares (in a chat or a scheduled task)
// wait here with exactly what will be sent and where, until you Approve, Edit or Reject. Nothing in the queue is
// sent by itself; Approve is your OK for that one item. Every step is written to the privacy log.
// Kinds: 'email' (through your own mail server), 'whatsapp' (through WhatsApp Web in the built-in browser, where you
// signed in yourself), and 'instagram' and 'facebook' (5.0: replies through Meta's API, electron/meta.cjs).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let file = '', deps = {};   // deps: { privacy, executors: { email(item), whatsapp(item) }, sensitive(text) }
function init({ dataDir, ...rest }) { file = path.join(dataDir, 'action-queue.json'); deps = rest; }
// 5.0: a file that cannot be read now (in use) stops the step instead of being replaced by an empty queue; a damaged
// one is put aside next to it.
function load() {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`The Actions list could not be read (${e.code || e.message}). Try again.`); }
  try { const list = JSON.parse(text); if (Array.isArray(list)) return list; } catch {}
  fs.renameSync(file, file.replace(/\.json$/, `.unreadable-${Date.now()}.json`));
  return [];
}
// Written next to the file and then put in its place, so a power cut never leaves half a queue. 300 items are kept;
// only finished ones make room (5.0: before, the oldest went even when it still waited for you).
function save(list) {
  let spare = list.length - 300;
  const keep = list.filter(x => x.status === 'waiting' || spare-- <= 0);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(keep, null, 1));
  fs.renameSync(`${file}.tmp`, file);
}
const KINDS = { email: 'Email', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook' };   // 5.0: Instagram and Facebook, through Meta's API
const phoneOf = (s) => String(s || '').replace(/[^\d+]/g, '').replace(/^00/, '+');
// 5.0: a number typed the local way (078 123 4567) has no country code, and WhatsApp's send link refuses it. It gets
// the code of the country this computer is set to (deps.country() gives "ZA"); countries that keep the leading 0
// (Italy) are left out, so those numbers are asked for in full.
const DIAL = { ZA: '27', GB: '44', IE: '353', NL: '31', BE: '32', DE: '49', FR: '33', ES: '34', PT: '351', CH: '41', AT: '43', SE: '46', NO: '47', DK: '45', FI: '358', PL: '48', GR: '30', TR: '90', IL: '972', AE: '971', SA: '966', EG: '20', NG: '234', KE: '254', GH: '233', TZ: '255', UG: '256', ZW: '263', ZM: '260', BW: '267', NA: '264', MZ: '258', LS: '266', SZ: '268', IN: '91', PK: '92', BD: '880', ID: '62', MY: '60', TH: '66', VN: '84', PH: '63', JP: '81', KR: '82', AU: '61', NZ: '64', BR: '55', AR: '54' };
function fullPhone(s) {
  const p = phoneOf(s);
  if (!/^0\d/.test(p)) return p;
  let cc = ''; try { cc = DIAL[String(deps.country?.() || '').toUpperCase()] || ''; } catch {}
  return cc ? `+${cc}${p.slice(1)}` : '';
}

function validate(kind, x) {
  if (!KINDS[kind]) throw new Error('Only email, WhatsApp, Instagram and Facebook messages can wait in Actions.');
  const text = String(x.text || '').trim();
  if (!text) throw new Error('The message is empty.');
  if (text.length > 20000) throw new Error('The message is too long.');
  const bad = deps.sensitive?.(`${x.subject || ''}\n${text}`);
  if (bad) throw new Error(bad);
  if (kind === 'email') {
    const to = (Array.isArray(x.to) ? x.to : String(x.to || '').split(/[,;]/)).map(s => s.trim()).filter(Boolean);
    if (!to.length || to.some(a => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a))) throw new Error('Give the email address(es) to send to.');
    return { to, cc: (Array.isArray(x.cc) ? x.cc : String(x.cc || '').split(/[,;]/)).map(s => s.trim()).filter(Boolean), subject: String(x.subject || '').trim().slice(0, 300), text, account: x.account || '', inReplyTo: x.inReplyTo || '', references: Array.isArray(x.references) ? x.references : [] };
  }
  // 5.0: Instagram and Facebook: always a reply in a conversation Overwatch has read (Meta allows no first message).
  if (kind === 'instagram' || kind === 'facebook') {
    const thread = String(x.thread || '').slice(0, 200), name = String(x.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!thread || !name) throw new Error(`A ${KINDS[kind]} message can only be a reply in a conversation from Mail → Today.`);
    if (Buffer.byteLength(text, 'utf8') > 1000) throw new Error(`${KINDS[kind]} takes at most 1,000 characters in one message. Shorten it.`);
    return { to: [name], name, thread, text };
  }
  // 4.1: a reply to a chat you have (from WhatsApp → Today) goes to that chat by its name; no number is needed.
  const chat = String(x.chat || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (chat) return { to: [chat], chat, name: chat, text };
  const phone = fullPhone(x.phone || x.to);
  if (!/^\+?\d{8,15}$/.test(phone)) throw new Error('Give the WhatsApp number with its country code (for example +27 82 123 4567).');
  return { to: [phone], name: String(x.name || '').slice(0, 80), text };
}

// Add a prepared message. by: 'assistant' | 'scheduled' | 'you'.
function add(kind, input, { by = 'assistant', why = '' } = {}) {
  const item = { id: crypto.randomUUID(), kind, ...validate(kind, input), by, why: String(why || '').slice(0, 300), status: 'waiting', created: new Date().toISOString() };
  const list = load(); list.push(item); save(list);
  deps.privacy?.record({ purpose: 'action', destination: `${KINDS[kind]} to ${item.to.join(', ')}`, allowed: false, reason: `Waiting for your approval in Actions (prepared by ${by === 'you' ? 'you' : 'Overwatch'})`, kind });
  return item;
}
const peekList = () => { try { return load().map(seen); } catch { return []; } };   // for showing only: never saved back
const list = ({ all = false } = {}) => { const l = peekList().reverse(); return all ? l : l.filter(x => x.status === 'waiting'); };
const waiting = () => peekList().filter(x => x.status === 'waiting').length;
const running = new Set();   // being sent right now: no longer to be changed or rejected
const gone = new Map();   // 5.0: sent, but the list could not be saved afterwards (id → the sent item)
const MAYBE = 'Overwatch stopped while this was being sent, so it may have gone out. Look in the chat or your Sent mail first: approving again could send it a second time.';
// How an item is shown: one that was sent stays sent, and one that was being sent when the app stopped says so.
const seen = (x) => gone.get(x.id) || (x.status === 'waiting' && x.trying && !running.has(x.id) ? { ...x, error: MAYBE } : x);
function find(id) {
  if (gone.has(id)) throw new Error('That message was already sent.');
  const l = load(); const i = l.findIndex(x => x.id === id); if (i < 0) throw new Error('That item is no longer in Actions.');
  return { l, i };
}
function edit(id, fields) {
  const { l, i } = find(id);
  if (l[i].status !== 'waiting') throw new Error('Only waiting items can be changed.');
  if (running.has(id)) throw new Error('It is being sent, so it can no longer be changed.');
  l[i] = { ...l[i], ...validate(l[i].kind, { ...l[i], ...fields, to: fields.to ?? l[i].to }), edited: new Date().toISOString() };
  save(l); return l[i];
}
function reject(id) {
  const { l, i } = find(id);
  if (l[i].status !== 'waiting') throw new Error('It is not waiting any more.');
  if (running.has(id)) throw new Error('It is being sent, so it can no longer be rejected.');
  l[i].status = 'rejected'; l[i].done = new Date().toISOString(); save(l);
  deps.privacy?.record({ purpose: 'action', destination: `${KINDS[l[i].kind]} to ${l[i].to.join(', ')}`, allowed: false, reason: 'Rejected by you in Actions', kind: l[i].kind });
  return l[i];
}
// Your Approve: runs that one item. A failure keeps it waiting (with the reason) so you can try again or reject it.
async function approve(id) {
  let { l, i } = find(id);
  const item = l[i];
  if (item.status !== 'waiting') throw new Error('It is not waiting any more.');
  if (running.has(id)) throw new Error('It is being sent.');
  const dest = `${KINDS[item.kind]} to ${item.to.join(', ')}`;
  deps.privacy?.record({ purpose: 'action', destination: dest, allowed: true, reason: `Approved by you in Actions: ${(item.subject || item.text).slice(0, 120)}`, kind: item.kind });
  // 5.0: "being sent" is on disk before anything leaves. Without it, a message that went out just before the app
  // closed (or whose result could not be saved) was still "waiting" afterwards, and Approve sent it a second time.
  l[i] = { ...item, trying: new Date().toISOString(), error: '' };
  running.add(id);
  try {
    save(l);
    let result;
    try { result = await deps.executors[item.kind](item); }
    catch (e) {
      const reason = String(e?.message || e).slice(0, 300);
      deps.privacy?.record({ purpose: 'action', destination: dest, allowed: false, reason: `${e?.maybeSent ? 'Not confirmed' : 'Not sent'}: ${reason}`, kind: item.kind });
      ({ l, i } = find(id));
      l[i] = { ...l[i], trying: '', error: reason }; save(l);
      throw e;
    }
    const sent = { ...item, trying: '', status: 'sent', done: new Date().toISOString(), result: String(result?.note || 'Sent').slice(0, 300), error: '' };
    deps.privacy?.record({ purpose: 'action', destination: dest, allowed: true, reason: `Done: ${sent.result}`, kind: item.kind });
    try { ({ l, i } = find(id)); l[i] = sent; save(l); } catch (e) { gone.set(id, sent); console.error('[actions] sent, but the list could not be saved:', e?.message || e); }
    return sent;
  } finally { running.delete(id); }
}
// Old finished items are cleared after 30 days.
function prune(now = Date.now()) { try { save(load().filter(x => x.status === 'waiting' || now - Date.parse(x.done || x.created) < 30 * 86400000)); } catch (e) { console.error('[actions] clearing old items:', e?.message || e); } }

// ---------- WhatsApp Web ----------
// The page has no official API; the send link opens a chat with the text typed in, and the Send button is pressed
// once you approved. If you are not signed in, it says so (you sign in yourself, with the QR code).
const WA_STATE = String.raw`(() => {
  const q = (s) => document.querySelector(s);
  if (q('canvas[aria-label*="Scan" i], [data-ref] canvas, [data-testid="qrcode"]')) return 'signin';
  // 5.0: WhatsApp Web works in one window at a time. If it says it is open in another window, take it over here.
  if (/^\/inactive/.test(location.pathname)) return 'inactive';
  const here = [...document.querySelectorAll('button, [role="button"]')].find(b => /^use here$/i.test((b.textContent || '').trim()));
  if (here) { here.click(); return 'loading'; }
  if (q('[data-testid="popup-contents"], [data-animate-modal-popup="true"], [role="dialog"]') && /invalid|not on whatsapp|isn.t on whatsapp/i.test(document.body.innerText)) return 'bad-number';
  const send = q('button[aria-label="Send"], [data-testid="send"], span[data-icon="send"]');
  return send ? 'ready' : 'loading';
})()`;
const WA_SEND = String.raw`(() => { const b = document.querySelector('button[aria-label="Send"], [data-testid="send"], span[data-icon="send"]'); const el = b && (b.closest('button') || b); if (!el) return false; el.click(); return true; })()`;
const WA_SENT = String.raw`(() => { const box = document.querySelector('footer [contenteditable="true"], [data-testid="conversation-compose-box-input"]'); return !box || !box.innerText.trim(); })()`;
const WA_TYPED = String.raw`(() => { const box = document.querySelector('footer [contenteditable="true"], [data-testid="conversation-compose-box-input"]'); return box ? box.innerText : null; })()`;
// WhatsApp shows emoji as pictures and turns *stars*, lists and quotes into formatting, so the letters are compared
// (all of them, in order) and there may be no more digits than you approved.
const letters = (s) => String(s || '').normalize('NFC').replace(/[^\p{L}]+/gu, '').toLowerCase();
const digits = (s) => (String(s || '').match(/\p{N}/gu) || []).length;
const sameWords = (typed, text) => letters(typed) === letters(text) && digits(typed) <= digits(text);
// Send was pressed: it may well have gone out, so never "try again" without looking.
const notConfirmed = () => Object.assign(new Error('WhatsApp did not confirm sending, so it may have gone out. Look at the chat in the Browser page first: approving again could send it a second time.'), { maybeSent: true });
function waUrl(base, item) { return `${base.replace(/\/$/, '')}/send?phone=${encodeURIComponent((fullPhone(item.to[0]) || item.to[0]).replace('+', ''))}&text=${encodeURIComponent(item.text)}`; }
// Waits for the page to say something other than "loading". "inactive" (WhatsApp open in another window) is opened
// again, twice at most.
async function waWait(script, { open, url, run, wait, timeout }) {
  let state = 'loading', again = 0;
  for (let t = 0; t < timeout; t += 1000) {
    state = await run(script).catch(() => 'loading');
    if (state === 'inactive') { state = 'loading'; if (again++ < 2) await open(url); }
    if (state !== 'loading') break;
    await wait(1000);
  }
  return state;
}
// run(script) runs in the page; open(url) loads it in a browser tab. wait(ms) for tests.
async function whatsappSend(item, { base = 'https://web.whatsapp.com', open, run, wait = (ms) => new Promise(r => setTimeout(r, ms)), timeout = 60000 }) {
  const url = waUrl(base, item);
  await open(url);
  const state = await waWait(WA_STATE, { open, url, run, wait, timeout });
  if (state === 'signin') throw new Error('This computer is not signed in to WhatsApp yet. Press Sign in to WhatsApp and scan the code with your phone, then press Approve again.');
  if (state === 'bad-number') throw new Error(`WhatsApp does not know the number ${item.to[0]}. Check it, with its country code (for example +27 82 123 4567). Nothing was sent.`);
  if (state !== 'ready') throw new Error('WhatsApp Web did not open the chat in time. Nothing was sent.');
  // 5.0: what stands in the message box must be what you approved. Words left there from before would go out with it.
  const typed = await run(WA_TYPED).catch(() => null);
  if (typeof typed === 'string' && !sameWords(typed, item.text)) throw new Error('The message box in WhatsApp does not hold exactly the message you approved (there may be older text in it). Clear it in the Browser page, then press Approve again. Nothing was sent.');
  if (!await run(WA_SEND)) throw new Error('The Send button was not found. Nothing was sent.');
  for (let t = 0; t < 8000; t += 500) { if (await run(WA_SENT).catch(() => false)) return { note: `Sent on WhatsApp to ${item.name ? item.name + ' ' : ''}${item.to[0]}` }; await wait(500); }
  throw notConfirmed();
}

// 4.1: sending into an existing chat, found by its name in the chat list (the chat is opened, the text typed, Send
// pressed). insert(text) types into the focused message box as if from the keyboard.
const WA_LIST = String.raw`(() => {
  const q = (s) => document.querySelector(s);
  if (q('canvas[aria-label*="Scan" i], [data-ref] canvas, [data-testid="qrcode"]')) return 'signin';
  // 5.0: WhatsApp Web works in one window at a time. If it says it is open in another window, take it over here.
  if (/^\/inactive/.test(location.pathname)) return 'inactive';
  const here = [...document.querySelectorAll('button, [role="button"]')].find(b => /^use here$/i.test((b.textContent || '').trim()));
  if (here) { here.click(); return 'loading'; }
  return q('[aria-label="Chat list"], #pane-side') ? 'ready' : 'loading';
})()`;
const waOpenChat = (name) => String.raw`((name) => {
  const list = document.querySelector('[aria-label="Chat list"], #pane-side'); if (!list) return false;
  const rows = [...new Set([...list.querySelectorAll('span[title]')].filter(s => s.getAttribute('title') === name).map(s => s.closest('[role="listitem"], [role="row"], [tabindex]') || s))];
  const row = rows[0];
  if (!row) return false;
  if (rows.length > 1) return 'two';   // 5.0: two chats with the same name: the first one may be the wrong person
  for (const t of ['mousedown', 'mouseup', 'click']) row.dispatchEvent(new MouseEvent(t, { bubbles: true }));
  return true;
})(${JSON.stringify(name)})`;
const waChatOpen = (name) => String.raw`((name) => {
  const head = document.querySelector('#main header, [data-testid="conversation-header"]');
  const box = document.querySelector('footer [contenteditable="true"], [data-testid="conversation-compose-box-input"]');
  if (!head || !box) return false;
  if (![...head.querySelectorAll('span[title], span[dir]')].some(s => (s.getAttribute('title') || s.textContent) === name)) return false;
  if (box.innerText.trim()) return 'draft';   // 5.0: words already there would go out together with yours
  box.focus(); return true;
})(${JSON.stringify(name)})`;
async function whatsappSendToChat(item, { base = 'https://web.whatsapp.com', open, run, insert, wait = (ms) => new Promise(r => setTimeout(r, ms)), timeout = 60000 }) {
  await open(base);
  const state = await waWait(WA_LIST, { open, url: base, run, wait, timeout });
  if (state === 'signin') throw new Error('This computer is not signed in to WhatsApp yet. Press Sign in to WhatsApp and scan the code with your phone, then press Approve again.');
  if (state !== 'ready') throw new Error('WhatsApp Web did not open in time. Nothing was sent.');
  const opened = await run(waOpenChat(item.chat));
  if (opened === 'two') throw new Error(`There is more than one chat called "${item.chat}" in your chat list, so it is not certain who would get this. Send it from WhatsApp yourself. Nothing was sent.`);
  if (!opened) throw new Error(`No chat called "${item.chat}" is in your chat list. Nothing was sent.`);
  let ready = false;
  for (let t = 0; t < 10000 && !ready; t += 500) { ready = await run(waChatOpen(item.chat)).catch(() => false); if (!ready) await wait(500); }
  if (!ready) throw new Error(`The chat with ${item.chat} did not open. Nothing was sent.`);
  if (ready === 'draft') throw new Error(`There is already text in the message box of ${item.chat} (yours, or left from an earlier try). Clear or send it in WhatsApp, then press Approve again. Nothing was sent.`);
  await insert(item.text);
  let send = false;
  for (let t = 0; t < 5000 && !send; t += 250) { send = await run(WA_STATE).catch(() => '') === 'ready'; if (!send) await wait(250); }
  if (!send || !await run(WA_SEND)) throw new Error('The Send button was not found. Nothing was sent.');
  for (let t = 0; t < 8000; t += 500) { if (await run(WA_SENT).catch(() => false)) return { note: `Sent on WhatsApp to ${item.chat}` }; await wait(500); }
  throw notConfirmed();
}

module.exports = { init, add, list, waiting, edit, reject, approve, prune, whatsappSend, whatsappSendToChat, waUrl, phoneOf, fullPhone, KINDS, WA_STATE, WA_LIST };
