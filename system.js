// Privacy & System panel: Privacy Guard mode and audit log, the model registry and Auto controller
// settings, and the live resource monitor. Loaded after data.js.
const sysState = { tab: 'privacy', timer: null, registry: null };
const MODE_ICONS = { strict: 'lock', lan: 'shield', connectors: 'plug' };
const POLICY_LABEL = { allowed: 'Allowed', ask: 'Asks you', blocked: 'Blocked', 'disabled-by-policy': 'Off in this version' };

async function updatePrivacyPill() {
  if (!desktop) return;
  try {
    const r = await desktop.privacy.report();
    $('#privacyPillLabel').textContent = r.mode === 'strict' ? 'Strict offline' : r.mode === 'lan' ? 'Local network' : 'Connectors on';
    $('#privacyPill').dataset.mode = r.mode;
  } catch {}
}
function openSystem(tab = 'privacy') {
  openModal('#systemModal');
  switchSysTab(tab);
  clearInterval(sysState.timer);
  sysState.timer = setInterval(() => { if ($('#systemModal').classList.contains('hidden')) { clearInterval(sysState.timer); return; } if (sysState.tab === 'system') renderSystem(); }, 2000);
}
function switchSysTab(tab) {
  sysState.tab = tab;
  $$('[data-systab]').forEach(b => b.classList.toggle('active', b.dataset.systab === tab));
  $$('[data-syspanel]').forEach(p => p.classList.toggle('hidden', p.dataset.syspanel !== tab));
  if (tab === 'privacy') renderPrivacy();
  if (tab === 'models') { renderRegistry(); if (typeof renderSheriff === 'function') renderSheriff(); }
  if (tab === 'system') renderSystem();
  if (tab === 'report') renderPcReport();
}

// ---------- privacy ----------
const POSTURE_LABEL = { ok: 'Good', warn: 'Check', info: 'Note' };
async function renderPosture(fresh) {
  const box = $('#postureList');
  box.innerHTML = '<div class="empty-note">Checking this PC…</div>';
  try {
    const r = await desktop.privacy.posture(fresh);
    box.innerHTML = r.checks.map(c => `<div class="posture-row ${c.status}"><span class="posture-badge">${POSTURE_LABEL[c.status]}</span><span><strong>${esc(c.title)}</strong><small>${esc(c.detail)}${c.advice ? ` <em>${esc(c.advice)}</em>` : ''}</small></span></div>`).join('') + `<small class="help-note">Checked ${new Date(r.at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}. Nothing was changed.</small>`;
  } catch (e) { box.innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; }
}
document.addEventListener('click', (e) => { if (e.target.closest?.('#runPosture')) renderPosture(true); });
async function renderPrivacy() {
  const r = await desktop.privacy.report();
  $('#modeCards').innerHTML = Object.entries(r.modes).map(([key, m]) => `<button class="mode-card ${r.mode === key ? 'active' : ''}" data-mode="${key}"><span class="mode-icon">${icon(MODE_ICONS[key])}</span><strong>${esc(m.label)}</strong><small>${esc(m.detail)}</small>${r.mode === key ? `<span class="mode-on">${icon('check')} Active</span>` : ''}</button>`).join('');
  $('#modeCards').querySelectorAll('[data-mode]').forEach(b => b.onclick = async () => { await desktop.privacy.setMode(b.dataset.mode); toast(`Privacy Guard: ${r.modes[b.dataset.mode].label}`); renderPrivacy(); updatePrivacyPill(); loadModels(); });
  $('#policyList').innerHTML = r.policy.map(p => `<div class="policy-row"><span class="policy-state s-${p.state}">${POLICY_LABEL[p.state] || p.state}</span><span>${esc(p.label)}</span></div>`).join('');
  $('#privacyCounters').textContent = `${r.counters.allowed} allowed · ${r.counters.blocked} blocked this session`;
  $('#auditList').innerHTML = r.recent.length ? r.recent.slice(0, 80).map(e => `<div class="audit-row ${e.allowed ? 'ok' : 'blocked'}"><span class="audit-badge">${e.allowed ? 'Allowed' : 'Blocked'}</span><span class="audit-main"><strong>${esc(e.destination || '')}</strong><small>${esc(e.purpose)} · ${esc(e.reason || '')}</small></span><time>${new Date(e.time).toLocaleTimeString()}</time></div>`).join('') : '<div class="empty-note">No network activity yet.</div>';
  $('#systemFooter').textContent = `Privacy mode: ${r.modes[r.mode].label}`;
}

