// Photos → Gallery (5.0, PLAN-6 phase 7): every photo that matches, in rows of even height, in the order you choose.
// Only the rows on screen are drawn, so a library of tens of thousands scrolls like a small one. Click opens the
// viewer; Ctrl-click, Shift-click or the tick selects, and the bar that appears rates, tags or names the selection.
// The listing comes from electron/photos.cjs (gallery); nothing here moves or changes a file.
const galleryUi = { lib: null, rows: [], lines: [], sel: new Set(), anchor: -1, size: 170, thumbs: new Map(), queue: [], busy: 0, drawn: new Map(), raf: 0, seq: 0, width: 0, wired: false };
const PG_GAP = 6, PG_HEAD = 34, PG_SORT_DIR = { taken: 'desc', name: 'asc', folder: 'asc', size: 'desc', stars: 'desc', score: 'desc', sharp: 'desc', pixels: 'desc' };

function photoFilters() {
  const f = {};
  for (const [id, key] of [['phfKind', 'kind'], ['phfGenre', 'genre'], ['phfText', 'text'], ['phfYear', 'year'], ['phfScore', 'minScore'], ['phfPerson', 'person'], ['phfRated', 'rated'], ['phfMyTag', 'mytag']]) { const v = $(`#${id}`).value.trim(); if (v) f[key] = v; }
  if ($('#phfCopies').checked) f.copies = true;
  return f;
}
const galleryOrder = () => ({ sort: $('#pgSort').value, dir: $('#pgDir').dataset.dir });

// Reads the matching photos and draws them. keep: after a change to the selection's photos, stay where you were.
async function runPhotoSearch({ keep = false } = {}) {
  const g = galleryUi, host = $('#phResults'), seq = ++g.seq;
  wireGallery();
  // Another library starts with no filters: what you looked for in the last one would show an empty grid here.
  // Noted at once, not when the answer comes: a second search started meanwhile must not wipe what was just typed.
  if (g.filtersFor && g.filtersFor !== photoState.id) clearGalleryFilters();
  g.filtersFor = photoState.id;
  if (!keep) host.setAttribute('aria-busy', 'true');
  try {
    const r = await desktop.photos.gallery(photoState.id, { filters: photoFilters(), ...galleryOrder() });
    if (seq !== g.seq) return;                                    // a newer search has started
    if (g.lib !== photoState.id) { g.sel.clear(); g.thumbs.clear(); }
    g.lib = photoState.id; g.rows = r.rows;
    if (!keep) { g.anchor = -1; const sc = host.closest('.help-content'); if (sc && host.offsetParent) sc.scrollTop = Math.min(sc.scrollTop, Math.max(0, host.offsetTop - 120)); }
    const have = new Set(r.rows.map(x => x.sha1));
    for (const s of [...g.sel]) if (!have.has(s)) g.sel.delete(s);   // a selected photo that no longer matches leaves the selection
    galleryRelayout();
    desktop.photos.myTags(photoState.id).then(list => { $('#pgTagList').innerHTML = list.map(t => `<option value="${esc(t.tag)}">`).join(''); }).catch(() => {});
  } catch (e) { g.rows = []; g.lines = []; clearGallery(); host.style.height = ''; host.innerHTML = `<p class="empty-note">${esc(phErr(e))}</p>`; $('#phCount').textContent = ''; }
  finally { host.removeAttribute('aria-busy'); }
}
function clearGalleryFilters() { $$('#phFilters input, #phFilters select').forEach(el => { if (el.type === 'checkbox') el.checked = false; else el.value = ''; }); }
function clearGallery() { galleryUi.drawn.clear(); $('#phResults').innerHTML = ''; }

