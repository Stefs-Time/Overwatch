// Photos → People (3.16): finds faces on this PC, groups faces that look alike, and learns the names you give.
// Shoot folders help: a group mostly from "Sarah Smith" shoots is offered as Sarah Smith. Named people then follow
// into search, rules ({person}), sidecars and reports.
const faceUi = { worker: null, seq: 0, pending: new Map(), running: false, stop: false };
function faceWorker() {
  if (faceUi.worker) return faceUi.worker;
  faceUi.worker = new Worker('faces/face-worker.js', { type: 'module' });
  faceUi.worker.onmessage = ({ data }) => { const p = faceUi.pending.get(data.id); if (!p) return; faceUi.pending.delete(data.id); data.ok ? p.resolve(data) : p.reject(new Error(data.error)); };
  faceUi.worker.onerror = (e) => { for (const p of faceUi.pending.values()) p.reject(new Error(e.message || 'The face worker stopped.')); faceUi.pending.clear(); faceUi.worker = null; };
  return faceUi.worker;
}
function faceAsk(msg, transfer = []) { return new Promise((resolve, reject) => { const id = ++faceUi.seq; faceUi.pending.set(id, { resolve, reject }); faceWorker().postMessage({ ...msg, id }, transfer); }); }
function releaseFaces() { faceUi.worker?.terminate(); faceUi.worker = null; }
desktop?.admin?.onRelease?.((id) => { if (id === 'photos') releaseFaces(); });

