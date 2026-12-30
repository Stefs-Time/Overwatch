// Photos → Shoots and Rules (3.15). Shoots: the Model Name → Date layout read and confirmed once, then each shoot
// with its looks, picks and rejects (and why), posting sets per platform with crops and "posted before", export,
// XMP sidecars and the shoot report. Rules: move photos by their tags, with a preview, a byte-checked move and undo.
const shootUi = { layout: null, shoot: null, analysis: null, filter: 'all', platform: 'instagram-feed', set: null, exclude: [], platforms: null, rule: null, captions: {}, setRun: 0 };
const psErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const psBytes = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round((n || 0) / 1e3)} KB`;
async function psThumbs(host) {
  for (const img of host.querySelectorAll('img[data-rel]')) {
    if (img.src) continue;
    desktop.photos.thumb(photoState.id, img.dataset.rel).then(src => { if (src) img.src = src; }).catch(() => {});
  }
}

// ---------- Shoots ----------
async function renderShoots() {
  const id = photoState.id; if (!id) return;
  const host = $('#psBody');
  host.innerHTML = '<p class="empty-note">Reading the folders…</p>';
  const lay = await desktop.photos.layoutRead(id).catch(e => ({ error: psErr(e) }));
  if (lay.error) { host.innerHTML = `<p class="empty-note">${esc(lay.error)}</p>`; return; }
  shootUi.layout = lay.saved || lay.found.layout;
  if (!lay.saved) return drawLayout(lay.found, true);
  host.innerHTML = `<div class="ps-tools">
      <button type="button" class="secondary" id="psRelayout">Change the folder layout</button>
      <button type="button" class="secondary" id="psQuality" title="Measures sharpness and blown highlights or shadows of every photo (on this PC, about 20 photos a second)">Measure quality</button>
      <button type="button" class="secondary" id="psSidecars" title="Writes tags, people, stars, pick/reject labels and descriptions to .xmp files beside the photos, for Lightroom, Bridge and Capture One. Originals are not changed.">Write XMP sidecars</button>
      <button type="button" class="secondary" id="psLibReport">Library report</button></div>
    <div id="psLib"></div><div class="ps-shoots" id="psList"></div><div id="psShoot"></div>`;
  $('#psRelayout').onclick = async () => drawLayout((await desktop.photos.layoutRead(id)).found, false);
  $('#psQuality').onclick = async () => { try { await desktop.photos.qualityStart(id); toast('Measuring quality. It runs in the background; picks get better when it finishes.'); } catch (e) { toast(psErr(e)); } };
  $('#psSidecars').onclick = async () => { if (!confirm('Write .xmp sidecars beside every photo in this library? Your photos are not changed, and sidecars made by other programs (Lightroom) are left alone.')) return; try { const r = await desktop.photos.sidecars(id); toast(`${r.written} sidecar${r.written === 1 ? '' : 's'} written${r.kept ? `, ${r.kept} from other programs left alone` : ''}.`); } catch (e) { toast(psErr(e)); } };
  $('#psLibReport').onclick = () => drawLibraryReport();
  const shoots = await desktop.photos.shoots(id);
  $('#psList').innerHTML = shoots.length ? `<table class="ps-table"><thead><tr><th>Model</th><th>Date</th><th>Shoot</th><th>Photos</th></tr></thead><tbody>${shoots.map((s, i) => `<tr data-shoot="${i}" tabindex="0"><td>${esc(s.person)}</td><td>${esc(s.day || '')}</td><td>${esc(s.shoot.split('/').pop())}</td><td>${s.files}</td></tr>`).join('')}</tbody></table>` : '<p class="empty-note">No shoots found in the layout. Check the folder layout.</p>';
  $$('#psList [data-shoot]').forEach(r => { const open = () => openShoot(shoots[Number(r.dataset.shoot)].shoot); r.onclick = open; r.onkeydown = (e) => { if (e.key === 'Enter') open(); }; });
}
function drawLayout(found, first) {
  const id = photoState.id, host = $('#psBody');
  const l = found.layout;
  const level = (name, val) => `<select id="${name}">${[[-1, 'none'], [0, 'first folder'], [1, 'second folder'], [2, 'third folder']].map(([v, t]) => `<option value="${v}"${v === val ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
  host.innerHTML = `<div class="ps-layout">
    <h3>${first ? 'How your shoots are laid out' : 'Change the folder layout'}</h3>
    <p class="hint">Read from the folders: who is in each shoot and when. Nothing is moved or renamed.</p>
    <div class="ps-found" id="psFound"></div>
    <div class="ps-levels"><label>People are in the ${level('psPersonLevel', l.personLevel)}</label><label>Dates are in the ${level('psDateLevel', l.dateLevel)}</label></div>
    <label class="field"><span>Corrections (one per line: <code>Folder name = Person, Person</code>)</span><textarea id="psAliases" rows="3" placeholder="Mia & Tom = Mia Jones, Tom Lee">${esc(Object.entries(l.aliases || {}).map(([k, v]) => `${k} = ${v}`).join('\n'))}</textarea></label>
    <div class="button-row"><button type="button" class="secondary" id="psLayoutPreview">Preview</button><button type="button" class="primary" id="psLayoutApply">Use this layout</button></div></div>`;
  const current = () => ({ personLevel: Number($('#psPersonLevel').value), dateLevel: Number($('#psDateLevel').value), aliases: Object.fromEntries($('#psAliases').value.split('\n').map(x => x.split('=')).filter(x => x.length === 2).map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k && v)) });
  const show = (f) => { $('#psFound').innerHTML = `<div class="ps-stats"><div><b>${f.people.length}</b>people</div><div><b>${f.shoots}</b>shoots</div><div><b>${f.files}</b>files</div><div><b>${esc(f.from || '?')} – ${esc(f.to || '?')}</b>dates</div></div>
    <p class="ps-people">${f.people.slice(0, 24).map(p => `<span>${esc(p.name)} <small>${p.shoots}</small></span>`).join('')}${f.people.length > 24 ? `<span>and ${f.people.length - 24} more</span>` : ''}</p>
    ${f.oddCount ? `<details><summary>${f.oddCount} folder${f.oddCount === 1 ? '' : 's'} do not follow the layout (kept out of shoots)</summary><ul>${f.odd.map(o => `<li>${esc(o)}</li>`).join('')}</ul></details>` : ''}`; };
  show(found);
  $('#psLayoutPreview').onclick = async () => { try { show(await desktop.photos.layoutPreview(id, current())); } catch (e) { toast(psErr(e)); } };
  $('#psLayoutApply').onclick = async () => { try { const r = await desktop.photos.layoutApply(id, current()); toast(`${r.people.length} people and ${r.shoots} shoots.`); renderShoots(); } catch (e) { toast(psErr(e)); } };
}
async function drawLibraryReport() {
  const r = await desktop.photos.libraryReport(photoState.id);
  const h = r.health;
  $('#psLib').innerHTML = `<div class="ps-report"><div class="ps-stats"><div><b>${r.files}</b>files</div><div><b>${r.shoots}</b>shoots</div><div><b>${r.people.length}</b>people</div><div><b>${r.newThisWeek}</b>new this week</div><div><b>${r.posted}</b>posted</div><div><b>${r.tagged}</b>tagged</div></div>
    <h4>Archive health</h4><ul class="ps-health">
    <li>${h.exactExtras} extra exact cop${h.exactExtras === 1 ? 'y' : 'ies'} (${psBytes(h.exactBytes)} to win back)</li><li>${h.unreadable} unreadable</li><li>${h.rawWithoutJpg} RAW without a JPG · ${h.jpgWithoutRaw} JPG without its RAW</li><li>${h.undated} without a date</li>${h.outsideLayout != null ? `<li>${h.outsideLayout} outside the Model → Date layout</li>` : ''}</ul></div>`;
}
async function openShoot(shoot) {
  shootUi.shoot = shoot; shootUi.exclude = []; shootUi.set = null;
  const host = $('#psShoot');
  host.innerHTML = '<p class="empty-note">Looking at the shoot…</p>';
  host.scrollIntoView({ block: 'start', behavior: 'smooth' });
  // 4.1: a slow answer for one shoot never shows under another one you opened meanwhile.
  const here = () => shootUi.shoot === shoot && host.isConnected;
  let analysis;
  try { analysis = await desktop.photos.shoot(photoState.id, shoot); shootUi.platforms ||= await desktop.photos.platforms(); } catch (e) { if (here()) host.innerHTML = `<p class="empty-note">${esc(psErr(e))}</p>`; return; }
  if (!here()) return;
  shootUi.analysis = analysis;
  drawShoot();
}
function drawShoot() {
  const a = shootUi.analysis, host = $('#psShoot');
  const rows = a.rows.filter(r => shootUi.filter === 'all' || (shootUi.filter === 'picks' && r.pick) || (shootUi.filter === 'rejects' && r.reject));
  host.innerHTML = `<div class="ps-shoot">
    <h3>${esc(a.person)} · ${esc(a.day || a.shoot)}</h3>
    <div class="ps-stats"><div><b>${a.frames}</b>frames</div><div><b>${a.usable}</b>usable</div><div><b>${a.picks}</b>picks</div><div><b>${a.rejects}</b>rejects</div><div><b>${a.looks.length}</b>looks</div><div><b>${a.series}</b>bursts folded</div>${a.minutes != null ? `<div><b>${a.minutes} min</b>long</div>` : ''}</div>
    <div class="ps-tools"><div class="seg" role="radiogroup" aria-label="Show">${[['all', 'All'], ['picks', 'Picks'], ['rejects', 'Rejects']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${shootUi.filter === k}" data-psfilter="${k}">${l}</button>`).join('')}</div>
      <button type="button" class="secondary" id="psReport">Shoot report</button><button type="button" class="secondary" id="psPdf">Save report as PDF</button><button type="button" class="secondary" id="psShootSidecars">Sidecars for this shoot</button></div>
    <div class="ps-grid">${rows.map(r => `<figure class="ps-card${r.pick ? ' pick' : ''}${r.reject ? ' reject' : ''}" data-sha="${r.sha1}"><img data-rel="${esc(r.rel)}" alt="${esc(r.description || r.name)}"><figcaption><b>${esc(r.name)}</b><span>look ${r.look} · ${r.merit}%${r.tech ? ` · sharp ${r.tech}/5` : ''}</span>${r.reject ? `<i>${esc(r.why.join('; '))}</i>` : ''}<span class="ps-card-act"><button type="button" data-rate="Green" title="Pick">Pick</button><button type="button" data-rate="Red" title="Reject">Reject</button></span></figcaption></figure>`).join('') || '<p class="empty-note">Nothing here.</p>'}</div>
    <h3>Posting set</h3>
    <div class="ps-platforms" role="radiogroup" aria-label="Platform">${Object.entries(shootUi.platforms).map(([k, p]) => `<button type="button" role="radio" aria-checked="${shootUi.platform === k}" data-platform="${k}">${esc(p.label)}</button>`).join('')}</div>
    <div id="psSet"></div></div>`;
  psThumbs(host);
  $$('#psShoot [data-psfilter]').forEach(b => b.onclick = () => { shootUi.filter = b.dataset.psfilter; drawShoot(); });
  $$('#psShoot [data-rate]').forEach(b => b.onclick = async (e) => { e.stopPropagation(); const sha = b.closest('[data-sha]').dataset.sha, shoot = shootUi.shoot; try { await desktop.photos.rate(photoState.id, [sha], { label: b.dataset.rate, stars: b.dataset.rate === 'Green' ? 5 : 1 }); const analysis = await desktop.photos.shoot(photoState.id, shoot); if (shootUi.shoot !== shoot) return; shootUi.analysis = analysis; drawShoot(); } catch (err) { toast(psErr(err)); } });
  $$('#psShoot [data-platform]').forEach(b => b.onclick = () => { shootUi.platform = b.dataset.platform; shootUi.exclude = []; $$('#psShoot [data-platform]').forEach(x => x.setAttribute('aria-checked', x === b)); drawSet(); });
  $('#psReport').onclick = () => shootReportOpen(false);
  $('#psPdf').onclick = () => shootReportOpen(true);
  $('#psShootSidecars').onclick = async () => { try { const r = await desktop.photos.sidecars(photoState.id, shootUi.shoot); toast(`${r.written} sidecar${r.written === 1 ? '' : 's'} written${r.kept ? `, ${r.kept} left alone` : ''}.`); } catch (e) { toast(psErr(e)); } };
  drawSet();
}
async function shootReportOpen(pdf) {
  try { toast('Making the report…'); const r = await desktop.photos.shootReport(photoState.id, shootUi.shoot); await desktop.photos.openReport(r.file, pdf); }
  catch (e) { toast(psErr(e)); }
}
async function drawSet() {
  const host = $('#psSet'), run = ++shootUi.setRun;
  // What you wrote for this shoot and platform is kept while the set is drawn again (Swap, Pick, another platform).
  const words = shootUi.captions[`${photoState.id}|${shootUi.shoot}|${shootUi.platform}`] ||= { caption: '', alt: '', draft: '' };
  let set;
  try { set = await desktop.photos.postingSet(photoState.id, shootUi.shoot, shootUi.platform, { exclude: shootUi.exclude }); }
  catch (e) { if (run === shootUi.setRun) host.innerHTML = `<p class="empty-note">${esc(psErr(e))}</p>`; return; }
  if (run !== shootUi.setRun || !host.isConnected) return;
  const s = shootUi.set = set;
  host.innerHTML = `<p class="hint">${s.items.length} image${s.items.length === 1 ? '' : 's'}${s.size ? ` at ${s.size[0]}×${s.size[1]}` : ''}, strongest first, chosen for variety. Click <b>Swap</b> to replace one with the next best.</p>
    <div class="ps-grid ps-set">${s.items.map(r => `<figure class="ps-card" data-sha="${r.sha1}"><span class="ps-n">${r.n}</span><img data-rel="${esc(r.rel)}" alt=""><figcaption><b>${esc(r.name)}</b><span>${r.merit}%${s.ratio ? ` · crop keeps ${Math.round(r.crop.keeps * 100)}%` : ''}</span>${r.mature ? '<i>mature</i>' : ''}${r.already ? `<i>posted before: ${esc(r.already)}</i>` : ''}<span class="ps-card-act"><button type="button" data-swap>Swap</button></span></figcaption></figure>`).join('') || '<p class="empty-note">No usable photos for this platform.</p>'}</div>
    <div class="ps-caption"><label class="field"><span>Caption <small>(a draft for you to edit${s.platform === 'x' ? '; X allows 280 characters' : ''})</small></span><textarea id="psCaption" rows="4" placeholder="Press Draft caption, or write your own."></textarea></label><label class="field"><span>Alt text for the first image</span><input id="psAlt"></label><div class="button-row"><button type="button" class="secondary" id="psDraft">Draft caption</button><button type="button" class="secondary" id="psCopy">Copy caption</button></div></div>
    <div class="button-row"><button type="button" class="secondary" id="psMarkPosted">Mark as posted</button><button type="button" class="primary" id="psExport">Export for ${esc(s.label)}…</button></div>`;
  psThumbs(host);
  $$('#psSet [data-swap]').forEach(b => b.onclick = () => { shootUi.exclude.push(b.closest('[data-sha]').dataset.sha); drawSet(); });
  $('#psExport').onclick = async () => { try { const r = await desktop.photos.exportSet(photoState.id, s); if (r) toast(`${r.written.length} file${r.written.length === 1 ? '' : 's'} exported, cropped and sized for ${s.label}. Location and camera data are not included.`); } catch (e) { toast(psErr(e)); } };
  const capBox = $('#psCaption'), altBox = $('#psAlt');
  capBox.value = words.caption; altBox.value = words.alt;
  capBox.oninput = () => { words.caption = capBox.value; }; altBox.oninput = () => { words.alt = altBox.value; };
  $('#psDraft').onclick = async () => {
    const b = $('#psDraft'), before = words.caption;
    if (before.trim() && before !== words.draft && !confirm('Replace the caption you wrote with a new draft?')) return;
    b.disabled = true; b.textContent = 'Writing…';
    try {
      const c = await desktop.photos.captions(s);
      if (words.caption !== before) toast('You typed meanwhile, so your own caption is kept.');
      else { words.caption = words.draft = c.caption; words.alt = c.alt; if (capBox.isConnected) { capBox.value = c.caption; altBox.value = c.alt; } else if (words === shootUi.captions[`${photoState.id}|${shootUi.shoot}|${shootUi.platform}`] && $('#psCaption')) { $('#psCaption').value = c.caption; $('#psAlt').value = c.alt; } }
    } catch (e) { toast(psErr(e)); }
    b.disabled = false; b.textContent = 'Draft caption';
  };
  $('#psCopy').onclick = () => { copyText($('#psCaption').value, null, 'Caption copied. Posting stays with you (or Actions, with your approval).'); };
  $('#psMarkPosted').onclick = async (e) => { e.target.disabled = true; try { await desktop.photos.markPosted(photoState.id, s.items, s.platform); toast('Marked as posted. These are flagged if you pick them again.'); } catch (err) { toast(psErr(err)); } drawSet(); };
}

// ---------- Rules ----------
const RULE_TOKENS = '{person} {year} {month} {date} {kind} {genre} {shoot} {camera} {topic}';
async function renderPhotoRules() {
  const host = $('#prBody');
  const [list, history] = await Promise.all([desktop.photos.rules(), desktop.photos.moveHistory()]);
  host.innerHTML = `<p class="hint">A rule moves the photos that match it into a folder you choose. Every run shows a preview first, moves across drives are checked byte for byte, and every run can be undone. Nothing is deleted or overwritten.</p>
    <div class="pr-list">${list.map(r => `<div class="pr-rule" data-rule="${r.id}"><div><b>${esc(r.name)}</b><small>${esc(ruleSummary(r))} → ${esc(r.target)}${r.mode === 'copy' ? ' (copy)' : ''}</small></div><button type="button" class="secondary" data-rule-preview>Preview</button><button type="button" class="link-btn" data-rule-edit>Edit</button><button type="button" class="link-btn" data-rule-remove>Remove</button></div>`).join('') || '<p class="empty-note">No rules yet.</p>'}</div>
    <div class="button-row"><button type="button" class="secondary" id="prNew">New rule</button></div>
    <div id="prEdit"></div><div id="prPlan"></div>
    <h3>History</h3><div class="pr-history">${history.map(h => `<div><span>${esc(new Date(h.at).toLocaleString())} · ${esc(h.rule)} · ${h.files} file${h.files === 1 ? '' : 's'} ${h.mode === 'copy' ? 'copied' : 'moved'}${h.failed ? `, ${h.failed} failed` : ''}</span>${h.undone ? '<small>undone</small>' : `<button type="button" class="link-btn" data-undo="${esc(h.id)}">Undo</button>`}</div>`).join('') || '<p class="empty-note">No runs yet.</p>'}</div>`;
  $('#prNew').onclick = () => editRule({ name: '', match: {}, target: '', mode: 'move' });
  $$('#prBody [data-rule]').forEach(row => {
    const r = list.find(x => x.id === row.dataset.rule);
    row.querySelector('[data-rule-preview]').onclick = () => previewRule(r);
    row.querySelector('[data-rule-edit]').onclick = () => editRule(r);
    row.querySelector('[data-rule-remove]').onclick = async () => { if (confirm(`Remove the rule "${r.name}"? Photos it moved stay where they are.`)) { await desktop.photos.ruleRemove(r.id); renderPhotoRules(); } };
  });
  $$('#prBody [data-undo]').forEach(b => b.onclick = async () => { if (!confirm('Put every file of this run back where it was?')) return; try { const r = await desktop.photos.moveUndo(b.dataset.undo); toast(`${r.back} file${r.back === 1 ? '' : 's'} back${r.failed.length ? `, ${r.failed.length} could not be moved back` : ''}.`); } catch (e) { toast(psErr(e)); } renderPhotoRules(); });
}
function ruleSummary(r) {
  const m = r.match || {}, parts = [];
  if (m.person) parts.push(m.person); if (m.kind) parts.push(m.kind); if (m.genre) parts.push(m.genre);
  if (m.picks) parts.push('picks'); if (m.rejects) parts.push('rejects'); if (m.minQuality) parts.push(`quality ${m.minQuality}+`); if (m.minStars) parts.push(`${m.minStars}+ stars`);
  if (m.keyword) parts.push(`"${m.keyword}"`); if (m.olderThanDays) parts.push(`older than ${m.olderThanDays} days`); if (m.mature === true) parts.push('mature only'); if (m.mature === false) parts.push('no mature');
  return parts.join(', ') || 'every photo';
}
function editRule(r) {
  const m = r.match || {};
  const kinds = ['', 'portfolio', 'client-work', 'personal', 'snapshot', 'screenshot', 'document', 'meme', 'artwork', 'other'];
  $('#prEdit').innerHTML = `<div class="pr-editor">
    <label class="field"><span>Name</span><input id="prName" value="${esc(r.name)}" placeholder="Sarah's picks to my portfolio"></label>
    <div class="pr-fields">
      <label class="field"><span>Person (or several, with commas)</span><input id="prPerson" value="${esc(m.person || '')}"></label>
      <label class="field"><span>Kind</span><select id="prKind">${kinds.map(k => `<option value="${k}"${m.kind === k ? ' selected' : ''}>${k || 'any'}</option>`).join('')}</select></label>
      <label class="field"><span>Genre</span><input id="prGenre" value="${esc(m.genre || '')}" placeholder="portrait, boudoir…"></label>
      <label class="field"><span>Keyword</span><input id="prKeyword" value="${esc(m.keyword || '')}"></label>
      <label class="field"><span>Quality at least</span><select id="prQuality">${['', 2, 3, 4, 5].map(v => `<option value="${v}"${String(m.minQuality || '') === String(v) ? ' selected' : ''}>${v || 'any'}</option>`).join('')}</select></label>
      <label class="field"><span>Stars at least</span><select id="prStars">${['', 2, 3, 4, 5].map(v => `<option value="${v}"${String(m.minStars || '') === String(v) ? ' selected' : ''}>${v || 'any'}</option>`).join('')}</select></label>
      <label class="field"><span>Picks or rejects</span><select id="prPick"><option value="">any</option><option value="picks"${m.picks ? ' selected' : ''}>picks only</option><option value="rejects"${m.rejects ? ' selected' : ''}>rejects only</option></select></label>
      <label class="field"><span>Older than (days)</span><input id="prOlder" type="number" min="0" value="${esc(m.olderThanDays || '')}"></label>
      <label class="field"><span>Mature</span><select id="prMature"><option value="">any</option><option value="only"${m.mature === true ? ' selected' : ''}>only mature</option><option value="none"${m.mature === false ? ' selected' : ''}>no mature</option></select></label>
    </div>
    <label class="field"><span>Target folder (you can use ${RULE_TOKENS})</span><span class="pr-target"><input id="prTarget" value="${esc(r.target)}" placeholder="D:\\Portfolio\\{person}\\{year}"><button type="button" class="secondary" id="prBrowse">Browse…</button></span></label>
    <label class="check"><input type="checkbox" id="prCopy"${r.mode === 'copy' ? ' checked' : ''}> Copy instead of moving</label>
    <div class="button-row"><button type="button" class="secondary" id="prCancel">Cancel</button><button type="button" class="primary" id="prSave">Save and preview</button></div></div>`;
  $('#prBrowse').onclick = async () => { const f = await desktop.photos.pickFolder(); if (f) $('#prTarget').value = f + ($('#prTarget').value.match(/(\\\{[^}]+\})+$/)?.[0] || ''); };
  $('#prCancel').onclick = () => { $('#prEdit').innerHTML = ''; };
  $('#prSave').onclick = async () => {
    const pick = $('#prPick').value, mature = $('#prMature').value;
    const rule = { id: r.id, name: $('#prName').value.trim() || 'Rule', target: $('#prTarget').value.trim(), mode: $('#prCopy').checked ? 'copy' : 'move',
      match: { person: $('#prPerson').value.trim(), kind: $('#prKind').value, genre: $('#prGenre').value.trim(), keyword: $('#prKeyword').value.trim(), minQuality: $('#prQuality').value, minStars: $('#prStars').value, picks: pick === 'picks', rejects: pick === 'rejects', olderThanDays: $('#prOlder').value, ...(mature ? { mature: mature === 'only' } : {}) } };
    try { const saved = await desktop.photos.ruleSave(rule); $('#prEdit').innerHTML = ''; await renderPhotoRules(); previewRule(saved); } catch (e) { toast(psErr(e)); }
  };
}
async function previewRule(r) {
  const host = $('#prPlan'), library = photoState.id;   // the run is for the library the preview was made of
  host.innerHTML = '<p class="empty-note">Working out what would move…</p>';
  let plan; try { plan = await desktop.photos.rulePlan(library, r); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(psErr(e))}</p>`; return; }
  host.innerHTML = `<div class="pr-preview"><h3>${esc(r.name)}: preview</h3>
    <div class="ps-stats"><div><b>${plan.photos}</b>photos</div><div><b>${plan.files}</b>files (with RAW and sidecars)</div><div><b>${psBytes(plan.bytes)}</b>${plan.sameDrive ? 'same drive: instant' : 'to another drive'}</div>${plan.free != null ? `<div><b>${psBytes(plan.free)}</b>free there</div>` : ''}${plan.renamed ? `<div><b>${plan.renamed}</b>renamed (name already taken)</div>` : ''}</div>
    ${plan.enoughSpace ? '' : '<p class="warn">Not enough free space on the target drive.</p>'}
    <ul class="pr-folders">${plan.folders.map(([f, n]) => `<li><span>${esc(f)}</span><b>${n}</b></li>`).join('')}</ul>
    <div class="ps-grid">${plan.examples.map(rel => `<figure class="ps-card"><img data-rel="${esc(rel)}" alt=""><figcaption><b>${esc(rel.split(/[\\/]/).pop())}</b></figcaption></figure>`).join('')}</div>
    <div class="button-row"><button type="button" class="primary" id="prRun"${!plan.files || !plan.enoughSpace ? ' disabled' : ''}>${r.mode === 'copy' ? 'Copy' : 'Move'} ${plan.files} file${plan.files === 1 ? '' : 's'}…</button></div></div>`;
  psThumbs(host);
  $('#prRun').onclick = async () => {
    if (!confirm(`${r.mode === 'copy' ? 'Copy' : 'Move'} ${plan.files} files into ${plan.folders.length} folder${plan.folders.length === 1 ? '' : 's'}? You can undo it from History.`)) return;
    $('#prRun').disabled = true;
    try { const res = await desktop.photos.ruleApply(library, r); toast(`${res.mode === 'copy' ? 'Copied' : 'Moved'} ${res.moved} file${res.moved === 1 ? '' : 's'}${res.failed.length ? `; ${res.failed.length} could not be (see History)` : ''}.`); }
    catch (e) { toast(psErr(e)); }
    host.innerHTML = ''; renderPhotoRules();
  };
}

// ---------- the viewer: any photo full size, with what is known about it; ← → to move, P pick, X reject, 1-5 stars ----------
const viewer = { list: [], i: 0, info: null, loading: null, onChange: null, zoom: 1, x: 0, y: 0 };
function openViewer(rels, index = 0, onChange = null) {
  viewer.list = rels; viewer.i = index; viewer.onChange = onChange; viewer.info = null;
  let el = $('#photoViewer');
  if (!el) {
    el = document.createElement('div'); el.id = 'photoViewer'; el.className = 'pv'; el.tabIndex = -1;
    el.innerHTML = `<button type="button" class="pv-close" aria-label="Close" data-pv="close">×</button><button type="button" class="pv-nav prev" aria-label="Previous" data-pv="prev">‹</button><div class="pv-stage"><img alt=""></div><button type="button" class="pv-nav next" aria-label="Next" data-pv="next">›</button><aside class="pv-info"></aside>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => { const a = e.target.closest('[data-pv]')?.dataset.pv; if (a === 'close' || e.target === el) closeViewer(); if (a === 'prev') stepViewer(-1); if (a === 'next') stepViewer(1); });
    el.addEventListener('keydown', viewerKeys);
    wireViewerZoom(el);
  }
  el.classList.remove('hidden'); el.focus(); drawViewer();
}
function closeViewer() { $('#photoViewer')?.classList.add('hidden'); if (viewer.changed) viewer.onChange?.(); viewer.changed = false; }
// 5.0: look closer. The wheel or a double click zooms towards the pointer; drag moves the picture; it starts again
// with each photo. Only the picture on screen is scaled (the preview is at most 1,800 pixels wide).
function viewerZoom(z, x = viewer.x, y = viewer.y) {
  const img = $('#photoViewer .pv-stage img'); if (!img) return;
  viewer.zoom = Math.max(1, Math.min(6, z));
  const maxX = img.clientWidth * (viewer.zoom - 1) / 2, maxY = img.clientHeight * (viewer.zoom - 1) / 2;
  viewer.x = Math.max(-maxX, Math.min(maxX, x)); viewer.y = Math.max(-maxY, Math.min(maxY, y));
  img.style.transform = viewer.zoom === 1 ? '' : `translate(${viewer.x}px, ${viewer.y}px) scale(${viewer.zoom})`;
  img.classList.toggle('zoomed', viewer.zoom > 1);
}
function wireViewerZoom(el) {
  const stage = el.querySelector('.pv-stage'), img = stage.querySelector('img');
  // Zooming keeps the point under the pointer where it is.
  const towards = (e, z) => { const r = img.getBoundingClientRect(), cx = e.clientX - (r.left + r.width / 2), cy = e.clientY - (r.top + r.height / 2), k = Math.max(1, Math.min(6, z)) / viewer.zoom; viewerZoom(z, viewer.x - cx * (k - 1), viewer.y - cy * (k - 1)); };
  stage.addEventListener('wheel', (e) => { e.preventDefault(); towards(e, viewer.zoom * (e.deltaY < 0 ? 1.25 : 0.8)); }, { passive: false });
  img.addEventListener('dblclick', (e) => towards(e, viewer.zoom > 1 ? 1 : 2.5));
  let drag = null;
  img.addEventListener('pointerdown', (e) => { if (viewer.zoom === 1) return; drag = { x: e.clientX - viewer.x, y: e.clientY - viewer.y }; img.setPointerCapture(e.pointerId); e.preventDefault(); });
  img.addEventListener('pointermove', (e) => { if (drag) viewerZoom(viewer.zoom, e.clientX - drag.x, e.clientY - drag.y); });
  const drop = () => { drag = null; };
  img.addEventListener('pointerup', drop); img.addEventListener('pointercancel', drop);
}
async function viewerTag(tag, on) {
  if (!String(tag).trim()) return;
  const v = await viewerPhoto(); if (!v) return;
  try { await desktop.photos.tagSet(photoState.id, [v.sha1], tag, on); viewer.changed = true; await drawViewer(); if (on) $('#photoViewer .pv-tags input')?.focus(); } catch (e) { toast(psErr(e)); }
}
function stepViewer(d) { const n = viewer.i + d; if (n < 0 || n >= viewer.list.length) return; viewer.i = n; viewer.info = null; drawViewer(); }
// 4.1: what P, X, the stars and tags act on: the photo you are on now, once it is read. They used to change the photo
// before it while the next one was still loading, or could not be read.
async function viewerPhoto() {
  const rel = viewer.list[viewer.i];
  if (!viewer.info) await viewer.loading;
  if (viewer.list[viewer.i] !== rel) return null;
  if (!viewer.info?.sha1) { toast('This photo could not be read, so nothing was changed.'); return null; }
  return viewer.info;
}
async function viewerRate(patch) {
  const v = await viewerPhoto(); if (!v) return;
  try { await desktop.photos.rate(photoState.id, [v.sha1], typeof patch === 'function' ? patch(v) : patch); } catch (e) { toast(psErr(e)); return; }
  viewer.changed = true; drawViewer();
}
function viewerKeys(e) {
  if (e.target.closest('input, textarea')) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') closeViewer(); else if (k === 'arrowleft') stepViewer(-1); else if (k === 'arrowright') stepViewer(1);
  else if (k === 'p') viewerRate((v) => ({ label: v.label === 'Green' ? null : 'Green' })); else if (k === 'x') viewerRate((v) => ({ label: v.label === 'Red' ? null : 'Red' }));
  else if (/^[1-5]$/.test(k)) viewerRate({ stars: Number(k) }); else if (k === '0') viewerRate({ stars: null });
  else if (k === '+' || k === '=') viewerZoom(viewer.zoom * 1.25); else if (k === '-') viewerZoom(viewer.zoom * 0.8);
  else return;
  e.preventDefault();
}
function drawViewer() { return viewer.loading = readViewer(); }
async function readViewer() {
  const el = $('#photoViewer'), rel = viewer.list[viewer.i];
  el.querySelector('.prev').disabled = viewer.i === 0; el.querySelector('.next').disabled = viewer.i >= viewer.list.length - 1;
  const img = el.querySelector('.pv-stage img');
  if (!viewer.info) img.style.opacity = '.35';                   // still the photo before it
  let v; try { v = await desktop.photos.view(photoState.id, rel); } catch (e) {
    if (viewer.list[viewer.i] !== rel) return;
    viewer.info = null; viewer.shown = ''; img.removeAttribute('src'); img.alt = ''; img.style.opacity = '';
    el.querySelector('.pv-info').innerHTML = `<h3>${esc(rel.split(/[\\/]/).pop())}</h3><small>${viewer.i + 1} of ${viewer.list.length}</small><p>${esc(psErr(e))}</p>`; return;
  }
  if (viewer.list[viewer.i] !== rel) return;
  img.style.opacity = '';
  if (viewer.shown !== rel) { viewer.shown = rel; viewerZoom(1, 0, 0); }   // a new photo starts at full view; rating the same one keeps your zoom
  viewer.info = v;
  if (el.querySelector('img').src !== v.src) el.querySelector('img').src = v.src; el.querySelector('img').alt = v.description || v.name;
  const stars = [1, 2, 3, 4, 5].map(n => `<button type="button" data-star="${n}" class="${(v.stars || 0) >= n ? 'on' : ''}" aria-label="${n} star${n === 1 ? '' : 's'}">★</button>`).join('');
  const row = (k, val) => val ? `<dt>${k}</dt><dd>${esc(val)}</dd>` : '';
  el.querySelector('.pv-info').innerHTML = `<h3>${esc(v.name)}</h3><small>${viewer.i + 1} of ${viewer.list.length}</small>
    <div class="pv-rate"><span class="pv-stars">${stars}</span><button type="button" data-label="Green" class="${v.label === 'Green' ? 'on pick' : ''}">Pick</button><button type="button" data-label="Red" class="${v.label === 'Red' ? 'on reject' : ''}">Reject</button></div>
    <div class="pv-tags" aria-label="Your tags">${(v.tags || []).map(t => `<span>${esc(t)}<button type="button" data-untag="${esc(t)}" aria-label="Remove the tag ${esc(t)}">×</button></span>`).join('')}<input list="pgTagList" maxlength="40" placeholder="Add a tag" aria-label="Add a tag to this photo"></div>
    ${v.description ? `<p>${esc(v.description)}</p>` : ''}${v.memeText ? `<p class="hint">Text: ${esc(v.memeText)}</p>` : ''}
    <dl>${row('People', v.people.join(', '))}${row('Shoot', v.shoot ? `${v.shoot.split('/').pop()}` : '')}${row('Kind', [v.kind, v.genre].filter(Boolean).join(' · '))}${row('Sharpness', v.tech ? `${v.tech}/5` : '')}${row('Taken', v.taken ? new Date(v.taken).toLocaleString(undefined, { timeZone: 'UTC' }) : '')}${row('Camera', [v.camera, v.lens].filter(Boolean).join(' · '))}${row('Size', v.width ? `${v.width}×${v.height}${v.bytes ? ` · ${psBytes(v.bytes)}` : ''}${v.raw ? ' · RAW' : ''}` : '')}${row('Mature', v.mature ? 'yes' : '')}</dl>
    ${v.keywords.length ? `<p class="pv-keys">${v.keywords.slice(0, 16).map(k => `<span>${esc(k)}</span>`).join('')}</p>` : ''}
    <p class="hint">← → move · P pick · X reject · 1–5 stars · wheel or + − zoom · Esc close</p>`;
  el.querySelectorAll('[data-untag]').forEach(b => b.onclick = () => viewerTag(b.dataset.untag, false));
  el.querySelector('.pv-tags input').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); viewerTag(e.target.value, true); } else if (e.key === 'Escape') { e.stopPropagation(); e.target.blur(); el.focus(); } };
  el.querySelectorAll('[data-star]').forEach(b => b.onclick = () => viewerRate({ stars: Number(b.dataset.star) === v.stars ? null : Number(b.dataset.star) }));
  el.querySelectorAll('[data-label]').forEach(b => b.onclick = () => viewerRate({ label: v.label === b.dataset.label ? null : b.dataset.label }));
}
// Any grid of photos opens the viewer on click.
document.addEventListener('click', (e) => {
  const img = e.target.closest('#photosModal img[data-rel], #photosModal img[data-thumb]');
  if (!img || e.target.closest('button')) return;
  const grid = img.closest('.ps-grid, #phResults, #phPlan, .tab-panel');
  const imgs = [...grid.querySelectorAll('img[data-rel], img[data-thumb]')];
  const rels = imgs.map(i => i.dataset.rel || i.dataset.thumb);
  const onChange = grid.closest('#psShoot') ? async () => { shootUi.analysis = await desktop.photos.shoot(photoState.id, shootUi.shoot); drawShoot(); } : null;
  openViewer(rels, imgs.indexOf(img), onChange);
});
