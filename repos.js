// 3.5: the GitHub page — connect with a fine-grained token, see your repositories, clone them, and see the work
// branches the assistant made, with their pull requests. The branch rule (electron/github.cjs) has no switch.
const ghState = { status: null, repos: null, work: {}, loading: false };
const ghErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const ghLink = (url, text) => /^https:\/\/github\.com\//.test(url || '') ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text || url)}</a>` : esc(text || '');
const when = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };

async function renderGithub(refreshRepos = true) {
  const host = $('#githubBody'); if (!host || !desktop?.github) return;
  try { ghState.status = await desktop.github.status(); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(ghErr(e))}</p>`; return; }
  const s = ghState.status;
  if (!s.connected) { host.innerHTML = connectCard(s); wireConnect(); return; }
  host.innerHTML = `<section class="page-card gh-account"><div><strong>Connected as ${esc(s.login)}</strong>${s.name ? ` <span class="muted">(${esc(s.name)})</span>` : ''}<small>${s.expires ? `The token expires ${esc(s.expires)}. ` : ''}Stored encrypted by Windows; never shown to a model.${s.git ? ` ${esc(s.git)}.` : ' Git is not installed: cloning needs Git for Windows.'}</small></div><button type="button" class="secondary" id="ghDisconnect">Disconnect</button></section>
    ${ruleCard()}
    <section class="gh-repos" aria-labelledby="ghReposTitle"><div class="img-gallery-head"><h3 id="ghReposTitle">Repositories</h3><small id="ghRepoCount"></small><button type="button" class="link-btn" id="ghRefresh">Refresh</button></div><div id="ghRepoList"><p class="empty-note">Loading your repositories…</p></div></section>
    ${auditSectionHtml()}`;
  $('#ghDisconnect').onclick = async () => { if (!window.confirm('Disconnect GitHub?\n\nThe token is removed from this computer. Your clones and work branches stay. To stop the token working everywhere, revoke it on github.com too.')) return; await desktop.github.disconnect(); ghState.repos = null; renderGithub(); };
  $('#ghRefresh').onclick = () => renderGithub(true);
  if (refreshRepos || !ghState.repos) { try { ghState.repos = await desktop.github.repos(); } catch (e) { $('#ghRepoList').innerHTML = `<p class="empty-note">${esc(ghErr(e))}</p>`; return; } }
  await loadAuditList();
  await renderRepoList();
}
function ruleCard() {
  return `<details class="page-card gh-rule"><summary><strong>The branch rule</strong> <span class="muted">always on, no switch</span></summary><ul>
    <li>Every change goes on a new branch named <code>ollama-chat/&lt;task&gt;-&lt;date&gt;</code>, made from the branch being read.</li>
    <li>Never on the branch being read, never on the default branch.</li>
    <li>Never a force-push, a merge, or a deleted branch: the app has no code that could do them.</li>
    <li>Every push and every pull request asks you first, showing each commit and the whole diff (Settings → Actions → Push to GitHub and open pull requests).</li>
    <li>Reading is safe: listing, cloning and reading files need no approval. Clones live in the app's data folder.</li></ul></details>`;
}
function connectCard(s) {
  return `<section class="page-card gh-connect" aria-labelledby="ghConnectTitle"><h3 id="ghConnectTitle">Connect GitHub</h3>
    <p>Use a <strong>fine-grained</strong> personal access token, limited to the repositories you choose. Classic tokens open every repository you have, so they are refused.</p>
    <ol class="gh-steps"><li>On github.com: your picture → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
      <li><b>Repository access:</b> Only select repositories (pick the ones the assistant may work on).</li>
      <li><b>Permissions → Repository:</b> Contents <i>Read and write</i>, Pull requests <i>Read and write</i> (Metadata read-only is added by itself). Nothing else.</li>
      <li>Choose an expiry (90 days is sensible), generate, and copy the token (it starts with <code>github_pat_</code>).</li></ol>
    <div class="gh-token-row"><label class="field"><span>Token</span><input type="password" id="ghToken" autocomplete="off" spellcheck="false" placeholder="github_pat_…"></label><button type="button" class="primary" id="ghConnect">Connect</button></div>
    <p class="help-note">The token is encrypted by Windows and kept on this computer. It is never shown to a model, never written into a git setting, and Privacy Guard lets this function reach only github.com and api.github.com.${s.git ? ` ${esc(s.git)} found.` : ' <b>Git is not installed:</b> install Git for Windows (git-scm.com) to clone repositories.'}</p></section>
    ${ruleCard()}`;
}
function wireConnect() {
  const go = async () => {
    const b = $('#ghConnect'); b.disabled = true;
    try { await desktop.github.connect($('#ghToken').value); $('#ghToken').value = ''; toast('GitHub connected'); renderGithub(); }
    catch (e) { toast(ghErr(e)); b.disabled = false; }
  };
  $('#ghConnect').onclick = go;
  $('#ghToken').onkeydown = (e) => { if (e.key === 'Enter') go(); };
}
async function renderRepoList() {
  const s = ghState.status, list = ghState.repos || [];
  const clones = new Map((s.repos || []).map(r => [r.full, r]));
  const keys = new Map(((await desktop.folders?.list?.().catch(() => [])) || []).map(f => [f.path.toLowerCase(), f.key]));
  $('#ghRepoCount').textContent = `${list.length} the token can see`;
  // Work status for cloned repositories (branch, changes, commits not pushed).
  for (const r of s.repos || []) { try { ghState.work[r.full] = await desktop.github.workStatus(r.full); } catch { ghState.work[r.full] = null; } }
  const rows = list.map(r => {
    const c = clones.get(r.full), w = ghState.work[r.full], key = c ? keys.get(c.path.toLowerCase()) : '';
    const work = (c?.work || []).slice().reverse();
    return `<article class="gh-repo" data-repo="${esc(r.full)}">
      <header><div><strong>${esc(r.full)}</strong>${r.private ? ' <span class="gh-tag">private</span>' : ''}${r.canPush ? '' : ' <span class="gh-tag warn">read only</span>'}<small>${esc(r.description || '')}</small></div>
        <div class="gh-repo-do">${auditBadge(r.full)}<button type="button" data-gh="audit" data-full="${esc(r.full)}"${auditUi.running.has(r.full) ? ' disabled' : ''}>Audit</button>${c ? `${key ? `<code title="Name it in a chat">@${esc(key)}</code>` : ''}<button type="button" data-gh="clone" data-full="${esc(r.full)}">Update</button><button type="button" data-gh="ask" data-full="${esc(r.full)}" data-key="${esc(key || '')}">Ask in chat</button><button type="button" class="icon-btn" data-gh="forget" data-full="${esc(r.full)}" title="Remove the clone from this computer" aria-label="Remove the clone of ${esc(r.full)}">${icon('x')}</button>` : `<button type="button" class="primary" data-gh="clone" data-full="${esc(r.full)}">Clone</button>`}</div></header>
      <small class="muted">${r.empty ? '<b>Empty</b> · ' : r.sizeKB ? `${r.sizeKB >= 1024 ? `${(r.sizeKB / 1024).toFixed(1)} MB` : `${r.sizeKB} KB`} · ` : ''}${r.language ? `${esc(r.language)} · ` : ''}${r.archived ? 'archived · ' : ''}${r.fork ? 'fork · ' : ''}${r.openIssues ? `${r.openIssues} open issue${r.openIssues === 1 ? '' : 's'} · ` : ''}Default branch ${esc(r.defaultBranch)}${c ? ` · reading ${esc(c.readBranch)}${w ? ` · now on <b>${esc(w.branch)}</b>${w.changed.length ? `, ${w.changed.length} file${w.changed.length === 1 ? '' : 's'} changed` : ''}${w.commitsAhead ? `, ${w.commitsAhead} commit${w.commitsAhead === 1 ? '' : 's'} not pushed` : ''}` : ''}` : ''}${r.updated ? ` · updated ${esc(when(r.updated))}` : ''}</small>
      ${work.length ? `<ul class="gh-work">${work.map(x => `<li><code>${esc(x.branch)}</code><span>${esc(x.task)}</span><span class="muted">from ${esc(x.base)}, ${esc(when(x.created))}</span>${x.pr ? `<span>${ghLink(x.pr.url, `Pull request #${x.pr.number}`)}</span>` : w?.branch === x.branch && w.commitsAhead && !w.changed.length ? `<button type="button" data-gh="push" data-full="${esc(r.full)}" data-task="${esc(x.task)}">${w.pushed || x.pushed ? 'Open the pull request…' : 'Push and open a pull request…'}</button>${w.pushed || x.pushed ? '<span class="muted">on GitHub, no pull request yet</span>' : ''}` : ''}</li>`).join('')}</ul>${w?.onWorkBranch && !w.changed.length ? `<button type="button" class="link-btn" data-gh="read" data-full="${esc(r.full)}">Back to ${esc(c.readBranch)}</button>` : ''}` : ''}
    </article>`;
  });
  $('#ghRepoList').innerHTML = rows.length ? rows.join('') : '<p class="empty-note">The token cannot see any repository. On github.com, edit the token and choose the repositories it may use.</p>';
  $$('#ghRepoList [data-gh]:not([data-gh="audit"])').forEach(b => b.onclick = () => repoAction(b.dataset.gh, b.dataset.full, b));
  wireAuditSection();
}
async function repoAction(act, full, b) {
  try {
    if (act === 'clone') { b.disabled = true; b.textContent = 'Cloning…'; const r = await desktop.github.clone(full); toast(`${full} is ready (reading ${r.readBranch})`); await renderGithub(false); return; }
    if (act === 'forget') { if (!window.confirm(`Remove the clone of ${full} from this computer?\n\nWork branches that were never pushed are lost. Nothing on GitHub changes.`)) return; await desktop.github.forget(full); toast('Clone removed'); await renderGithub(false); return; }
    if (act === 'ask') { showPage('chat'); newChat(); const box = $('#prompt'); box.value = `${b.dataset.key ? `@${b.dataset.key} ` : ''}Explain what ${full} does and how it is organised.`; box.focus(); box.dispatchEvent(new Event('input')); return; }
    if (act === 'read') { await desktop.github.backToRead(full); await renderGithub(false); return; }
    if (act === 'push') { b.disabled = true; const r = await desktop.github.pushPr(full, b.dataset.task); toast(r.declined ? 'Not pushed: nothing left the computer' : r.pr ? `Pull request #${r.pr.number} opened` : 'Pushed'); await renderGithub(false); }
  } catch (e) { toast(ghErr(e)); await renderGithub(false); }
}
