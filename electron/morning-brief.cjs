// 4.1 (PLAN-5 phase 4): the morning brief. One short page on Home: what needs you today across mail, WhatsApp,
// follow-ups, money and your calendar, built from what Overwatch already knows (the mail and WhatsApp stores, the
// follow-up list, Actions, business limits). No model is asked and nothing goes online, so it is instant, the same
// every time you look, and can be read aloud. At the time you choose, a Windows notification says it is ready.
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently

let file = '';
const DEFAULTS = { time: '', last: '', week: '', weekLast: '' };   // week: 'fri-16:00' | 'mon-08:00' | '' (4.1 beta 3)   // time: 'HH:MM' for the daily notification ('' = none); last: the day it was shown
function init(dataDir) { file = path.join(dataDir, 'morning-brief.json'); }
function settings() { return { ...DEFAULTS, ...safe.readJson(file, {}) }; }
function write(s) { safe.writeJson(file, s, 2); return s; }
function setSettings(input = {}) {
  const s = settings();
  if ('time' in input) {
    const t = String(input.time || '').trim();
    if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new Error('Give the time as HH:MM, for example 07:30.');
    s.time = t;
  }
  if ('week' in input) {
    const w = String(input.week || '');
    if (w && !/^(mon|fri|sun)-([01]\d|2[0-3]):[0-5]\d$/.test(w)) throw new Error('Choose when to hear about your week.');
    s.week = w;
  }
  return write(s);
}
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Is the daily notification due? Once a day, from the chosen time on (so a PC switched on later still gets it).
function due(at = new Date()) {
  const s = settings();
  if (!s.time || s.last === localDay(at)) return false;
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` >= s.time;
}
// Your week: once a week, on the day and from the time you chose.
const DAYS = { sun: 0, mon: 1, fri: 5 };
function weekDue(at = new Date()) {
  const s = settings();
  if (!s.week || s.weekLast === localDay(at)) return false;
  const [d, t] = s.week.split('-');
  return at.getDay() === DAYS[d] && `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` >= t;
}
function weekShown(at = new Date()) { const s = settings(); s.weekLast = localDay(at); write(s); }
function shown(at = new Date()) { const s = settings(); s.last = localDay(at); write(s); }

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (amount, currency) => { const n = Number(amount) || 0; const [w, c] = n.toFixed(n % 1 ? 2 : 0).split('.'); const txt = w.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (c ? '.' + c : ''); return !currency || currency === 'ZAR' ? `R ${txt}` : /^[$€£]$/.test(currency) ? `${currency}${txt}` : `${currency} ${txt}`; };
const list = (xs) => xs.length <= 1 ? (xs[0] || '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
const timeOf = (due) => /T\d{2}:\d{2}/.test(due) ? due.slice(11, 16) : '';

// The brief from the stores. src: { mail (mailBrain.brief()), wa (waBrain.brief() or null when WhatsApp reading is
// off), followUps: { due, top }, actions (waiting in Actions), limits ([{ name, crossed }]), pc (the PC report's
// warnings: [{ tone, text }]), now }.
// Each section is a heading, a line of plain text, up to three details, and where to go. spoken is the same, for voice.
function compose(src = {}) {
  const at = src.now ? new Date(src.now) : new Date();
  const today = localDay(at), tomorrow = localDay(new Date(at.getTime() + 86400000)), week = localDay(new Date(at.getTime() + 7 * 86400000));
  const sections = [];
  const add = (s) => sections.push(s);
  const m = src.mail?.ready ? src.mail : null;
  const docs = src.docs || { pay: [], owed: [], dates: [] };   // 4.1 phase 5: what your documents say
  const wa = src.wa || null;

  // Today's and tomorrow's dates first: the day's shape.
  const dates = [...(m?.dates || []), ...docs.dates.map(x => ({ text: x.party ? `${x.what} (${x.party})` : x.what, due: x.when, doc: true }))].filter(d => d.due.slice(0, 10) === today || d.due.slice(0, 10) === tomorrow);
  if (dates.length) {
    const t = dates.filter(d => d.due.slice(0, 10) === today), n = dates.filter(d => d.due.slice(0, 10) === tomorrow);
    add({ id: 'dates', icon: 'calendar', title: t.length ? `Today: ${plural(t.length, 'appointment')}` : `Tomorrow: ${plural(n.length, 'appointment')}`,
      text: [t.length ? `Today ${list(t.map(d => `${d.text}${timeOf(d.due) ? ` at ${timeOf(d.due)}` : ''}`))}.` : '', n.length ? `Tomorrow ${list(n.map(d => `${d.text}${timeOf(d.due) ? ` at ${timeOf(d.due)}` : ''}`))}.` : ''].filter(Boolean).join(' '),
      go: dates.every(d => d.doc) ? { page: 'documents' } : { page: 'email', tab: 'today' } });
  }
  // People waiting for you.
  const mailNeeds = m?.needs || [], waNeeds = wa?.needs || [];
  if (mailNeeds.length || waNeeds.length) {
    const urgent = mailNeeds.filter(x => x.priority >= 3).length + waNeeds.filter(x => x.priority >= 3).length;
    const who = [...mailNeeds.slice(0, 3).map(x => x.fromName || x.from), ...waNeeds.slice(0, 3).map(c => c.name)].filter(Boolean);
    const parts = [mailNeeds.length ? plural(mailNeeds.length, 'email') : '', waNeeds.length ? `${plural(waNeeds.length, 'WhatsApp chat')}` : ''].filter(Boolean);
    add({ id: 'people', icon: 'mail', tone: urgent ? 'warn' : '', title: `${list(parts)} ${mailNeeds.length + waNeeds.length === 1 ? 'needs' : 'need'} your answer${urgent ? ` (${urgent} urgent)` : ''}`,
      text: `From ${list([...new Set(who)].slice(0, 4))}.`, details: [...mailNeeds.slice(0, 3).map(x => x.summary || x.subject), ...waNeeds.slice(0, 2).map(c => c.summary || `${c.name}: ${c.preview}`)].filter(Boolean).slice(0, 4),
      go: mailNeeds.length ? { page: 'email', tab: 'today' } : { page: 'email', tab: 'today', part: 'whatsapp' } });
  }
  // Money: overdue and due this week.
  const bills = [...(m?.bills || []), ...docs.pay.map(d => ({ text: d.party || d.name, amount: d.total, currency: d.currency, due: d.due, doc: true }))].filter(b => b.due && b.due <= week).sort((a, b) => a.due.localeCompare(b.due));
  if (bills.length) {
    const over = bills.filter(b => b.due < today);
    const total = bills.filter(b => !b.currency || b.currency === 'ZAR').reduce((n, b) => n + (Number(b.amount) || 0), 0);
    add({ id: 'bills', icon: 'wallet', tone: over.length ? 'warn' : '', title: over.length ? `${plural(over.length, 'bill')} overdue` : `${plural(bills.length, 'bill')} due this week`,
      text: `${total ? `${money(total, 'ZAR')} in all. ` : ''}${list(bills.slice(0, 3).map(b => `${b.text} (${b.amount == null ? 'amount not clear' : money(b.amount, b.currency)}${b.due === today ? ', today' : ''})`))}.`, go: bills.every(b => b.doc) ? { page: 'documents' } : { page: 'email', tab: 'today' } });
  }
  // Bank details that changed since a sender's last invoice: said before you pay, whatever the due date.
  const odd = docs.pay.filter(d => d.bankChanged);
  if (odd.length) add({ id: 'bank', icon: 'alert', tone: 'warn', title: 'Check the bank details before you pay', text: `${list(odd.slice(0, 3).map(d => d.party || d.name))}: the bank account is not the one on their last invoice. Phone them first.`, go: { page: 'documents' } });
  const late = docs.owed.filter(d => d.overdue);
  if (late.length) add({ id: 'owed', icon: 'wallet', title: `${plural(late.length, 'invoice')} not paid to you yet`, text: `${list(late.slice(0, 3).map(d => `${d.party || d.name} (${d.total == null ? 'amount not clear' : money(d.total, d.currency)})`))}.`, go: { page: 'documents' } });
  // To-dos from mail and chats, overdue first.
  const tasks = [...(m?.tasks || []), ...(wa?.tasks || []).map(t => ({ ...t, overdue: !!t.due && t.due < today }))];
  if (tasks.length) {
    const over = tasks.filter(t => t.overdue).length, soon = tasks.filter(t => t.due && t.due.slice(0, 10) <= tomorrow);
    add({ id: 'tasks', icon: 'check', tone: over ? 'warn' : '', title: `${plural(tasks.length, 'thing')} to do${over ? ` (${over} overdue)` : ''}`,
      text: `${list((soon.length ? soon : tasks).slice(0, 3).map(t => t.text.replace(/\.$/, '')))}.`, go: { page: 'email', tab: 'today' } });
  }
  // Mail you sent that has had no answer.
  if (src.followUps?.due) add({ id: 'follow', icon: 'mail', title: `${plural(src.followUps.due, 'follow-up')} due`, text: `No answer yet: ${list((src.followUps.top || []).slice(0, 3).map(t => `${t.subject} (${t.days} days)`))}.`, go: { page: 'email', tab: 'triage' } });
  // Waiting for your approval.
  if (src.actions) add({ id: 'actions', icon: 'send', title: `${plural(src.actions, 'message')} waiting for your approval`, text: 'Prepared and ready in Actions; nothing is sent until you approve it.', go: { page: 'actions' } });
  // This PC: a failing disk, a full drive, crashes (from the last PC report; nothing is checked now).
  const pc = src.pc || [];
  if (pc.length) add({ id: 'pc', icon: 'monitor', tone: pc.some(w => w.tone === 'bad') ? 'warn' : '', title: `${plural(pc.length, 'thing')} to check on this PC`, text: pc.slice(0, 2).map(w => w.text).join(' '), go: { page: 'home', system: 'report' } });
  // Business limits crossed.
  for (const a of (src.limits || []).slice(0, 2)) add({ id: `limit-${a.name}`, icon: 'database', tone: 'warn', title: `${a.name}: ${a.crossed} over your limit`, text: a.text || '', go: { page: 'data' } });

  const hour = at.getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const quiet = !sections.length;
  const fyi = (m?.counts?.quiet || 0) + (wa?.other?.length || 0);
  const title = quiet ? `${hello}. Nothing needs you right now.` : `${hello}. ${plural(sections.length, 'thing')} for today.`;
  const sub = [m?.counts?.read ? `${plural(m.counts.read, 'email')} read` : '', wa ? `${plural(wa.counts?.unread || 0, 'unread WhatsApp message')}` : '', fyi ? `${fyi} you can skip` : ''].filter(Boolean).join(' · ');
  const spoken = [title, ...sections.map(s => `${s.title}. ${s.text}`)].join(' ').replace(/\s+/g, ' ').slice(0, 1800);
  return { title, sub, sections, spoken, quiet, day: today, at: at.toISOString() };
}
// 4.1 beta 3: Your week. A look back at the last seven days and ahead at the next seven, from the stores (no model):
// money paid and received, what was dealt with, what slipped, and what is coming. src: { mail, mailWeek, wa, waWeek,
// docs, docWeek, sent (messages sent from Actions this week), now }.
function composeWeek(src = {}) {
  const at = src.now ? new Date(src.now) : new Date();
  const today = localDay(at), next = localDay(new Date(at.getTime() + 7 * 86400000)), old = new Date(at.getTime() - 3 * 86400000).toISOString();
  const sections = [], add = (s) => sections.push(s);
  const m = src.mail?.ready ? src.mail : null, wa = src.wa || null, docs = src.docs || { pay: [], owed: [], dates: [] };
  const mw = src.mailWeek || {}, ww = src.waWeek || {}, dw = src.docWeek || { paid: [], received: [] };
  const sum = (xs) => { const by = {}; for (const x of xs) if (x.amount != null) by[x.currency || 'ZAR'] = (by[x.currency || 'ZAR'] || 0) + Number(x.amount); return Object.entries(by).map(([c, n]) => money(n, c)); };
  // Money in and out.
  const paid = [...(mw.paid || []), ...dw.paid.map(d => ({ amount: d.total, currency: d.currency }))], got = dw.received.map(d => ({ amount: d.total, currency: d.currency }));
  if (paid.length || got.length) add({ id: 'money', icon: 'wallet', title: 'Money this week', text: [paid.length ? `You paid ${plural(paid.length, 'bill')}${sum(paid).length ? ` (${list(sum(paid))})` : ''}.` : '', got.length ? `You were paid for ${plural(got.length, 'invoice')}${sum(got).length ? ` (${list(sum(got))})` : ''}.` : ''].filter(Boolean).join(' '), go: { page: 'documents' } });
  // Still owed to you.
  const owed = docs.owed || [];
  if (owed.length) {
    const late = owed.filter(d => d.overdue);
    add({ id: 'owed', icon: 'wallet', tone: late.length ? 'warn' : '', title: `${plural(owed.length, 'invoice')} not paid to you yet`, text: `${sum(owed.map(d => ({ amount: d.total, currency: d.currency }))).join(' and ') || 'Amounts not clear'}${late.length ? `, ${late.length} overdue: ${list(late.slice(0, 3).map(d => d.party || d.name))}` : ''}. Chase them from Documents.`, go: { page: 'documents' } });
  }
  // What you dealt with.
  const done = [mw.handled ? plural(mw.handled, 'email') + ' dealt with' : '', ww.handled ? plural(ww.handled, 'WhatsApp chat') + ' answered or put away' : '', (mw.tasksDone || 0) + (ww.tasksDone || 0) ? plural((mw.tasksDone || 0) + (ww.tasksDone || 0), 'to-do') + ' done' : '', src.sent ? plural(src.sent, 'message') + ' sent from Actions' : ''].filter(Boolean);
  if (done.length) add({ id: 'done', icon: 'check', title: 'Done this week', text: `${list(done)}.`, go: { page: 'email', tab: 'today' } });
  // What slipped: people waiting more than three days, overdue to-dos and bills.
  const waiting = (m?.needs || []).filter(x => x.date && x.date < old);
  const lateTasks = [...(m?.tasks || []).filter(t => t.overdue), ...(wa?.tasks || []).filter(t => t.due && t.due < today)];
  const lateBills = [...(m?.bills || []).filter(b => b.overdue), ...docs.pay.filter(d => d.overdue)];
  const slip = [waiting.length ? `${plural(waiting.length, 'person', 'people')} waiting more than three days for your answer (${list([...new Set(waiting.slice(0, 3).map(x => x.fromName || x.from))])})` : '', lateTasks.length ? `${plural(lateTasks.length, 'to-do')} overdue` : '', lateBills.length ? `${plural(lateBills.length, 'bill')} overdue` : ''].filter(Boolean);
  if (slip.length) add({ id: 'slip', icon: 'alert', tone: 'warn', title: 'Slipping', text: `${slip.join('; ')}.`, go: waiting.length || lateTasks.length ? { page: 'email', tab: 'today' } : { page: 'documents' } });
  // The week ahead.
  const bills = [...(m?.bills || []), ...docs.pay.map(d => ({ amount: d.total, currency: d.currency, due: d.due }))].filter(b => b.due && b.due >= today && b.due <= next);
  const dates = [...(m?.dates || []).map(d => ({ text: d.text, due: d.due })), ...(docs.dates || []).map(x => ({ text: x.party ? `${x.what} (${x.party})` : x.what, due: x.when }))].filter(d => d.due.slice(0, 10) >= today && d.due.slice(0, 10) <= next).sort((a, b) => a.due.localeCompare(b.due));
  if (bills.length || dates.length) add({ id: 'ahead', icon: 'calendar', title: 'The week ahead', text: [dates.length ? `${list(dates.slice(0, 3).map(d => `${d.text} on ${new Date(`${d.due.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })}`))}${dates.length > 3 ? ` and ${dates.length - 3} more` : ''}.` : '', bills.length ? `${plural(bills.length, 'bill')} to pay${sum(bills).length ? `: ${list(sum(bills))}` : ''}.` : ''].filter(Boolean).join(' '), go: { page: 'email', tab: 'today' } });
  const title = sections.length ? 'Your week' : 'Your week: nothing to report yet.';
  const spoken = [title, ...sections.map(s => `${s.title}. ${s.text}`)].join(' ').replace(/\s+/g, ' ').slice(0, 1800);
  return { title, sub: [mw.read ? `${plural(mw.read, 'email')} read` : '', dw.read ? `${plural(dw.read, 'document')} read` : ''].filter(Boolean).join(' · '), sections, spoken, quiet: !sections.length, from: localDay(new Date(at.getTime() - 7 * 86400000)), to: today };
}
// One line for the notification.
function headline(b) { return b.quiet ? 'Nothing needs you right now.' : b.sections.slice(0, 3).map(s => s.title).join(' · '); }

module.exports = { init, settings, setSettings, due, shown, weekDue, weekShown, compose, composeWeek, headline, localDay };