// ---------- models ----------
async function renderRegistry() {
  $('#registryList').innerHTML = '<div class="empty-note">Reading installed models…</div>';
  let reg;
  try { reg = await desktop.registry.list(); } catch (e) { $('#registryList').innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; return; }
  sysState.registry = reg;
  const p = reg.prefs;
  $('#prefIdle').value = String(p.idleMinutes); $('#prefSpecialist').value = String(p.specialistIdleSeconds); $('#prefAutoUnload').value = String(p.autoUnload); $('#prefGpuSplit').value = p.gpuSplit || 'fit';
  const chatModels = reg.models.filter(m => !m.cloud && !(m.capabilities.includes('embedding') && !m.capabilities.includes('completion')));
  const options = (sel, filter = () => true, first = 'Automatic (smallest)') => `<option value="">${first}</option>` + chatModels.filter(filter).map(m => `<option value="${esc(m.name)}" ${sel === m.name ? 'selected' : ''}>${esc(baseName(m.name))}</option>`).join('');
  const visionModels = chatModels.filter(m => m.capabilities.includes('vision'));
  $('#registryList').innerHTML = `<div class="role-row"><label class="field"><span>Lightweight default model</span><select id="prefDefault">${options(p.defaultModel)}</select></label><label class="field"><span>Fallback model</span><select id="prefFallback">${options(p.fallbackModel)}</select></label></div>`
    + `<p class="help-note">Auto uses these for that kind of question, as long as they fit in memory. A model is only loaded when a question needs it and unloaded again when idle.</p><div class="role-row three"><label class="field"><span>For images</span><select id="prefVision" ${visionModels.length ? '' : 'disabled'}>${visionModels.length ? options(p.preferVision, m => m.capabilities.includes('vision'), 'Auto decides') : '<option>No vision model installed</option>'}</select></label><label class="field"><span>For reasoning</span><select id="prefReasoning">${options(p.preferReasoning, () => true, 'Auto decides')}</select></label><label class="field"><span>For code</span><select id="prefCode">${options(p.preferCode, () => true, 'Auto decides')}</select></label></div>`
    + (reg.models.length ? reg.models.map(m => `<div class="reg-row ${m.disabled || m.cloud ? 'off' : ''}"><div class="reg-main"><strong>${esc(baseName(m.name))}${m.role ? `<span class="tag tag-fit">${m.role}</span>` : ''}${m.cloud ? '<span class="tag tag-heavy">cloud · blocked</span>' : ''}${tagChips(m.capabilities)}</strong><small>${esc([m.parameterSize, m.family, m.quantization, `~${m.estimatedRamGB} GB memory`, m.contextLength ? `${(m.contextLength / 1024).toFixed(0)}K context` : ''].filter(Boolean).join(' · '))}</small><small class="uses">Good for: ${esc(m.useCases.join(', '))}</small></div><div class="reg-state">${m.loaded ? `<span class="live-dot"></span>${m.busy ? 'Answering' : 'Loaded'}${m.vramBytes ? ` · ${(m.vramBytes / 1024 ** 3).toFixed(1)} GB GPU` : ''}` : '<span class="idle">Not loaded</span>'}</div><div class="reg-actions">${m.loaded && !m.busy ? `<button data-unload="${esc(m.name)}">Unload</button>` : ''}${m.cloud ? '' : `<button data-toggle-model="${esc(m.name)}">${m.disabled ? 'Enable for Auto' : 'Exclude from Auto'}</button>`}</div></div>`).join('') : '<div class="empty-note">No models installed. Download one in Models (sidebar).</div>');
  $('#prefDefault').onchange = () => savePrefs({ defaultModel: $('#prefDefault').value });
  $('#prefFallback').onchange = () => savePrefs({ fallbackModel: $('#prefFallback').value });
  for (const [id, key] of [['#prefVision', 'preferVision'], ['#prefReasoning', 'preferReasoning'], ['#prefCode', 'preferCode']]) $(id).onchange = () => savePrefs({ [key]: $(id).value }).then(renderRegistry);
  $('#registryList').querySelectorAll('[data-unload]').forEach(b => b.onclick = async () => { try { await desktop.registry.unload(b.dataset.unload); toast(`Unloaded ${baseName(b.dataset.unload)}. It is still installed.`); renderRegistry(); } catch (e) { toast(cleanError(e)); } });
  $('#registryList').querySelectorAll('[data-toggle-model]').forEach(b => b.onclick = () => {
    const name = b.dataset.toggleModel, disabled = new Set(p.disabled);
    disabled.has(name) ? disabled.delete(name) : disabled.add(name);
    savePrefs({ disabled: [...disabled] }).then(renderRegistry);
  });
}
async function savePrefs(change) {
  try { await desktop.registry.setPrefs(change); toast('Saved'); } catch (e) { toast(cleanError(e)); }
}
async function testAuto() {
  const box = $('#autoTestResult');
  box.classList.remove('hidden');
  const r = await desktop.registry.analyse({ text: $('#autoTestInput').value, images: $('#autoTestImage').checked ? 1 : 0, needsTools: $('#autoTestTools').checked });
  const a = r.analysis;
  box.innerHTML = r.error ? `<div class="error-box">${esc(r.error)}</div>`
    : `<div class="auto-pick">${icon('sparkle')}<strong>${esc(baseName(r.choice.model))}</strong><span>${esc(r.choice.reasons.join(' · '))}</span></div><small class="help-note">Needs: ${a.needs.length ? a.needs.join(', ') : 'general chat'} · complexity ${a.complexity}/3${r.choice.alternatives.length ? ` · next choices: ${r.choice.alternatives.map(baseName).join(', ')}` : ''}</small>`;
}

