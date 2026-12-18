// Photos window: a photo library's scan, duplicates, tagging (local model, plus hosted services only if switched on),
// search and sorting. The same work is available to the assistant in chat as photo actions; both go through the
// main process (electron/photos.cjs), and sorting or moving files always asks for approval.
const photoState = { id: null, tab: 'library', lanes: null, dupes: null, unsubscribe: null };
const PH_TABS = ['library', 'duplicates', 'tag', 'find', 'shoots', 'people', 'rules'];
const phErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const fmtBytes = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round((n || 0) / 1e3)} KB`;

async function openPhotos(id) {
  if (!desktop?.photos) return;
  // A clean-up preview belongs to one library: a different one starts without it.
  if (photoState.id !== id) { photoState.cleanPreview = null; const r = document.querySelector('#phCleanResult'); if (r) r.innerHTML = ''; const b = document.querySelector('#phCleanStart'); if (b) b.disabled = true; }
  photoState.id = id;
  const source = typeof sourceById === 'function' ? sourceById(id) : null;
  $('#photosTitle').textContent = source?.name || 'Photo library';
  $('#photosSubtitle').textContent = source?.path || '';
  openModal('#photosModal');
  if (!photoState.unsubscribe) photoState.unsubscribe = desktop.photos.onProgress(p => { if (!p.libraryAdded) renderJob(p); });
  switchPhotoTab('library');
  requestAnimationFrame(() => document.querySelector('[data-phtab="library"]')?.focus());   // keyboard users start inside the window
}
function switchPhotoTab(tab) {
  photoState.tab = tab;
  $$('[data-phtab]').forEach(b => { b.classList.toggle('active', b.dataset.phtab === tab); b.setAttribute('aria-selected', b.dataset.phtab === tab); });
  $$('[data-phpanel]').forEach(p => p.classList.toggle('hidden', p.dataset.phpanel !== tab));
  if (tab === 'library') renderPhotoLibrary();
  if (tab === 'duplicates') renderDuplicates();
  if (tab === 'tag') renderLanes();
  if (tab === 'find') { desktop.photos.people?.(photoState.id).then(list => { $('#phfPeople').innerHTML = list.map(n => `<option value="${esc(n)}">`).join(''); }).catch(() => {}); if (!$('#phResults').innerHTML) runPhotoSearch(); }
  if (tab === 'shoots') renderShoots();
  if (tab === 'rules') renderPhotoRules();
  if (tab === 'people') renderPeople();
}

// ---------- job progress (scan, tag, sort) ----------
function renderJob(job) {
  if (job?.root && photoState.id && sourceById(photoState.id)?.path !== job.root) return;
  const host = $('#phJob');
  clearTimeout(photoState.jobHide);
  // A finished job shows its result for a few seconds, then gets out of the way.
  if (!job || !job.kind || (!job.running && job.finishedAt && Date.now() - job.finishedAt > 8000)) { host.classList.add('hidden'); return; }
  if (!job.running) photoState.jobHide = setTimeout(() => host.classList.add('hidden'), Math.max(500, 8000 - (Date.now() - (job.finishedAt || Date.now()))));
  host.classList.remove('hidden');
  const pct = job.total ? Math.round(job.done / job.total * 100) : 0;
  const STEP = { scan: 'Scanning', compare: 'Comparing for near copies', duplicates: 'Removing exact copies', sort: 'Sorting', undo: 'Putting photos back', tag: 'Tagging' };
  const what = job.kind === 'cleanup' ? `Clean-up: ${(STEP[job.step] || 'Working').toLowerCase()}` : job.kind === 'scan' && job.step === 'compare' ? STEP.compare : { scan: 'Scanning', tag: 'Tagging', sort: 'Sorting', undo: 'Undoing the clean-up' }[job.kind] || job.kind;
  host.innerHTML = `<div class="ph-job-line"><strong>${job.running ? `${what}…` : esc(job.message || 'Finished')}</strong><span>${job.total ? `${job.done.toLocaleString()} of ${job.total.toLocaleString()}` : ''}${job.failed ? ` · ${job.failed} failed` : ''}</span>${job.running ? '<button type="button" class="secondary" id="phStop">Stop</button>' : ''}</div><div class="ph-bar"><i style="width:${job.running ? pct : 100}%"></i></div>${job.lanes?.length ? `<small>${job.lanes.map(l => `${esc(l.label)}: ${l.ok} done${l.failed ? `, ${l.failed} failed` : ''}${l.retired ? ` (${esc(l.retired)})` : ''}`).join(' · ')}</small>` : ''}`;
  $('#phStop')?.addEventListener('click', () => desktop.photos.stop(photoState.id));
  if (!job.running) { if (photoState.tab === 'library') renderPhotoLibrary(false); if (job.kind === 'cleanup' || job.kind === 'undo') photoState.cleanPreview = null; }
}

// ---------- 3.11.2: clean up and sort a whole folder ----------
const PH_LAYOUT = [['camera', 'Camera model'], ['date', 'Date (year, then day)'], ['theme', 'Theme / style (needs tagging)'], ['year', 'Year'], ['month', 'Month'], ['kind', 'Kind'], ['orientation', 'Orientation'], ['', '(nothing)']];
function setupCleanup() {
  const pick = (id, v) => { const sel = $(id); if (!sel.options.length) sel.innerHTML = PH_LAYOUT.map(([k, l]) => `<option value="${k}">${l}</option>`).join(''); if (v !== undefined && !sel.dataset.set) { sel.value = v; sel.dataset.set = '1'; } };
  pick('#phCleanL1', 'camera'); pick('#phCleanL2', 'date'); pick('#phCleanL3', 'theme');
  ['#phCleanL1', '#phCleanL2', '#phCleanL3'].forEach(id => $(id).onchange = () => { $('#phCleanStart').disabled = true; $('#phCleanResult').innerHTML = ''; });
  $$('[name="phCleanDupes"]').forEach(r => r.onchange = () => { $('#phCleanStart').disabled = !photoState.cleanPreview; });
  $('#phCleanPreview').onclick = previewCleanup;
  $('#phCleanStart').onclick = startCleanup;
  $('#phCleanUndo').onclick = undoCleanup;
}
const cleanLayout = () => [$('#phCleanL1').value, $('#phCleanL2').value, $('#phCleanL3').value].filter(Boolean);
async function previewCleanup() {
  const host = $('#phCleanResult');
  host.innerHTML = '<p class="empty-note">Working out the plan…</p>';
  try {
    const p = photoState.cleanPreview = await desktop.photos.cleanupPreview(photoState.id, { by: cleanLayout() });
    const gb = fmtBytes;
    const tree = (n, depth = 0) => n.children.map(c => `<li><span>${esc(c.name)}</span><b>${c.count.toLocaleString()}</b>${depth < 2 && c.children.length ? `<ul>${tree(c, depth + 1)}${c.more ? `<li class="more">… and ${c.more} more folders</li>` : ''}</ul>` : ''}</li>`).join('');
    host.innerHTML = `<div class="ph-tiles">${[[p.files.toLocaleString(), 'photos'], [gb(p.bytes), 'now'], [p.exactExtras.toLocaleString(), `exact copies (${gb(p.exactBytes)})`], [gb(p.after), 'after removing them'], [p.raws.toLocaleString(), 'RAW files'], [p.pairs.toLocaleString(), 'RAW + JPEG pairs (kept together)']].map(([n, l]) => `<div class="ph-tile"><strong>${n}</strong><span>${l}</span></div>`).join('')}</div>
      <p class="help-note">${p.moves.toLocaleString()} photos move into the layout below${p.inPlace ? ` (${p.inPlace.toLocaleString()} are already in place)` : ''}. ${p.nearPending ? 'Near copies are found after the run.' : `${p.nearGroups.toLocaleString()} groups of near copies are reported, not removed.`} ${p.layout.includes('theme') && p.untagged ? `<strong>${p.untagged.toLocaleString()} photos are not tagged yet</strong>: they go to “_untagged” under Theme. Tag them first (Tagging tab) for a full sort, or run the clean-up again after tagging.` : ''}</p>
      <ul class="ph-tree">${tree(p.tree)}</ul>`;
    $('#phCleanStart').disabled = false;
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(phErr(e))}</p>`; }
}
async function startCleanup() {
  const p = photoState.cleanPreview; if (!p) return;
  const mode = $('[name="phCleanDupes"]:checked').value;
  const gb = fmtBytes;
  const dupText = mode === 'delete' ? `DELETE ${p.exactExtras.toLocaleString()} exact copies (${gb(p.exactBytes)}) for good` : mode === 'aside' ? `move ${p.exactExtras.toLocaleString()} exact copies (${gb(p.exactBytes)}) aside into _duplicates` : 'leave the exact copies';
  if (!window.confirm(`Clean up and sort this folder?\n\nIt will ${dupText}, then move ${p.moves.toLocaleString()} photos into ${p.layout.join(' / ')} folders, and remove folders left empty.\n\nThe moves can be undone afterwards${mode === 'delete' ? '; deleted copies cannot' : ''}. You can stop at any time and run it again to carry on.`)) return;
  try { renderJob(await desktop.photos.cleanupStart(photoState.id, { by: p.layout, duplicates: mode })); $('#phCleanStart').disabled = true; }
  catch (e) { toast(phErr(e)); }
}
async function undoCleanup() {
  if (!window.confirm('Undo the last clean-up? Every photo it moved (and every copy it moved aside) goes back where it was. Copies deleted for good cannot come back.')) return;
  try { renderJob(await desktop.photos.cleanupUndo(photoState.id)); } catch (e) { toast(phErr(e)); }
}

