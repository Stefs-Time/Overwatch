// 3.4: the Images page — make pictures on this computer (electron/images.cjs: stable-diffusion.cpp on Vulkan).
//   - Set up: the engine and a model pack are offered with their size, licence and source; nothing downloads until
//     you press Download. Each file is checked against its published checksum.
//   - Make: a description, what to avoid, size, how many; Variation (same description, new seed) and Start from
//     this (a new picture based on one in the gallery).
//   - Gallery: kept in the data folder; save a copy anywhere, show it in File Explorer, or delete it (to the Recycle Bin).
//   - In chat, imageCard() shows a picture the assistant made (image_generate).
// Loaded before shell.js, which calls renderImages() when the page opens.
const imgState = { status: null, gallery: [], total: 0, busy: false, started: 0, timer: null, from: null, view: null, progress: {} };
const IMG_SIZES = [['1024x1024', 'Square (1024 × 1024)'], ['768x1024', 'Portrait (768 × 1024)'], ['1024x768', 'Landscape (1024 × 768)'], ['832x1216', 'Tall (832 × 1216)'], ['1216x832', 'Wide (1216 × 832)'], ['512x512', 'Small and quick (512 × 512)']];
const gb = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`;
const imgErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

const IMG_FIELDS = ['#imgPrompt', '#imgNegative', '#imgSize', '#imgCount', '#imgSteps', '#imgSeed'];
// A picture can have a size that is not in the list (made in a chat): it is added, or nothing was chosen at all.
function pickImgSize(v) { const sel = $('#imgSize'); if (![...sel.options].some(o => o.value === v)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(v.replace('x', ' × '))}</option>`); sel.value = v; }
// While a picture is being made: Stop is there and Make it is not, also after the page was drawn again.
function imgMaking() { if (!$('#imgMake')) return; $('#imgMake').disabled = imgState.busy || !imgState.status?.ready; $('#imgStop').classList.toggle('hidden', !imgState.busy); }
async function renderImages() {
  const host = $('#imagesBody');
  if (!host || !desktop?.images) return;
  try { imgState.status = await desktop.images.status(); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(imgErr(e))}</p>`; return; }
  const s = imgState.status;
  // 4.1: the page draws itself again when the engine stops or you come back: what you typed stays.
  const typed = Object.fromEntries(IMG_FIELDS.map(id => [id, $(id)?.value]).filter(([, v]) => v));
  host.innerHTML = `${s.ready ? '' : setupCard(s)}
    <section class="page-card img-make${s.ready ? '' : ' disabled'}" aria-labelledby="imgMakeTitle">
      <h3 id="imgMakeTitle">Make a picture</h3>
      <div class="img-from hidden" id="imgFrom"></div>
      <label class="field"><span>Describe the picture</span><textarea id="imgPrompt" rows="3" placeholder="A lighthouse on a rocky coast at sunset, warm light, photo" ${s.ready ? '' : 'disabled'}></textarea></label>
      <div class="field-row three">
        <label class="field"><span>Size</span><select id="imgSize">${IMG_SIZES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        <label class="field"><span>How many</span><select id="imgCount"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
        <label class="field"><span>Avoid (optional)</span><input id="imgNegative" placeholder="blurry, text, watermark"></label>
      </div>
      <details class="img-more"><summary>More settings</summary><div class="field-row two"><label class="field"><span>Steps (blank: the model's best)</span><input id="imgSteps" type="number" min="1" max="60" placeholder="${s.packs[0]?.defaults.steps || 8}"></label><label class="field"><span>Seed (blank: random)</span><input id="imgSeed" type="number" min="0" placeholder="random"></label></div></details>
      <div class="button-row"><button type="button" class="primary" id="imgMake" ${s.ready ? '' : 'disabled'}>Make it</button><button type="button" class="secondary hidden" id="imgStop">Stop</button><span class="img-status" id="imgStatus" role="status" aria-live="polite"></span></div>
      <p class="help-note">Made on this computer${s.ready ? `, on your graphics card` : ''}. Nothing you type or make leaves it. ${s.running ? 'The engine is running; it stops by itself after 5 idle minutes.' : 'The first picture starts the engine, which takes a little longer.'}</p>
    </section>
    <section class="img-gallery-wrap" aria-labelledby="imgGalleryTitle"><div class="img-gallery-head"><h3 id="imgGalleryTitle">Gallery</h3><small id="imgCount2"></small></div><div class="img-gallery" id="imgGallery"></div></section>
    ${s.ready ? `<details class="img-admin"><summary>Engine and downloads</summary><p class="help-note">Engine ${esc(s.engine.tag)} (${esc(s.engine.license)}, ${esc(s.engine.source)}). ${s.packs.map(p => `${esc(p.label)}: ${gb(p.bytes)}, ${esc(p.license)}`).join('. ')}.</p><div class="button-row">${s.running ? '<button type="button" class="secondary" id="imgStopEngine">Stop the engine now</button>' : ''}<button type="button" class="secondary" data-img-remove="${esc(s.packs[0].id)}">Remove the model download</button><button type="button" class="secondary" data-img-remove="engine">Remove the engine</button></div></details>` : ''}`;
  for (const [id, v] of Object.entries(typed)) { if (id === '#imgSize') pickImgSize(v); else $(id).value = v; }
  wireImages();
  imgMaking();
  renderFrom();
  await loadGallery();
}
function setupCard(s) {
  const row = (kind, title, sub, bytes, ok, dl) => `<div class="img-setup-row" data-img-row="${esc(kind)}"><div><strong>${esc(title)}</strong><small>${sub}</small></div><div class="img-setup-do">${ok ? `<span class="img-ok">${icon('check')}Ready</span>` : dl ? `<div class="ph-bar"><i style="width:${Math.round(dl.done / dl.total * 100)}%"></i></div><small>${gb(dl.done)} of ${gb(dl.total)}</small><button type="button" class="secondary" data-img-cancel="${esc(kind)}">Stop</button>` : `<button type="button" class="primary" data-img-download="${esc(kind)}">Download ${gb(bytes)}</button>`}</div></div>`;
  const p = s.packs[0];
  return `<section class="page-card img-setup" aria-labelledby="imgSetupTitle"><h3 id="imgSetupTitle">Set up image making</h3>
    <p>Two downloads, once. Nothing downloads until you press <b>Download</b>, and every file is checked against its published checksum before it is used.</p>
    ${row('engine', 'The image engine', `stable-diffusion.cpp for Windows, Vulkan build (runs on your graphics card the way Ollama does). ${esc(s.engine.license)} licence, from ${esc(s.engine.source)}.`, s.engine.bytes, s.engine.installed, s.engine.downloading)}
    ${row(p.id, `The model: ${p.label}`, `${esc(p.what)} ${esc(p.license)} licence, by ${esc(p.by)}. Three files: ${p.files.map(f => `${esc(f.role)} ${gb(f.bytes)}`).join(', ')}, from Hugging Face.`, p.bytes, p.installed, p.downloading)}
    <p class="help-note">About ${gb(s.engine.bytes + p.bytes)} on disk, in the app's data folder. While pictures are made, idle chat models are unloaded to give the engine the graphics memory.</p></section>`;
}
function wireImages() {
  $$('[data-img-download]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await desktop.images.download(b.dataset.imgDownload); toast('Downloaded and checked'); } catch (e) { toast(imgErr(e)); }
    renderImages();
  });
  $$('[data-img-cancel]').forEach(b => b.onclick = () => desktop.images.cancel(b.dataset.imgCancel));
  $$('[data-img-remove]').forEach(b => b.onclick = async () => {
    const what = b.dataset.imgRemove === 'engine' ? 'the image engine' : 'the image model';
    if (!window.confirm(`Remove ${what} from this computer?\n\nThe pictures in your gallery stay. You can download it again later.`)) return;
    try { await desktop.images.removeDownload(b.dataset.imgRemove); toast(`Removed ${what}`); } catch (e) { toast(imgErr(e)); }
    renderImages();
  });
  $('#imgStopEngine')?.addEventListener('click', async () => { await desktop.images.stopEngine(); renderImages(); });
  $('#imgMake')?.addEventListener('click', makeImages);
  $('#imgStop')?.addEventListener('click', () => desktop.images.stopGenerating());
  $('#imgPrompt')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); makeImages(); } });
}
function renderFrom() {
  const box = $('#imgFrom'); if (!box) return;
  const f = imgState.from;
  box.classList.toggle('hidden', !f);
  if (!f) { box.innerHTML = ''; return; }
  box.innerHTML = `<img alt="" data-img-src="${esc(f.id)}"><div><strong>Starting from a picture</strong><label class="field"><span>How much may change: <b id="imgStrengthVal">${Math.round(f.strength * 100)}%</b></span><input type="range" id="imgStrength" min="10" max="95" value="${Math.round(f.strength * 100)}"></label></div><button type="button" class="icon-btn" id="imgFromClear" title="Start from nothing" aria-label="Start from nothing">${icon('x')}</button>`;
  loadImgSrcs(box);
  $('#imgStrength').oninput = (e) => { f.strength = Number(e.target.value) / 100; $('#imgStrengthVal').textContent = `${e.target.value}%`; };
  $('#imgFromClear').onclick = () => { imgState.from = null; renderFrom(); };
}
async function makeImages() {
  if (imgState.busy) return;
  const prompt = $('#imgPrompt').value.trim();
  if (!prompt) { toast('Describe the picture first'); $('#imgPrompt').focus(); return; }
  const [width, height] = $('#imgSize').value.split('x').map(Number);
  const input = { prompt, negative: $('#imgNegative').value.trim(), width, height, count: Number($('#imgCount').value), steps: $('#imgSteps').value ? Number($('#imgSteps').value) : null, seed: $('#imgSeed').value === '' ? -1 : Number($('#imgSeed').value), from: imgState.from?.id || '', strength: imgState.from?.strength };
  imgState.busy = true; imgState.started = Date.now();
  imgMaking();
  const tick = () => { const s = Math.round((Date.now() - imgState.started) / 1000); if ($('#imgStatus')) $('#imgStatus').textContent = `${imgState.progress.note || 'Working…'} ${s} s`; };
  imgState.timer = setInterval(tick, 1000); tick();
  try {
    const r = await desktop.images.generate(input);
    $('#imgStatus').textContent = `Made ${r.images.length} in ${Math.round(r.ms / 1000)} s`;
    await loadGallery();
  } catch (e) {
    $('#imgStatus').textContent = '';
    if (/no longer in the gallery/.test(imgErr(e)) && imgState.from) { imgState.from = null; renderFrom(); toast('The starting picture was deleted, so this one starts from nothing. Press Make it again.'); return; }
    toast(/abort/i.test(imgErr(e)) ? 'Stopped' : imgErr(e));
  }
  finally { clearInterval(imgState.timer); imgState.busy = false; imgState.progress = {}; imgMaking(); }
}
async function loadGallery() {
  const host = $('#imgGallery'); if (!host) return;
  try { const g = await desktop.images.gallery({ limit: 120 }); imgState.gallery = g.items; imgState.total = g.total; } catch (e) { host.innerHTML = `<p class="empty-note">The gallery could not be read: ${esc(imgErr(e))}</p>`; return; }
  // A starting picture that has been deleted is no longer a starting point.
  if (imgState.from && imgState.total <= imgState.gallery.length && !imgState.gallery.some(g => g.id === imgState.from.id)) { imgState.from = null; renderFrom(); }
  $('#imgCount2').textContent = imgState.total ? `${imgState.total} picture${imgState.total === 1 ? '' : 's'}${imgState.total > imgState.gallery.length ? `, the newest ${imgState.gallery.length} shown` : ''}` : '';
  host.innerHTML = imgState.gallery.length ? imgState.gallery.map(x => `<figure class="img-tile" data-img="${esc(x.id)}">
      <button type="button" class="img-open" data-img-view="${esc(x.id)}" title="${esc(x.prompt)}" aria-label="Open: ${esc(x.prompt.slice(0, 80))}"><img alt="${esc(x.prompt.slice(0, 120))}" data-img-src="${esc(x.id)}" width="${x.width}" height="${x.height}"></button>
      <figcaption><span class="img-prompt">${esc(x.prompt)}</span><small>${x.width}×${x.height} · ${esc(x.model || '')}${x.seed != null ? ` · seed ${x.seed}` : ''}${x.by === 'assistant' ? ' · from a chat' : ''}</small>
      <span class="img-actions"><button type="button" data-img-act="variation" data-id="${esc(x.id)}">Variation</button><button type="button" data-img-act="from" data-id="${esc(x.id)}">Start from this</button><button type="button" data-img-act="save" data-id="${esc(x.id)}">Save…</button><button type="button" class="icon-btn" data-img-act="more" data-id="${esc(x.id)}" title="More" aria-label="More for this picture">${icon('more')}</button></span>
      <span class="img-more-menu hidden" data-img-menu="${esc(x.id)}"><button type="button" data-img-act="copy" data-id="${esc(x.id)}">Copy the description</button><button type="button" data-img-act="show" data-id="${esc(x.id)}">Show in File Explorer</button><button type="button" class="danger" data-img-act="delete" data-id="${esc(x.id)}">Delete</button></span></figcaption></figure>`).join('')
    : `<div class="empty-note">${imgState.status?.ready ? 'Nothing made yet. Describe a picture above, or ask for one in a chat (“draw a…”).' : 'Pictures you make show here.'}</div>`;
  host.querySelectorAll('[data-img-act]').forEach(b => b.onclick = () => imageAction(b.dataset.imgAct, b.dataset.id));
  host.querySelectorAll('[data-img-view]').forEach(b => b.onclick = () => viewImage(b.dataset.imgView));
  loadImgSrcs(host);
}
// Pictures load a few at a time, as they come into view.
function loadImgSrcs(host) {
  const imgs = [...host.querySelectorAll('img[data-img-src]:not([src])')];
  const load = async (img) => { try { img.src = await desktop.images.dataUrl(img.dataset.imgSrc); } catch { img.classList.add('broken'); } };
  imgs.slice(0, 12).forEach(load);
  if (imgs.length > 12) { const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { io.unobserve(en.target); load(en.target); } })); imgs.slice(12).forEach(i => io.observe(i)); }
}
async function imageAction(act, id) {
  const x = imgState.gallery.find(g => g.id === id) || null;
  try {
    if (act === 'more') { const m = document.querySelector(`[data-img-menu="${CSS.escape(id)}"]`); const open = m.classList.contains('hidden'); $$('.img-more-menu').forEach(e => e.classList.add('hidden')); m.classList.toggle('hidden', !open); return; }
    $$('.img-more-menu').forEach(e => e.classList.add('hidden'));
    if (act === 'variation' && x) { if (imgState.busy) { toast('A picture is being made. Wait for it, or press Stop first.'); return; } $('#imgPrompt').value = x.prompt; $('#imgNegative').value = x.negative || ''; pickImgSize(`${x.width}x${x.height}`); $('#imgSeed').value = ''; imgState.from = null; renderFrom(); $('#imgPrompt').scrollIntoView({ block: 'center' }); await makeImages(); return; }
    if (act === 'from' && x) { imgState.from = { id, strength: 0.6 }; $('#imgPrompt').value = x.prompt; pickImgSize(`${x.width}x${x.height}`); renderFrom(); $('#imgPrompt').focus(); $('#imgPrompt').scrollIntoView({ block: 'center' }); toast('Change the description if you like, then press Make it'); return; }
    if (act === 'save') { const to = await desktop.images.saveAs(id); if (to) toast('Saved a copy'); return; }
    if (act === 'show') { await desktop.images.show(id); return; }
    if (act === 'copy' && x) { await desktop.copyText(x.prompt); toast('Description copied'); return; }
    if (act === 'delete') { if (!window.confirm('Delete this picture?\n\nIt goes to the Recycle Bin, so you can still get it back.')) return; await desktop.images.remove(id); toast('Moved to the Recycle Bin'); await loadGallery(); }
  } catch (e) { toast(imgErr(e)); }
}
function viewImage(id) {
  const x = imgState.gallery.find(g => g.id === id); if (!x) return;
  let box = $('#imgViewer');
  if (!box) { box = document.createElement('div'); box.id = 'imgViewer'; box.className = 'img-viewer'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); document.body.append(box); }
  box.innerHTML = `<figure><img alt="${esc(x.prompt.slice(0, 120))}" data-img-src="${esc(x.id)}"><figcaption><p>${esc(x.prompt)}</p><small>${x.width}×${x.height} · ${esc(x.model || '')} · ${x.steps} steps${x.seed != null ? ` · seed ${x.seed}` : ''} · ${Math.round((x.ms || 0) / 1000)} s · ${esc(new Date(x.created).toLocaleString())}</small></figcaption></figure><button type="button" class="icon-btn" id="imgViewerClose" title="Close (Esc)" aria-label="Close">${icon('x')}</button>`;
  box.classList.remove('hidden');
  loadImgSrcs(box);
  const close = () => { box.classList.add('hidden'); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc_);
  box.onclick = (e) => { if (besideDialog(e, box)) close(); };
  $('#imgViewerClose').onclick = close; $('#imgViewerClose').focus();
}
// A picture the assistant made, in the chat.
function imageCard(a) {
  const card = document.createElement('figure');
  card.className = 'artifact img-card';
  card.innerHTML = `<img alt="${esc((a.prompt || '').slice(0, 120))}" data-img-src="${esc(a.id)}" width="${Number(a.width) || 1024}" height="${Number(a.height) || 1024}"><figcaption><span>${esc(a.prompt || '')}</span><small>${Number(a.width) || '?'}×${Number(a.height) || '?'} · ${esc(a.model || '')}${a.ms ? ` · ${Math.round(a.ms / 1000)} s` : ''} · made on this computer</small><span class="img-actions"><button type="button" data-act="save">Save…</button><button type="button" data-act="open">Open in Images</button></span></figcaption>`;
  card.querySelector('[data-act="save"]').onclick = async () => { try { if (await desktop.images.saveAs(a.id)) toast('Saved a copy'); } catch (e) { toast(imgErr(e)); } };
  card.querySelector('[data-act="open"]').onclick = () => showPage('images');
  // Not on the next animation frame: a window in the background gets none, and the picture would stay blank.
  setTimeout(() => loadImgSrcs(card), 0);
  return card;
}
if (desktop?.images) {
  desktop.images.onProgress((p) => {
    if (p.kind === 'generate') { imgState.progress = p; return; }
    const row = document.querySelector(`[data-img-row="${CSS.escape(p.kind || '')}"] .img-setup-do`);
    if (row && p.total) row.innerHTML = `<div class="ph-bar"><i style="width:${Math.round(p.done / p.total * 100)}%"></i></div><small>${gb(p.done)} of ${gb(p.total)}</small><button type="button" class="secondary" data-img-cancel="${esc(p.kind)}">Stop</button>`;
    row?.querySelector('[data-img-cancel]')?.addEventListener('click', () => desktop.images.cancel(p.kind));
    if (p.failed) toast(p.failed);
    if (typeof setNavBadge === 'function') setNavBadge('images', p.total && !p.finished && !p.failed ? `${Math.round(p.done / p.total * 100)}%` : '', p.total ? `Downloading ${p.file || ''}` : '');
  });
  desktop.images.onState(() => { if (typeof shell !== 'undefined' && shell.page === 'images' && !imgState.busy) renderImages(); });
}
