// 3.6: security audits on the GitHub page — audit one repository or all of them, read the findings (most severe
// first), filter them, mark each one (fix now, later, accepted risk, not a problem; kept for the next audit), hand
// one to the assistant, and check your own site. Secrets only ever show by their start and end.
const auditUi = { list: [], open: null, result: null, filter: { severity: '', kind: '', mark: 'open' }, running: new Set() };
const SEV_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const KIND_LABEL = { secret: 'Secrets', code: 'Code', repo: 'Repository', dependency: 'Dependencies', site: 'Site' };
const MARK_LABEL = { '': 'Not decided', 'fix-now': 'Fix now', later: 'Later', accepted: 'Accepted risk', 'not-a-problem': 'Not a problem' };
const sevChips = (c) => ['critical', 'high', 'medium', 'low'].map(s => `<span class="sev sev-${s}" title="${SEV_LABEL[s]}">${c?.[s] || 0}</span>`).join('');

async function loadAuditList() { try { auditUi.list = await desktop.audit.list(); } catch { auditUi.list = []; } return auditUi.list; }
// The audit section under the repositories.
function auditSectionHtml() {
  return `<section class="gh-audits" aria-labelledby="ghAuditTitle">
    <div class="img-gallery-head"><h3 id="ghAuditTitle">Security audits</h3><small>defensive checks of your own repositories</small><button type="button" class="link-btn" id="auditAll">Audit all</button></div>
    <p class="help-note">An audit reads a clone (it clones if needed) and looks for secrets in the files and the whole history, code weaknesses and repository settings. Dependencies are checked against osv.dev (package names and versions only are sent; each check is in the privacy log). Nothing is changed.</p>
    <div id="auditResult"></div>
    <details class="page-card gh-site"><summary><strong>Check your own site</strong> <span class="muted">read only, only for sites that are yours</span></summary>
      <div class="gh-token-row"><label class="field"><span>Address</span><input id="siteUrl" placeholder="https://your-site.example" spellcheck="false"></label><label class="check"><input type="checkbox" id="siteMine"> This site is mine</label><button type="button" id="siteCheck">Check</button></div>
      <p class="help-note">Security headers, the certificate, and whether /.git/HEAD or /.env can be downloaded: at most four plain requests. Never for anyone else's site.</p><div id="siteResult"></div></details>
  </section>`;
}
function auditBadge(full) {
  const a = auditUi.list.find(x => x.full === full);
  if (auditUi.running.has(full)) return '<span class="muted">auditing…</span>';
  return a ? `<button type="button" class="gh-audit-badge" data-audit-open="${esc(full)}" title="Last audit ${esc(new Date(a.at).toLocaleString())}">${sevChips(a.counts)}</button>` : '';
}
function wireAuditSection() {
  $('#auditAll')?.addEventListener('click', auditAll);
  $('#siteCheck')?.addEventListener('click', siteCheck);
  $$('[data-audit-open]').forEach(b => b.onclick = () => openAudit(b.dataset.auditOpen));
  $$('[data-gh="audit"]').forEach(b => b.onclick = () => runAuditUi(b.dataset.full));
  if (auditUi.open) openAudit(auditUi.open, false);
}
async function runAuditUi(full) {
  if (auditUi.running.has(full)) return;
  auditUi.running.add(full);
  await renderRepoList();
  let ok = true;
  try { const r = await desktop.audit.run(full); toast(`${full}: ${r.counts.critical} critical, ${r.counts.high} high, ${r.counts.medium} medium, ${r.counts.low} low`); auditUi.open = full; }
  catch (e) { ok = false; toast(ghErr(e)); }
  auditUi.running.delete(full);
  await loadAuditList();
  await renderGithub(false);
  return ok;
}
async function auditAll() {
  const repos = ghState.repos || [];
  if (!repos.length) return;
  if (!window.confirm(`Audit all ${repos.length} repositories?\n\nEach is cloned to this computer if it is not yet (read only), then checked. It can take a few minutes. Nothing is changed.`)) return;
  if (auditUi.all) { toast('The audits are already running.'); return; }
  auditUi.all = true;
  const failed = [];
  try { for (const r of repos) { if (await runAuditUi(r.full) === false) failed.push(r.full); } } finally { auditUi.all = false; }
  toast(failed.length ? `${repos.length - failed.length} of ${repos.length} repositories audited. Not audited: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}` : 'All repositories audited');
}
async function openAudit(full, scroll = true) {
  auditUi.open = full;
  const r = await desktop.audit.load(full).catch(() => null);
  if (auditUi.open !== full) return;                             // you opened another one meanwhile
  auditUi.result = r;
  const host = $('#auditResult'); if (!host) return;
  if (!r) { host.innerHTML = ''; return; }
  const f = auditUi.filter;
  const shown = r.findings.filter(x => (!f.severity || x.severity === f.severity) && (!f.kind || x.kind === f.kind) && (f.mark === 'all' || (f.mark === 'open' ? !['accepted', 'not-a-problem'].includes(x.mark || '') : (x.mark || '') === f.mark)));
  host.innerHTML = `<div class="page-card gh-audit">
    <header><div><strong>${esc(r.full)}</strong><small class="muted">Audited ${esc(new Date(r.at).toLocaleString())} at commit ${esc(r.head)} · ${r.files} files, ${r.commits} commits read, ${r.packages} packages (${esc(r.dependencies)}) · ${Math.round(r.ms / 1000)} s${r.newSince != null ? ` · ${r.newSince} new, ${r.fixedSince} gone since the last audit` : ''}</small></div><div class="gh-audit-counts">${sevChips(r.counts)}</div></header>
    <div class="gh-audit-filters"><select id="afSev" aria-label="Severity"><option value="">Every severity</option>${Object.entries(SEV_LABEL).map(([k, v]) => `<option value="${k}"${f.severity === k ? ' selected' : ''}>${v}</option>`).join('')}</select><select id="afKind" aria-label="Kind"><option value="">Every kind</option>${Object.entries(KIND_LABEL).filter(([k]) => k !== 'site').map(([k, v]) => `<option value="${k}"${f.kind === k ? ' selected' : ''}>${v}</option>`).join('')}</select><select id="afMark" aria-label="Your decision"><option value="open"${f.mark === 'open' ? ' selected' : ''}>Still open</option><option value="all"${f.mark === 'all' ? ' selected' : ''}>All</option>${Object.entries(MARK_LABEL).filter(([k]) => k).map(([k, v]) => `<option value="${k}"${f.mark === k ? ' selected' : ''}>${v}</option>`).join('')}</select><span class="muted">${shown.length} of ${r.findings.length}</span><button type="button" class="link-btn" id="auditAgain">Audit again</button></div>
    <ol class="gh-findings">${shown.slice(0, 300).map(x => `<li class="finding sev-${x.severity}" data-fid="${esc(x.id)}"><details><summary><span class="sev-tag sev-${x.severity}">${SEV_LABEL[x.severity]}</span><span class="finding-title">${esc(x.title)}</span><span class="muted">${esc(KIND_LABEL[x.kind] || x.kind)}${x.file ? ` · ${esc(x.file)}${x.line ? `:${x.line}` : ''}` : ''}${x.commit ? ` · commit ${esc(x.commit)}` : ''}</span>${x.mark ? `<span class="finding-mark">${esc(MARK_LABEL[x.mark])}</span>` : ''}</summary>
      <div class="finding-body">${x.evidence ? `<p><b>Seen:</b> <code>${esc(x.evidence)}</code></p>` : ''}<p><b>Why it matters:</b> ${esc(x.why)}</p><p><b>What to do</b> (effort ${esc(x.effort || '?')}):</p><pre class="finding-fix">${esc(x.fix)}</pre>${/^https:\/\/osv\.dev\/vulnerability\//.test(x.url || '') ? `<p><a href="${esc(x.url)}" target="_blank" rel="noopener">The advisory on osv.dev</a></p>` : ''}
      <div class="button-row"><label class="field inline"><span>Your decision</span><select data-mark="${esc(x.id)}">${Object.entries(MARK_LABEL).map(([k, v]) => `<option value="${k}"${(x.mark || '') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>${['secret', 'code', 'repo', 'dependency'].includes(x.kind) ? `<button type="button" data-fix="${esc(x.id)}">Ask the assistant to fix it…</button>` : ''}</div></div></details></li>`).join('')}</ol>
    ${shown.length > 300 ? `<p class="empty-note">Showing the first 300.</p>` : ''}${!shown.length ? '<p class="empty-note">Nothing here with these filters.</p>' : ''}</div>`;
  const refilter = () => { auditUi.filter = { severity: $('#afSev').value, kind: $('#afKind').value, mark: $('#afMark').value }; openAudit(full, false); };
  $('#afSev').onchange = refilter; $('#afKind').onchange = refilter; $('#afMark').onchange = refilter;
  $('#auditAgain').onclick = () => runAuditUi(full);
  host.querySelectorAll('[data-mark]').forEach(s => s.onchange = async () => { try { await desktop.audit.mark(full, s.dataset.mark, s.value); toast(`Marked: ${MARK_LABEL[s.value]}`); await loadAuditList(); openAudit(full, false); } catch (e) { toast(ghErr(e)); } });
  host.querySelectorAll('[data-fix]').forEach(b => b.onclick = () => askToFix(full, r.findings.find(x => x.id === b.dataset.fix)));
  if (scroll) host.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// A finding handed to the assistant: it starts a work branch and fixes it, under the branch rule.
async function askToFix(full, x) {
  if (!x) return;
  const key = ((await desktop.folders.list().catch(() => [])).find(f => f.path.toLowerCase().endsWith(full.replace('/', '\\').toLowerCase()) || f.path.toLowerCase().endsWith(full.toLowerCase())) || {}).key;
  showPage('chat'); newChat();
  prefillPrompt(`${key ? `@${key} ` : ''}Fix this finding from the security audit of ${full} (id ${x.id}): ${x.title}${x.file ? ` (${x.file}${x.line ? `:${x.line}` : ''})` : ''}. Read the finding with github_audit_results first. ${x.kind === 'secret' ? 'The secret must be revoked at its provider by me first: remind me, then remove it from the code.' : ''} Start a work branch, make the change, commit it, and show me the pull request for approval.`);
}
async function siteCheck() {
  const url = $('#siteUrl').value.trim(), mine = $('#siteMine').checked, host = $('#siteResult');
  if (!mine) { toast('Tick "This site is mine" first: other people\'s sites are never checked.'); return; }
  host.innerHTML = '<p class="empty-note">Checking…</p>';
  try {
    const r = await desktop.audit.site(url, true);
    host.innerHTML = `<p class="muted">${esc(r.site)} · ${esc(new Date(r.at).toLocaleString())} · ${sevChips(r.counts)}</p><ol class="gh-findings">${r.findings.map(x => `<li class="finding sev-${x.severity}"><details><summary><span class="sev-tag sev-${x.severity}">${SEV_LABEL[x.severity]}</span><span class="finding-title">${esc(x.title)}</span></summary><div class="finding-body"><p><b>Why it matters:</b> ${esc(x.why)}</p><p><b>What to do:</b> ${esc(x.fix)}</p></div></details></li>`).join('') || '<li class="empty-note">Nothing found.</li>'}</ol>`;
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(ghErr(e))}</p>`; }
}
