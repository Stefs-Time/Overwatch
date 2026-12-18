// Models screen (Setup & models → Models): one searchable, filterable list of installed and recommended models,
// with downloads, warm-up, unload, default model and removal. Loaded after app.js.
// Approximate download sizes (GB) and parameter counts (billions); nothing here is downloaded automatically.
const CATALOG = [
  { name: 'llama3.2:1b', params: 1.2, size: 1.3, tags: ['tools'], note: 'Smallest and quickest Llama. Good for older or low-memory computers.' },
  { name: 'llama3.2', params: 3.2, size: 2.0, tags: ['tools'], note: 'Meta Llama 3.2 (3B). Fast all-rounder for everyday chat.' },
  { name: 'llama3.1:8b', params: 8, size: 4.9, tags: ['tools'], note: 'Meta Llama 3.1 (8B). Solid general model with tool use.' },
  { name: 'qwen3:1.7b', params: 1.7, size: 1.4, tags: ['tools', 'thinking'], note: 'Tiny Qwen 3 that can still reason and use tools.' },
  { name: 'qwen3:4b', params: 4, size: 2.5, tags: ['tools', 'thinking'], note: 'Strong at coding and project folders for its size.' },
  { name: 'qwen3:8b', params: 8, size: 5.2, tags: ['tools', 'thinking'], note: 'Best pick for data analysis and coding: reliable SQL, APIs and charts.' },
  { name: 'qwen3:14b', params: 14, size: 9.3, tags: ['tools', 'thinking'], note: 'Larger Qwen 3 for harder reasoning. Needs a strong PC.' },
  { name: 'qwen3-vl:4b', params: 4, size: 3.3, tags: ['vision', 'tools', 'thinking'], note: 'Understands images and screenshots; reads receipts into tables.' },
  { name: 'qwen3-vl:8b', params: 8, size: 6.1, tags: ['vision', 'tools', 'thinking'], note: 'More accurate image understanding and document reading.' },
  { name: 'gemma3:1b', params: 1, size: 0.8, tags: [], note: 'Google Gemma 3, very small. Quick answers and summaries.' },
  { name: 'gemma3:4b', params: 4, size: 3.3, tags: ['vision'], note: 'Good writing, and it can describe images.' },
  { name: 'gemma3:12b', params: 12, size: 8.1, tags: ['vision'], note: 'Larger Gemma 3 with better writing and vision.' },
  { name: 'phi4-mini', params: 3.8, size: 2.5, tags: ['tools'], note: 'Microsoft Phi-4 mini. Compact, good at maths and reasoning.' },
  { name: 'phi4', params: 14, size: 9.1, tags: [], note: 'Microsoft Phi-4 (14B). Strong reasoning and maths.' },
  { name: 'mistral', params: 7, size: 4.1, tags: ['tools'], note: 'Mistral 7B. A dependable general-purpose model.' },
  // Mistral's current open models (Apache 2.0), 3.1.1: one model for writing, tools and images, with a 256K context.
  { name: 'ministral-3:3b', params: 3, size: 3.0, tags: ['vision', 'tools'], note: 'Mistral Ministral 3 (3B). Small, sees images, uses tools; long documents (256K context).' },
  { name: 'ministral-3:8b', params: 8, size: 6.0, tags: ['vision', 'tools'], note: 'Ministral 3 (8B). Writing, tools and images in one model; good for the email writer.' },
  { name: 'ministral-3:14b', params: 14, size: 9.1, tags: ['vision', 'tools'], note: 'Ministral 3 (14B). The strongest all-rounder that fits a 12 GB graphics card: writing, tools, images, 256K context.' },
  { name: 'mistral-small:24b', params: 24, size: 14, tags: ['tools'], note: 'Mistral Small 3 (24B). Stronger writing and tools; on a 12 GB card part of it runs in RAM, so it is slower.' },
  { name: 'devstral', params: 24, size: 14, tags: ['tools', 'coding'], note: 'Mistral Devstral (24B), built for coding agents (repositories, fixes). Needs 16 GB of graphics memory to run fully on the card.' },
  { name: 'granite3.3:8b', params: 8, size: 4.9, tags: ['tools'], note: 'IBM Granite. Business writing and tool use.' },
  { name: 'deepseek-r1:1.5b', params: 1.5, size: 1.1, tags: ['thinking'], note: 'Small model that shows its reasoning.' },
  { name: 'deepseek-r1:8b', params: 8, size: 5.2, tags: ['thinking'], note: 'Shows its reasoning. Good for maths and logic problems.' },
  { name: 'deepseek-r1:14b', params: 14, size: 9, tags: ['thinking'], note: 'Stronger step-by-step reasoning. Needs a strong PC.' },
  { name: 'qwen2.5-coder:1.5b', params: 1.5, size: 1, tags: ['tools', 'coding'], note: 'Small coding helper for quick snippets.' },
  { name: 'qwen2.5-coder:7b', params: 7, size: 4.7, tags: ['tools', 'coding'], note: 'Coding specialist for larger projects.' },
  { name: 'qwen2.5-coder:14b', params: 14, size: 9, tags: ['tools', 'coding'], note: 'Best local coding model here. Needs a strong PC.' },
  { name: 'moondream', params: 1.8, size: 1.7, tags: ['vision'], note: 'Tiny vision model. Describes images quickly on modest hardware.' },
  { name: 'llava:7b', params: 7, size: 4.7, tags: ['vision'], note: 'Classic open vision model for describing images.' },
  { name: 'nomic-embed-text', params: 0.1, size: 0.3, tags: ['embedding'], note: 'Embedding model for search features. Cannot chat.' }
];
const FILTERS = [
  ['all', 'All'], ['installed', 'Installed'], ['fits', 'Fits this PC'], ['tools', 'Tools'], ['vision', 'Vision'],
  ['thinking', 'Reasoning'], ['coding', 'Coding'], ['background', 'Background only'], ['small', 'Small · under 4B'], ['medium', 'Medium · 4–9B'], ['large', 'Large · 10B+']
];
const mstate = { filter: 'all', search: '', sort: 'best', registry: [], disk: null, prefs: {}, vramGB: 0 };