// ---------- library ----------
async function renderPhotoLibrary(withJob = true) {
  const host = $('#phOverview');
  setupCleanup();
  try {
    const { stats: s, job } = await desktop.photos.stats(photoState.id);
    if (withJob) renderJob(job);
    if (!s.files) { host.innerHTML = '<p class="empty-note">Not scanned yet. Scan reads each photo’s size, date and camera and fingerprints it, so copies can be found. Nothing is changed.</p>'; return; }
    const tile = (n, label) => `<div class="ph-tile"><strong>${typeof n === 'number' ? n.toLocaleString() : esc(n)}</strong><span>${label}</span></div>`;
    const bars = (rows) => rows.length ? rows.map(([k, n]) => `<li><span>${esc(k)}</span><b>${n.toLocaleString()}</b></li>`).join('') : '<li class="empty-note">None yet</li>';
    host.innerHTML = `<div class="ph-tiles">${tile(s.files, 'photos')}${tile(s.unique, 'unique')}${tile(s.tagged, 'tagged')}${tile(s.untagged, 'not tagged')}${s.heldBack ? tile(s.heldBack, 'copies left untagged') : ''}${tile(fmtBytes(s.bytes), 'on disk')}</div>
      ${s.waiting ? `<p class="help-note">${s.waiting} near cop${s.waiting === 1 ? 'y waits' : 'ies wait'} for your decision. Tagging leaves ${s.waiting === 1 ? 'it' : 'them'} out until you choose in <button type="button" class="link-btn" data-goto-dupes>Duplicates</button>.</p>` : ''}
      <div class="ph-lists"><div><h4>Kinds</h4><ul class="ph-count">${bars(s.kinds || [])}</ul></div><div><h4>Genres</h4><ul class="ph-count">${bars(s.genres || [])}</ul></div></div>
      ${s.failed ? `<p class="help-note">${s.failed} photo${s.failed === 1 ? '' : 's'} could not be tagged. Tagging again retries them.</p>` : ''}`;
    host.querySelector('[data-goto-dupes]')?.addEventListener('click', () => switchPhotoTab('duplicates'));
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(phErr(e))}</p>`; }
}

// ---------- duplicates ----------
async function renderDuplicates() {
  const host = $('#phDupes');
  host.innerHTML = '<p class="empty-note">Looking for copies…</p>';
  try {
    const d = photoState.dupes = await desktop.photos.duplicates(photoState.id);
    const shown = (d.exactGroups || d.exact.length) + (d.nearGroups || d.near.length);
    $('#phDupeSummary').textContent = d.nearPending ? 'Comparing for near copies… (it runs after each scan; exact copies are below)' : d.extras ? `${(d.exactGroups ?? d.exact.length).toLocaleString()} exact and ${(d.nearGroups ?? d.near.length).toLocaleString()} near-duplicate groups · ${d.extras} extra files (${fmtBytes(d.bytes)})${d.near.length ? ` · near copies: ${d.waiting} waiting for you, ${d.skipped} left untagged, ${d.toTag} to tag` : ''}` : 'No duplicates found. Scan first if you added photos.';
    $('#phMoveDupes').disabled = !d.exact.length; $('#phMoveNear').disabled = !d.near.length;
    const groups = [...d.near, ...d.exact].slice(0, 60);
    const LABEL = { '': 'Waiting for you: not tagged', skip: 'Left untagged', tag: 'Will be tagged' };
    // Near copies: your decision. Exact copies: the same file as the kept one, so they share its tags.
    const choice = (x) => `<div class="ph-decide" role="group" aria-label="What to do with ${esc(x.rel)}"><span class="ph-state" data-state="${esc(x.decision || 'wait')}">${LABEL[x.decision || '']}</span><button type="button" data-decide="skip" data-rel="${esc(x.rel)}" ${x.decision === 'skip' ? 'aria-pressed="true"' : ''}>Leave untagged</button><button type="button" data-decide="tag" data-rel="${esc(x.rel)}" ${x.decision === 'tag' ? 'aria-pressed="true"' : ''}>Tag anyway</button><button type="button" data-decide="distinct" data-rel="${esc(x.rel)}">Not a duplicate</button></div>`;
    host.innerHTML = groups.map((g) => `<div class="ph-group"><div class="ph-group-head">${g.type === 'exact' ? 'Exact copies <small>(the same file: they share the kept one’s tags)</small>' : `Near duplicates (difference ${g.distance})`}${g.type === 'near' && g.extras.length > 1 ? `<span class="ph-group-all"><button type="button" class="link-btn" data-decide-all="skip">Leave all untagged</button><button type="button" class="link-btn" data-decide-all="tag">Tag all</button></span>` : ''}</div><div class="ph-strip">${[g.keep, ...g.extras].map((x, j) => `<figure class="${j ? 'extra' : 'keep'}"><img alt="" data-thumb="${esc(x.rel)}"><figcaption><b>${j ? (g.type === 'exact' ? 'Same file' : 'Copy') : 'Kept'}</b> ${esc(x.rel)}<small>${x.width ? `${x.width}×${x.height} · ` : ''}${fmtBytes(x.bytes)}</small></figcaption>${j && g.type === 'near' ? choice(x) : ''}</figure>`).join('')}</div></div>`).join('') + ([...d.exact, ...d.near].length > 60 ? `<p class="empty-note">Showing the first 60 groups.</p>` : '');
    host.querySelectorAll('[data-decide]').forEach(b => b.onclick = () => decideCopies([b.dataset.rel], b.dataset.decide));
    host.querySelectorAll('[data-decide-all]').forEach(b => b.onclick = () => decideCopies([...b.closest('.ph-group').querySelectorAll('[data-decide="skip"]')].map(x => x.dataset.rel), b.dataset.decideAll));
    loadThumbs(host);
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(phErr(e))}</p>`; }
}
// Thumbnails load a few at a time, only for what is on screen.
function loadThumbs(host) {
  const imgs = [...host.querySelectorAll('img[data-thumb]')];
  const io = new IntersectionObserver(entries => entries.forEach(async en => {
    if (!en.isIntersecting) return; io.unobserve(en.target);
    try { en.target.src = await desktop.photos.thumb(photoState.id, en.target.dataset.thumb); } catch { en.target.classList.add('broken'); }
  }), { root: host.closest('.help-content') });
  // The first dozen load at once (the "on screen" signal does not come while the window is covered); the rest when
  // they scroll into view.
  const load = async (img) => { try { img.src = await desktop.photos.thumb(photoState.id, img.dataset.thumb); } catch { img.classList.add('broken'); } };
  imgs.slice(0, 12).forEach(load);
  imgs.slice(12).forEach(img => io.observe(img));
}
async function decideCopies(rels, decision) {
  try {
    await desktop.photos.decide(photoState.id, rels, decision);
    toast(decision === 'tag' ? `${rels.length === 1 ? 'It' : `${rels.length} copies`} will be tagged in the next run` : decision === 'distinct' ? 'Now its own photo: it is tagged like any other' : `${rels.length === 1 ? 'Left' : `${rels.length} copies left`} untagged`);
    renderDuplicates();
  } catch (e) { toast(phErr(e)); }
}
// Re-check: scan again (new or changed files), then regroup. Your decisions are kept.
async function recheckDupes() {
  try { renderJob(await desktop.photos.scan(photoState.id)); } catch (e) { toast(phErr(e)); return; }
  for (let i = 0; i < 600; i++) { const j = await desktop.photos.job(photoState.id).catch(() => null); if (!j?.running) break; await new Promise(r => setTimeout(r, 500)); }
  renderDuplicates();
}
async function moveDupes(includeNear) {
  try {
    const message = await desktop.photos.moveDuplicates(photoState.id, includeNear);
    toast(message.split('. ')[0]);
    renderDuplicates();
  } catch (e) { toast(phErr(e)); }
}

