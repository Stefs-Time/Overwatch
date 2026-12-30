// ---------- 4.1 (PLAN-5 phase 1): Mail → Today ----------
// Your mail, read for you: what needs you (summed up, with replies ready to pick), what to do, what to pay, what is
// coming up, and the rest in a line each. Everything here is read from the mail brain's store on this computer, so it
// opens at once; the model read each email once, in the background. Reply in a row goes through the emails that need
// you one after another: a draft in your voice is ready for each, and nothing is sent until you press Send.
const mailToday = { brief: null, row: null, off: null };
// R 1 845.60, the same everywhere (the calendar file too), whatever the PC's own number format.
const tdMoney = (amount, currency) => { const n = Number(amount) || 0; const [w, c] = n.toFixed(n % 1 ? 2 : 0).split('.'); const txt = w.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (c ? '.' + c : ''); return currency === 'ZAR' || !currency ? `R ${txt}` : /^[$€£]$/.test(currency) ? `${currency}${txt}` : `${currency} ${txt}`; };
const tdDue = (d) => { if (!d) return ''; const t = new Date(d.length > 10 ? d : `${d}T12:00`); if (isNaN(t)) return ''; const days = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);   // 4.1: your own day, not London's
  const word = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days < 0 ? `${-days} days ago` : days < 7 ? t.toLocaleDateString('en-ZA', { weekday: 'long' }) : t.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' }); return d.length > 10 ? `${word} ${t.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}` : word; };
const TD_PRIORITY = ['', '', 'High', 'Urgent'];
const tdWho = (m) => esc(m.fromName || m.from || '');

