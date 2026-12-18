// Model Registry, Auto Model Controller and Resource Monitor.
// Registry: what is installed (/api/tags + /api/show) and what is loaded (/api/ps).
// Controller: picks the right installed model per request, loads it on demand and unloads idle models.
// It never downloads or deletes models.
const os = require('node:os');
const { execFile } = require('node:child_process');

// preferVision / preferReasoning / preferCode: the model you want Auto to use for that kind of question ('' = Auto decides).
const DEFAULT_PREFS = { gpuSplit: 'fit', defaultModel: '', fallbackModel: '', preferVision: '', preferReasoning: '', preferCode: '', disabled: [], idleMinutes: 10, specialistIdleSeconds: 90, autoUnload: true, keepDefaultLoaded: true };
let deps = {};
let prefs = { ...DEFAULT_PREFS };
const registry = new Map();     // name -> entry
let loaded = new Map();         // name -> { sizeVram, size, expiresAt }
const inflight = new Map();     // name -> active request count
const lastUsed = new Map();     // name -> timestamp
const metrics = [];             // recent requests
let switches = [];              // timestamps of model switches
let lastActive = '';
let idleTimer = null;
let lastRefresh = 0;

function init(options) {
  deps = options;
  prefs = { ...DEFAULT_PREFS, ...(options.prefs || {}) };
  idleTimer = setInterval(() => sweepIdle().catch(() => {}), 20000);
  idleTimer.unref?.();
}
function getPrefs() { return { ...prefs }; }
async function setPrefs(input) {
  const next = { ...prefs };
  for (const key of ['defaultModel', 'fallbackModel', 'preferVision', 'preferReasoning', 'preferCode']) if (typeof input[key] === 'string') next[key] = input[key];
  if (Array.isArray(input.disabled)) next.disabled = input.disabled.filter(n => typeof n === 'string');
  if (Number.isFinite(Number(input.idleMinutes))) next.idleMinutes = Math.min(240, Math.max(1, Number(input.idleMinutes)));
  if (Number.isFinite(Number(input.specialistIdleSeconds))) next.specialistIdleSeconds = Math.min(3600, Math.max(15, Number(input.specialistIdleSeconds)));
  if (['fit', 'auto', 'ram'].includes(input.gpuSplit)) next.gpuSplit = input.gpuSplit;
  for (const key of ['autoUnload', 'keepDefaultLoaded']) if (typeof input[key] === 'boolean') next[key] = input[key];
  prefs = next;
  await deps.savePrefs(prefs);
  return getPrefs();
}