async function renderPeople() {
  const id = photoState.id; if (!id) return;
  const host = $('#pfBody');
  const [st, n] = await Promise.all([desktop.faces.status(), desktop.faces.counts(id)]);
  if (!st.ready) {
    host.innerHTML = `<div class="pf-intro"><h3>Find the people in your photos</h3><p class="hint">Faces are found and compared on this PC. It needs two small face models from OpenCV (${psBytes(st.download)}), downloaded once. No photo leaves your PC.</p><div class="button-row"><button type="button" class="primary" id="pfDownload">Download face models</button></div></div>`;
    $('#pfDownload').onclick = async () => { await adminFacesDownload(); renderPeople(); };
    return;
  }
  host.innerHTML = `<div class="ps-tools"><button type="button" class="primary" id="pfFind">${n.left ? `Find faces in ${n.left} photo${n.left === 1 ? '' : 's'}` : 'All photos looked at'}</button><button type="button" class="secondary hidden" id="pfStop">Stop</button><button type="button" class="link-btn" id="pfForget">Start again</button></div>
    <div class="ps-stats" id="pfStats"><div><b>${n.looked}</b>photos looked at</div><div><b>${n.faces}</b>faces</div><div><b>${n.people}</b>people named</div><div><b>${n.suggested}</b>suggested</div></div>
    <div id="pfProgress"></div><div id="pfGroups"></div>`;
  $('#pfFind').disabled = !n.left || faceUi.running;
  $('#pfStop').classList.toggle('hidden', !faceUi.running);      // still there after you looked at another tab
  if (faceUi.running) faceUi.show?.();
  $('#pfFind').onclick = () => findFaces(id);
  $('#pfStop').onclick = () => { faceUi.stop = true; };
  $('#pfForget').onclick = async () => { if (!confirm('Forget every face found in this library and the names you gave them? Your photos are not touched.')) return; faceUi.stop = true; try { await desktop.faces.forget(id); } catch (e) { toast(psErr(e)); } renderPeople(); };
  drawFaceGroups(id);
}
async function findFaces(id) {
  if (faceUi.running) return;
  faceUi.running = true; faceUi.stop = false;
  $('#pfFind').disabled = true; $('#pfStop').classList.remove('hidden');
  let st, list;
  try { st = await desktop.faces.status(); list = await desktop.faces.todo(id); }
  catch (e) { faceUi.running = false; toast(psErr(e)); renderPeople(); return; }   // 4.1: it can be tried again
  let done = 0, found = 0, failed = 0; const started = Date.now();
  const show = () => { const left = list.length - done, per = done ? (Date.now() - started) / done : 0; if (photoState.id === id && $('#pfProgress')) $('#pfProgress').innerHTML = `<div class="ph-job"><b>Looking for faces: ${done} of ${list.length} · ${found} found${failed ? ` · ${failed} could not be read` : ''}${per && left ? ` · about ${Math.ceil(per * left / 60000)} min left` : ''}</b><div class="bar"><i style="width:${list.length ? done / list.length * 100 : 100}%"></i></div></div>`; };
  faceUi.show = show; show();
  try {
    for (const r of list) {
      if (faceUi.stop || photoState.id !== id) break;
      try {
        const jpeg = await desktop.faces.image(id, r.rel);
        if (jpeg) { const bytes = new Uint8Array(jpeg); const res = await faceAsk({ type: 'faces', jpeg: bytes.buffer, modelRoot: st.modelRoot }, [bytes.buffer]); await desktop.faces.save(id, r.sha1, r.rel, res.faces, res.width, res.height); found += res.faces.length; }
        else { await desktop.faces.save(id, r.sha1, r.rel, [], 1, 1); failed++; }
      } catch (e) { failed++; if (/worker|wasm|onnx|model/i.test(e.message) && failed > 3 && !found) { toast(`Faces stopped: ${e.message}`); break; } }
      done++; if (done % 5 === 0 || done === list.length) { show(); if (done % 50 === 0 && photoState.id === id) drawFaceGroups(id, true); }
      desktop?.admin?.touch?.('photos');
    }
  } finally { faceUi.running = false; faceUi.show = null; }
  toast(`${found} face${found === 1 ? '' : 's'} found in ${done} photo${done === 1 ? '' : 's'}.`);
  if (photoState.id === id && $('#pfBody')) renderPeople();
}
async function drawFaceGroups(id, background = false) {
  const groups = await desktop.faces.groups(id);
  const host = $('#pfGroups'); if (!host || photoState.id !== id) return;
  // 4.1: names you are typing are kept while more faces come in.
  const typed = {}; host.querySelectorAll('[data-pf-name]').forEach(i => { if (i.value !== i.defaultValue) typed[i.closest('.pf-group').dataset.key] = i.value; });
  if (background && host.contains(document.activeElement)) return;
  const named = groups.filter(g => g.person), loose = groups.filter(g => !g.person);
  const card = (g) => `<div class="pf-group" data-key="${esc(g.key)}">
    <div class="pf-head">${g.person ? `<b>${esc(g.person)}</b><small>${g.photos} photo${g.photos === 1 ? '' : 's'}${g.toCheck ? ` · ${g.toCheck} suggested` : ''}</small>${g.toCheck ? '<button type="button" class="secondary" data-pf-confirm>Confirm all</button>' : ''}<button type="button" class="link-btn" data-pf-rename>Rename</button>`
      : `<small>${g.faces} face${g.faces === 1 ? '' : 's'} in ${g.photos} photo${g.photos === 1 ? '' : 's'}</small><input data-pf-name placeholder="Who is this?" value="${esc(g.suggestion || '')}" list="pfNames"><button type="button" class="primary" data-pf-save>${g.suggestion ? 'Yes, name them' : 'Name'}</button>`}</div>
    ${g.suggestion ? `<p class="hint">Most of these are in ${esc(g.suggestion)}'s shoot folders.</p>` : ''}
    <div class="pf-faces">${g.sample.map(f => `<figure class="pf-face${f.source === 'suggested' ? ' suggested' : ''}" data-face="${f.id}" title="${esc(f.rel)}"><img data-crop="${esc(JSON.stringify([f.rel, f.box]))}" alt="">${g.person ? '<button type="button" data-pf-not title="Not this person">×</button>' : ''}</figure>`).join('')}</div></div>`;
  host.innerHTML = `<datalist id="pfNames">${[...new Set(named.map(g => g.person))].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    ${named.length ? `<h3>People</h3>${named.map(card).join('')}` : ''}
    ${loose.length ? `<h3>Not named yet</h3>${loose.slice(0, 40).map(card).join('')}${loose.length > 40 ? `<p class="hint">And ${loose.length - 40} smaller groups. Name the big ones first: the app learns and sorts the rest.</p>` : ''}` : ''}
    ${!groups.length ? '<p class="empty-note">No faces yet. Press Find faces.</p>' : ''}`;
  host.querySelectorAll('[data-pf-name]').forEach(i => { const kept = typed[i.closest('.pf-group').dataset.key]; if (kept) i.value = kept; });
  for (const img of host.querySelectorAll('img[data-crop]')) { const [rel, box] = JSON.parse(img.dataset.crop); desktop.faces.crop(id, rel, box).then(src => { if (src) img.src = src; }).catch(() => {}); }
  host.querySelectorAll('.pf-group').forEach(el => {
    const key = el.dataset.key;
    const saveName = async (name) => { name = String(name || '').trim(); if (!name) { toast('Type who this is first.'); return; } try { const r = await desktop.faces.name(id, key, name); toast(`${r.named} face${r.named === 1 ? '' : 's'} named ${name}. Faces like these will be suggested as ${name}.`); drawFaceGroups(id); } catch (e) { toast(psErr(e)); } };
    el.querySelector('[data-pf-save]')?.addEventListener('click', () => saveName(el.querySelector('[data-pf-name]').value));
    el.querySelector('[data-pf-name]')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(e.target.value); });
    el.querySelector('[data-pf-rename]')?.addEventListener('click', async () => { const n = await askText('Rename', key.slice(2), { hint: 'Every face with this name gets the new name.', placeholder: 'Name' }); if (n?.trim()) saveName(n); });   // 4.1: the browser's own question box does not exist in this window, so Rename did nothing
    el.querySelector('[data-pf-confirm]')?.addEventListener('click', async () => { try { const r = await desktop.faces.confirm(id, key.slice(2)); toast(`${r.confirmed} confirmed.`); } catch (e) { toast(psErr(e)); } drawFaceGroups(id); });
    el.querySelectorAll('[data-pf-not]').forEach(b => b.onclick = async () => { await desktop.faces.not(id, Number(b.closest('[data-face]').dataset.face)); drawFaceGroups(id); });
  });
}