// ---------- tagging lanes ----------
async function renderLanes() {
  try {
    const [lanes, vision] = await Promise.all([desktop.photos.lanes(), desktop.photos.visionModels()]);
    photoState.lanes = lanes;
    desktop.photos.stats(photoState.id).then(({ stats: s }) => { const el = $('#phTagHeld'); el.classList.toggle('hidden', !s.heldBack); el.innerHTML = s.heldBack ? `<strong>${s.heldBack} near cop${s.heldBack === 1 ? 'y is' : 'ies are'} left out</strong> until you decide in <button type="button" class="link-btn" data-goto-dupes>Duplicates</button> (leave untagged, tag anyway, or not a duplicate).` : ''; el.querySelector('[data-goto-dupes]')?.addEventListener('click', () => switchPhotoTab('duplicates')); }).catch(() => {});
    $('#phLocalOn').checked = lanes.local.on;
    $('#phLocalModel').innerHTML = `<option value="">Best installed (automatic)</option>${vision.map(v => `<option value="${esc(v.name)}" ${v.name === lanes.local.model ? 'selected' : ''}>${esc(v.name)}${v.thinks ? ' (thinks first: slower)' : ''}</option>`).join('')}`;
    $('#phNoVision').classList.toggle('hidden', vision.length > 0);
    $('#phCloudList').innerHTML = lanes.cloud.length ? lanes.cloud.map(c => `<div class="ph-lane"><label class="feature-switch"><input type="checkbox" data-lane-on="${esc(c.id)}" ${c.on ? 'checked' : ''}><span><strong>${esc(c.label)}</strong><small>${esc(c.model || lanes.providers[c.provider]?.model || '')} · ${c.hasKey ? 'key stored (encrypted)' : 'no key'}</small></span></label><button type="button" class="link-btn" data-lane-remove="${esc(c.id)}">Remove</button></div>`).join('') : '<p class="empty-note">None. Photos are tagged on this PC only.</p>';
    $('#phProvider').innerHTML = Object.entries(lanes.providers).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('');
    $$('[data-lane-on]').forEach(b => b.onchange = () => saveLanes(l => { l.cloud.find(c => c.id === b.dataset.laneOn).on = b.checked; }));
    $$('[data-lane-remove]').forEach(b => b.onclick = () => saveLanes(l => { l.cloud = l.cloud.filter(c => c.id !== b.dataset.laneRemove); }));
    const { job } = await desktop.photos.stats(photoState.id); renderJob(job);
  } catch (e) { toast(phErr(e)); }
}
async function saveLanes(change) {
  const l = JSON.parse(JSON.stringify(photoState.lanes));
  change(l);
  try { photoState.lanes = await desktop.photos.setLanes({ local: l.local, cloud: l.cloud }); renderLanes(); }
  catch (e) { toast(phErr(e)); renderLanes(); }
}
function addLane() {
  const provider = $('#phProvider').value, key = $('#phKey').value.trim();
  const preset = photoState.lanes.providers[provider];
  if (provider === 'custom' && !$('#phUrl').value.trim()) { toast('Enter the service address.'); return; }
  if (!key && provider !== 'custom') { toast('Enter the API key for this service.'); return; }
  saveLanes(l => { l.cloud.push({ provider, label: preset.label, url: $('#phUrl').value.trim(), model: $('#phModel').value.trim(), key, on: false }); });
  $('#phKey').value = ''; $('#phUrl').value = ''; $('#phModel').value = '';
  toast('Added, switched off. Switch it on to use it; it needs Privacy set to “Connectors allowed”.');
}

