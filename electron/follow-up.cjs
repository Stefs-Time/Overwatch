// 5.0: Follow up. One list of who is waiting on you and who you are waiting on, across every channel Overwatch
// reads. It is made from what the stores already hold (the mail and WhatsApp brains, mail follow-ups, Actions): no
// model is asked and nothing goes online, so it is instant and says the same each time you look.
//
// Three kinds of row:
//   answer   someone wrote and is waiting for your answer (mail, WhatsApp);
//   approve  a reply you prepared waits in Actions for your approval (or its send failed and it is still there);
//   chase    you wrote, and there is no answer yet after the days you chose (mail follow-ups).
//
// A channel is one entry in CHANNELS and one block in compose(); another channel (Instagram, Facebook) is added the
// same way, with rows of the same shape, and the window needs no change.
const CHANNELS = { email: 'Email', whatsapp: 'WhatsApp' };
const KINDS = { answer: 'Waiting for your answer', approve: 'Waiting for your approval', chase: 'No answer yet' };
const DAY = 86400000;
const clip = (s, n = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const daysSince = (iso, now) => { const t = Date.parse(iso); return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : 0; };
// "today", "since yesterday", "3 days": how long it has waited, in words.
const waited = (days) => days <= 0 ? 'today' : days === 1 ? 'since yesterday' : `${days} days`;

// src: { mail (mailBrain.brief()), wa (waBrain.brief()), followUps ([{ subject, to, date, days, accountId }]),
//        actions (queue.list(): the waiting items), now }.
function compose(src = {}) {
  const now = src.now ? new Date(src.now).getTime() : Date.now();
  const rows = [];
  const add = (r) => rows.push({ priority: 1, failed: false, ...r, days: daysSince(r.since, now), waited: waited(daysSince(r.since, now)), channelLabel: CHANNELS[r.channel], kindLabel: KINDS[r.kind] });

  // A reply already waiting in Actions answers its mail or chat: that one shows once, as "waiting for your approval".
  const actions = Array.isArray(src.actions) ? src.actions.filter(a => a.status === 'waiting' && CHANNELS[a.kind]) : [];
  const answeredMail = new Set(actions.filter(a => a.kind === 'email' && a.inReplyTo).map(a => a.inReplyTo));
  const answeredChat = new Set(actions.filter(a => a.kind === 'whatsapp' && a.chat).map(a => a.chat));

  for (const m of (src.mail?.ready ? src.mail.needs : []) || []) {
    if (m.messageId && answeredMail.has(m.messageId)) continue;
    add({ id: `mail:${m.key}`, channel: 'email', kind: 'answer', who: m.fromName || m.from || 'Someone', text: clip(m.summary || m.subject), subject: clip(m.subject, 100), since: m.date, priority: m.priority || 1, go: { page: 'email', tab: 'today' } });
  }
  for (const c of src.wa?.needs || []) {
    if (answeredChat.has(c.name)) continue;
    add({ id: `wa:${c.name}`, channel: 'whatsapp', kind: 'answer', who: c.name, text: clip(c.summary || c.preview), subject: '', since: c.seen, priority: c.priority || 1, go: { page: 'email', tab: 'today', part: 'whatsapp' } });
  }
  for (const a of actions) {
    add({ id: `act:${a.id}`, channel: a.kind, kind: 'approve', who: a.chat || a.name || (a.to || []).join(', '), text: a.error ? `Not sent: ${clip(a.error, 120)}` : clip(a.text), subject: clip(a.subject, 100), since: a.created, failed: !!a.error, priority: a.error ? 3 : 2, go: { page: 'actions' } });
  }
  for (const f of src.followUps || []) {
    const to = Array.isArray(f.to) ? f.to.join(', ') : String(f.to || '');
    add({ id: `chase:${f.messageId || `${f.subject}|${f.date}`}`, channel: 'email', kind: 'chase', who: to || 'Someone', text: clip(f.subject), subject: '', since: f.date, priority: 1, go: { page: 'email', tab: 'triage' } });
  }

  // A send that failed and anything urgent come first; then people waiting on you, approvals, and people you wait
  // on; within each, the higher priority and then the longest wait.
  const rank = { answer: 0, approve: 1, chase: 2 };
  rows.sort((a, b) => (b.priority >= 3) - (a.priority >= 3) || b.failed - a.failed || rank[a.kind] - rank[b.kind] || b.priority - a.priority || b.days - a.days || a.who.localeCompare(b.who));
  const count = (f) => rows.filter(f).length;
  return {
    rows,
    channels: Object.entries(CHANNELS).map(([id, label]) => ({ id, label, n: count(r => r.channel === id) })),
    counts: { all: rows.length, answer: count(r => r.kind === 'answer'), approve: count(r => r.kind === 'approve'), chase: count(r => r.kind === 'chase'), urgent: count(r => r.priority >= 3), failed: count(r => r.failed) }
  };
}

// main.cjs passes its wrapped ipcMain and a function that gathers the stores (they live there).
function registerIpc(ipcMain, d = {}) {
  ipcMain.handle('follow:list', () => compose(d.sources()));
}
module.exports = { compose, registerIpc, CHANNELS, KINDS, waited };