// ---------- system monitor ----------
function meter(label, value, max, unit, sub = '') {
  const pct = max ? Math.min(100, Math.round(100 * value / max)) : 0;
  return `<div class="meter"><div class="meter-top"><span>${label}</span><strong>${value === null || value === undefined ? '—' : `${value}${unit}`}${max ? `<small> / ${max}${unit}</small>` : ''}</strong></div><div class="meter-bar"><span style="width:${pct}%" class="${pct > 85 ? 'hot' : ''}"></span></div>${sub ? `<small>${sub}</small>` : ''}</div>`;
}
async function renderSystem() {
  let s;
  try { s = await desktop.systemSnapshot(); } catch (e) { $('#meters').innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; return; }
  const gpu = s.gpu;
  $('#meters').innerHTML = meter('Memory (RAM)', s.ram.usedGB, s.ram.totalGB, ' GB')
    + meter('CPU', s.cpu.percent, 100, '%', `${s.cpu.cores} threads`)
    + (gpu ? meter('GPU', gpu.utilization, 100, '%', esc(gpu.name)) + meter('GPU memory (VRAM)', +(gpu.memoryUsed / 1024).toFixed(1), +(gpu.memoryTotal / 1024).toFixed(1), ' GB') : '<div class="meter"><div class="meter-top"><span>GPU</span><strong>—</strong></div><small>No NVIDIA GPU detected; models run on the CPU, or GPU use is shown per model below.</small></div>')
    + `<div class="stat-tiles"><div><strong>${s.activeModels}</strong><small>models loaded</small></div><div><strong>${s.switchesLastHour}</strong><small>switches / hour</small></div><div><strong>${s.avgLoadMs !== null ? (s.avgLoadMs / 1000).toFixed(1) + 's' : '—'}</strong><small>avg load time</small></div><div><strong>${s.avgResponseMs !== null ? (s.avgResponseMs / 1000).toFixed(1) + 's' : '—'}</strong><small>avg response</small></div></div>`;
  $('#loadedList').innerHTML = s.loaded.length ? s.loaded.map(m => `<div class="reg-row"><div class="reg-main"><strong>${esc(baseName(m.name))}</strong><small>${m.sizeGB} GB · ${m.onGpuPercent}% on GPU${m.split?.why ? ` · ${esc(m.split.why)}` : ''}${m.expiresAt ? ` · auto-unloads ${new Date(m.expiresAt).toLocaleTimeString()}` : ''}</small></div><div class="reg-state"><span class="live-dot"></span>${m.busy ? 'Answering' : 'Idle'}</div><div class="reg-actions">${m.busy ? '' : `<button data-unload-now="${esc(m.name)}">Unload</button>`}</div></div>`).join('') : '<div class="empty-note">No models in memory. They load when needed and unload when idle.</div>';
  $('#loadedList').querySelectorAll('[data-unload-now]').forEach(b => b.onclick = async () => { try { await desktop.registry.unload(b.dataset.unloadNow); renderSystem(); } catch (e) { toast(cleanError(e)); } });
  renderStorage();
  renderHardware();
  $('#recentRequests').innerHTML = s.recent.length ? `<div class="result-scroll"><table class="result-table"><thead><tr><th>Time</th><th>Model</th><th>Load</th><th>Total</th><th>Tokens/s</th></tr></thead><tbody>${s.recent.map(r => `<tr><td>${new Date(r.at).toLocaleTimeString()}</td><td>${esc(baseName(r.model))}</td><td class="num">${r.loadMs !== undefined ? (r.loadMs / 1000).toFixed(2) + 's' : '—'}</td><td class="num">${r.totalMs !== undefined ? (r.totalMs / 1000).toFixed(1) + 's' : '—'}</td><td class="num">${r.tokensPerSecond ?? '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty-note">No requests yet in this session.</div>';
}

// Drives: size, free space, SSD or HDD, and health as Windows reports it (read every two minutes at most).
async function renderStorage(fresh = false) {
  const box = $('#driveList');
  if (!box) return;
  let r;
  try { r = await desktop.registry.storage(fresh); } catch (e) { box.innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; return; }
  if (!r.drives?.length) { box.innerHTML = `<div class="empty-note">${esc(r.error || 'No drives were reported.')}</div>`; return; }
  const total = r.drives.reduce((n, d) => n + d.totalGB, 0), free = r.drives.reduce((n, d) => n + d.freeGB, 0);
  const size = (gb) => gb >= 1000 ? `${(gb / 1024).toFixed(2)} TB` : `${Math.round(gb)} GB`;
  box.innerHTML = `<div class="drive-total"><strong>${size(free)}</strong> free of ${size(total)} on ${r.drives.length} drive${r.drives.length === 1 ? '' : 's'}</div>`
    + r.drives.map(d => { const ok = d.health === 'Healthy'; return `<div class="drive-row"><div class="drive-head"><strong>${esc(d.letter)}:</strong><span>${esc(d.label || d.disk || 'Drive')}</span><small>${esc([d.media, d.bus].filter(Boolean).join(' · '))}${d.disk && d.label ? ` · ${esc(d.disk)}` : ''}</small><span class="drive-health ${ok ? 'ok' : 'bad'}">${icon(ok ? 'check' : 'shield')}${esc(d.health)}</span></div><div class="meter-bar"><span style="width:${d.usedPercent}%" class="${d.usedPercent > 90 ? 'hot' : ''}"></span></div><small>${size(d.freeGB)} free of ${size(d.totalGB)} · ${d.usedPercent}% used${d.fileSystem ? ` · ${esc(d.fileSystem)}` : ''}</small></div>`; }).join('')
    + '<small class="help-note">Health is what Windows reports for each volume and disk. Temperature and wear are not shown: Windows only gives those to programs run as administrator.</small>';
}
document.addEventListener('click', (e) => { if (e.target.closest?.('#refreshStorage')) renderStorage(true); });

// Hardware: everything this PC reports, and where models run. No off switch; it reads only while this tab is open.
function hwRow(label, value) { return value === null || value === undefined || value === '' ? '' : `<div class="hw-row"><span>${esc(label)}</span><strong>${esc(String(value))}</strong></div>`; }
function hwCard(title, body, sub = '') { return body ? `<section class="hw-card"><h4>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</h4>${body}</section>` : ''; }
let lastHardwareText = '';
async function renderHardware() {
  const grid = $('#hwGrid');
  if (!grid) return;
  let r;
  try { r = await desktop.registry.hardware(); } catch (e) { grid.innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; return; }
  lastHardwareText = r.text;
  const { info, live } = r;
  const on = r.mode === 'ram';
  const where = on ? 'Models run in RAM. Slower, but the graphics card stays free.' : r.hasRealGraphics ? 'Automatic: each model runs where the most is available, on the graphics card first and the rest in RAM.' : 'No usable graphics card found, so models run in RAM.';
  $('#hwWhere').innerHTML = `<label class="feature-switch"><input type="checkbox" id="ramModeSwitch" ${on ? 'checked' : ''}><span><strong>RAM only</strong><small>${esc(where)}</small></span></label>`;
  $('#ramModeSwitch').onchange = async (e) => { await savePrefs({ gpuSplit: e.target.checked ? 'ram' : 'fit' }); toast(e.target.checked ? 'RAM only: on. The next answer reloads the model and is slower.' : 'Automatic: the next answer reloads the model where the most is available.'); renderHardware(); };
  const warn = $('#hwWarnings');
  warn.classList.toggle('hidden', !r.warnings.length);
  warn.innerHTML = r.warnings.map(w => `<div class="hw-warning">${icon('shield')}<span>${esc(w)}</span></div>`).join('');
  const cores = live.cpu.cores.map((p, i) => `<div class="hw-core" title="Thread ${i + 1}: ${p === null ? '…' : p + '%'}"><span class="${p > 85 ? 'hot' : ''}" style="height:${p || 0}%"></span></div>`).join('');
  const mods = info.ram.modules, first = mods[0];
  // NVIDIA cards are read with NVIDIA's tool (every row); Intel, AMD and the rest from Windows (use and memory only).
  // A value a card does not report is left out, never shown as "null".
  const has = (v) => v !== null && v !== undefined;
  const backend = r.backend?.backend ? `${r.backend.backend}${r.backend.backend === 'CPU' ? ' (the processor only)' : ''}` : null;
  const gpuCards = live.gpus.map(g => hwCard(g.name, [
    hwRow('Maker', g.vendor || null), hwRow('Busy', has(g.busyPercent) ? `${g.busyPercent}%` : null),
    hwRow('Memory', has(g.memoryTotalMB) ? (has(g.memoryUsedMB) ? `${g.memoryUsedMB} of ${g.memoryTotalMB} MB (${g.memoryFreeMB} MB free)` : `${g.memoryTotalMB} MB`) : null), hwRow('Memory busy', has(g.memoryBusyPercent) ? `${g.memoryBusyPercent}%` : null),
    hwRow('Temperature', has(g.temperatureC) ? `${g.temperatureC} °C` : null), hwRow('Fan', has(g.fanPercent) ? `${g.fanPercent}%` : null), hwRow('Power', has(g.powerW) ? `${g.powerW} of ${g.powerLimitW} W` : null),
    hwRow('Clock', has(g.clockMHz) ? `${g.clockMHz} of ${g.maxClockMHz} MHz` : null), hwRow('Memory clock', has(g.memoryClockMHz) ? `${g.memoryClockMHz} of ${g.maxMemoryClockMHz} MHz` : null),
    hwRow('Video engines', has(g.encoderPercent) ? `encode ${g.encoderPercent}%, decode ${g.decoderPercent}%` : null), hwRow('Connection', has(g.pcieGen) ? `PCIe ${g.pcieGen} x${g.pcieWidth}` : null), hwRow('Power state', g.powerState || null), hwRow('Driver', g.driver || null),
    hwRow('Read from', g.source === 'windows' ? 'Windows (use and memory)' : g.source === 'nvidia-smi' ? "NVIDIA's tool (nvidia-smi)" : null), hwRow('Ollama runs on', backend)
  ].join(''), 'Graphics card')).join('');
  const otherVideo = info.video.filter(v => !live.gpus.some(g => v.name.includes(g.name) || g.name.includes(v.name))).map(v => hwCard(v.name || 'Display adapter', [hwRow('Live readings', 'Not available for this adapter'), hwRow('Driver', v.driver)].join(''), v.real ? 'Graphics card' : 'Display adapter')).join('');
  const screens = info.video.filter(v => v.width).map(v => `${v.width}×${v.height} at ${v.refresh} Hz`).join(', ');
  grid.innerHTML = [
    hwCard(info.cpu?.name || 'Processor', `${cores ? `<div class="hw-cores">${cores}</div>` : ''}` + [
      hwRow('Busy', live.cpu.percent === null ? 'Measuring…' : `${live.cpu.percent}%`), hwRow('Performance', live.cpu.performancePercent === null ? null : `${live.cpu.performancePercent}% of base speed`), hwRow('Cores', info.cpu ? `${info.cpu.cores} cores, ${info.cpu.threads} threads` : null), hwRow('Base speed', info.cpu?.baseMHz ? `${info.cpu.baseMHz} MHz` : null),
      hwRow('Cache', info.cpu?.l3KB ? `L2 ${Math.round(info.cpu.l2KB / 1024)} MB, L3 ${Math.round(info.cpu.l3KB / 1024)} MB` : null), hwRow('Socket', info.cpu?.socket), hwRow('Temperature', info.cpuTemperatureC.length ? `${Math.max(...info.cpuTemperatureC)} °C` : null)
    ].join(''), 'Processor'),
    hwCard('Memory (RAM)', [
      hwRow('In use', `${live.ram.usedGB} of ${live.ram.totalGB} GB (${live.ram.usedPercent}%)`), hwRow('Free', `${live.ram.freeGB} GB`), hwRow('Windows file cache', live.ram.cacheGB === null ? null : `${live.ram.cacheGB} GB`), hwRow('Committed', live.ram.committedGB === null ? null : `${live.ram.committedGB} of ${live.ram.commitLimitGB} GB`), hwRow('Swapping', live.ram.pagesPerSec === null ? null : `${Math.round(live.ram.pagesPerSec)} pages/s`),
      hwRow('Modules', mods.length ? `${mods.length} × ${first.gb} GB${first.type ? ` ${first.type}` : ''}` : null), hwRow('Speed', first?.speedMTs ? `${first.speedMTs} MT/s` : null), hwRow('Slots', info.ram.slots ? `${mods.length} of ${info.ram.slots} used` : null), hwRow('Most this board takes', info.ram.maxGB ? `${info.ram.maxGB} GB` : null), hwRow('Part number', first?.part)
    ].join(''), 'Memory'),
    gpuCards, otherVideo,
    hwCard('Activity', [hwRow('Disk read', live.disk ? `${live.disk.readMBs} MB/s` : null), hwRow('Disk write', live.disk ? `${live.disk.writeMBs} MB/s` : null), hwRow('Disk busy', live.disk ? `${live.disk.busyPercent}%` : null), hwRow('Network in', live.network ? `${live.network.inMbps} Mbit/s` : null), hwRow('Network out', live.network ? `${live.network.outMbps} Mbit/s` : null)].join(''), 'Right now'),
    hwCard('This app', [hwRow('Memory', `${r.appMemoryMB} MB`), hwRow('Processor', `${r.appCpuPercent}%`)].join(''), 'Models are shown below'),
    hwCard('This PC', [hwRow('Windows', info.os), hwRow('Motherboard', info.board), hwRow('On for', `${live.system.uptimeHours} hours`), hwRow('Running', live.system.processes === null ? null : `${live.system.processes} processes, ${live.system.threads} threads`), hwRow('Screens', screens), hwRow('Battery', info.battery ? `${info.battery.percent}%${info.battery.charging ? ', charging' : ''}` : null)].join(''), 'System'),
    hwCard('Not available on this PC', r.unavailable.map(u => `<div class="hw-row muted"><span>${esc(u.what)}</span><small>${esc(u.why)}</small></div>`).join(''))
  ].join('');
}
document.addEventListener('click', async (e) => { if (e.target.closest?.('#copyHardware') && lastHardwareText) { await desktop.copyText?.(lastHardwareText).catch?.(() => {}); toast('Hardware report copied'); } });

// ---------- compact tiles in the right-hand panel ----------
let miniTimer = null;
function miniTile(label, value, pct, sub) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  return `<button class="mini-tile" data-open-system title="${esc(sub || label)}"><span class="mt-top"><span>${label}</span><strong>${value}</strong></span><span class="mt-bar"><span class="${p > 85 ? 'hot' : ''}" style="width:${p}%"></span></span></button>`;
}
async function renderMiniSystem() {
  if (!desktop || !document.body.classList.contains('context-open') || document.hidden) return;
  let s;
  try { s = await desktop.systemSnapshot(); } catch { return; }
  const gpu = s.gpu;
  const tiles = [
    miniTile('RAM', `${s.ram.usedGB}<small>/${s.ram.totalGB} GB</small>`, 100 * s.ram.usedGB / s.ram.totalGB, 'Memory in use'),
    miniTile('CPU', s.cpu.percent === null ? '—' : `${s.cpu.percent}%`, s.cpu.percent, `${s.cpu.cores} threads`),
    gpu ? miniTile('GPU', `${gpu.utilization}%`, gpu.utilization, gpu.name) : miniTile('GPU', '—', 0, 'No graphics card readings'),
    gpu ? miniTile('VRAM', `${(gpu.memoryUsed / 1024).toFixed(1)}<small>/${(gpu.memoryTotal / 1024).toFixed(0)} GB</small>`, 100 * gpu.memoryUsed / gpu.memoryTotal, 'Graphics memory') : miniTile('Models', String(s.activeModels), 0, 'Models in memory')
  ];
  const loaded = s.loaded.map(m => `<span class="mt-model">${m.busy ? '<span class="live-dot"></span>' : ''}${esc(baseName(m.name))} · ${m.sizeGB} GB${m.onGpuPercent ? ` · ${m.onGpuPercent}% GPU` : ''}</span>`).join('');
  $('#miniTiles').innerHTML = tiles.join('') + `<div class="mt-models">${loaded || '<span class="mt-model idle">No model in memory</span>'}</div>`;
  $('#miniTiles').querySelectorAll('[data-open-system]').forEach(b => b.onclick = () => openSystem('system'));
}
function startMiniSystem() {
  clearInterval(miniTimer);
  renderMiniSystem();
  // Reading the meters starts a small program (nvidia-smi) each time: only while the chat panel is open and the
  // window is in front; every 15 s with "Leave the most for AI models", otherwise every 5 s.
  let last = Date.now();
  miniTimer = setInterval(() => {
    const panelOpen = document.body.classList.contains('context-open'), inFront = !document.hidden && !document.body.classList.contains('app-inactive');
    const every = document.body.classList.contains('lean') ? 15000 : 5000;
    if (panelOpen && inFront && Date.now() - last >= every - 100) { last = Date.now(); renderMiniSystem(); }
  }, 5000);
}