// ---------- find and sort ----------
function photoFilters() {
  const f = {};
  for (const [id, key] of [['phfKind', 'kind'], ['phfGenre', 'genre'], ['phfText', 'text'], ['phfYear', 'year'], ['phfScore', 'minScore'], ['phfPerson', 'person'], ['phfRated', 'rated']]) { const v = $(`#${id}`).value.trim(); if (v) f[key] = v; }
  return f;
}
async function runPhotoSearch() {
  const host = $('#phResults');
  try {
    const r = await desktop.photos.search(photoState.id, photoFilters());
    $('#phCount').textContent = `${r.count.toLocaleString()} photo${r.count === 1 ? '' : 's'}${r.count > r.rows.length ? ` (first ${r.rows.length} shown)` : ''}`;
    host.innerHTML = r.rows.length ? r.rows.map(x => `<figure title="${esc(x.alt || x.rel)}"><img alt="${esc(x.alt || '')}" data-thumb="${esc(x.rel)}"><figcaption>${esc(x.name)}<small>${[x.kind, x.genre, x.score ? `★${x.score}` : ''].filter(Boolean).map(esc).join(' · ') || 'not tagged'}</small></figcaption></figure>`).join('') : '<p class="empty-note">Nothing matches.</p>';
    loadThumbs(host);
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(phErr(e))}</p>`; }
}
function sortOptions() { return { by: $('#phSortBy').value, mode: $('#phSortMode').value, outDir: $('#phSortOut').value.trim(), filters: photoFilters() }; }
async function previewSort() {
  try {
    const p = await desktop.photos.plan(photoState.id, sortOptions());
    $('#phPlan').innerHTML = p.items ? `<p><strong>${p.mode === 'move' ? 'Move' : 'Copy'} ${p.items.toLocaleString()} file${p.items === 1 ? '' : 's'}</strong> into ${p.folders.length} folder${p.folders.length === 1 ? '' : 's'} under <code>${esc(p.outDir)}</code>. Nothing is overwritten or deleted.</p>${p.warning ? `<p class="ph-warn">${esc(p.warning)}</p>` : ''}${p.tree ? renderPlanTree(p.tree, p.outDir, p.mode) : ''}<p class="help-note">Nothing moves until you press <b>Sort now…</b> and approve the plan. A list of every file and where it went is saved in the library's <code>.photos</code> folder.</p>` : '<p class="empty-note">No photos match these filters.</p>';
    $('#phApply').disabled = !p.items;
    loadThumbs($('#phPlan'));
  } catch (e) { toast(phErr(e)); }
}
async function applySort() {
  $('#phApply').disabled = true;
  try { const message = await desktop.photos.apply(photoState.id, sortOptions()); toast(message.split('. ')[0]); $('#phPlan').innerHTML = `<p>${esc(message)}</p>`; }
  catch (e) { toast(phErr(e)); }
}