function memoryGB() { return state.setup?.memoryGB || 0; }
// Rough RAM needed to run comfortably: weights plus about 30% for context and runtime.
function needGB(sizeGB) { return Math.round(sizeGB * 1.3 * 10) / 10; }
function fitOf(sizeGB) {
  const mem = memoryGB();
  if (!mem) return 'unknown';
  const need = needGB(sizeGB);
  return need <= mem * 0.6 ? 'good' : need <= mem * 0.85 ? 'tight' : 'heavy';
}
function familyMatch(installedName, catalogName) {
  const strip = (n) => String(n).replace(/:latest$/, '');
  return strip(installedName) === strip(catalogName);
}
function modelRows() {
  const rows = new Map();
  for (const c of CATALOG) rows.set(c.name, { ...c, installed: null });
  for (const m of state.models) {
    const key = [...rows.keys()].find(k => familyMatch(m.name, k)) || m.name;
    const caps = m.capabilities || [];
    const base = rows.get(key) || { name: baseName(m.name), params: parseFloat(m.details?.parameter_size) || null, size: +(m.size / 1024 ** 3).toFixed(1), tags: [], note: `${m.details?.family || 'Custom'} model you installed.` };
    const tags = [...new Set([...base.tags.filter(t => t === 'coding' || t === 'embedding'), ...caps.filter(t => ['tools', 'vision', 'thinking'].includes(t)), ...(caps.includes('embedding') && !caps.includes('completion') ? ['embedding'] : [])])];
    rows.set(key, { ...base, tags, size: +(m.size / 1024 ** 3).toFixed(1), installed: m, cloud: m.cloud && !m.cloudAllowed, cloudAllowed: !!m.cloudAllowed });
  }
  for (const name of state.pulls.keys()) if (![...rows.keys()].some(k => familyMatch(name, k))) rows.set(name, { name, params: null, size: 0, tags: [], note: 'Custom download', installed: null });
  return [...rows.values()];
}
function passes(row) {
  const f = mstate.filter, p = row.params || 0;
  if (f === 'installed' && !row.installed) return false;
  if (f === 'fits' && fitOf(row.size) !== 'good') return false;
  if (['tools', 'vision', 'thinking', 'coding'].includes(f) && !row.tags.includes(f)) return false;
  if (f === 'background' && !bgOnly(row)) return false;
  if (f === 'small' && !(p && p < 4)) return false;
  if (f === 'medium' && !(p >= 4 && p < 10)) return false;
  if (f === 'large' && !(p >= 10)) return false;
  const q = mstate.search.toLowerCase();
  return !q || `${row.name} ${row.note} ${row.tags.join(' ')}`.toLowerCase().includes(q);
}
function sorted(rows) {
  const fitRank = { good: 0, tight: 1, unknown: 1, heavy: 2 };
  const by = {
    best: (a, b) => (!!b.installed - !!a.installed) || (fitRank[fitOf(a.size)] - fitRank[fitOf(b.size)]) || ((b.params || 0) - (a.params || 0)),
    small: (a, b) => a.size - b.size, large: (a, b) => b.size - a.size, name: (a, b) => a.name.localeCompare(b.name)
  };
  return rows.sort(by[mstate.sort] || by.best);
}
function pullProgressHTML(name) {
  const p = state.pulls.get(name);
  const pct = p?.total ? Math.floor((p.completed / p.total) * 100) : null;
  const label = p?.total ? `${formatBytes(p.completed)} of ${formatBytes(p.total)} · ${pct}%` : (p?.status || 'Starting…');
  return `<div class="progress"><div class="progress-bar" style="width:${pct ?? 3}%"></div></div><small class="progress-label">${esc(label)}</small>`;
}
// 3.10.1: under 3B and not chosen by you: Auto leaves it out of chats; it only does background work.
const bgOnly = (row) => !!(row.installed && mstate.registry.find(r => r.name === row.installed.name)?.backgroundOnly);
function cardHTML(row) {
  const m = row.installed, reg = m ? mstate.registry.find(r => r.name === m.name) : null;
  const pulling = state.pulls.has(row.name) || (m && state.pulls.has(m.name));
  const fit = fitOf(row.size), mem = memoryGB();
  const status = bgOnly(row) && !pulling ? `<span class="mstatus bg" title="Auto does not choose it for chats (under 3B follows instructions and uses tools poorly). It still writes summaries and tidies in the background.">Background only</span>` : row.cloud ? '<span class="mstatus blocked">Cloud · blocked</span>' : row.cloudAllowed ? '<span class="mstatus busy">Cloud · allowed</span>' : pulling ? '<span class="mstatus busy">Downloading</span>' : reg?.loaded ? `<span class="mstatus live"><span class="live-dot"></span>${reg.busy ? 'Answering' : 'In memory'}</span>` : m ? '<span class="mstatus ok">Installed</span>' : '';
  const isDefault = m && mstate.prefs.defaultModel === m.name, inUse = m && state.model === m.name;
  const needs = needGB(row.size);
  const meter = mem ? `<div class="mfit fit-${fit}" title="Needs about ${needs} GB of memory; this PC has ${mem} GB"><span style="width:${Math.min(100, Math.round(100 * needs / mem))}%"></span></div><small class="mfit-label">${fit === 'good' ? 'Runs well here' : fit === 'tight' ? 'Will be tight' : fit === 'heavy' ? 'Too large for this PC' : ''} · ~${needs} GB memory${mstate.vramGB && needs > mstate.vramGB && fit !== 'heavy' ? ` · larger than the ${Math.round(mstate.vramGB)} GB graphics card, so partly on the CPU (slower)` : mstate.vramGB && fit !== 'heavy' ? ' · fits on the graphics card' : ''}</small>` : '';
  let actions = '';
  if (pulling) actions = `<button data-mstop="${esc(row.name)}">Stop</button>`;
  else if (!m) actions = `<button class="primary" data-mpull="${esc(row.name)}">${icon('download')}Download · ${row.size} GB</button><button class="ghost" data-mcopy="${esc(row.name)}" title="Copy the PowerShell command">${icon('copy')}</button>`;
  else if (!row.cloud) actions = `<button class="${inUse ? 'in-use' : ''}" data-muse="${esc(m.name)}">${inUse ? `${icon('check')}In use` : 'Use'}</button>`
    + `<button class="ghost ${isDefault ? 'starred' : ''}" data-mdefault="${esc(m.name)}" title="${isDefault ? 'Default lightweight model for Auto' : 'Make this the default model for Auto'}">${isDefault ? '★ Default' : '☆ Default'}</button>`
    + (reg?.loaded ? `<button class="ghost" data-munload="${esc(m.name)}" ${reg.busy ? 'disabled' : ''}>Unload</button>` : `<button class="ghost" data-mload="${esc(m.name)}" title="Load into memory now so the first answer is fast">Warm up</button>`)
    + `<button class="ghost danger" data-mremove="${esc(m.name)}" title="Delete from disk">${icon('x')}</button>`;
  return `<article class="mcard ${m ? 'is-installed' : ''} ${row.cloud ? 'is-cloud' : ''}" data-row="${esc(row.name)}">
    <header><strong>${esc(baseName(row.name))}</strong>${status}</header>
    <div class="mtags">${row.params ? `<span class="tag">${row.params < 1 ? Math.round(row.params * 1000) + 'M' : row.params + 'B'}</span>` : ''}${tagChips(row.tags)}${row.tags.includes('coding') ? '<span class="tag tag-tools">coding</span>' : ''}${row.tags.includes('embedding') ? '<span class="tag">embedding</span>' : ''}</div>
    <p>${esc(row.note)}${bgOnly(row) ? ' <em>Background only: Auto does not choose it for chats; it writes summaries and tidies.</em>' : ''}</p>
    ${meter}
    <div class="pull-slot">${pulling ? pullProgressHTML(state.pulls.has(row.name) ? row.name : m.name) : ''}</div>
    <footer>${actions}</footer>
  </article>`;
}
function renderModelStats() {
  const installed = state.models;
  const totalGB = installed.reduce((n, m) => n + (m.size || 0), 0) / 1024 ** 3;
  const loaded = mstate.registry.filter(r => r.loaded).length;
  const d = mstate.disk, mem = memoryGB();
  const sweet = mem ? (mem >= 32 ? '14B' : mem >= 16 ? '8B' : mem >= 8 ? '4B' : '1–3B') : '';
  $('#modelStats').innerHTML = [
    [installed.length, `model${installed.length === 1 ? '' : 's'} installed`],
    [`${totalGB.toFixed(1)} GB`, 'used by models'],
    [d ? `${d.freeGB} GB` : '—', 'free disk space'],
    [loaded, 'in memory now'],
    [mem ? `${mem} GB` : '—', sweet ? `memory · up to ~${sweet} runs well` : 'memory']
  ].map(([v, l]) => `<div><strong>${v}</strong><small>${l}</small></div>`).join('');
}
function renderModelChips() {
  const rows = modelRows();
  $('#modelChips').innerHTML = FILTERS.map(([key, label]) => {
    const prev = mstate.filter; mstate.filter = key; const count = rows.filter(passes).length; mstate.filter = prev;
    return `<button class="mchip ${mstate.filter === key ? 'active' : ''}" data-mfilter="${key}">${label}<span>${count}</span></button>`;
  }).join('');
  $('#modelChips').querySelectorAll('[data-mfilter]').forEach(b => b.onclick = () => { mstate.filter = b.dataset.mfilter; renderModelsTab(); });
}
function renderModelsTab() {
  if (!$('#modelGrid')) return;
  renderModelStats(); renderModelChips(); renderBackgroundNote();
  const rows = sorted(modelRows().filter(passes));
  $('#modelGrid').innerHTML = rows.length ? rows.map(cardHTML).join('') : `<div class="empty-note">No models match. ${mstate.filter !== 'all' || mstate.search ? 'Try another filter or clear the search.' : ''}</div>`;
  const grid = $('#modelGrid');
  grid.querySelectorAll('[data-mpull]').forEach(b => b.onclick = () => pullModel(b.dataset.mpull));
  grid.querySelectorAll('[data-mstop]').forEach(b => b.onclick = () => desktop?.cancelPull(b.dataset.mstop));
  grid.querySelectorAll('[data-mcopy]').forEach(b => b.onclick = () => copyText(`ollama pull ${b.dataset.mcopy}`));
  grid.querySelectorAll('[data-muse]').forEach(b => b.onclick = () => { selectModel(b.dataset.muse); renderModelsTab(); toast(`Now chatting with ${baseName(b.dataset.muse)}`); });
  grid.querySelectorAll('[data-mdefault]').forEach(b => b.onclick = async () => { const name = mstate.prefs.defaultModel === b.dataset.mdefault ? '' : b.dataset.mdefault; mstate.prefs = await desktop.registry.setPrefs({ defaultModel: name }); toast(name ? `${baseName(name)} is now the default for Auto` : 'Default cleared; Auto picks the smallest model'); renderModelsTab(); });
  grid.querySelectorAll('[data-mload]').forEach(b => b.onclick = async () => { b.disabled = true; b.textContent = 'Loading…'; try { const r = await desktop.registry.load(b.dataset.mload); toast(`${baseName(b.dataset.mload)} is ready (loaded in ${(r.ms / 1000).toFixed(1)} s)`); } catch (e) { toast(cleanErrorText(e)); } refreshModelsScreen(); });
  grid.querySelectorAll('[data-munload]').forEach(b => b.onclick = async () => { try { await desktop.registry.unload(b.dataset.munload); toast(`${baseName(b.dataset.munload)} unloaded. It is still installed.`); } catch (e) { toast(cleanErrorText(e)); } refreshModelsScreen(); });
  grid.querySelectorAll('[data-mremove]').forEach(b => b.onclick = async () => { try { if (await desktop.deleteModel(b.dataset.mremove)) { toast(`Removed ${baseName(b.dataset.mremove)}`); await loadModels(); refreshSetup(); refreshModelsScreen(); } } catch (e) { toast(cleanErrorText(e)); } });
}
// The offer to remove them: a note above the models, and nothing removed until you press Remove and confirm.
function renderBackgroundNote() {
  let box = $('#modelBgNote');
  if (!box) { box = document.createElement('div'); box.id = 'modelBgNote'; box.className = 'mbg-note hidden'; box.setAttribute('role', 'status'); $('#modelChips').before(box); }
  const small = mstate.registry.filter(r => r.backgroundOnly);
  if (!small.length) { box.classList.add('hidden'); return; }
  const gb = small.reduce((n, r) => n + (state.models.find(m => m.name === r.name)?.size || 0), 0) / 1024 ** 3;
  box.innerHTML = `<div><strong>${small.length} small model${small.length === 1 ? ' does' : 's do'} background work only</strong><small>${esc(small.map(r => baseName(r.name)).join(', '))} · ${gb.toFixed(1)} GB. Under 3B, Auto does not choose ${small.length === 1 ? 'it' : 'them'} for chats. Keep ${small.length === 1 ? 'it' : 'them'} for quick summaries, or free the space.</small></div><button type="button" class="secondary" id="modelBgShow">Show ${small.length === 1 ? 'it' : 'them'}</button><button type="button" class="ghost danger" id="modelBgRemove">Remove…</button>`;
  box.classList.remove('hidden');
  $('#modelBgShow').onclick = () => { mstate.filter = 'background'; renderModelsTab(); };
  $('#modelBgRemove').onclick = async () => {
    try {
      const r = await desktop.deleteBackgroundModels(small.map(x => x.name), window.__bgAnswer);
      if (!r.removed.length) return;
      toast(`Removed ${r.removed.map(baseName).join(', ')}${r.failed?.length ? `; could not remove ${r.failed.map(baseName).join(', ')}` : ''}`);
      await loadModels(); refreshSetup(); refreshModelsScreen();
    } catch (e) { toast(cleanErrorText(e)); }
  };
}
async function refreshModelsScreen() {
  if (!desktop) return renderModelsTab();
  if (!state.setup?.memoryGB) { try { state.setup = { ...(state.setup || {}), ...(await desktop.setupStatus()) }; } catch {} }
  try { const reg = await desktop.registry.list(); mstate.registry = reg.models; mstate.prefs = reg.prefs; } catch {}
  try { mstate.disk = await desktop.registry.disk(); } catch {}
  try { const snap = await desktop.systemSnapshot(); mstate.vramGB = snap.gpu ? snap.gpu.memoryTotal / 1024 : 0; } catch {}
  renderModelsTab();
}
function updatePullRow(name) {
  const slot = document.querySelector(`#modelGrid [data-row="${CSS.escape(name)}"] .pull-slot`);
  if (slot && slot.innerHTML) slot.innerHTML = pullProgressHTML(name);
  else if (!$('#setupModal').classList.contains('hidden')) renderModelsTab();
}
function cleanErrorText(e) { return String(e?.message || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''); }

