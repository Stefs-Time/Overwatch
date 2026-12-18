// 4.0 (PLAN-4 phase 4): Mail triage and follow-ups, from headers only, on this computer.
//   - classify: each inbox message goes in one pile: needs your reply, FYI, or clean-up (spam, newsletters).
//   - followUps: mail you sent that has had no answer. Younger than your limit it is "waiting on them"; older, it is
//     a follow-up to send (a "Needs you" card on Home). A reply in the thread (In-Reply-To / References), or a
//     message from that person with the same subject after yours, counts as an answer.
// Nothing here sends, moves or opens anything.
const DAY = 86400000;
const AUTO_SENDER = /^(no-?reply|do-?not-?reply|donotreply|notifications?|notify|alerts?|mailer-daemon|postmaster|bounce[s]?|automated|newsletters?|updates?)([+._-].*)?@/i;
const norm = (s) => String(s || '').toLowerCase().replace(/^\s*((re|fwd?|aw|sv|antw)\s*(\[\d+\])?\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim();
const lower = (list) => (list || []).map(x => String(x || '').toLowerCase()).filter(Boolean);
const daysBetween = (a, b) => Math.floor((new Date(b) - new Date(a)) / DAY);

// r: { from, fromName, subject, date, unread, flagged, answered, to[], cc[], list, auto, marketing, check }
// me: your addresses. Returns { pile: 'reply' | 'fyi' | 'cleanup' | null (your own mail), why }.
function classify(r, me, { now = Date.now(), replyDays = 14 } = {}) {
  const mine = new Set(lower(me));
  const from = String(r.from || '').toLowerCase(), to = lower(r.to), cc = lower(r.cc);
  if (mine.has(from)) return { pile: null, why: 'from you' };
  if (r.check && r.check.level && r.check.level !== 'clean' && !r.flagged) return { pile: 'cleanup', why: r.check.level === 'likely' ? 'looks like spam or phishing' : 'may be spam' };
  if (r.marketing || r.list) return { pile: 'cleanup', why: 'newsletter or marketing' };
  if (r.auto || AUTO_SENDER.test(from)) return { pile: 'fyi', why: 'an automatic message' };
  if (r.answered) return { pile: 'fyi', why: 'you replied' };
  const direct = to.some(a => mine.has(a));
  if (!direct && cc.some(a => mine.has(a))) return { pile: 'fyi', why: 'you are copied in' };
  if (!direct && !cc.some(a => mine.has(a))) return { pile: 'fyi', why: 'sent to a group or list' };
  if (to.length > 6) return { pile: 'fyi', why: `sent to ${to.length} people` };
  const age = daysBetween(r.date, now);
  if (age > replyDays) return { pile: 'fyi', why: `older than ${replyDays} days, not answered` };
  const asks = /\?|\b(please|can you|could you|would you|let me know|kindly|confirm|asap|urgent|by (mon|tues|wednes|thurs|fri|satur|sun)day|by tomorrow|deadline)\b/i.test(`${r.subject} ${r.preview || ''}`);
  return { pile: 'reply', why: [r.flagged ? 'flagged' : '', asks ? 'asks you something' : 'sent to you directly', r.unread ? 'unread' : ''].filter(Boolean).join(', ') };
}

// sent: [{ uid, date, to[], cc[], subject, messageId, references[] }] (your Sent folder);
// inbox: [{ date, from, subject, inReplyTo, references[] }]; state: { [messageId]: { done } | { until } }.
function followUps(sent, inbox, me, { days = 3, now = Date.now(), maxAgeDays = 60, state = {} } = {}) {
  const mine = new Set(lower(me));
  // The newest message you sent in each conversation is the one waiting (an earlier one was followed up already).
  const thread = (s) => `${norm(s.subject)}|${lower(s.to).filter(a => !mine.has(a)).sort().join(',')}`;
  const latest = new Map();
  for (const s of sent) {
    const people = lower(s.to).filter(a => !mine.has(a));
    if (!people.length || !s.messageId) continue;
    if (people.every(a => AUTO_SENDER.test(a))) continue;
    if (daysBetween(s.date, now) > maxAgeDays) continue;
    const k = thread(s), was = latest.get(k);
    if (!was || new Date(s.date) > new Date(was.date)) latest.set(k, s);
  }
  const waiting = [], due = [];
  for (const s of latest.values()) {
    const people = lower(s.to).filter(a => !mine.has(a)), ids = new Set([s.messageId, ...(s.references || [])].filter(Boolean));
    const answered = inbox.some(r => new Date(r.date) > new Date(s.date) && (ids.has(r.inReplyTo) || (r.references || []).some(x => x === s.messageId) || (people.includes(String(r.from || '').toLowerCase()) && norm(r.subject) === norm(s.subject))));
    if (answered) continue;
    const st = state[s.messageId] || {};
    if (st.done) continue;
    const item = { uid: s.uid, messageId: s.messageId, to: s.to, subject: s.subject, date: s.date, days: daysBetween(s.date, now) };
    if (st.until && new Date(st.until) > new Date(now)) { waiting.push({ ...item, snoozedUntil: st.until }); continue; }
    (item.days >= days ? due : waiting).push(item);
  }
  const byOld = (a, b) => new Date(a.date) - new Date(b.date);
  return { due: due.sort(byOld), waiting: waiting.sort(byOld) };
}

// One account's piles, newest first, with counts.
function piles(rows, me, opts = {}) {
  const out = { reply: [], fyi: [], cleanup: [] };
  for (const r of rows) { const c = classify(r, me, opts); if (c.pile) out[c.pile].push({ ...r, why: c.why }); }
  for (const k of Object.keys(out)) out[k].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return out;
}

module.exports = { classify, followUps, piles, norm, AUTO_SENDER };
