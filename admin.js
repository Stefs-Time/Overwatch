// Admin panel (3.14): run and repair the app in one place. Modules with their switches and health checks, every
// model and download with check / test / repair / remove, storage, recent errors and maintenance. Nothing here
// downloads by itself: every download starts from a button.
const admin = { modules: [], checks: {}, open: new Set(), busy: new Set() };
const adminBytes = (n) => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${Math.round(n / 1048576)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n || 0} B`;

async function renderAdmin() {
  if (!desktop?.admin) return;
  const host = $('#adminBody');
  if (!host.dataset.built) { host.dataset.built = '1'; host.innerHTML = adminSkeleton(); bindAdmin(); }
  await Promise.all([drawAdminInfo(), drawAdminModules(), drawAdminModels(), drawAdminAsk(), drawAdminStorage(), drawAdminErrors()]);
}
function adminSkeleton() {
  return `<section class="admin-card" id="adminInfo"></section>
  <section class="admin-card"><h3>Modules <small>Each part of the app. All of them are on; Check says what a part still needs.</small></h3><div id="adminModules" class="admin-modules"></div></section>
  <section class="admin-card"><h3>Models and downloads <small>Everything the app has downloaded, where it is and whether it works. Downloads only start from a button.</small></h3><div id="adminModels"></div></section>
  <section class="admin-card"><h3>Ask index <small>What Home's Ask box searches: a local index of your photos, mail headers, PC, code folders, documents, business data and earlier chats. It refreshes itself when you ask.</small><span class="admin-h-actions"><button type="button" class="link-btn" id="adminAskRefresh">Refresh now</button></span></h3><div id="adminAsk"></div></section>
  <section class="admin-card"><h3>Storage <small>What the app keeps on this PC. Caches marked "rebuilds itself" can be cleared safely.</small></h3><div id="adminStorage"></div></section>
  <section class="admin-card"><h3>Recent errors <span class="admin-h-actions"><button type="button" class="link-btn" id="adminCopyErrors">Copy</button><button type="button" class="link-btn" id="adminClearErrors">Clear</button></span></h3><div id="adminErrors"></div></section>
  <section class="admin-card"><h3>Maintenance</h3><div class="admin-maint">
    <button type="button" id="adminCheckAll">Check everything</button>
    <button type="button" id="adminBackup">Back up now</button>
    <button type="button" id="adminTidy">Tidy up connections</button>
    <button type="button" id="adminOpenData">Open the app's data folder</button>
    <button type="button" id="adminRestart">Restart the app</button>
  </div></section>`;
}
function bindAdmin() {
  $('#adminCheckAll').onclick = async () => { const b = $('#adminCheckAll'); b.disabled = true; b.textContent = 'Checking…'; try { for (const c of await desktop.admin.checkAll()) admin.checks[c.id] = c; admin.modules.forEach(m => admin.open.add(m.id)); drawAdminModulesList(); const bad = Object.values(admin.checks).filter(c => c.state === 'needs' || c.state === 'error'); toast(bad.length ? `${bad.length} part${bad.length === 1 ? '' : 's'} need${bad.length === 1 ? 's' : ''} attention.` : 'Everything checked: all ready.'); } finally { b.disabled = false; b.textContent = 'Check everything'; } };
  $('#adminBackup').onclick = async () => { try { const r = await desktop.backup.create(); toast(`Backed up${r?.file ? `: ${r.file.split(/[\\/]/).pop()}` : ''}.`); } catch (e) { toast(cleanError(e)); } };
  $('#adminTidy').onclick = () => showPage('tidy');
  $('#adminAskRefresh').onclick = async () => { const b = $('#adminAskRefresh'); b.disabled = true; b.textContent = 'Refreshing…'; try { await desktop.ask.refresh(); } catch (e) { toast(cleanError(e)); } b.disabled = false; b.textContent = 'Refresh now'; drawAdminAsk(); };
  $('#adminOpenData').onclick = () => desktop.admin.openData();
  $('#adminRestart').onclick = () => { if (!confirm(state.features?.keepDrafts === false ? 'Restart the app now? Unsent text in the message box is lost.' : 'Restart the app now? Unsent text in the message box is kept as a draft.')) return; saveDraft(); desktop.admin.restart(); };   // 4.1: it is saved now; it said so and did not
  $('#adminCopyErrors').onclick = async () => { const list = await desktop.admin.errors(); await copyText(list.map(e => `${e.at} [${e.module}] ${e.message}${e.detail ? ` (${e.detail})` : ''}`).join('\n') || 'No errors.', null, 'Copied. It stays on this PC unless you paste it somewhere.'); };
  $('#adminClearErrors').onclick = async () => { await desktop.admin.clearErrors(); drawAdminErrors(); };
}
async function drawAdminInfo() {
  const i = await desktop.admin.info();
  $('#adminInfo').innerHTML = `<div class="admin-info">
    <div><small>Version</small><b>${esc(i.version)}</b></div>
    <div><small>App memory now</small><b>${adminBytes(i.appMemoryMB * 1048576)}</b></div>
    <div><small>PC memory free</small><b>${i.freeGB} of ${i.memoryGB} GB</b></div>
    <div><small>Running for</small><b>${i.uptimeMin < 60 ? `${i.uptimeMin} min` : `${Math.floor(i.uptimeMin / 60)} h ${i.uptimeMin % 60} min`}</b></div>
    <div class="admin-info-wide"><small>Data folder</small><b title="${esc(i.dataDir)}">${esc(i.dataDir)}</b></div></div>`;
}

// ---------- modules ----------
async function drawAdminModules() { admin.modules = await desktop.admin.modules(); drawAdminModulesList(); }
function drawAdminModulesList() {
  const stateChip = (c) => !c ? '<span class="admin-chip">Not checked</span>' : `<span class="admin-chip ${c.state}">${{ ready: 'Ready', needs: 'Needs something', error: 'Problem' }[c.state] || c.state}</span>`;
  $('#adminModules').innerHTML = admin.modules.map(m => {
    const c = admin.checks[m.id];
    const steps = admin.open.has(m.id) && c ? `<ul class="admin-steps">${c.steps.map(s => `<li class="${s.ok === true ? 'ok' : s.ok === false ? 'bad' : 'info'}">${icon(s.ok === true ? 'check' : s.ok === false ? 'alert' : 'info')}<span><b>${esc(s.name)}</b>${s.detail ? ` · ${esc(s.detail)}` : ''}</span>${s.fix ? `<button type="button" data-fix="${esc(s.fix)}" data-fix-module="${m.id}">${esc(fixLabel(s.fix))}</button>` : ''}</li>`).join('') || '<li class="info"><span>Nothing to check here.</span></li>'}</ul>` : '';
    return `<div class="admin-module" data-module="${m.id}">
      <div class="admin-module-row">${icon(m.icon)}<div class="admin-module-text"><b>${esc(m.label)}</b><small>${esc(m.what)}</small></div>${stateChip(c)}

        <button type="button" class="admin-check" data-check="${m.id}">${admin.busy.has(m.id) ? 'Checking…' : 'Check'}</button></div>${steps}</div>`;
  }).join('');

  $$('#adminModules [data-check]').forEach(b => b.onclick = () => checkModule(b.dataset.check));
  $$('#adminModules [data-fix]').forEach(b => b.onclick = () => runFix(b.dataset.fix, b.dataset.fixModule));
}
async function checkModule(id) {
  admin.busy.add(id); drawAdminModulesList();
  try { admin.checks[id] = await desktop.admin.check(id); admin.open.add(id); }
  catch (e) { toast(cleanError(e)); }
  admin.busy.delete(id); drawAdminModulesList();
}
const fixLabel = (fix) => ({ 'start-ollama': 'Start Ollama', 'install-ollama': 'Install Ollama', 'voice-setup': 'Download voice', 'voice-repair': 'Repair', 'voice-test': 'Test', 'faces-download': 'Download' }[fix] || (fix.startsWith('open:') ? 'Open' : 'Fix'));
async function runFix(fix, id) {
  if (fix === 'start-ollama') { try { await desktop.startOllama?.(); toast('Starting Ollama…'); } catch (e) { toast(cleanError(e)); } return setTimeout(() => checkModule(id), 3000); }
  if (fix === 'install-ollama') return openSetup('ollama');
  if (fix === 'voice-setup' || fix === 'voice-repair') return adminVoiceDownload();
  if (fix === 'voice-test') return adminVoiceTest();
  if (fix === 'faces-download') return adminFacesDownload().then(() => checkModule(id));
  if (fix.startsWith('open:')) { const page = fix.slice(5); return page === 'models' ? openSetup('models') : showPage(page); }
}

// ---------- models and downloads ----------
async function drawAdminModels() {
  const [ollama, snap, vs, img] = await Promise.all([desktop.getModels().catch(() => ({ models: [] })), desktop.systemSnapshot().catch(() => ({ loaded: [] })), desktop.voice.status().catch(() => null), desktop.images.status().catch(() => null)]);
  const loaded = new Set((snap.loaded || []).map(m => m.name));
  const row = (o) => `<div class="admin-model" data-model-row="${esc(o.key)}">${icon(o.icon)}<div class="admin-module-text"><b>${esc(o.name)}</b><small>${esc(o.detail)}</small></div><span class="admin-chip ${o.ok ? 'ready' : 'needs'}">${esc(o.state)}</span><div class="admin-model-actions">${o.actions.map(([k, l]) => `<button type="button" data-model-act="${k}" data-model-key="${esc(o.key)}">${esc(l)}</button>`).join('')}</div></div><div class="admin-test hidden" data-test-for="${esc(o.key)}"></div>`;
  const rows = [];
  rows.push('<h4>Language models (Ollama)</h4>');
  if (!ollama.models.length) rows.push('<p class="needs-none">None found. Is Ollama running? <button type="button" class="link-btn" data-model-act="open-models" data-model-key="">Open Models</button></p>');
  for (const m of ollama.models) rows.push(row({ key: `ollama:${m.name}`, icon: 'server', name: m.name, detail: `${adminBytes(m.size)} · ${(m.capabilities || []).join(', ') || 'text'}${m.cloud ? ' · cloud' : ''}`, ok: true, state: loaded.has(m.name) ? 'Loaded now' : 'Downloaded', actions: [...(loaded.has(m.name) ? [['unload', 'Unload']] : []), ['remove-ollama', 'Remove']] }));
  rows.push('<h4>Voice</h4>');
  if (vs) {
    const stt = vs.models[0], tts = vs.tts;
    rows.push(row({ key: 'voice:stt', icon: 'mic', name: 'Listening: Whisper small', detail: stt.installed ? `${adminBytes(stt.bytes)} · runs on the processor` : 'Not downloaded (about 250 MB)', ok: stt.installed, state: stt.installed ? 'Downloaded' : 'Not downloaded', actions: stt.installed ? [['voice-test', 'Test'], ['voice-check', 'Check files'], ['voice-remove-stt', 'Remove']] : [['voice-download', 'Download']] }));
    // 4.1 beta 6: the sharper listening model (graphics card). Used when downloaded and its check passed on this PC.
    if (vs.best) { const b = vs.best, flag = voiceBestFlag(), bad = flag.startsWith('bad'); rows.push(row({ key: 'voice:best', icon: 'mic', name: 'Sharper listening: Whisper large v3 turbo', detail: b.installed ? `${adminBytes(b.bytes)} · runs on the graphics card${bad ? ' · did not pass its check here, so Whisper small is used' : flag === 'ok' ? ' · in use' : ' · not checked yet: press Test'}` : 'Not downloaded (about 1.6 GB) · hears names, numbers and accents better', ok: b.installed && !bad, state: b.installed ? (bad ? 'Not in use' : 'Downloaded') : 'Not downloaded', actions: b.installed ? [['voice-best-test', 'Test'], ['voice-remove-best', 'Remove']] : [['voice-best-download', 'Download']] })); }
    rows.push(row({ key: 'voice:tts', icon: 'wave', name: 'Speaking: Kokoro, voice "Heart"', detail: tts.installed ? `${adminBytes(tts.bytes)} · ${tts.variants.gpu ? 'graphics card' : ''}${tts.variants.gpu && tts.variants.cpu ? ' and ' : ''}${tts.variants.cpu ? 'processor' : ''} version` : 'Not downloaded (about 335 MB)', ok: tts.installed, state: tts.installed ? 'Downloaded' : 'Not downloaded', actions: tts.installed ? [['voice-test', 'Test'], ['voice-check', 'Check files'], ['voice-remove-tts', 'Remove']] : [['voice-download', 'Download']] }));
  }
  rows.push('<h4>Pictures</h4>');
  if (img) {
    rows.push(row({ key: 'images:engine', icon: 'image', name: 'Image engine', detail: img.engine.installed ? `${img.engine.tag} · ${img.running ? 'running' : 'starts when you make a picture'}` : `Not downloaded (${adminBytes(img.engine.bytes)})`, ok: img.engine.installed, state: img.engine.installed ? 'Downloaded' : 'Not downloaded', actions: [['open-images', img.engine.installed ? 'Open Create' : 'Set up in Create']] }));
    for (const p of img.packs) rows.push(row({ key: `images:${p.id}`, icon: 'image', name: p.label, detail: `${adminBytes(p.bytes)} · ${p.license}`, ok: p.installed, state: p.installed ? 'Downloaded' : 'Not downloaded', actions: [['open-images', p.installed ? 'Open Create' : 'Download in Create']] }));
  }
  const fm = await desktop.faces.status().catch(() => null);
  if (fm) rows.push(row({ key: 'faces', icon: 'image', name: 'Faces: YuNet and SFace (OpenCV)', detail: fm.ready ? `${adminBytes(fm.bytes)} · find and recognise faces in Photos → People, on this PC` : `Not downloaded (${adminBytes(fm.download)}). Only needed for People in Photos.`, ok: fm.ready, state: fm.ready ? 'Downloaded' : 'Not downloaded', actions: fm.ready ? [['faces-check', 'Check files'], ['faces-remove', 'Remove']] : [['faces-download', 'Download']] }));
  $('#adminModels').innerHTML = rows.join('');
  $$('#adminModels [data-model-act]').forEach(b => b.onclick = () => modelAction(b.dataset.modelAct, b.dataset.modelKey, b));
}
async function modelAction(act, key, button) {
  const name = key.replace(/^ollama:/, '');
  if (act === 'open-models') return openSetup('models');
  if (act === 'open-images') return showPage('images');
  if (act === 'unload') { await desktop.registry.unload(name).catch(e => toast(cleanError(e))); return drawAdminModels(); }
  if (act === 'remove-ollama') { if (!confirm(`Remove ${name} from Ollama? It frees ${button.closest('.admin-model').querySelector('small').textContent.split(' · ')[0]}; you can download it again from Models.`)) return; try { await desktop.deleteModel(name); toast(`${name} removed.`); } catch (e) { toast(cleanError(e)); } return drawAdminModels(); }
  if (act === 'voice-download') return adminVoiceDownload();
  if (act === 'faces-download') { await adminFacesDownload(); return drawAdminModels(); }
  if (act === 'faces-check') { const v = await desktop.faces.verify(); toast(v.every(f => f.ok) ? 'Face models complete and unchanged.' : `Damaged: ${v.filter(f => !f.ok).map(f => f.name).join(', ')}. Remove and download again.`); return; }
  if (act === 'faces-remove') { if (!confirm('Remove the face models? Faces already found stay; finding new ones needs the models again.')) return; await desktop.faces.remove(); return drawAdminModels(); }
  if (act === 'voice-test') return adminVoiceTest(key);
  if (act === 'voice-check') { const c = await desktop.admin.check('voice'); admin.checks.voice = c; admin.open.add('voice'); drawAdminModulesList(); const files = c.steps.find(s => /files/i.test(s.name)); toast(files?.ok ? `Files complete (${files.detail}).` : `Files: ${files?.detail || 'not checked'}`); return; }
  if (act === 'voice-best-download') {
    if (!confirm('Download Whisper large v3 turbo (about 1.6 GB) from huggingface.co? Only the model files are downloaded; nothing you say is ever sent. It is checked on this PC before it is used.')) return;
    const off = desktop.voice.onProgress(p => { if (!p.finished && p.fileTotal) toast(`Downloading ${p.file}: ${Math.round(100 * p.fileDone / p.fileTotal)}%`); });
    try { const s = await desktop.voice.status(); await desktop.voice.download(s.best.id); toast('Checking it on this PC…'); const flag = await voiceBestCheck(); toast(flag === 'ok' ? 'Sharper listening is on.' : 'It did not pass the check on this graphics card. Whisper small is used instead.'); } catch (e) { toast(cleanError(e)); }
    off(); await VoiceEngine.loadStatus().catch(() => {}); return drawAdminModels();
  }
  if (act === 'voice-best-test') { toast('Checking: the voice says a sentence and Whisper large v3 turbo writes it back…'); const flag = await voiceBestCheck(); toast(flag === 'ok' ? 'It heard the sentence correctly. Sharper listening is in use.' : `It heard ${flag.slice(4)}. Whisper small is used instead.`); return drawAdminModels(); }
  if (act === 'voice-remove-stt' || act === 'voice-remove-tts' || act === 'voice-remove-best') {
    const s = await desktop.voice.status(); const id = act === 'voice-remove-stt' ? s.models[0].id : act === 'voice-remove-best' ? s.best.id : s.tts.id;
    if (!confirm(act === 'voice-remove-best' ? 'Remove Whisper large v3 turbo? Whisper small hears you instead.' : 'Remove this voice model? Voice stops working until you download it again.')) return;
    if (act === 'voice-remove-best') { try { localStorage.removeItem('ollama-voice-best'); } catch {} }
    await desktop.voice.remove(id).catch(e => toast(cleanError(e))); return drawAdminModels();
  }
}
// Face models: only from this button (or Photos → People), with the size shown first.
async function adminFacesDownload() {
  const st = await desktop.faces.status();
  if (st.ready) return st;
  if (!confirm(`Download the face models (${adminBytes(st.download)}) from the OpenCV model zoo on GitHub? They run on this PC only; no photo leaves it.`)) return st;
  const off = desktop.faces.onProgress(p => toast(`Downloading face models: ${Math.round(p.done / p.total * 100)}%`));
  try { const r = await desktop.faces.download(); toast('Face models ready.'); return r; } catch (e) { toast(cleanError(e)); return st; } finally { off(); }
}
async function adminVoiceDownload() {
  if (!confirm('Download the voice models now? Whisper small (about 250 MB) and Kokoro (about 335 MB) come from huggingface.co. Only the model files are downloaded; nothing you say is ever sent.')) return;
  const box = document.querySelector('[data-test-for="voice:stt"]'); box?.classList.remove('hidden');
  const off = desktop.voice.onProgress(p => { if (box) box.textContent = p.finished ? 'Done.' : `Downloading ${p.file} · ${p.fileTotal ? Math.round(100 * p.fileDone / p.fileTotal) : 0}%`; });
  try {
    const s = await desktop.voice.status();
    if (!s.models[0].installed) await desktop.voice.download(s.models[0].id);
    if (!s.tts.installed || !(s.tts.variants.gpu || s.tts.variants.cpu)) { const gpu = !!(await navigator.gpu?.requestAdapter?.().catch(() => null)); await desktop.voice.download(s.tts.id, gpu ? 'gpu' : 'cpu'); }
    toast('Voice is ready.');
  } catch (e) { toast(cleanError(e)); }
  off(); await VoiceEngine.loadStatus().catch(() => {}); drawAdminModels();
}
// The voice test, one step at a time, so a broken voice says which step fails: the microphone, hearing (Whisper),
// speaking (Kokoro, graphics card then processor) and playing the sound.
async function adminVoiceTest(key = 'voice:stt') {
  const box = document.querySelector(`[data-test-for="${key}"]`) || document.querySelector('[data-test-for="voice:stt"]');
  box.classList.remove('hidden');
  const steps = [];
  const draw = () => { box.innerHTML = `<ul class="admin-steps">${steps.map(s => `<li class="${s.ok === true ? 'ok' : s.ok === false ? 'bad' : 'info'}">${icon(s.ok === true ? 'check' : s.ok === false ? 'alert' : 'info')}<span><b>${esc(s.name)}</b>${s.detail ? ` · ${esc(s.detail)}` : ''}</span></li>`).join('')}</ul>`; };
  const run = async (name, fn) => { const s = { name, ok: null, detail: 'working…' }; steps.push(s); draw(); try { const d = await fn(); s.ok = true; s.detail = d || ''; } catch (e) { s.ok = false; s.detail = e.message; desktop.admin.log('voice', `${name}: ${e.message}`); } draw(); return s.ok; };
  const status = await VoiceEngine.loadStatus();
  const ask = (url, msg, ms = 180000) => new Promise((resolve, reject) => {
    const w = new Worker(url, { type: 'module' });
    const t = setTimeout(() => { w.terminate(); reject(new Error('took too long')); }, ms);
    w.onerror = (e) => { clearTimeout(t); w.terminate(); reject(new Error(e.message || 'the worker did not start')); };
    w.onmessage = ({ data }) => { if (data.id !== 1) return; clearTimeout(t); w.terminate(); data.ok ? resolve(data) : reject(new Error(data.error)); };
    w.postMessage({ id: 1, ...msg });
  });
  if (!(await run('Models downloaded', async () => { if (!status.models[0].installed) throw new Error('Whisper small is missing'); if (!status.tts.installed) throw new Error('Kokoro is missing'); return 'both'; }))) return;
  let spoken = null;
  const sentence = 'Good morning. Your photos are ready.';
  const gpuOk = status.tts.variants.gpu && !!(await navigator.gpu?.requestAdapter?.().catch(() => null));
  if (gpuOk) await run('Speaking on the graphics card', async () => { spoken = await ask('voice/tts-worker.js', { type: 'speak', model: status.tts.id, modelRoot: status.modelRoot, device: 'webgpu', voice: 'af_heart', text: sentence }); return `${(spoken.ms / 1000).toFixed(1)} s`; });
  if (!spoken && status.tts.variants.cpu) await run('Speaking on the processor', async () => { spoken = await ask('voice/tts-worker.js', { type: 'speak', model: status.tts.id, modelRoot: status.modelRoot, device: 'wasm', voice: 'af_heart', text: sentence }); return `${(spoken.ms / 1000).toFixed(1)} s`; });
  if (!spoken) return;
  await run('Playing the sound', async () => {
    if (window.__adminMute) return 'skipped (test)';
    const ctx = new AudioContext({ sampleRate: spoken.sampleRate }); const buf = ctx.createBuffer(1, spoken.audio.length, spoken.sampleRate); buf.copyToChannel(spoken.audio, 0);
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); await ctx.resume(); src.start();
    await new Promise(r => { src.onended = r; setTimeout(r, 6000); }); ctx.close(); return `played through "${(await navigator.mediaDevices.enumerateDevices().catch(() => [])).find(d => d.kind === 'audiooutput' && d.deviceId === 'default')?.label || 'the default speakers'}" (did you hear it?)`;
  });
  await run('Hearing (Whisper writes back what was said)', async () => {
    const ratio = spoken.sampleRate / 16000, n = Math.floor(spoken.audio.length / ratio), audio = new Float32Array(n);
    for (let i = 0; i < n; i++) audio[i] = spoken.audio[Math.floor(i * ratio)];
    const heard = await ask('voice/stt-worker.js', { type: 'transcribe', model: status.models[0].id, modelRoot: status.modelRoot, language: 'english', audio });
    if (!/morning/i.test(heard.text)) throw new Error(`heard "${heard.text}"`);
    return `"${heard.text}" in ${(heard.ms / 1000).toFixed(1)} s`;
  });
  await run('Microphone', async () => {
    if (window.__adminMute) return 'skipped (test)';
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    if (!devices.length) throw new Error('no microphone found by Windows');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(e => { throw new Error(/denied|permission/i.test(e.message) ? 'blocked: Windows Settings → Privacy → Microphone → let desktop apps use it' : e.message); });
    const ctx = new AudioContext(); const an = ctx.createAnalyser(); ctx.createMediaStreamSource(stream).connect(an);
    const data = new Float32Array(an.fftSize); let peak = 0; const until = Date.now() + 2000;
    while (Date.now() < until) { an.getFloatTimeDomainData(data); for (const v of data) peak = Math.max(peak, Math.abs(v)); await new Promise(r => setTimeout(r, 50)); }
    stream.getTracks().forEach(t => t.stop()); ctx.close();
    const label = stream.getAudioTracks()[0]?.label || devices[0].label || 'microphone';
    if (peak < 0.003) throw new Error(`"${label}" gives no sound (muted, or the wrong microphone is the Windows default)`);
    return `"${label}" works (level ${Math.round(peak * 100)}%)`;
  });
  const bad = steps.filter(s => s.ok === false);
  toast(bad.length ? `Voice: ${bad[0].name} failed. Details are in Admin.` : 'Voice works: speaking, hearing and the microphone.');
}

// ---------- 4.0: the Ask index ----------
async function drawAdminAsk() {
  if (!desktop.ask) return;
  let s; try { s = await desktop.ask.status(); } catch (e) { $('#adminAsk').innerHTML = `<p class="admin-note">${esc(cleanError(e))}</p>`; return; }
  const label = { photos: 'Photos', mail: 'Mail', pc: 'PC', code: 'Code', documents: 'Documents', business: 'Business', chats: 'Chats', whatsapp: 'WhatsApp', papers: 'Paperwork' };
  const when = (t) => t ? new Date(t).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet';
  const rows = Object.keys(label).map(d => {
    const on = s.desks.includes(d);
    const n = d === 'documents' ? 'searched in the document index' : `${(s.counts[d] || 0).toLocaleString('en-ZA')} item${s.counts[d] === 1 ? '' : 's'}`;
    return `<div class="admin-store" data-ask-desk="${d}"><span>${label[d]}</span><small>${on ? `${n} · updated ${when(s.fresh[d])}${s.errors[d] ? ` · <span class="warn">${esc(s.errors[d])}</span>` : ''}` : 'nothing to search (off, or nothing added)'}</small>${on && d !== 'documents' && s.counts[d] ? `<button type="button" class="link-btn" data-ask-forget="${d}">Clear</button>` : ''}</div>`;
  }).join('');
  const meaning = s.embedModel ? `Search by meaning: ${esc(s.embedModel)}, ${s.embedded.toLocaleString('en-ZA')} of ${s.total.toLocaleString('en-ZA')} items ready (the rest are done in the background while the app is idle).` : 'Search by meaning is off: no embedding model is installed. If you want it, download one yourself (for example nomic-embed-text, about 270 MB) under Models; word search works without it.';
  $('#adminAsk').innerHTML = `<p class="admin-note">${meaning}</p>${rows}`;
  $$('#adminAsk [data-ask-forget]').forEach(b => b.onclick = async () => { await desktop.ask.forget(b.dataset.askForget); toast('Cleared from the index. It is read again at the next Ask.'); drawAdminAsk(); });
}

// ---------- storage and errors ----------
async function drawAdminStorage() {
  const rows = await desktop.admin.storage();
  const total = rows.reduce((n, r) => n + r.bytes, 0);
  $('#adminStorage').innerHTML = `<p class="admin-total">${adminBytes(total)} in all</p>` + rows.filter(r => r.bytes > 0).sort((a, b) => b.bytes - a.bytes).map(r => `<div class="admin-store"><span>${esc(r.label)}</span><small>${r.rebuildable ? 'rebuilds itself' : ''}</small><b>${adminBytes(r.bytes)}</b>${r.rebuildable ? `<button type="button" data-clear-store="${r.id}">Clear</button>` : '<span></span>'}</div>`).join('');
  $$('#adminStorage [data-clear-store]').forEach(b => b.onclick = async () => { try { await desktop.admin.clearStore(b.dataset.clearStore); toast('Cleared. What is in use is cleared at the next start.'); } catch (e) { toast(cleanError(e)); } drawAdminStorage(); });
}
async function drawAdminErrors() {
  const list = await desktop.admin.errors();
  $('#adminErrors').innerHTML = list.length ? `<ul class="admin-errors">${list.slice(0, 50).map(e => `<li><small>${esc(new Date(e.at).toLocaleString())} · ${esc(e.module)}</small><span>${esc(e.message)}</span></li>`).join('')}</ul>${list.length > 50 ? `<p class="needs-none">The newest 50 of ${list.length} are shown.</p>` : ''}` : '<p class="needs-none">No errors recorded.</p>';
}

// The window's part of "while in use": voice lets go of its models when Admin (or the idle timer) says so.
desktop?.admin?.onRelease?.((id) => { if (id === 'voice' && typeof VoiceEngine !== 'undefined') VoiceEngine.release?.(); });
// Errors in the window go to the same list.
addEventListener('error', (e) => { desktop?.admin?.log('app', e.message, `${e.filename?.split('/').pop() || ''}:${e.lineno || ''}`); });
addEventListener('unhandledrejection', (e) => { const m = e.reason?.message || String(e.reason || ''); if (m && !/abort|cancel/i.test(m)) desktop?.admin?.log('app', m); });