// ---------- wiring ----------
if (desktop) {
  $('#privacyPill').onclick = () => openSystem('privacy');
  $('#openSystem').onclick = () => openSystem('privacy');
  $$('[data-systab]').forEach(b => b.onclick = () => switchSysTab(b.dataset.systab));
  $('#autoTestBtn').onclick = testAuto;
  $('#autoTestInput').addEventListener('keydown', e => { if (e.key === 'Enter') testAuto(); });
  $('#prefIdle').onchange = () => savePrefs({ idleMinutes: Number($('#prefIdle').value) });
  $('#prefSpecialist').onchange = () => savePrefs({ specialistIdleSeconds: Number($('#prefSpecialist').value) });
  $('#prefGpuSplit').onchange = () => savePrefs({ gpuSplit: $('#prefGpuSplit').value });
  $('#prefAutoUnload').onchange = () => savePrefs({ autoUnload: $('#prefAutoUnload').value === 'true' });
  $('#exportPrivacy').onclick = async () => {
    const r = await desktop.privacy.report();
    const text = JSON.stringify({ generated: new Date().toISOString(), mode: r.mode, policy: r.policy, counters: r.counters, recent: r.recent }, null, 2);
    const file = await desktop.exportFile(`privacy-report-${new Date().toISOString().slice(0, 10)}`, text, 'json').catch(e => { toast(cleanError(e)); return null; });
    if (file) toast(`Saved ${file}`);
  };
  desktop.onNotice(message => toast(message));
  $('#ctxSystemOpen').onclick = () => openSystem('system');
  startMiniSystem();
  new MutationObserver(renderMiniSystem).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  updatePrivacyPill();
} else { $('#privacyPill').classList.add('hidden'); $('#openSystem').classList.add('hidden'); $('#ctxSystem').classList.add('hidden'); }