// ---------- registry ----------
function paramsB(details = {}) {
  const raw = String(details.parameter_size || '');
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return null;
  return /m$/i.test(raw) ? n / 1000 : n;
}
async function refresh(force = false) {
  if (!force && Date.now() - lastRefresh < 4000 && registry.size) return list();
  const response = await deps.ollamaFetch('/api/tags');
  if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
  const models = (await response.json()).models || [];
  const seen = new Set();
  for (const m of models) {
    seen.add(m.name);
    const old = registry.get(m.name);
    let capabilities = Array.isArray(m.capabilities) ? m.capabilities : old?.capabilities;
    let contextLength = old?.contextLength ?? null;
    if (!capabilities || contextLength === null) {
      try {
        const show = await (await deps.ollamaFetch('/api/show', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.name }) })).json();
        capabilities = capabilities || show.capabilities || [];
        const info = show.model_info || {};
        contextLength = Number(Object.entries(info).find(([k]) => k.endsWith('.context_length'))?.[1]) || null;
      } catch { capabilities = capabilities || []; }
    }
    registry.set(m.name, {
      name: m.name, version: m.digest?.slice(0, 12) || '', family: m.details?.family || '', parameterSize: m.details?.parameter_size || '',
      paramsB: paramsB(m.details), quantization: m.details?.quantization_level || '', size: m.size || 0, contextLength,
      capabilities, cloud: deps.privacy.isCloudModel(m), modified: m.modified_at || '', installed: true,
      estimatedRamGB: Math.round(((m.size || 0) * 1.2 / 1024 ** 3) * 10) / 10
    });
  }
  for (const name of [...registry.keys()]) if (!seen.has(name)) registry.delete(name);
  await refreshLoaded();
  lastRefresh = Date.now();
  return list();
}
async function refreshLoaded() {
  try {
    const ps = await (await deps.ollamaFetch('/api/ps')).json();
    loaded = new Map((ps.models || []).map(m => [m.name, { size: m.size || 0, sizeVram: m.size_vram || 0, expiresAt: m.expires_at || '' }]));
  } catch { loaded = new Map(); }
  return loaded;
}
function role(name) {
  const roles = [name === prefs.defaultModel && 'default', name === prefs.fallbackModel && 'fallback', name === prefs.preferVision && 'images', name === prefs.preferReasoning && 'reasoning', name === prefs.preferCode && 'code'].filter(Boolean);
  return roles.join(' · ');
}
function useCases(e) {
  const out = [];
  if (e.capabilities.includes('vision')) out.push('images & screenshots');
  if (e.capabilities.includes('tools')) out.push('data, APIs & folders');
  if (e.capabilities.includes('thinking')) out.push('reasoning');
  if (/coder|code/i.test(e.name)) out.push('coding');
  if (e.capabilities.includes('embedding') && !e.capabilities.includes('completion')) out.push('embeddings only');
  if (!out.length || (e.paramsB && e.paramsB <= 4)) out.push('quick everyday chat');
  return out;
}
function list() {
  return [...registry.values()].map(e => ({
    ...e, loaded: loaded.has(e.name), vramBytes: loaded.get(e.name)?.sizeVram || 0, expiresAt: loaded.get(e.name)?.expiresAt || '',
    busy: (inflight.get(e.name) || 0) > 0, role: role(e.name), disabled: prefs.disabled.includes(e.name), useCases: useCases(e), backgroundOnly: backgroundOnly(e)
  })).sort((a, b) => (a.paramsB || 0) - (b.paramsB || 0));
}
const MIN_AUTO_B = 3;   // Auto's smallest model for chats (3.0)
const RANK_MIN_B = 7;  // 3.2: the smallest model that gets every switched-on function (smaller ones get what the message points to)
// 3.10.1: a model under 3B that you did not choose yourself: Auto leaves it out of chats, so it only does background
// work (summaries, tidying). The Models page marks it and offers to remove it, only when you press it.
function backgroundOnly(e) {
  const chosen = [prefs.defaultModel, prefs.preferVision, prefs.preferCode, prefs.preferReasoning].filter(Boolean);
  return chatCapable(e) && e.paramsB > 0 && e.paramsB < MIN_AUTO_B && !chosen.includes(e.name);
}
function chatCapable(e) { return !e.cloud && !prefs.disabled.includes(e.name) && (!e.capabilities.length || e.capabilities.includes('completion')); }
function lightweight() {
  const candidates = [...registry.values()].filter(chatCapable);
  return registry.get(prefs.defaultModel) && chatCapable(registry.get(prefs.defaultModel)) ? registry.get(prefs.defaultModel)
    : candidates.sort((a, b) => (a.paramsB || 99) - (b.paramsB || 99))[0];
}