// 4.1: parts you opened or closed stay that way when the page refreshes itself.
const foldName = (d) => (d.querySelector('summary')?.textContent || '').replace(/\d+/g, '').trim();
function folds(host) { return new Map([...host.querySelectorAll('details')].map(d => [foldName(d), d.open])); }
function refold(host, was) { host.querySelectorAll('details').forEach(d => { const open = was.get(foldName(d)); if (open !== undefined) d.open = open; }); }
// "at 14:02", or with the day when it was not today.
const tdAt = (at) => { const d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? `at ${time}` : `on ${d.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short' })} at ${time}`; };
async function renderToday() {
  const host = $('#tdBody'); if (!host) return;
  renderWaToday();   // 4.1 phase 3: WhatsApp below the mail, on its own
  renderSocialToday();   // 5.0: Instagram and Facebook below that
  if (!imapAccounts().length) { host.innerHTML = '<p class="empty-note">Add an account with an incoming (IMAP) server under Accounts &amp; rules, and Overwatch reads your new mail for you.</p>'; return; }
  let b, st;
  try { [b, st] = await Promise.all([desktop.email.brief({}), desktop.email.brainStatus()]); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(mailErr(e))}</p>`; return; }
  mailToday.brief = b;
  tdSettingsShow(st);
  tdStatusShow(st);
  const c = b.counts || {};
  tdCount(c.needs || 0);
  if (!b.ready || !c.read) { host.innerHTML = `<p class="empty-note">Nothing read yet. Press <b>Read new mail now</b>: Overwatch reads your newest mail (the last two weeks) once, on this computer, and keeps what it found here.</p>`; return; }
  const sec = (id, title, note, body, n, open = true) => `<section class="mt-sec td-sec" data-td="${id}"><details ${open ? 'open' : ''}><summary><b>${title}</b> <span class="mt-n">${n}</span>${note ? ` <small>${note}</small>` : ''}</summary>${body}</details></section>`;
  const none = (t) => `<p class="mt-empty">${t}</p>`;
  const needRow = (m, i) => `<li class="td-card${m.priority >= 3 ? ' urgent' : m.priority === 2 ? ' high' : ''}" data-key="${esc(m.key)}">
      <div class="td-top">${TD_PRIORITY[m.priority] ? `<span class="td-chip">${TD_PRIORITY[m.priority]}</span>` : ''}<b>${tdWho(m)}</b><span class="td-subj">${esc(m.subject)}</span><small>${mailDate(m.date)}</small></div>
      <p class="td-sum">${m.summary ? esc(m.summary) : '<i>Not summed up (the model could not read it). Open it to read it yourself.</i>'}</p>
      ${m.items.filter(x => x.type === 'task' && !x.done).length ? `<ul class="td-asks">${m.items.filter(x => x.type === 'task' && !x.done).map(x => `<li>${esc(x.text)}${x.due ? ` <small>· ${esc(tdDue(x.due))}</small>` : ''}</li>`).join('')}</ul>` : ''}
      <div class="td-replies">${m.replies.map((r, j) => `<button type="button" class="td-quick" data-td-quick="${i}:${j}" title="The email writer turns this into a reply in your voice; you check it before sending">${esc(r)}</button>`).join('')}<button type="button" class="td-quick own" data-td-own="${i}">Write my own…</button></div>
      <div class="mt-act"><button type="button" data-td-open="${i}">Open</button><button type="button" data-td-thread="${i}">Conversation</button><button type="button" data-td-later="${i}" title="Back in this list tomorrow at 08:00">Tomorrow</button><button type="button" data-td-done="${i}" title="No reply needed">Done</button></div>
      <div class="td-thread hidden"></div></li>`;
  const itemRow = (x, label) => `<li data-item="${x.id}"><label class="check"><input type="checkbox" data-td-item="${x.id}"> <span><b>${label(x)}</b><small>${x.due ? `<span class="${x.overdue ? 'td-late' : ''}">${x.overdue ? 'Overdue: ' : 'Due '}${esc(tdDue(x.due))}</span> · ` : ''}from ${tdWho(x)}: ${esc(x.subject)}</small></span></label>${x.due ? `<button type="button" class="link-btn" data-td-cal="${x.id}" title="A reminder in your own calendar app, the evening before">Remind me</button>` : ''}<button type="button" class="link-btn" data-td-src="${esc(x.key)}">Email</button></li>`;
  const dateRow = (x) => `<li><span><b>${esc(tdDue(x.due))}</b> ${esc(x.text)}<small>from ${tdWho(x)}: ${esc(x.subject)}</small></span><span class="mt-act"><button type="button" class="link-btn" data-td-cal="${x.id}" title="Opens it in your own calendar app">Add to calendar</button><button type="button" class="link-btn" data-td-src="${esc(x.key)}">Email</button><button type="button" class="link-btn" data-td-gone="${x.id}" title="Remove from the list">Remove</button></span></li>`;
  const fyiRow = (m) => `<li><span><b>${tdWho(m)}</b> ${esc(m.summary)}<small>${esc(m.subject)} · ${mailDate(m.date)}</small></span><span class="mt-act"><button type="button" class="link-btn" data-td-src="${esc(m.key)}">Email</button></span></li>`;
  const head = [c.needs ? `<b>${plural(c.needs, 'email')}</b> need${c.needs === 1 ? 's' : ''} you${c.urgent ? ` (${c.urgent} urgent)` : ''}` : 'Nothing waiting on you', c.overdue ? `<b class="td-late">${c.overdue} overdue</b>` : '', c.dueSoon ? `<b>${plural(c.dueSoon, 'bill')}</b> due this week` : '', c.dates ? `<b>${plural(c.dates, 'date')}</b> this week` : '', c.quiet ? `${c.quiet} newsletters and notices kept out of your way` : ''].filter(Boolean).join(' · ');
  const was = folds(host);
  const threads = new Set([...host.querySelectorAll('.td-thread:not(.hidden)')].map(x => x.closest('.td-card').dataset.key));
  host.innerHTML = `<p class="mt-head">${head}.</p>`
    + sec('needs', 'Needs you', 'read and summed up; pick a reply and the writer does the rest', b.needs.length ? `${b.needs.length > 1 ? '<p class="td-row-start"><button type="button" class="primary" id="tdInRow">Reply in a row</button> <small>one after another, a draft ready for each</small></p>' : ''}<ul class="mt-list td-list">${b.needs.map(needRow).join('')}</ul>` : none('Nobody is waiting on a reply from you.'), b.needs.length)
    + sec('tasks', 'To do', 'asked of you in your mail', b.tasks.length ? `<ul class="mt-list td-items">${b.tasks.map(x => itemRow(x, y => esc(y.text))).join('')}</ul>` : none('Nothing asked of you.'), b.tasks.length)
    + sec('bills', 'To pay', 'amounts found in your mail; tick when paid (Overwatch never pays anything)', b.bills.length ? `<ul class="mt-list td-items">${b.bills.map(x => itemRow(x, y => `${esc(tdMoney(y.amount, y.currency))} ${esc(y.text)}`)).join('')}</ul>` : none('No bills found.'), b.bills.length)
    + sec('dates', 'Coming up', 'meetings, appointments and deadlines', b.dates.length ? `<ul class="mt-list">${b.dates.map(dateRow).join('')}</ul>` : none('Nothing coming up.'), b.dates.length)
    + sec('fyi', 'For your information', 'no reply needed', b.fyi.length ? `<ul class="mt-list">${b.fyi.map(fyiRow).join('')}</ul>` : none('Nothing else.'), b.fyi.length, false);
  refold(host, was);
  // 4.1 phase 5: payments found in your documents are on the Documents page.
  if (b.papers) host.querySelector('[data-td="bills"] details')?.insertAdjacentHTML('beforeend', `<p><button type="button" class="link-btn" id="tdPapers">${b.papers} more to pay in Documents</button></p>`);
  if ($('#tdPapers')) $('#tdPapers').onclick = () => showPage('documents');
  const bind = (attr, fn) => host.querySelectorAll(`[${attr}]`).forEach(el => el.onclick = (e) => fn(el.getAttribute(attr), el, e));
  bind('data-td-quick', (v, el) => { const [i, j] = v.split(':').map(Number); tdReply(b.needs[i], b.needs[i].replies[j], el); });
  bind('data-td-own', (i, el) => tdReply(b.needs[Number(i)], undefined, el));
  bind('data-td-open', (i) => mtOpen(b.needs[Number(i)]));
  bind('data-td-thread', (i, el) => tdThread(b.needs[Number(i)], el));
  bind('data-td-later', (i) => tdMark(b.needs[Number(i)], { later: 1 }, 'Back tomorrow at 08:00'));
  bind('data-td-done', (i) => tdMark(b.needs[Number(i)], { state: 'done' }, 'Done'));
  bind('data-td-src', (key) => { const all = [...b.needs, ...b.fyi]; const m = all.find(x => x.key === key) || [...b.tasks, ...b.bills, ...b.dates].find(x => x.key === key); if (m) mtOpen(m); });
  bind('data-td-gone', (id) => tdItem(Number(id), 'Removed'));
  bind('data-td-cal', (id, el) => tdCalendar(Number(id), el));
  host.querySelectorAll('[data-td-item]').forEach(el => el.onchange = () => el.checked && tdItem(Number(el.dataset.tdItem), 'Ticked off', el));
  $('#tdInRow') && ($('#tdInRow').onclick = () => tdRowStart());
  host.querySelectorAll('.td-card').forEach(el => { if (threads.has(el.dataset.key)) el.querySelector('[data-td-thread]')?.click(); });
}
// 4.1 phase 2: a date or bill into your own calendar app (an .ics file Windows opens with Outlook or Calendar).
async function tdCalendar(id, btn) {
  if (btn) btn.disabled = true;
  try { await desktop.email.calendar({ id }); mailStatus('Opened in your calendar app. Save it there to keep it.', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); }
  if (btn) btn.disabled = false;
}
function tdCount(n) { const el = $('#mailTodayCount'); if (el) { el.textContent = n; el.classList.toggle('hidden', !n); } }
function tdStatusShow(st) {
  const el = $('#tdStatus'); if (!el) return;
  const parts = [`${plural(st.byModel, 'email')} read and summed up`];
  if (st.waiting) parts.push(`${st.waiting} waiting to be read${st.working ? ' (reading now)' : ''}`);
  if (st.lastError && st.waiting) parts.push(`last problem: ${st.lastError}`);
  el.textContent = parts.join(' · ');
}
function tdSettingsShow(st) {
  if ($('#tdEvery')) $('#tdEvery').value = String(st.settings.every);
  const dir = st.settings.billFolder || '';
  if ($('#tdBillFolder')) { $('#tdBillFolder').textContent = dir || 'no folder yet'; $('#tdBillFolder').title = dir; $('#tdBillOpen').classList.toggle('hidden', !dir); $('#tdBillStop').classList.toggle('hidden', !dir); $('#tdBillPick').textContent = dir ? 'Change…' : 'Choose…'; }
}
async function tdRun() {
  const btn = $('#tdRun'); btn.disabled = true; btn.textContent = 'Reading…';
  mailStatus('Checking for new mail; the model reads what is new, one email at a time…');
  try { const st = await desktop.email.brainRun({}); mailStatus(st.waiting ? `${st.waiting} still waiting: ${st.lastError || 'the model is busy'}` : 'Your mail is read', st.waiting ? 'warn' : 'ok'); }
  catch (e) { mailStatus(mailErr(e), 'err'); }
  btn.disabled = false; btn.textContent = 'Read new mail now';
  renderToday();
}
async function tdMark(m, what, said) {
  try { await desktop.email.brainMark({ key: m.key, ...what }); mailStatus(`${said}: ${m.subject}`, 'ok'); renderToday(); } catch (e) { mailStatus(mailErr(e), 'err'); }
}
async function tdItem(id, said, box) {
  try { await desktop.email.brainItem({ id, done: true }); mailStatus(said, 'ok'); renderToday(); } catch (e) { if (box) box.checked = false; mailStatus(mailErr(e), 'err'); }
}
// The conversation at a glance: each email in it, a line each, from the stored cards (no model).
async function tdThread(m, btn) {
  const box = btn.closest('.td-card').querySelector('.td-thread');
  if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
  try {
    const list = await desktop.email.brainThread(m.key);
    box.innerHTML = list.length > 1 ? `<ol>${list.map(x => `<li><b>${tdWho(x)}</b> <small>${mailDate(x.date)}</small> ${esc(x.summary || x.subject)}</li>`).join('')}</ol>` : '<p class="mt-empty">This is the only email in the conversation so far.</p>';
    box.classList.remove('hidden');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
}
// A quick reply (or your own points) goes to the email writer; the draft opens in Write as a reply in the thread.
async function tdReply(m, points, btn) {
  if (btn) btn.disabled = true;
  try { const full = await desktop.email.read({ account: m.accountId, folder: m.folder, uid: m.uid }); await draftReply({ ...m, ...full, accountId: m.accountId, folder: m.folder, uid: m.uid }, points); }
  catch (e) { mailStatus(mailErr(e), 'err'); }
  if (btn) btn.disabled = false;
}
// A message open in Mail shows what the brain found, when it has read it.
async function showBrainCard(m) {
  const box = $('#mailBrainCard'); if (!box || !desktop.email.brainCard) return;
  let c = null; try { c = await desktop.email.brainCard({ accountId: m.accountId, messageId: m.messageId, folder: m.folder, uid: m.uid }); } catch {}
  if (!c || !c.summary || mail.open?.uid !== m.uid || mail.open?.folder !== m.folder || mail.open?.accountId !== m.accountId) { box.innerHTML = ''; return; }
  const items = c.items.filter(x => !x.done);
  box.innerHTML = `<div class="td-inline"><b>In short:</b> ${esc(c.summary)}${items.length ? `<ul>${items.map(x => `<li>${x.type === 'bill' ? `Pay ${esc(tdMoney(x.amount, x.currency))}: ` : x.type === 'date' ? `${esc(tdDue(x.due))}: ` : ''}${esc(x.text)}${x.due && x.type !== 'date' ? ` <small>(${esc(tdDue(x.due))})</small>` : ''}</li>`).join('')}</ul>` : ''}</div>`;
}

// ---------- Reply in a row ----------
// One email at a time: its summary, the email itself (folded), and a draft in your voice that you can edit. Send asks
// Windows to confirm, like every email; Skip leaves it for later; Done means no reply is needed. The next draft is
// written while you read the current one.
function tdRowStart() {
  const list = (mailToday.brief?.needs || []).slice();
  if (!list.length) return;
  mailToday.row = { list, i: 0, drafts: new Map() };
  $('#tdRow').classList.remove('hidden'); $('#tdBody').classList.add('hidden');
  tdRowShow();
}
// What you typed or changed in this reply is asked about before it goes.
function tdRowMayGo() { const r = mailToday.row, box = $('#tdRowBody'); return !r || !box || !box.value.trim() || box.value === (r.given ?? '') || window.confirm('Leave this email? The reply you typed here is not kept.'); }
function tdRowStop() { if (!tdRowMayGo()) return; mailToday.row = null; $('#tdRow').classList.add('hidden'); $('#tdBody').classList.remove('hidden'); renderToday(); }
function tdDraftFor(m, points) {
  const key = `${m.key}|${points || ''}`, drafts = mailToday.row.drafts;
  if (!drafts.has(key)) drafts.set(key, (async () => {
    const full = await desktop.email.read({ account: m.accountId, folder: m.folder, uid: m.uid });
    // 4.1: the writer can fail and the email still be answered by hand.
    try { return { full, w: await desktop.email.write({ account: m.accountId, folder: m.folder, uid: m.uid, points: points || '' }) }; }
    catch (e) { drafts.delete(key); return { full, error: mailErr(e) }; }
  })().catch(e => { drafts.delete(key); throw e; }));
  return drafts.get(key);
}
async function tdRowShow(points) {
  const r = mailToday.row; if (!r) return;
  if (r.i >= r.list.length) { $('#tdRow').innerHTML = `<div class="td-row-done"><h3>All done</h3><p>You went through ${plural(r.list.length, 'email')}.</p><button type="button" class="primary" id="tdRowBack">Back to Today</button></div>`; $('#tdRowBack').onclick = tdRowStop; return; }
  const m = r.list[r.i], at = r.i, turn = r.turn = (r.turn || 0) + 1;
  r.given = '';
  const here = () => mailToday.row === r && r.i === at && r.turn === turn;
  const next = () => { if (here()) { r.i++; tdRowShow(); } };    // a double click goes on by one, not two
  $('#tdRow').innerHTML = `<header class="td-row-head"><b>${r.i + 1} of ${r.list.length}</b><span><b>${tdWho(m)}</b> · ${esc(m.subject)}</span><button type="button" class="link-btn" id="tdRowExit">Stop</button></header>
    <p class="td-sum">${esc(m.summary || 'Not summed up.')}</p>
    <details class="td-orig"><summary>The email</summary><pre class="mail-text" id="tdRowOrig">Opening…</pre></details>
    <div class="td-replies">${m.replies.map((x, j) => `<button type="button" class="td-quick" data-row-quick="${j}">${esc(x)}</button>`).join('')}</div>
    <label class="field"><span>Your reply to ${esc(m.fromName || m.from)}</span><textarea id="tdRowBody" rows="9" placeholder="The writer is drafting a reply in your voice…" disabled></textarea></label>
    <p class="mail-writer-note" id="tdRowNote"></p>
    <div class="button-row"><button type="button" class="secondary" id="tdRowSkip">Skip</button><button type="button" class="secondary" id="tdRowDone" title="No reply needed">Done, no reply</button><button type="button" class="primary" id="tdRowSend" disabled>Send</button></div>`;
  $('#tdRowExit').onclick = tdRowStop;
  $('#tdRowSkip').onclick = () => { if (tdRowMayGo()) next(); };
  $('#tdRowDone').onclick = async (e) => { if (!tdRowMayGo()) return; e.target.disabled = true; try { await desktop.email.brainMark({ key: m.key, state: 'done' }); next(); } catch (err) { e.target.disabled = false; mailStatus(mailErr(err), 'err'); } };
  $$('#tdRow [data-row-quick]').forEach(b => b.onclick = () => { if (tdRowMayGo()) tdRowShow(m.replies[Number(b.dataset.rowQuick)]); });
  // The next one is drafted meanwhile, so it is ready when you get there.
  if (r.list[r.i + 1]) tdDraftFor(r.list[r.i + 1]).catch(() => {});
  let got;
  try { got = await tdDraftFor(m, points); } catch (e) { if (!here()) return; $('#tdRowNote').textContent = `${mailErr(e)} This email could not be opened, so it cannot be answered here now: Skip leaves it for later.`; $('#tdRowOrig').textContent = '(could not be opened)'; $('#tdRowBody').placeholder = ''; return; }
  if (!here()) return;
  $('#tdRowOrig').textContent = got.full.text || '(no text)';
  $('#tdRowBody').value = r.given = got.w?.body || ''; $('#tdRowBody').disabled = false; $('#tdRowBody').placeholder = 'Write your reply here.';
  $('#tdRowNote').textContent = got.w ? writerNote(got.w) : `No draft: ${got.error} Write your own reply; Send works as usual.`;
  $('#tdRowSend').disabled = false;
  $('#tdRowSend').onclick = async () => {
    if (!$('#tdRowBody').value.trim()) { mailStatus('Write your reply first.', 'warn'); $('#tdRowBody').focus(); return; }
    const full = got.full;
    const base = String(full.subject || m.subject || '').replace(/^((re|fwd?|aw|sv):\s*)+/i, '');
    const out = { account: m.accountId, to: (full.replyTo?.length ? full.replyTo : [full.from]).join(', '), cc: '', subject: `Re: ${base}`, body: $('#tdRowBody').value + quote(full), inReplyTo: full.messageId || '', references: [...(full.references || []), full.messageId].filter(Boolean) };
    $$('#tdRow button').forEach(b => b.disabled = true); $('#tdRowBody').readOnly = true; mailStatus('Sending…');
    try { const sent = await desktop.email.send(out); toast(sent?.note || `Reply sent to ${out.to}`); mailStatus(`Sent to ${out.to}`, 'ok'); next(); }
    catch (e) { const msg = mailErr(e); mailStatus(msg, msg === 'Not sent.' ? 'warn' : 'err'); if (here()) { $$('#tdRow button').forEach(b => b.disabled = false); $('#tdRowBody').readOnly = false; } }
  };
}

if (desktop?.email) {
  $('#tdRun').onclick = tdRun;
  $('#tdEvery').onchange = async () => { try { await desktop.email.brainSettings({ every: Number($('#tdEvery').value) }); mailStatus(Number($('#tdEvery').value) ? `Checking for new mail every ${$('#tdEvery').selectedOptions[0].textContent.replace(/^every /, '')} while Overwatch is open` : 'New mail is read when you open Mail or press Read new mail now', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); } };
  $('#tdBillPick').onclick = async () => { try { const s = await desktop.email.pickBillFolder(); tdSettingsShow({ settings: s }); if (s.billFolder) mailStatus('PDFs and pictures attached to bills and receipts are saved there by themselves, a folder per month', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); } };
  $('#tdBillOpen').onclick = () => desktop.email.openBillFolder().catch(e => mailStatus(mailErr(e), 'err'));
  $('#tdBillStop').onclick = async () => { try { tdSettingsShow({ settings: await desktop.email.brainSettings({ billFolder: '' }) }); mailStatus('Attachments are no longer saved by themselves', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); } };
  // The brain says when it has read something: Today refreshes itself if it is showing (not during Reply in a row).
  desktop.email.onBrainChanged?.((st) => { tdStatusShow({ ...st }); if (mail.tab === 'today' && !mailToday.row && !$('#emailModal').classList.contains('hidden')) renderToday(); });
}