// ---------- 4.0 (PLAN-4 phase 5): PC report ----------
const pcGb = (mb) => mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
function pcrSec(id, title, body, open = true, note = '') { return `<section class="mt-sec" data-pcr="${id}"><details ${open ? 'open' : ''}><summary><b>${esc(title)}</b>${note ? ` <small>${esc(note)}</small>` : ''}</summary>${body}</details></section>`; }
function pcrList(items) { return items.length ? `<ul class="mt-list">${items.join('')}</ul>` : '<p class="mt-empty">Nothing here.</p>'; }
const pcrLi = (main, sub = '', act = '') => `<li><div class="mt-main"><b>${main}</b> <span></span>${sub ? `<small>${sub}</small>` : ''}</div>${act ? `<div class="mt-act">${act}</div>` : ''}</li>`;
async function renderPcReport(take = false) {
  const host = $('#pcrBody'); if (!host) return;
  let v;
  try {
    if (take) host.innerHTML = '<p class="empty-note">Asking Windows (a few seconds)…</p>';
    v = take ? await desktop.pc.snapshot() : await desktop.pc.report();
    if (!v.snap && !take) { $('#pcrEvery').value = v.settings.every; host.innerHTML = '<p class="empty-note">Reading this PC for the first report…</p>'; v = await desktop.pc.snapshot(); }
  } catch (e) { host.innerHTML = `<p class="empty-note">${esc(e.message || String(e))}</p>`; return; }
  $('#pcrEvery').value = v.settings.every;
  const s = v.snap, d = v.diff;
  const when = new Date(s.at).toLocaleString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const changes = d ? [
    ...d.appsAdded.map(a => pcrLi('Installed', esc(`${a.name} ${a.version || ''}`))),
    ...d.appsRemoved.map(a => pcrLi('Removed', esc(a.name))),
    ...d.appsUpdated.map(a => pcrLi('Updated', esc(`${a.name} ${a.from} → ${a.version}`))),
    ...d.startupAdded.map(x => pcrLi('New at startup', esc(x.name))),
    ...d.startupRemoved.map(x => pcrLi('No longer at startup', esc(x.name))),
    ...d.newProblems.map(e => pcrLi('New error', esc(`${e.app || e.source}: ${e.text}`.slice(0, 160)))),
    ...d.space.map(x => pcrLi(esc(x.drive), `free space ${x.change > 0 ? 'up' : 'down'} ${Math.abs(x.change)} GB, now ${x.freeGb} GB`))
  ] : [];
  const crashes = s.events.filter(e => e.kind === 'crash');
  const hw = s.hardware || {};   // reports from before 4.0.0 have none
  host.innerHTML = `<p class="mt-head">Checked <b>${esc(when)}</b> · ${v.kept} report${v.kept === 1 ? '' : 's'} kept · ${s.apps.length} apps · ${s.system.os ? esc(s.system.os) : ''}</p>`
    + (v.warnings.length ? `<div class="pcr-warn">${v.warnings.map(w => `<p class="${w.tone}">${esc(w.text)}</p>`).join('')}</div>` : '<p class="pcr-ok">Nothing needs your attention.</p>')
    + pcrSec('changes', d ? `Changes since ${new Date(d.since).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })}` : 'Changes', d ? pcrList(changes) : '<p class="mt-empty">This is the first report. The next ones say what changed.</p>')
    + pcrSec('crashes', `Crashes (7 days)`, pcrList(crashes.map(e => pcrLi(esc(e.app || e.source), `${e.count}× · last ${esc(new Date(e.last).toLocaleDateString('en-ZA'))} · ${esc(e.text.slice(0, 140))}`))), !!crashes.length)
    + pcrSec('errors', `Windows errors (7 days)`, pcrList(v.errors.map(e => pcrLi(esc(e.source), `${e.count}× · ${esc(e.text.slice(0, 160))}`))), false, `${v.errors.length} source${v.errors.length === 1 ? '' : 's'}`)
    + pcrSec('startup', `Starts with Windows (${s.startup.length})`, pcrList(s.startup.map(x => pcrLi(esc(x.name), esc(x.where)))) + '<p class="mt-empty"><button type="button" class="link-btn" data-pcset="startup">Change in Windows Settings…</button></p>', false)
    + pcrSec('hardware', 'Hardware', pcrList([
      ...(hw.cpu?.name ? [pcrLi('Processor', esc(`${hw.cpu.name} · ${hw.cpu.cores} cores, ${hw.cpu.threads} threads · ${hw.cpu.load}% busy when checked`))] : []),
      pcrLi('Memory', esc(`${s.system.ramGb ?? '?'} GB · ${s.system.freeRamGb ?? '?'} GB free when checked`)),
      ...(hw.gpus || []).map(g => pcrLi('Graphics', esc([g.name, g.driver && `driver ${g.driver}`, g.driverDate].filter(Boolean).join(' · ')))),
      pcrLi('Temperatures', hw.temps?.length ? esc(hw.temps.map(t => `${t.zone} ${t.c} °C`).join(', ')) : 'Windows does not share them on this PC without extra tools'),
      ...(hw.diskWear || []).map(w => pcrLi(esc(w.name), esc(`wear ${w.wear ?? '?'}%${w.c > 0 ? ` · ${w.c} °C` : ''}${w.readErrors ? ` · ${w.readErrors} read errors` : ''}`)))
    ]), false)
    + pcrSec('disks', 'Disks and drives', pcrList([...s.disks.map(k => pcrLi(esc(k.name), `${esc(k.media)} · ${k.gb} GB · health: ${esc(k.health || 'unknown')}`)), ...s.volumes.map(x => pcrLi(esc(`${x.drive} ${x.label || ''}`), `${x.freeGb} GB free of ${x.gb} GB`))]))
    + pcrSec('memory', 'Using most memory now', pcrList(s.memory.map(m => pcrLi(esc(m.name), `${pcGb(m.mb)}${m.count > 1 ? ` · ${m.count} processes` : ''}`))), false)
    + pcrSec('updates', 'Updates', '<p class="mt-empty" id="pcrUpd">Asks winget which apps have a newer version (this uses the internet). <button type="button" class="link-btn" id="pcrUpdBtn">Check for updates</button> · <button type="button" class="link-btn" data-pcset="update">Windows Update…</button></p>', false)
    + pcrSec('apps', `Installed apps (${s.apps.length})`, pcrList(s.apps.map(a => pcrLi(esc(a.name), esc([a.version, a.publisher, a.mb ? pcGb(a.mb) : ''].filter(Boolean).join(' · '))))) + '<p class="mt-empty"><button type="button" class="link-btn" data-pcset="apps">Uninstall in Windows Settings…</button></p>', false);
  host.querySelectorAll('[data-pcset]').forEach(b => b.onclick = () => desktop.pc.openSettings(b.dataset.pcset));
  $('#pcrUpdBtn').onclick = async () => { const box = $('#pcrUpd'); box.textContent = 'Asking winget…'; try { const u = await desktop.pc.updates(); box.innerHTML = u.length ? `<ul class="mt-list">${u.map(x => pcrLi(esc(x.name), esc(`${x.version} → ${x.available}`))).join('')}</ul>` : 'Everything winget knows about is up to date.'; } catch (e) { box.textContent = e.message || String(e); } };
}
if (desktop?.pc) {
  $('#pcrNow').onclick = () => renderPcReport(true);
  $('#pcrEvery').onchange = () => desktop.pc.settings({ every: $('#pcrEvery').value });
}