// ---------- query analysis ----------
function analyse({ text = '', images = 0, screen = false, needsTools = false }) {
  const needs = new Set();
  const reasons = [];
  if (images || screen) { needs.add('vision'); reasons.push(screen ? 'a screenshot is attached' : 'an image is attached'); }
  if (needsTools) { needs.add('tools'); reasons.push('data, an API or a folder needs tools'); }
  const t = String(text);
  const signals = new Set((t.match(/\b(why|analy[sz]e|analysis|compare|comparison|evaluate|assess|plan|strateg(?:y|ies)|strategi[sz]e|prove|derive|step[- ]by[- ]step|trade-?offs?|pros and cons|root cause|implications?|recommend|forecast|calculate|estimate|optimi[sz]e|break-?even)\b/gi) || []).map(w => w.toLowerCase()));
  const reasoning = signals.size > 0;
  const code = /```|\b(code|function|script|python|javascript|typescript|sql|regex|bug|stack ?trace|exception|compile|refactor|api endpoint|class|algorithm)\b/i.test(t);
  const maths = /\d+\s*[-+*/^%]\s*\d+|\b(equation|percent(age)?|probability|integral|derivative)\b/i.test(t);
  let complexity = 0;
  if (t.length > 400) complexity++;
  if (t.length > 1500) complexity++;
  if (reasoning) { complexity += signals.size >= 3 ? 2 : 1; reasons.push('the question needs reasoning'); }
  if (maths) { complexity++; reasons.push('it involves calculation'); }
  if (code) reasons.push('it is about code');
  if (needsTools) complexity++;
  return { needs: [...needs], reasoning, code, maths, complexity: Math.min(3, complexity), reasons };
}

// Short follow-ups ("and why?", "what about March?") belong to the question before: judged alone they look simple
// and Auto would drop to the smallest model in the middle of a hard topic. They keep the earlier question's weight.
const FOLLOW_UP = /^\s*(and|also|but|so|then|what about|how about|why|how come|what if|and if|ok(ay)?|explain|continue|go on|more|elaborate|tell me more|same|again)\b/i;
function analyseTurn({ text = '', previous = '', ...rest }) {
  const now = analyse({ text, ...rest });
  if (!previous || String(text).length > 120 || !FOLLOW_UP.test(text)) return now;
  const before = analyse({ text: previous });
  if (before.complexity <= now.complexity && !(before.reasoning && !now.reasoning) && !(before.code && !now.code)) return now;
  return { ...now, complexity: Math.max(now.complexity, before.complexity), reasoning: now.reasoning || before.reasoning, code: now.code || before.code, reasons: [...now.reasons, 'a follow-up to the previous question'] };
}

// ---------- selection ----------
function freeMemoryGB() {
  // Tests on a mock test profile pin the budget, so Auto's picks do not depend on how busy this PC is.
  const pinned = Number(process.env.OLLAMA_CHAT_TEST_FREE_GB);
  if (pinned > 0 && /testdata/i.test(process.env.OLLAMA_CHAT_DATA_DIR || '')) return { ram: pinned, vram: 0 };
  let free = os.freemem() / 1024 ** 3;
  for (const [name, m] of loaded) if (!(inflight.get(name) > 0)) free += (m.size - m.sizeVram) / 1024 ** 3; // idle models can be unloaded
  const gpu = monitorCache.gpu;
  if (prefs.gpuSplit === 'ram') return { ram: free, vram: 0 };   // RAM mode: only RAM counts when Auto picks a model
  return { ram: free, vram: gpu ? (gpu.memoryTotal - gpu.memoryUsed) / 1024 + [...loaded].reduce((s, [n, m]) => s + (inflight.get(n) ? 0 : m.sizeVram / 1024 ** 3), 0) : 0 };
}
function choose(analysis) {
  const all = [...registry.values()].filter(chatCapable);
  if (!all.length) throw new Error('No local chat model is installed. Open Models to download one (nothing is downloaded automatically).');
  let pool = all.filter(e => analysis.needs.every(n => !e.capabilities.length || e.capabilities.includes(n)));
  const notes = [];
  if (!pool.length && analysis.needs.includes('vision')) throw new Error('This needs a vision model to look at the image, and none is installed. Download one such as qwen3-vl:4b in Models (Auto never downloads models by itself).');
  if (!pool.length) { pool = all; notes.push('no installed model supports tools, so the best general model was used'); }
  // 3.2: when functions are on offer (the Sheriff ranks instead of gating), Auto keeps to models that can use them,
  // without treating the question as harder. Your default model stays in the running whatever it can do.
  // Small models offered many tools call them when nothing needs them (a real 3B model "read" a file it made up), so
  // a tools model of 7B or more is preferred when one is installed.
  if (analysis.prefersTools && !analysis.needs.includes('tools')) {
    const able = pool.filter(e => e.capabilities.includes('tools') || e.name === prefs.defaultModel);
    const strong = able.filter(e => e.name === prefs.defaultModel || !(e.paramsB > 0 && e.paramsB < RANK_MIN_B));
    if (strong.length) pool = strong; else if (able.length) pool = able;
  }
  // 3.0: very small models (under 3B) follow instructions and use tools too poorly for this app's work. Auto leaves
  // them out of chats when anything larger fits; they still summarise in the background. A model you chose yourself
  // (default, or preferred for a kind of question) is kept whatever its size.
  const chosenByYou = new Set([prefs.defaultModel, ...preferredFor(analysis)].filter(Boolean));
  const grown = pool.filter(e => chosenByYou.has(e.name) || !(e.paramsB > 0 && e.paramsB < MIN_AUTO_B));
  if (grown.length && grown.length < pool.length) { pool = grown; }
  else if (!grown.length && pool.length) notes.push('only very small models are installed, so answers may be weak; a model of 4B or more works much better');
  const mem = freeMemoryGB();
  const budget = Math.max(mem.ram + mem.vram, 1);
  const scored = pool.map(e => {
    const p = e.paramsB || 4;
    let score = 0;
    if (analysis.complexity === 0) score += 8 - Math.min(p, 16) * 0.6;          // simple: small and quick
    else score += Math.min(p, 14) * (0.35 + analysis.complexity * 0.25);         // harder: bigger is better
    if (analysis.reasoning && e.capabilities.includes('thinking')) score += 3;
    if (analysis.code && /coder|code|qwen|deepseek/i.test(e.name)) score += 2.5;
    if (analysis.needs.includes('tools') && /qwen3|qwen2\.5|mistral|llama3\.[13]/i.test(e.name)) score += 1.5;
    if (loaded.has(e.name)) score += 3;                                           // avoid needless switching
    if (lastActive === e.name) score += 1;
    score += analysis.bias?.[e.name] || 0;   // the Sheriff's record of how this model did at this kind of job
    if (e.name === prefs.defaultModel && analysis.complexity === 0 && !analysis.needs.length) score += 4;
    // Your preferred model for this kind of question wins, as long as it fits in memory.
    const preferred = preferredFor(analysis);
    if (preferred.includes(e.name) && e.estimatedRamGB <= budget) score += 40;
    if (e.estimatedRamGB > budget) score -= 25;                                   // will not fit comfortably
    else if (e.estimatedRamGB > budget * 0.8) score -= 6;
    return { e, score };
  }).sort((a, b) => b.score - a.score);
  const pick = scored[0].e;
  const why = [...analysis.reasons];
  const chosenFor = preferredFor(analysis, true).find(([name]) => name === pick.name);
  if (chosenFor) why.unshift(`your choice for ${chosenFor[1]}`);
  if (!why.length) why.push('everyday question');
  return {
    model: pick.name,
    reasons: why.concat(notes),
    summary: `${pick.name} — ${why.slice(0, 2).join(', ')}${loaded.has(pick.name) ? ' (already loaded)' : ''}`,
    alternatives: scored.slice(1, 4).map(s => s.e.name)
  };
}
// The preferred models that apply to this question (images first, then code, then reasoning).
function preferredFor(analysis, withLabels = false) {
  const list = [];
  if (analysis.needs.includes('vision') && prefs.preferVision) list.push([prefs.preferVision, 'images']);
  if (analysis.code && prefs.preferCode) list.push([prefs.preferCode, 'code']);
  if ((analysis.reasoning || analysis.complexity >= 2) && prefs.preferReasoning) list.push([prefs.preferReasoning, 'reasoning']);
  return withLabels ? list : list.map(([name]) => name);
}
function fallbackFor(failed, analysis) {
  const order = [prefs.fallbackModel, prefs.defaultModel, ...[...registry.values()].filter(chatCapable).sort((a, b) => (a.paramsB || 0) - (b.paramsB || 0)).map(e => e.name)];
  return order.find(n => n && n !== failed && registry.has(n) && chatCapable(registry.get(n)) && analysis.needs.every(c => !registry.get(n).capabilities.length || registry.get(n).capabilities.includes(c))) || null;
}
function isLoadFailure(message) { return /requires more system memory|failed to load|runner process|out of memory|CUDA error|unable to allocate|model .* not found|llama runner/i.test(String(message)); }

// ---------- lifecycle ----------
function keepAliveFor(name) {
  const specialist = name !== (lightweight()?.name || '');
  return specialist ? `${prefs.specialistIdleSeconds}s` : `${prefs.idleMinutes}m`;
}
function acquire(name) {
  inflight.set(name, (inflight.get(name) || 0) + 1);
  if (lastActive && lastActive !== name) { switches.push(Date.now()); switches = switches.filter(t => Date.now() - t < 3600000); }
  lastActive = name;
  lastUsed.set(name, Date.now());
}
function release(name, stats) {
  inflight.set(name, Math.max(0, (inflight.get(name) || 1) - 1));
  lastUsed.set(name, Date.now());
  if (stats) { metrics.push({ model: name, at: Date.now(), ...stats }); if (metrics.length > 60) metrics.shift(); }
  setTimeout(() => refreshLoaded().catch(() => {}), 1500);
}
async function unload(name, reason = 'manual') {
  if ((inflight.get(name) || 0) > 0) throw new Error(`${name} is answering right now; it will be unloaded when it finishes.`);
  await deps.ollamaFetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, keep_alive: 0 }) });
  deps.log?.(`Unloaded ${name} (${reason})`);
  await refreshLoaded();
  return true;
}
async function load(name) {
  if (!registry.has(name)) await refresh(true);
  const entry = registry.get(name);
  if (!entry) throw new Error('That model is not installed.');
  deps.privacy.assertLocalModel(entry);
  const started = Date.now();
  // A request without a prompt only loads the model into memory.
  const response = await deps.ollamaFetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, keep_alive: keepAliveFor(name), options: { num_ctx: require('./core-principles.cjs').MIN_CONTEXT } }) });  // same window as chats, so the first message does not reload it
  if (!response.ok) throw new Error((await response.text()) || 'The model could not be loaded.');
  lastUsed.set(name, Date.now());
  await refreshLoaded();
  return { ms: Date.now() - started };
}
async function sweepIdle() {
  if (!prefs.autoUnload) return;
  await refreshLoaded();
  // A model that has left memory is forgotten, so a copy loaded later by something else (ollama run, another app) is not ours to unload.
  for (const name of [...lastUsed.keys()]) if (!loaded.has(name) && !((inflight.get(name) || 0) > 0)) lastUsed.delete(name);
  const keep = prefs.keepDefaultLoaded ? lightweight()?.name : null;
  for (const name of loaded.keys()) {
    if ((inflight.get(name) || 0) > 0) continue;
    const idle = Date.now() - (lastUsed.get(name) || 0);
    const limit = name === keep ? prefs.idleMinutes * 60000 : prefs.specialistIdleSeconds * 1000;
    if (lastUsed.has(name) && idle > limit) await unload(name, 'idle').catch(() => {});
  }
}

// ---------- resource monitor ----------
const monitorCache = { gpu: null, gpuChecked: 0, cpuPrev: null, cpu: null };
function cpuPercent() {
  const now = os.cpus().reduce((acc, c) => { for (const [k, v] of Object.entries(c.times)) acc[k] = (acc[k] || 0) + v; return acc; }, {});
  const prev = monitorCache.cpuPrev;
  monitorCache.cpuPrev = now;
  if (!prev) return null;
  const total = Object.keys(now).reduce((s, k) => s + now[k] - (prev[k] || 0), 0);
  return total ? Math.round(100 * (1 - (now.idle - prev.idle) / total)) : null;
}
// The main graphics card's use, from any maker (NVIDIA through nvidia-smi; Intel and AMD from Windows).
async function nvidiaSmi() {
  if (process.env.OLLAMA_CHAT_TEST_NO_GPU === '1') return null;
  const g = await require('./gpu.cjs').main().catch(() => null);
  return g ? { name: g.name, vendor: g.vendor, utilization: g.busyPercent ?? 0, memoryUsed: g.memoryUsedMB ?? 0, memoryTotal: g.memoryTotalMB ?? 0 } : null;
}
async function snapshot() {
  if (Date.now() - monitorCache.gpuChecked > 4500) { monitorCache.gpu = await nvidiaSmi(); monitorCache.gpuChecked = Date.now(); }
  await refreshLoaded().catch(() => {});
  const cpu = cpuPercent();
  if (cpu !== null) monitorCache.cpu = cpu;
  const recent = metrics.slice(-20);
  const avg = (key) => { const v = recent.map(m => m[key]).filter(Number.isFinite); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  return {
    ram: { totalGB: +(os.totalmem() / 1024 ** 3).toFixed(1), usedGB: +((os.totalmem() - os.freemem()) / 1024 ** 3).toFixed(1) },
    cpu: { percent: monitorCache.cpu, cores: os.cpus().length, model: os.cpus()[0]?.model || '' },
    gpu: monitorCache.gpu,
    loaded: [...loaded].map(([name, m]) => ({ name, sizeGB: +(m.size / 1024 ** 3).toFixed(1), vramGB: +(m.sizeVram / 1024 ** 3).toFixed(1), onGpuPercent: m.size ? Math.round(100 * m.sizeVram / m.size) : 0, expiresAt: m.expiresAt, busy: (inflight.get(name) || 0) > 0 })),
    activeModels: loaded.size,
    switchesLastHour: switches.length,
    avgLoadMs: avg('loadMs'), avgResponseMs: avg('totalMs'),
    recent: recent.slice().reverse()
  };
}

// On quit: unload models that are idle so they stop using memory (they stay installed).
async function releaseAll(timeoutMs = 2500, reason = 'app closed') {
  const work = (async () => { await refreshLoaded(); await Promise.all([...loaded.keys()].filter(n => !(inflight.get(n) > 0)).map(n => unload(n, reason).catch(() => {}))); })();
  await Promise.race([work, new Promise(r => setTimeout(r, timeoutMs))]);
}
module.exports = { MIN_AUTO_B, backgroundOnly, RANK_MIN_B, sweepIdle, releaseAll, init, getPrefs, setPrefs, refresh, list, analyse, analyseTurn, choose, fallbackFor, isLoadFailure, keepAliveFor, acquire, release, unload, load, sweepIdle, snapshot, lightweight };
