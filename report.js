// 3.7: the Audit report page — every finding of the last audit of every repository on one page, to prioritise:
// sort and filter (severity, repository, kind, your decision, only what is new, words), mark one or many (fix now,
// later, accepted risk, not a problem; kept for the next audit), have the assistant fix the selected ones (one
// repository at a time, on a branch, under the branch rule), audit all or some repositories in the background, and
// export as Markdown or PDF. Secrets only ever show by their start and end.
const rep = { data: null, filter: { severity: [], repo: '', kind: '', mark: 'open', onlyNew: false, text: '' }, sort: 'severity', selected: new Set(), job: null, run: 0 };
const RSEV = ['critical', 'high', 'medium', 'low'];
const RMARK = { open: 'Still open', all: 'All', none: 'Not decided', 'fix-now': 'Fix now', later: 'Later', accepted: 'Accepted risk', 'not-a-problem': 'Not a problem' };
const repKey = (f) => `${f.repo}|${f.id}`;

async function renderReport() {
  const host = $('#reportBody'); if (!host || !desktop?.audit) return;
  const run = ++rep.run;   // 4.1: typing quickly in Search never leaves the answer to an earlier word on the page
  try { const job = await desktop.audit.job(), data = await desktop.audit.report({ filter: rep.filter, sort: rep.sort }); if (run !== rep.run) return; rep.job = job; rep.data = data; }
  catch (e) { if (run === rep.run) host.innerHTML = `<p class="empty-note">${esc(ghErr(e))}</p>`; return; }
  const d = rep.data, f = rep.filter;
  // Only what is on the list can be ticked, and the search field keeps the cursor and what you typed since.
  const shownNow = new Set(d.findings.map(repKey)); for (const k of [...rep.selected]) if (!shownNow.has(k)) rep.selected.delete(k);
  const box = $('#repText'), typing = box && document.activeElement === box ? { text: box.value, at: box.selectionStart } : null;
  if (!d.repos.length) {
    host.innerHTML = `${jobHtml()}<div class="page-empty"><h2>No audits yet</h2><p>Audit your repositories to see every finding here, across all of them, to sort, decide on and fix.</p><button type="button" class="primary" id="repAuditAll">Audit all repositories</button><p class="help-note">Needs GitHub connected (the GitHub page). Audits only read; nothing is changed.</p></div>`;
    $('#repAuditAll').onclick = () => pickAndAudit();
    wireJob(); return;
  }
  host.innerHTML = `${jobHtml()}
    <section class="page-card rep-summary"><div class="rep-totals"><strong>${d.total} finding${d.total === 1 ? '' : 's'} in ${d.repos.length} repositor${d.repos.length === 1 ? 'y' : 'ies'}</strong>${sevChips(d.counts)}${d.newCount ? `<span class="rep-new">${d.newCount} new since the last audits</span>` : ''}</div>
      <div class="button-row"><button type="button" id="repAuditAll">Audit all…</button><button type="button" class="secondary" id="repMd">Export Markdown</button><button type="button" class="secondary" id="repPdf">Export PDF</button></div>
      <table class="rep-repos"><thead><tr><th>Repository</th><th>Audited</th><th>Findings</th><th>Dependencies</th></tr></thead><tbody>${d.repos.map(r => `<tr><td><button type="button" class="link-btn" data-rep-repo="${esc(r.full)}">${esc(r.full)}</button></td><td>${esc(new Date(r.at).toLocaleString())}</td><td>${sevChips(r.counts)}</td><td class="muted">${esc(r.dependencies)}</td></tr>`).join('')}</tbody></table></section>
    <section class="rep-filters" aria-label="Filter and sort">
      <span class="rep-sev">${RSEV.map(s => `<label class="chip-check sev-${s}"><input type="checkbox" data-rep-sev="${s}"${f.severity.includes(s) ? ' checked' : ''}> ${SEV_LABEL[s]}</label>`).join('')}</span>
      <select id="repRepo" aria-label="Repository"><option value="">Every repository</option>${d.repos.map(r => `<option value="${esc(r.full)}"${f.repo === r.full ? ' selected' : ''}>${esc(r.full)}</option>`).join('')}</select>
      <select id="repKind" aria-label="Kind"><option value="">Every kind</option>${Object.entries(KIND_LABEL).filter(([k]) => k !== 'site').map(([k, v]) => `<option value="${k}"${f.kind === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <select id="repMark" aria-label="Your decision">${Object.entries(RMARK).map(([k, v]) => `<option value="${k}"${f.mark === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" id="repNew"${f.onlyNew ? ' checked' : ''}> Only new</label>
      <input type="search" id="repText" placeholder="Search" value="${esc(f.text)}" aria-label="Search the findings">
      <select id="repSort" aria-label="Sort by">${[['severity', 'Most severe first'], ['repo', 'By repository'], ['effort', 'Least effort first'], ['kind', 'By kind']].map(([k, v]) => `<option value="${k}"${rep.sort === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
    </section>
    <div class="rep-bulk" id="repBulk"></div>
    <ol class="gh-findings rep-list">${d.findings.map(x => `<li class="finding sev-${x.severity}" data-key="${esc(repKey(x))}"><details><summary><input type="checkbox" class="rep-pick" data-pick="${esc(repKey(x))}" aria-label="Select: ${esc(x.title)}"${rep.selected.has(repKey(x)) ? ' checked' : ''}><span class="sev-tag sev-${x.severity}">${SEV_LABEL[x.severity]}</span><span class="finding-title">${esc(x.title)}</span><span class="muted">${esc(x.repo)}${x.file ? ` · ${esc(x.file)}${x.line ? `:${x.line}` : ''}` : ''} · effort ${esc(x.effort || '?')}</span>${x.isNew ? '<span class="rep-new">new</span>' : ''}${x.mark ? `<span class="finding-mark">${esc(MARK_LABEL[x.mark])}</span>` : ''}</summary>
      <div class="finding-body">${x.evidence ? `<p><b>Seen:</b> <code>${esc(x.evidence)}</code>${x.commit ? ` in commit ${esc(x.commit)}` : ''}</p>` : ''}<p><b>Why it matters:</b> ${esc(x.why)}</p><p><b>What to do</b> (effort ${esc(x.effort || '?')}):</p><pre class="finding-fix">${esc(x.fix)}</pre>
      <div class="button-row"><label class="field inline"><span>Your decision</span><select data-rep-mark="${esc(repKey(x))}">${Object.entries(MARK_LABEL).map(([k, v]) => `<option value="${k}"${(x.mark || '') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div></div></details></li>`).join('')}</ol>
    ${d.shown > d.findings.length ? `<p class="empty-note">Showing ${d.findings.length} of ${d.shown}. Narrow the filters to see the rest.</p>` : ''}${!d.shown ? '<p class="empty-note">Nothing matches these filters.</p>' : ''}`;
  wireReport(); wireJob(); renderRepBulk();
  if (typing) { const el = $('#repText'); el.value = typing.text; el.focus(); el.setSelectionRange(typing.at, typing.at); if (typing.text.trim() !== f.text) el.dispatchEvent(new Event('input')); }
}
function jobHtml() {
  const j = rep.job;
  if (!j || (!j.running && !j.finished)) return '<div id="repJob"></div>';
  const pct = j.total ? Math.round(j.done / j.total * 100) : 0;
  return `<div id="repJob" class="ph-job${j.running ? ' running' : ''}"><div class="ph-job-line"><strong>${j.running ? `Auditing ${esc(j.current || '')}…` : `Last run: ${j.done} of ${j.total} audited`}</strong><span>${j.running ? `${j.done} of ${j.total}` : j.finished ? `finished ${esc(new Date(j.finished).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}` : ''}${j.note && j.running ? ` · ${esc(j.note)}` : ''}${j.errors?.length ? ` · ${j.errors.length} could not be audited` : ''}</span>${j.running ? '<button type="button" class="secondary" id="repStop">Stop after this one</button>' : ''}</div><div class="ph-bar"><i style="width:${j.running ? pct : 100}%"></i></div>${j.errors?.length ? `<small>${j.errors.map(esc).join(' · ')}</small>` : ''}</div>`;
}
function wireJob() { $('#repStop')?.addEventListener('click', () => desktop.audit.stopAll()); }
function wireReport() {
  const refilter = () => { rep.filter = { severity: $$('[data-rep-sev]:checked').map(c => c.dataset.repSev), repo: $('#repRepo').value, kind: $('#repKind').value, mark: $('#repMark').value, onlyNew: $('#repNew').checked, text: $('#repText').value.trim() }; rep.sort = $('#repSort').value; rep.selected.clear(); renderReport(); };
  $$('[data-rep-sev]').forEach(c => c.onchange = refilter);
  for (const id of ['#repRepo', '#repKind', '#repMark', '#repNew', '#repSort']) $(id).onchange = refilter;
  let t; $('#repText').oninput = () => { clearTimeout(t); t = setTimeout(refilter, 350); };
  $$('[data-rep-repo]').forEach(b => b.onclick = () => { rep.filter.repo = b.dataset.repRepo; rep.selected.clear(); renderReport(); });
  $('#repAuditAll').onclick = () => pickAndAudit();
  $('#repMd').onclick = () => exportReport('md');
  $('#repPdf').onclick = () => exportReport('pdf');
  $$('[data-pick]').forEach(c => { c.onclick = (e) => e.stopPropagation(); c.onchange = () => { c.checked ? rep.selected.add(c.dataset.pick) : rep.selected.delete(c.dataset.pick); renderRepBulk(); }; });
  $$('[data-rep-mark]').forEach(s => s.onchange = async () => { const [repo, id] = s.dataset.repMark.split('|'); try { await desktop.audit.mark(repo, id, s.value); toast(`Marked: ${MARK_LABEL[s.value]}`); renderReport(); } catch (e) { toast(ghErr(e)); } });
}
function renderRepBulk() {
  const host = $('#repBulk'); if (!host) return;
  const n = rep.selected.size, shownKeys = (rep.data?.findings || []).map(repKey);
  host.innerHTML = `<label class="check"><input type="checkbox" id="repAll"${n && n === shownKeys.length ? ' checked' : ''}> Select all shown</label>${n ? `<span>${n} selected</span><label class="field inline"><span>Mark as</span><select id="repBulkMark"><option value="">…</option>${Object.entries(MARK_LABEL).filter(([k]) => k).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}<option value="__clear">Not decided</option></select></label><button type="button" id="repFix">Fix the selected…</button>` : ''}`;
  $('#repAll').onchange = (e) => { rep.selected = new Set(e.target.checked ? shownKeys : []); $$('[data-pick]').forEach(c => c.checked = rep.selected.has(c.dataset.pick)); renderRepBulk(); };
  $('#repBulkMark')?.addEventListener('change', async (e) => {
    const v = e.target.value; if (!v) return;
    const items = [...rep.selected].map(k => { const [repo, id] = k.split('|'); return { repo, id }; });
    let done; try { done = await desktop.audit.markMany(items, v === '__clear' ? '' : v); } catch (err) { e.target.value = ''; toast(ghErr(err)); return; }
    toast(`${done} marked: ${v === '__clear' ? 'Not decided' : MARK_LABEL[v]}`); rep.selected.clear(); renderReport();
  });
  $('#repFix')?.addEventListener('click', fixSelected);
}
// The assistant fixes the selected findings: one repository at a time, on a new branch, each push approved.
async function fixSelected() {
  const chosen = (rep.data?.findings || []).filter(f => rep.selected.has(repKey(f)));
  const repos = [...new Set(chosen.map(f => f.repo))];
  if (!chosen.length) { toast('Tick the findings to fix first.'); rep.selected.clear(); renderRepBulk(); return; }
  if (repos.length > 1) {
    const msg = `Choose findings from one repository at a time (${repos.length} are selected). Filter by repository first.`;
    toast(msg);
    $('#repBulk')?.insertAdjacentHTML('beforeend', `<span class="rep-warn" role="alert">${esc(msg)}</span>`);
    return;
  }
  const full = repos[0];
  const key = ((await desktop.folders.list().catch(() => [])).find(f => f.path.replace(/\\/g, '/').toLowerCase().endsWith(full.toLowerCase())) || {}).key;
  const secrets = chosen.filter(f => f.kind === 'secret');
  showPage('chat'); newChat();
  prefillPrompt(`${key ? `@${key} ` : ''}Fix these ${chosen.length} findings from the security audit of ${full} (ids ${chosen.map(f => f.id).join(', ')}): ${chosen.slice(0, 8).map(f => `${f.title}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''}`).join('; ')}${chosen.length > 8 ? `; and ${chosen.length - 8} more` : ''}. Read them with github_audit_results first.${secrets.length ? ' The secrets must be revoked at their providers by me first: remind me, then remove them from the code.' : ''} Start one work branch, make the changes, commit, and show me the pull request for approval.`);
}
async function exportReport(format) {
  try { const r = await desktop.audit.exportReport(format, { filter: rep.filter, sort: rep.sort }); if (r) toast(`Saved ${r.findings} finding${r.findings === 1 ? '' : 's'} as ${format === 'pdf' ? 'PDF' : 'Markdown'}`); }
  catch (e) { toast(ghErr(e)); }
}
// Audit all, or the ones you tick (a short list to pick from).
async function pickAndAudit() {
  let repos = [];
  try { repos = await desktop.github.repos(); } catch (e) { toast(ghErr(e)); return; }
  if (!repos.length) { toast('No repository to audit. Connect GitHub on the GitHub page.'); return; }
  let box = $('#repPicker');
  if (!box) { box = document.createElement('div'); box.id = 'repPicker'; box.className = 'img-viewer rep-picker'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Choose repositories to audit'); document.body.append(box); }
  box.innerHTML = `<section class="page-card"><h3>Audit which repositories?</h3><p class="help-note">They are cloned to this computer if they are not yet (read only) and audited one after another in the background. Nothing is changed.</p><div class="rep-pick-list">${repos.map(r => `<label class="check"><input type="checkbox" data-rp="${esc(r.full)}" checked> ${esc(r.full)}${r.private ? ' <span class="gh-tag">private</span>' : ''}</label>`).join('')}</div><div class="button-row"><button type="button" class="primary" id="rpGo">Audit</button><button type="button" class="secondary" id="rpCancel">Cancel</button></div></section>`;
  box.classList.remove('hidden');
  const close = () => { box.classList.add('hidden'); document.removeEventListener('keydown', onEsc, true); };
  const onEsc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onEsc, true);
  $('#rpCancel').onclick = close;
  box.onclick = (e) => { if (besideDialog(e, box)) close(); };
  $('#rpGo').onclick = async () => {
    const picked = $$('[data-rp]:checked').map(c => c.dataset.rp);
    close();
    if (!picked.length) return;
    try { rep.job = await desktop.audit.runAll(picked); renderReport(); toast(`Auditing ${picked.length} repositor${picked.length === 1 ? 'y' : 'ies'} in the background`); } catch (e) { toast(ghErr(e)); }
  };
  $('#rpGo').focus();
}
if (desktop?.audit?.onJob) desktop.audit.onJob((j) => {
  rep.job = j;
  const host = $('#repJob'); if (host) host.outerHTML = jobHtml();
  wireJob();
  if (typeof setNavBadge === 'function') setNavBadge('reports', j.running ? `${j.done}/${j.total}` : '', j.running ? `Auditing ${j.current || ''}` : '');
  if (!j.running && typeof shell !== 'undefined' && shell.page === 'reports') renderReport();
});