// A download blocked by the Privacy Guard explains itself and offers the fix, instead of failing quietly.
async function explainPrivacyBlock(error, retry, host) {
  const text = cleanErrorText(error);
  if (!/Privacy Guard|Strict offline/i.test(text)) return false;
  const box = host || $('#modelBlocked');
  box.classList.remove('hidden');
  box.innerHTML = `<div class="pb-icon">${icon('shield')}</div><div><strong>Download blocked by the Privacy Guard</strong><small>Strict offline mode stops this app from connecting to the internet, including model downloads. Your chats are never sent anywhere either way; a download only fetches the model file.</small></div><div class="pb-actions"><button class="primary" data-pb-allow>Switch to Local network and download</button><button data-pb-open>Privacy settings</button></div>`;
  box.querySelector('[data-pb-allow]').onclick = async () => { await desktop.privacy.setMode('lan'); updatePrivacyPill?.(); box.classList.add('hidden'); toast('Privacy Guard: Local network. Downloading…'); retry(); };
  box.querySelector('[data-pb-open]').onclick = () => openSystem?.('privacy');
  return true;
}
async function pullModel(name) {
  name = String(name || '').trim();
  if (!name) return;
  if (!desktop) { copyText(`ollama pull ${name}`); toast(`Run “ollama pull ${name}” in PowerShell (copied)`); return; }
  if (!state.connected) { toast('Start Ollama first (step 1)'); switchTab('ollama'); return; }
  $('#modelBlocked')?.classList.add('hidden');
  state.pulls.set(name, { name, status: 'Starting…', completed: 0, total: 0 });
  renderModelsTab();
  try {
    await desktop.pullModel(name);
    state.pulls.delete(name);
    await loadModels();
    const pulled = modelInfo(name);
    const chatCapable = !(pulled?.capabilities || []).includes('embedding') || pulled.capabilities.includes('completion');
    if (pulled && chatCapable && (!state.model || state.models.length === 1)) selectModel(pulled.name);
    toast(chatCapable ? `${name} is ready to use` : `${name} downloaded. It is an embedding model, so it can't chat.`);
    refreshSetup();
  } catch (e) {
    state.pulls.delete(name);
    if (!(await explainPrivacyBlock(e, () => pullModel(name)))) toast(cleanErrorText(e));
  }
  refreshModelsScreen();
}

// wiring
$('#modelSearch')?.addEventListener('input', e => { mstate.search = e.target.value.trim(); renderModelsTab(); });
$('#modelSort')?.addEventListener('change', e => { mstate.sort = e.target.value; renderModelsTab(); });
$('#pullForm')?.addEventListener('submit', e => { e.preventDefault(); const name = $('#pullName').value.trim(); if (name) { $('#pullName').value = ''; pullModel(name); } });