// Rows of even height: photos are added to a row until it is full, then the row is scaled to fit the width exactly.
function galleryLayout(rows, width, size, sort) {
  const lines = [], H = size;
  const keyOf = sort === 'taken' ? (r) => (r.taken || '').slice(0, 7) : sort === 'folder' ? (r) => r.folder : null;
  const label = (k) => sort === 'taken' ? (k ? new Date(`${k}-15T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'No date') : (k || 'Top folder');
  const counts = new Map();
  if (keyOf) for (const r of rows) counts.set(keyOf(r), (counts.get(keyOf(r)) || 0) + 1);
  let top = 0, row = [], sum = 0, group;
  const flush = () => {
    if (!row.length) return;
    const h = Math.min(H, (width - PG_GAP * (row.length - 1)) / sum);
    lines.push({ top, h, items: row.map(x => ({ i: x.i, w: x.a * h })) });
    top += h + PG_GAP; row = []; sum = 0;
  };
  rows.forEach((r, i) => {
    if (keyOf && keyOf(r) !== group) { flush(); group = keyOf(r); lines.push({ top, h: PG_HEAD, head: label(group), n: counts.get(group) }); top += PG_HEAD; }
    // Very wide or very tall pictures are held to a sensible shape, so one panorama does not take a whole row.
    const a = r.w && r.h ? Math.max(0.5, Math.min(2.6, r.w / r.h)) : 1.5;
    row.push({ i, a }); sum += a;
    if (sum * H + PG_GAP * (row.length - 1) >= width) flush();
  });
  flush();
  return { lines, height: Math.max(0, top - PG_GAP) };
}
function galleryRelayout() {
  const g = galleryUi, host = $('#phResults');
  clearGallery();
  g.width = host.clientWidth || 900;
  const empty = !g.rows.length;
  const l = galleryLayout(g.rows, g.width, g.size, $('#pgSort').value);
  g.lines = l.lines; host.style.height = empty ? '' : `${l.height}px`;
  if (empty) host.innerHTML = `<p class="empty-note">${Object.keys(photoFilters()).length ? 'Nothing matches. Clear a filter to see more.' : 'No photos yet. Press “Scan for new photos” on the Library tab first.'}</p>`;
  gallerySummary(); galleryDraw();
}
function gallerySummary() {
  const g = galleryUi, n = g.rows.length, s = g.sel.size;
  const on = Object.keys(photoFilters()).length;
  $('#pgFilterCount').textContent = on ? ` (${on} in use)` : '';
  $('#phCount').textContent = `${n.toLocaleString()} photo${n === 1 ? '' : 's'}${s ? ` · ${s.toLocaleString()} selected` : ''}`;
  $('#pgBar').classList.toggle('hidden', !s);
  $('#pgBarCount').textContent = `${s.toLocaleString()} selected`;
}
const pgStars = (n) => n ? `<b class="pg-stars" aria-label="${n} star${n === 1 ? '' : 's'}">${'★'.repeat(n)}</b>` : '';
function galleryTile(r, i, w, h) {
  const on = galleryUi.sel.has(r.sha1);
  const about = [r.name, r.taken ? new Date(r.taken).toLocaleDateString(undefined, { timeZone: 'UTC' }) : '', r.stars ? `${r.stars} stars` : '', r.label === 'Green' ? 'pick' : r.label === 'Red' ? 'reject' : '', ...r.tags].filter(Boolean).join(', ');
  return `<figure class="pg-tile${on ? ' sel' : ''}${r.label === 'Red' ? ' rejected' : ''}" data-i="${i}" tabindex="0" role="option" aria-selected="${on}" aria-label="${esc(about)}" title="${esc(r.alt || r.name)}" style="width:${w.toFixed(2)}px;height:${h.toFixed(2)}px">
    <img alt="" data-g="${esc(r.rel)}" draggable="false"><button type="button" class="pg-check" data-pg="check" aria-label="Select ${esc(r.name)}" aria-pressed="${on}" tabindex="-1">✓</button>
    <span class="pg-badges">${pgStars(r.stars)}${r.label === 'Green' ? '<i class="pick">Pick</i>' : r.label === 'Red' ? '<i class="reject">Reject</i>' : ''}${r.copies > 1 || r.near ? `<button type="button" class="pg-copy" data-pg="copies" tabindex="-1" title="Open Duplicates">${r.copies > 1 ? `${r.copies} copies` : 'Near copy'}</button>` : ''}${r.raw ? '<i>RAW</i>' : ''}${r.tags.length ? `<i class="pg-tag">${esc(r.tags[0])}${r.tags.length > 1 ? ` +${r.tags.length - 1}` : ''}</i>` : ''}</span></figure>`;
}
// Draws the rows in view (and a little above and below); rows that scrolled away are taken out again.
function galleryDraw() {
  const g = galleryUi, host = $('#phResults'), sc = host.closest('.help-content');
  if (!sc || !g.lines.length) return;
  const off = host.getBoundingClientRect().top - sc.getBoundingClientRect().top;
  // While the window is still being laid out there is no height to go by: draw the first screenful.
  const view = sc.clientHeight || 800, from = -off - 600, to = -off + view + 600;
  let lo = 0, hi = g.lines.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (g.lines[mid].top + g.lines[mid].h < from) lo = mid + 1; else hi = mid; }
  const want = new Set();
  for (let k = lo; k < g.lines.length && g.lines[k].top <= to; k++) want.add(k);
  for (const [k, el] of g.drawn) if (!want.has(k)) { el.remove(); g.drawn.delete(k); }
  for (const k of want) {
    if (g.drawn.has(k)) continue;
    const line = g.lines[k], el = document.createElement('div');
    el.className = line.head !== undefined ? 'pg-head' : 'pg-line'; el.style.top = `${line.top}px`; el.style.height = `${line.h}px`;
    el.innerHTML = line.head !== undefined ? `<strong>${esc(line.head)}</strong><small>${line.n.toLocaleString()}</small>` : line.items.map(it => galleryTile(g.rows[it.i], it.i, it.w, line.h)).join('');
    host.appendChild(el); g.drawn.set(k, el);
    el.querySelectorAll('img[data-g]').forEach(galleryThumb);
  }
}
// Thumbnails: the newest request first (what you scrolled to), a few at a time, and none for rows already gone.
function galleryThumb(img) {
  const g = galleryUi, hit = g.thumbs.get(img.dataset.g);
  if (hit) { img.src = hit; return; }
  g.queue.push(img); galleryPump();
}
async function galleryPump() {
  const g = galleryUi;
  while (g.busy < 6 && g.queue.length) {
    const img = g.queue.pop();
    if (!img.isConnected) continue;
    g.busy++;
    const lib = photoState.id, rel = img.dataset.g;
    desktop.photos.thumb(lib, rel).then(src => {
      if (!src) throw new Error('unreadable');
      if (lib === galleryUi.lib) { g.thumbs.set(rel, src); if (g.thumbs.size > 1500) g.thumbs.delete(g.thumbs.keys().next().value); }
      if (img.isConnected) img.src = src;
    }).catch(() => img.classList.add('broken')).finally(() => { g.busy--; galleryPump(); });
  }
}

// ---------- selecting ----------
function gallerySelect(i, { range = false, only = null } = {}) {
  const g = galleryUi, r = g.rows[i]; if (!r) return;
  if (range && g.anchor >= 0) { const [a, b] = [Math.min(g.anchor, i), Math.max(g.anchor, i)]; for (let k = a; k <= b; k++) g.sel.add(g.rows[k].sha1); }
  else { const on = only ?? !g.sel.has(r.sha1); if (on) g.sel.add(r.sha1); else g.sel.delete(r.sha1); g.anchor = i; }
  galleryMarks();
}
function galleryMarks() {
  const g = galleryUi;
  $$('#phResults .pg-tile').forEach(t => { const on = g.sel.has(g.rows[Number(t.dataset.i)]?.sha1); t.classList.toggle('sel', on); t.setAttribute('aria-selected', on); t.querySelector('.pg-check').setAttribute('aria-pressed', on); });
  gallerySummary();
}
function galleryOpen(i) { openViewer(galleryUi.rows.map(r => r.rel), i, () => runPhotoSearch({ keep: true })); }
// Brings a photo's row into view and puts the keyboard on it.
function galleryFocus(i) {
  const g = galleryUi, sc = $('#phResults').closest('.help-content');
  if (i < 0 || i >= g.rows.length) return;
  const line = g.lines.find(l => l.items?.some(it => it.i === i)); if (!line) return;
  const off = $('#phResults').getBoundingClientRect().top - sc.getBoundingClientRect().top;
  if (line.top + off < 60) sc.scrollTop += line.top + off - 60; else if (line.top + line.h + off > sc.clientHeight - 10) sc.scrollTop += line.top + line.h + off - sc.clientHeight + 10;
  galleryDraw();
  $(`#phResults .pg-tile[data-i="${i}"]`)?.focus({ preventScroll: true });
}
function galleryKeys(e) {
  const g = galleryUi, tile = e.target.closest('.pg-tile'); if (!tile) return;
  const i = Number(tile.dataset.i), k = e.key;
  if (k === 'Enter') galleryOpen(i);
  else if (k === ' ') gallerySelect(i, { range: e.shiftKey });
  else if (k === 'ArrowRight') galleryFocus(i + 1);
  else if (k === 'ArrowLeft') galleryFocus(i - 1);
  else if (k === 'ArrowDown' || k === 'ArrowUp') {
    // The photo above or below: the one in the next row whose middle is nearest this one's.
    const at = g.lines.findIndex(l => l.items?.some(it => it.i === i)), step = k === 'ArrowDown' ? 1 : -1;
    let to = at + step; while (g.lines[to] && !g.lines[to].items) to += step;
    if (!g.lines[to]) return;
    const mid = (line, idx) => { let x = 0; for (const it of line.items) { if (it.i === idx) return x + it.w / 2; x += it.w + PG_GAP; } return 0; };
    const here = mid(g.lines[at], i);
    galleryFocus(g.lines[to].items.reduce((best, it) => Math.abs(mid(g.lines[to], it.i) - here) < Math.abs(mid(g.lines[to], best.i) - here) ? it : best).i);
  }
  else if (k.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) { g.rows.forEach(r => g.sel.add(r.sha1)); galleryMarks(); }
  else if (k === 'Escape' && g.sel.size) { g.sel.clear(); galleryMarks(); e.stopPropagation(); }
  else return;
  e.preventDefault();
}

// ---------- what the bar does to the selection ----------
async function galleryApply(what) {
  const g = galleryUi, sha1s = [...g.sel]; if (!sha1s.length) return;
  const many = `${sha1s.length.toLocaleString()} photo${sha1s.length === 1 ? '' : 's'}`;
  try {
    if (what.rate) { await desktop.photos.rate(photoState.id, sha1s, what.rate); toast(`Rating changed on ${many}.`); }
    if (what.tag !== undefined) {
      const tag = $('#pgTag').value.trim(); if (!tag) { toast('Type a tag first.'); $('#pgTag').focus(); return; }
      const r = await desktop.photos.tagSet(photoState.id, sha1s, tag, what.tag);
      toast(what.tag ? `Tagged ${many} “${r.tag}”.` : `Took “${r.tag}” off ${r.changed.toLocaleString()} photo${r.changed === 1 ? '' : 's'}.`);
      $('#pgTag').value = '';
    }
    if (what.person) {
      const who = $('#pgPerson').value.trim(); if (!who) { toast('Type a name first.'); $('#pgPerson').focus(); return; }
      await desktop.photos.setPerson(photoState.id, sha1s, who, true); toast(`${who} added to ${many}.`); $('#pgPerson').value = '';
    }
    await runPhotoSearch({ keep: true });
  } catch (e) { toast(phErr(e)); }
}

function wireGallery() {
  const g = galleryUi; if (g.wired) return; g.wired = true;
  const host = $('#phResults'), sc = host.closest('.help-content');
  const later = () => { if (g.raf) return; g.raf = requestAnimationFrame(() => { g.raf = 0; if (photoState.tab === 'find') galleryDraw(); }); };
  sc.addEventListener('scroll', later, { passive: true });
  new ResizeObserver(() => { const w = host.clientWidth; if (w && Math.abs(w - g.width) > 1 && photoState.tab === 'find' && g.rows.length) galleryRelayout(); }).observe(host);
  host.addEventListener('click', (e) => {
    const tile = e.target.closest('.pg-tile'); if (!tile) return;
    const i = Number(tile.dataset.i), act = e.target.closest('[data-pg]')?.dataset.pg;
    if (act === 'copies') { switchPhotoTab('duplicates'); return; }
    if (act === 'check' || e.ctrlKey || e.metaKey || e.shiftKey) gallerySelect(i, { range: e.shiftKey }); else galleryOpen(i);
  });
  host.addEventListener('keydown', galleryKeys);
  let typing = 0;
  const again = () => { clearTimeout(typing); typing = setTimeout(() => runPhotoSearch(), 250); };
  $$('#phFilters input, #phFilters select').forEach(el => { el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', again); el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(typing); runPhotoSearch(); } }); });
  $('#phSearch').onclick = () => runPhotoSearch();
  $('#phClear').onclick = () => { clearGalleryFilters(); runPhotoSearch(); };
  // A new order starts in the direction that makes sense for it (newest first, names A to Z).
  $('#pgSort').onchange = () => { setGalleryDir(PG_SORT_DIR[$('#pgSort').value]); runPhotoSearch(); };
  $('#pgDir').onclick = () => { setGalleryDir($('#pgDir').dataset.dir === 'asc' ? 'desc' : 'asc'); runPhotoSearch(); };
  $('#pgSize').onchange = () => { g.size = Number($('#pgSize').value) || 170; galleryRelayout(); };
  $('#pgBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bar]'); if (!b) return;
    const a = b.dataset.bar;
    if (a === 'all') { g.rows.forEach(r => g.sel.add(r.sha1)); galleryMarks(); }
    else if (a === 'none') { g.sel.clear(); galleryMarks(); }
    else if (a === 'star') galleryApply({ rate: { stars: Number(b.dataset.n) } });
    else if (a === 'pick') galleryApply({ rate: { label: 'Green' } });
    else if (a === 'reject') galleryApply({ rate: { label: 'Red' } });
    else if (a === 'unrate') galleryApply({ rate: { stars: null, label: null } });
    else if (a === 'tag') galleryApply({ tag: true });
    else if (a === 'untag') galleryApply({ tag: false });
    else if (a === 'person') galleryApply({ person: true });
  });
  $('#pgTag').addEventListener('keydown', (e) => { if (e.key === 'Enter') galleryApply({ tag: true }); });
  $('#pgPerson').addEventListener('keydown', (e) => { if (e.key === 'Enter') galleryApply({ person: true }); });
}
function setGalleryDir(dir) {
  const b = $('#pgDir'), sort = $('#pgSort').value, up = dir === 'asc';
  const text = sort === 'taken' ? (up ? 'Oldest first' : 'Newest first') : sort === 'name' || sort === 'folder' ? (up ? 'A to Z' : 'Z to A') : sort === 'size' || sort === 'pixels' ? (up ? 'Smallest first' : 'Largest first') : (up ? 'Lowest first' : 'Highest first');
  b.dataset.dir = dir; b.textContent = `${up ? '↑' : '↓'} ${text}`; b.setAttribute('aria-label', `${text}. Press to turn the order round.`);
}