// ---------- the Sheriff (Privacy & system → Models & Auto) ----------
async function renderSheriff() {
  const host = $('#sheriffCard'); if (!host || !desktop?.sheriff) return;
  try {
    const { recent, summary } = await desktop.sheriff.report();
    if (!recent.length) { host.innerHTML = '<p class="empty-note">No answers recorded yet.</p>'; return; }
    // Characters trimmed are shown as tokens (about four characters each), the unit the models count in.
    const saved = Math.round(summary.reduce((n, s) => n + (s.savedChars || 0), 0) / 4);
    host.innerHTML = `<table class="sheriff-table"><thead><tr><th>Model</th><th>Answers</th><th>Worked</th><th>Tokens/s</th><th>Avg time</th><th>Avg tokens read</th></tr></thead><tbody>${summary.map(s => `<tr><td>${esc(s.model)}</td><td>${s.answers}</td><td>${s.okPercent}%</td><td>${s.tps ?? '–'}</td><td>${s.seconds}s</td><td>${s.promptTokens ? Number(s.promptTokens).toLocaleString() : '–'}</td></tr>`).join('')}</tbody></table>
      ${saved ? `<p class="sheriff-saved">Trimming has saved about <b>${saved.toLocaleString()}</b> tokens so far (shorter earlier turns, folder summaries, cut-down tool results).</p>` : ''}
      <details><summary>Last ${recent.length} decisions</summary><ul class="sheriff-log">${recent.map(r => `<li class="${r.ok ? '' : 'bad'}"><time>${esc(new Date(r.at).toLocaleString())}</time> <b>${esc(r.intents)}</b> → ${esc(r.model)}${r.tools ? ` <small>tools: ${esc(r.tools.split(',').length)}</small>` : ''}${r.agent ? ` <small>specialist: ${esc((typeof agentState !== 'undefined' && agentState.list?.agents.find(a => a.id === r.agent)?.name) || r.agent)}</small>` : ''}${r.promptTokens ? ` <small>${Number(r.promptTokens).toLocaleString()} tokens read${r.savedChars ? `, ~${Math.round(r.savedChars / 4).toLocaleString()} saved` : ''}</small>` : ''}${r.why ? `<small>${esc(r.why)}</small>` : ''}${r.ok ? '' : `<small>failed: ${esc(r.error)}</small>`}</li>`).join('')}</ul></details>`;
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(phErr(e))}</p>`; }
}

if (desktop?.photos) {
  $$('[data-phtab]').forEach(b => b.onclick = () => switchPhotoTab(b.dataset.phtab));
  $('#phScan').onclick = async () => { try { renderJob(await desktop.photos.scan(photoState.id)); } catch (e) { toast(phErr(e)); } };
  $('#phTagStart').onclick = async () => { try { renderJob(await desktop.photos.tagStart(photoState.id, Number($('#phTagLimit').value) || 0)); } catch (e) { toast(phErr(e)); } };
  $('#phMoveDupes').onclick = () => moveDupes(false);
  $('#phRecheck').onclick = recheckDupes;
  $('#phMoveNear').onclick = () => moveDupes(true);
  $('#phLocalOn').onchange = () => saveLanes(l => { l.local.on = $('#phLocalOn').checked; });
  $('#phLocalModel').onchange = () => saveLanes(l => { l.local.model = $('#phLocalModel').value; });
  $('#phProvider').onchange = () => $('#phCustomFields').classList.toggle('hidden', $('#phProvider').value !== 'custom');
  $('#phAddLane').onclick = addLane;
  $('#phSearch').onclick = runPhotoSearch;
  $$('#phFilters input, #phFilters select').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') runPhotoSearch(); });
  $('#phPreview').onclick = previewSort;
  $('#phApply').onclick = applySort;
  $('#phAskChat').onclick = () => askAboutLibrary(photoState.id);
}

// A folder catalogued from chat becomes a photo library: show it in Data at once.
if (typeof desktop !== 'undefined' && desktop?.photos?.onProgress) desktop.photos.onProgress(p => { if (p.libraryAdded) refreshSources(); });

// ---------- 3.3: the Photos page — every library on one page, progress always in view ----------
// Each library is a card: what it holds, what is running on it (or what last ran), and its actions. The chosen one
// opens below with its tabs. Progress comes from the main process for every library, whichever page is showing,
// and also shows as a badge on Photos in the menu.
const photoLive = { jobs: {}, libs: [], timer: null };
const libByRoot = (root) => photoLive.libs.find(l => l.path === root);
function jobLine(job) {
  if (!job?.kind) return '';
  const what = { scan: 'Scanning', tag: 'Tagging', sort: 'Sorting' }[job.kind] || job.kind;
  const pct = job.total ? Math.round(job.done / job.total * 100) : 0;
  if (job.running) return `<div class="ph-card-job" role="status"><span>${what}… ${job.total ? `${job.done.toLocaleString()} of ${job.total.toLocaleString()} (${pct}%)` : ''}${job.failed ? ` · ${job.failed} failed` : ''}</span><div class="ph-bar"><i style="width:${pct}%"></i></div></div>`;
  return job.message ? `<div class="ph-card-job done"><span>Last: ${esc(job.message)}${job.finishedAt ? ` <small>(${esc(new Date(job.finishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))})</small>` : ''}</span></div>` : '';
}
function photoCard(l) {
  const s = l.stats || {};
  const picked = l.id === photoState.id;
  const tile = (n, label, cls = '') => `<span class="ph-mini ${cls}"><b>${Number(n || 0).toLocaleString()}</b>${label}</span>`;
  const running = photoLive.jobs[l.path]?.running;
  return `<article class="ph-card${picked ? ' picked' : ''}" data-lib="${esc(l.id)}">
    <header><button type="button" class="ph-card-title" data-lib-open="${esc(l.id)}"><strong>${esc(l.name)}</strong><small title="${esc(l.path)}">${esc(l.path)}</small></button>${l.key ? `<code class="ph-key" title="Name it in a chat">@${esc(l.key)}</code>` : ''}</header>
    <div class="ph-minis">${s.files ? `${tile(s.files, 'photos')}${tile(s.unique, 'unique')}${tile(s.tagged, 'tagged')}${s.waiting ? tile(s.waiting, 'wait for you', 'warn') : ''}` : '<span class="empty-note">Not scanned yet</span>'}</div>
    <div class="ph-card-progress" data-lib-job="${esc(l.path)}">${jobLine(photoLive.jobs[l.path])}</div>
    <footer><button type="button" class="secondary" data-lib-open="${esc(l.id)}">${picked ? 'Shown below' : 'Open'}</button><button type="button" data-lib-scan="${esc(l.id)}"${running ? ' disabled' : ''}>Scan</button><button type="button" data-lib-tag="${esc(l.id)}"${running || !s.files ? ' disabled' : ''}>Tag</button><button type="button" data-lib-ask="${esc(l.id)}">Ask in chat</button><button type="button" class="icon-btn" data-lib-remove="${esc(l.id)}" title="Take off the list (no photo changes)" aria-label="Take ${esc(l.name)} off the list">${icon('x')}</button></footer>
  </article>`;
}
async function renderPhotoLibraries() {
  const bar = $('#photoLibBar');
  if (!bar || !desktop?.photos) return [];
  let libs = [];
  try { libs = await desktop.photos.libraries(); } catch (e) { toast(phErr(e)); }
  photoLive.libs = libs;
  for (const l of libs) if (l.job) photoLive.jobs[l.path] = l.job;
  const keys = new Map(((typeof dataState !== 'undefined' && dataState.sources) || []).map(s => [s.id, s.key]));
  libs.forEach(l => { l.key = keys.get(l.id) || l.key || ''; });
  bar.innerHTML = libs.length
    ? `<div class="page-head ph-head"><div><h2>Photos</h2><p>${libs.length} photo librar${libs.length === 1 ? 'y' : 'ies'}. Scanning, tagging and sorting run in the background, and their progress stays in view.</p></div><div class="page-head-actions"><button type="button" class="primary" id="photoLibAdd">${icon('plus')}Add a photo folder</button></div></div><div class="ph-cards" id="phCards">${libs.map(photoCard).join('')}</div>`
    : `<div class="page-empty"><h2>Photos</h2><p>${esc(FUNCTION_INFO.photos.what)}</p><p class="help-note">${esc(FUNCTION_INFO.photos.how)}</p><button type="button" id="photoLibAdd" class="primary">${icon('plus')}Add a photo folder</button></div>`;
  $('#photoLibAdd').onclick = async () => {
    try { const lib = await desktop.photos.addLibrary(); if (lib) { await refreshSources(); photoState.id = lib.id; await openPhotosPage(); toast(`Added ${lib.name}. Scan it to see what it holds.`); } } catch (e) { toast(cleanError(e)); }
  };
  bar.querySelectorAll('[data-lib-open]').forEach(b => b.onclick = async () => { await openPhotos(b.dataset.libOpen); renderPhotoLibraries(); requestAnimationFrame(() => $('#photosModal')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); });
  const start = (id, fn) => fn().then(j => { const l = photoLive.libs.find(x => x.id === id); if (l && j) photoLive.jobs[l.path] = j; renderPhotoLibraries(); if (photoState.id === id) renderJob(j); }).catch(e => toast(phErr(e)));
  bar.querySelectorAll('[data-lib-scan]').forEach(b => b.onclick = () => start(b.dataset.libScan, () => desktop.photos.scan(b.dataset.libScan)));
  bar.querySelectorAll('[data-lib-tag]').forEach(b => b.onclick = () => start(b.dataset.libTag, () => desktop.photos.tagStart(b.dataset.libTag, 0)));
  bar.querySelectorAll('[data-lib-ask]').forEach(b => b.onclick = () => askAboutLibrary(b.dataset.libAsk));
  bar.querySelectorAll('[data-lib-remove]').forEach(b => b.onclick = async () => {
    const l = photoLive.libs.find(x => x.id === b.dataset.libRemove);
    if (!l || !window.confirm(`Take “${l.name}” off the list?\n\nNo photo is changed or deleted. Its catalogue stays in the hidden .photos folder inside it, so adding it again is quick.`)) return;
    try { await desktop.data.remove(l.id); await refreshSources(); if (photoState.id === l.id) photoState.id = null; delete photoLive.jobs[l.path]; await openPhotosPage(); toast(`${l.name} is no longer listed`); } catch (e) { toast(phErr(e)); }
  });
  updatePhotoBadge();
  return libs;
}
// "Ask in chat": a new chat with the library named by @, so it is attached to that message for sure.
function askAboutLibrary(id) {
  const l = photoLive.libs.find(x => x.id === id) || sourceById(id);
  showPage('chat'); newChat();
  const box = $('#prompt');
  const key = (typeof dataState !== 'undefined' && dataState.sources.find(s => s.id === id)?.key) || '';
  box.value = key ? `@${key} What is in this photo library, and how should I sort it?` : 'What is in this photo library, and how should I sort it?';
  if (!key && !state.dataSelection.includes(id)) attachSources([id]);
  box.focus(); box.dispatchEvent(new Event('input'));
  if (l) toast(`Ask anything about ${l.name}`);
}
// The badge on Photos in the menu: what is running (with a percentage), from any page.
function updatePhotoBadge() {
  if (typeof setNavBadge !== 'function') return;
  const running = Object.entries(photoLive.jobs).filter(([, j]) => j?.running);
  if (!running.length) { setNavBadge('photos', ''); return; }
  const [root, j] = running[0];
  const pct = j.total ? Math.round(j.done / j.total * 100) : 0;
  setNavBadge('photos', running.length > 1 ? `${running.length} jobs` : `${pct}%`, `${{ scan: 'Scanning', tag: 'Tagging', sort: 'Sorting' }[j.kind] || j.kind} ${libByRoot(root)?.name || ''}: ${j.done || 0} of ${j.total || '?'}`);
}
// Progress for every library, whichever page is open.
if (desktop?.photos?.onProgress) desktop.photos.onProgress(p => {
  if (p.libraryAdded || !p.root) return;
  photoLive.jobs[p.root] = p;
  const host = document.querySelector(`[data-lib-job="${CSS.escape(p.root)}"]`);
  if (host) host.innerHTML = jobLine(p);
  if (!p.running) { clearTimeout(photoLive.timer); photoLive.timer = setTimeout(() => { if (typeof shell !== 'undefined' && shell.page === 'photos') renderPhotoLibraries(); }, 300); }
  updatePhotoBadge();
});

// ---------- 3.3: the sort preview as the new folder layout ----------
function renderPlanTree(tree, outDir, mode) {
  const node = (n, depth) => `<li class="ph-tree-node"><details${depth < 2 ? ' open' : ''}><summary>${icon('folder')}<span class="ph-tree-name">${esc(n.name)}</span><b>${n.count.toLocaleString()}</b></summary>${n.samples.length ? `<ul class="ph-tree-files">${n.samples.map(s => `<li title="from ${esc(s.from)}"><img alt="" data-thumb="${esc(s.from)}"><span>${esc(s.name)}<small>from ${esc(s.from)}</small></span></li>`).join('')}${n.files > n.samples.length ? `<li class="more">…and ${(n.files - n.samples.length).toLocaleString()} more</li>` : ''}</ul>` : ''}${n.children.length ? `<ul>${n.children.map(c => node(c, depth + 1)).join('')}${n.more ? `<li class="more">…and ${n.more} more folders</li>` : ''}</ul>` : ''}</details></li>`;
  return `<div class="ph-tree" aria-label="The new folder layout"><div class="ph-tree-root">${icon('folder')}<code>${esc(outDir)}</code><span>${mode === 'move' ? 'files are moved here' : 'copies go here; the originals stay'}</span></div><ul>${tree.children.map(c => node(c, 0)).join('')}${tree.more ? `<li class="more">…and ${tree.more} more folders</li>` : ''}</ul></div>`;
}
