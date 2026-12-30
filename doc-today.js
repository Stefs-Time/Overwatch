// 4.1 (PLAN-5 phase 5): Documents → Read for you. What the documents brain found in your invoices, statements, receipts
// and contracts (from its store, no model): what to pay, what is owed to you, dates that matter, and every document in
// one line. Overwatch never pays anything; ticking one only marks it.
const docToday = { data: null, busy: false, show: 20 };
const DOC_KIND = { invoice: 'Invoice', statement: 'Statement', receipt: 'Receipt', quote: 'Quote', contract: 'Contract', payslip: 'Payslip', letter: 'Letter', other: 'Document' };

async function renderDocToday() {
  const host = $('#docToday'); if (!host || !desktop?.papers) return;
  let b; try { b = await desktop.papers.brief(); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(cleanError(e))}</p>`; return; }
  docToday.data = b;
  const s = b.settings, st = b.status, c = b.counts;
  const amount = (d) => d.total != null ? tdMoney(d.total, d.currency) : 'amount not clear';
  const who = (d) => esc(d.party || d.name);
  const act = (d) => `<span class="mt-act">${d.due && ['pay', 'owed'].includes(d.money) && !d.done ? `<button type="button" class="link-btn" data-dt-cal="${d.id}">Remind me</button>` : ''}<button type="button" class="link-btn" data-dt-open="${d.id}">${d.path ? 'Open' : 'Email'}</button>${d.money === 'owed' && !d.done && shell.functions.email !== false ? `<button type="button" class="link-btn" data-dt-chase="${d.id}">Chase…</button>` : ''}<button type="button" class="link-btn" data-dt-more="${d.id}">Change…</button></span>`;
  const chasedLine = (d) => d.chasedAt ? `<small>${d.chases === 1 ? 'Reminder' : `${d.chases} reminders`} prepared, the last on ${esc(new Date(d.chasedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</small>` : '';
  const warn = (d) => (d.money === 'owed' && !d.done ? chasedLine(d) : '') + (d.note ? `<small class="${d.bankChanged ? 'td-late' : ''}">${d.bankChanged ? '⚠ ' : ''}${esc(d.note)}</small>` : '');
  const row = (d, label) => `<li><label class="check"><input type="checkbox" data-dt-done="${d.id}" aria-label="${label} ${who(d)}"> <span><b>${esc(amount(d))} · ${who(d)}</b><small class="${d.overdue ? 'td-late' : ''}">${[d.due ? `${d.overdue ? 'Overdue: ' : 'due '}${esc(tdDue(d.due))}` : '', `${DOC_KIND[d.kind]}${d.number ? ` ${esc(d.number)}` : ''}`].filter(Boolean).join(' · ')}</small>${warn(d)}</span></label>${act(d)}</li>`;
  const line = (d) => `<li class="${d.done || d.sameAs ? 'dt-dim' : ''}"><span><b>${who(d)}</b> ${esc(d.summary || '')}<small>${DOC_KIND[d.kind]}${d.number ? ` ${esc(d.number)}` : ''}${d.date ? ` · ${esc(d.date)}` : ''}${d.total != null ? ` · ${esc(tdMoney(d.total, d.currency))}` : ''}${d.done || d.money === 'paid' ? ' · settled' : ''}${d.sameAs ? ' · sent before, counted once' : ''} · ${esc(d.name)}</small>${warn(d)}</span>${act(d)}</li>`;
  const sec = (title, n, body, open = true) => `<details class="dt-sec" ${open ? 'open' : ''}><summary><b>${title}</b> <span class="mt-n">${n}</span></summary>${body}</details>`;
  const note = docToday.busy || st.waiting ? `Reading ${st.waiting ? plural(st.waiting, 'document') : ''}…` : st.lastError ? `Last try: ${st.lastError}` : c.docs ? `${plural(c.docs, 'document')} read` : '';
  const was = folds(host);
  host.innerHTML = `<section class="page-card dt-card"><h3>Read for you</h3>
    <p class="help-note">Choose the folders where you keep invoices, statements and contracts. Overwatch reads each file once, on this computer: who it is from, the total and when it is due. Documents attached to your email are read too. Your files are never changed.</p>
    <div class="dt-folders">${s.folders.map((f, i) => `<span class="doc-file" title="${esc(f)}">${icon('folder')}${esc(f.split(/[\\/]/).pop())}<button type="button" class="link-btn" data-dt-drop="${i}" aria-label="Stop reading ${esc(f)}">Remove</button></span>`).join('')}<button type="button" class="secondary" id="dtAdd">Add a folder…</button>${s.folders.length ? '<button type="button" class="secondary" id="dtRun">Read now</button>' : ''}<span class="help-note" id="dtStatus">${esc(note)}</span></div>
    ${c.docs ? `${sec('To pay', b.pay.length, b.pay.length ? `<ul class="mt-list td-items">${b.pay.map(d => row(d, 'Paid')).join('')}</ul>` : '<p class="mt-empty">Nothing to pay.</p>')}
    ${b.owed.length ? sec('Owed to you', b.owed.length, `<ul class="mt-list td-items">${b.owed.map(d => row(d, 'Received')).join('')}</ul>`) : ''}
    ${b.dates.length ? sec('Dates to remember', b.dates.length, `<ul class="mt-list">${b.dates.map(x => `<li><span><b>${esc(tdDue(x.when))}</b> ${esc(x.what)}<small>${esc(x.party || x.name)} · ${esc(x.when)}</small></span><span class="mt-act"><button type="button" class="link-btn" data-dt-open="${x.id}">Open</button></span></li>`).join('')}</ul>`) : ''}
    ${sec('All documents', c.docs, `<ul class="mt-list">${b.docs.slice(0, docToday.show).map(line).join('')}</ul>${b.docs.length > docToday.show ? '<button type="button" class="link-btn" id="dtAll">Show more</button>' : ''}`, !b.pay.length)}` : ''}
    <details class="dt-sec"><summary>Settings</summary>
      <label class="field"><span>Your name or business name, as it appears on your own invoices (separate several with a comma)</span><input id="dtMe" autocomplete="off" value="${esc(s.me)}" placeholder="Example Studio"></label>
      ${c.docs ? '<p><button type="button" class="link-btn" id="dtCsv">Save the list as a spreadsheet…</button> <button type="button" class="link-btn" id="dtForget">Forget everything read…</button></p>' : ''}</details></section>`;
  refold(host, was);
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = () => Promise.resolve(fn()).catch(e => toast(cleanError(e))); };
  const bind = (attr, fn, ev = 'onclick') => host.querySelectorAll(`[${attr}]`).forEach(el => el[ev] = () => Promise.resolve(fn(Number(el.getAttribute(attr)), el)).catch(e => toast(cleanError(e))));
  on('#dtAdd', async () => { const r = await desktop.papers.addFolder(); if (!r.canceled) docRun(); });
  on('#dtRun', docRun);
  on('#dtAll', () => { docToday.show += 100; renderDocToday(); });
  on('#dtCsv', async () => { const r = await desktop.papers.csv(); if (r.file) toast(`Saved: ${r.file}`); });
  on('#dtForget', async () => { if (window.confirm('Forget everything read from your documents, and what you ticked? Your files stay as they are. Files in your folders are read again next time.')) { await desktop.papers.forget(); renderDocToday(); } });
  $('#dtMe').onchange = async () => { await desktop.papers.settings({ me: $('#dtMe').value }); toast('Kept. It is used for documents read from now on.'); };
  bind('data-dt-drop', async (i) => { await desktop.papers.settings({ folders: s.folders.filter((_, n) => n !== i) }); renderDocToday(); });
  bind('data-dt-done', async (id, el) => { try { await desktop.papers.done({ id, done: el.checked }); } catch (e) { el.checked = !el.checked; throw e; } setTimeout(renderDocToday, 500); }, 'onchange');
  bind('data-dt-cal', async (id) => { await desktop.papers.calendar({ id }); toast('Opened in your calendar app. Save it there to keep it.'); });
  bind('data-dt-open', async (id) => { const r = await desktop.papers.open({ id }); if (r.mail) openCited([{ title: r.name, link: { type: 'mail', ...r.mail } }], 0); });
  bind('data-dt-more', docChange);
  bind('data-dt-chase', docChase);
}
async function docRun() {
  if (docToday.busy) return;
  docToday.busy = true; await renderDocToday();
  try { const r = await desktop.papers.scan(); toast(r.queued ? `${plural(r.queued, 'new document')} read${r.more ? `; ${r.more} more next time` : ''}` : 'No new documents'); }
  finally { docToday.busy = false; renderDocToday(); }
}
// The model had it wrong: you say what it is.
async function docChange(id) {
  const d = docToday.data.docs.find(x => x.id === id) || docToday.data.pay.find(x => x.id === id); if (!d) return;
  const pick = { 'I pay this': 'pay', 'They pay me': 'owed', 'Already paid': 'paid', 'Nothing to pay': 'none', 'Forget this document': 'forget' };
  const t = await askText(d.party || d.name, Object.keys(pick).find(k => pick[k] === d.money) || '', { hint: 'What is it? Choose one.', ok: 'Save', picks: Object.keys(pick) });
  if (!t) return;
  if (!pick[t]) { toast('Choose one of the five.'); return; }
  await desktop.papers.change({ id, to: pick[t] }); renderDocToday();
}
// ---------- 4.1 beta 3: Chase… ----------
const chase = { id: 0, run: 0, written: '', sending: false };
async function docChase(id) {
  const s = await desktop.papers.chaseStart({ id });
  if (!s.accounts.length) { toast('Add your email account in Mail first.'); return; }
  chase.id = id; chase.run++;
  const d = s.doc;
  $('#chaseSub').textContent = `${d.party || d.name} · ${d.number ? `invoice ${d.number} · ` : ''}${d.total != null ? tdMoney(d.total, d.currency) : 'amount not clear'}${d.due ? ` · due ${d.due}` : ''}`;
  $('#chaseTo').value = s.to;
  $('#chaseFrom').innerHTML = s.accounts.map(a => `<option value="${esc(a.id)}">${esc(a.address)}</option>`).join('');
  $('#chaseStep').value = String(s.step);
  $('#chaseSubject').value = ''; $('#chaseText').value = '';
  $('#chaseNote').textContent = s.to ? '' : 'Type their email address: it was not found in your mail.';
  openModal('#chaseModal');
}
async function chaseWrite() {
  const run = chase.run, btn = $('#chaseWrite'), before = $('#chaseSubject').value + $('#chaseText').value;
  if ($('#chaseText').value.trim() && $('#chaseText').value !== chase.written && !window.confirm('Replace the message you typed?')) return;
  btn.disabled = true; $('#chaseNote').textContent = 'Writing on this computer…';
  try {
    const w = await desktop.papers.chaseDraft({ id: chase.id, to: $('#chaseTo').value.trim(), account: $('#chaseFrom').value, step: Number($('#chaseStep').value) });
    if (run !== chase.run) return;
    if ($('#chaseSubject').value + $('#chaseText').value !== before) { $('#chaseNote').textContent = 'You typed meanwhile, so your own message is kept.'; return; }
    $('#chaseSubject').value = w.subject; $('#chaseText').value = chase.written = w.body; $('#chaseNote').textContent = 'Read it, change what you like.';
  } catch (e) { if (run === chase.run) $('#chaseNote').textContent = cleanError(e); }
  finally { btn.disabled = false; }
}
async function chaseSend(anyway = false) {
  const q = { id: chase.id, to: $('#chaseTo').value.trim(), account: $('#chaseFrom').value, subject: $('#chaseSubject').value.trim(), text: $('#chaseText').value.trim(), anyway };
  if (!q.text) { $('#chaseNote').textContent = 'Write the message first, or press Write it for me.'; return; }
  const r = await desktop.papers.chase(q);
  if (r.check) { if (window.confirm(`${r.check} Put it in Actions anyway?`)) return chaseSend(true); return; }
  closeModal($('#chaseModal'));
  toast('The reminder waits in Actions for your approval');
  renderDocToday();
}
if (desktop?.papers) {
  $('#chaseWrite').onclick = chaseWrite;
  // 4.1: a double click puts one reminder in Actions, not two.
  $('#chaseForm').onsubmit = (e) => { e.preventDefault(); if (chase.sending) return; chase.sending = true; chaseSend().catch(err => { $('#chaseNote').textContent = cleanError(err); }).finally(() => { chase.sending = false; }); };
}
let docPing = null;
desktop?.papers?.onChanged?.(() => { clearTimeout(docPing); docPing = setTimeout(() => { if (shell.page === 'documents' && !$('#docToday').contains(document.activeElement?.closest?.('input[id]'))) renderDocToday(); }, 400); });
