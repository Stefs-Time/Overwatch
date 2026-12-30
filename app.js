const API = 'http://localhost:11434';
const desktop = window.ollamaDesktop || null;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const icon = (name, cls = '') => `<svg class="i ${cls}"><use href="#i-${name}"/></svg>`;
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const MAX_TEXT_FILE = 512 * 1024;
const MAX_IMAGE_FILE = 10 * 1024 * 1024;
const SHOWN_CAPABILITIES = ['tools', 'vision', 'thinking'];
// Filled in by data.js: data sources, result tables and charts.
const dataHooks = {};

const state = {
  models: [], model: localStorage.getItem('ollama-model') || 'auto', connected: false,
  chats: [], active: null, busy: false, controller: null, search: '',
  workspace: null, files: [], currentFile: null, originalFile: '',
  activityLog: [], activityChat: null, activityLine: null, stopping: false, sendWaits: false, chatSwitch: 0, modelPicked: false,
  pendingScreen: null, attachments: [], pulls: new Map(), dataSelection: [],
  setup: null, setupTimer: null, reconnectTimer: null, scriptLoaded: false, appVersion: ''
};

// ---------- small helpers ----------
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3600); }
function formatBytes(bytes) { if (!bytes) return '0 B'; const units = ['B', 'KB', 'MB', 'GB', 'TB']; const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))); return `${(bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${units[i]}`; }
function baseName(name) { return name === 'auto' ? 'Auto' : String(name || '').replace(/:latest$/, ''); }
function modelInfo(name) { return state.models.find(m => m.name === name || baseName(m.name) === baseName(name)); }
function capabilitiesOf(name) { return modelInfo(name)?.capabilities || []; }
function tagChips(tags) { return tags.filter(t => SHOWN_CAPABILITIES.includes(t)).map(t => `<span class="tag tag-${t}">${t}</span>`).join(''); }
function nearBottom() { const c = $('#conversation'); return c.scrollHeight - c.scrollTop - c.clientHeight < 120; }
function scrollToBottom(force = false) { const c = $('#conversation'); if (force || nearBottom()) c.scrollTop = c.scrollHeight; }
function updateJumpButton() { $('#jumpLatest').classList.toggle('hidden', nearBottom() || !$('#messages').children.length); }
// Drafts: what you typed stays with its chat when you switch away and back.
const DRAFTS_KEY = 'ollama-drafts';
function readDrafts() { try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}') || {}; } catch { return {}; } }
function saveDraft() {
  if (state.features?.keepDrafts === false) return;
  const drafts = readDrafts(), key = state.active || 'new', text = $('#prompt').value;
  if (text.trim()) drafts[key] = text; else delete drafts[key];
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch {}
}
function restoreDraft() { $('#prompt').value = state.features?.keepDrafts === false ? '' : readDrafts()[state.active || 'new'] || ''; resizePrompt(); }
// 4.1: only the draft of the message that was sent goes; what you typed for another chat (or for a new one) stays.
function clearDraft(key, sent = '') { const drafts = readDrafts(); if (key) delete drafts[key]; if (drafts.new && (sent ? drafts.new.trim() === sent.trim() : !key)) delete drafts.new; try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch {} }
function clearChatDrafts() { const { new: fresh } = readDrafts(); try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(fresh ? { new: fresh } : {})); } catch {} }
// Text another screen puts in the message box: what you typed there yourself stays, above it (4.1).
function prefillPrompt(text) {
  const box = $('#prompt'), typed = box.value.trim(), add = String(text || '');
  if (add.trim() && !typed.endsWith(add.trim())) box.value = typed ? `${typed}\n\n${add}` : add;
  resizePrompt(); box.focus();
}
function localDay(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function legacyCopy(text) {
  const area = document.createElement('textarea');
  area.value = text; area.setAttribute('readonly', ''); area.style.cssText = 'position:fixed;opacity:0;left:-9999px';
  document.body.append(area); area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('copy failed');
}
// 4.1 beta 4: "said" is the message to show instead of "Copied to clipboard" (three buttons used the browser
// clipboard directly, which fails when the window is not focused, and said "Copied" anyway).
async function copyText(text, button, said) {
  try {
    if (desktop?.copyText) await desktop.copyText(text);
    else { try { await navigator.clipboard.writeText(text); } catch { legacyCopy(text); } }
    if (button) { const target = button.querySelector('span') || button; target.copyLabel ??= target.textContent; target.textContent = 'Copied'; button.classList.add('copied'); clearTimeout(target.copyTimer); target.copyTimer = setTimeout(() => { target.textContent = target.copyLabel; delete target.copyLabel; button.classList.remove('copied'); }, 1500); }
    else toast(said || 'Copied to clipboard');
  } catch { toast('Could not copy to the clipboard'); }
}
function setConnection(ok, label, hint) { state.connected = ok; $('#statusDot').className = 'status-dot ' + (ok ? 'ok' : 'error'); $('#connectionLabel').textContent = label; $('#connectionHint').textContent = hint; }

// ---------- chat storage ----------
function validChats(list) { return Array.isArray(list) ? list.filter(c => c && typeof c.id === 'string' && typeof c.title === 'string' && Array.isArray(c.messages)) : []; }
function readLocalChats() { try { return validChats(JSON.parse(localStorage.getItem('ollama-chats') || '[]')); } catch { return []; } }
async function loadChats() {
  if (!desktop) return readLocalChats();
  const saved = await desktop.loadChats().catch(() => null);
  if (saved) return validChats(saved);
  const legacy = readLocalChats(); // migrate chats saved by version 1.0
  if (legacy.length) { await desktop.saveChats(legacy); localStorage.removeItem('ollama-chats'); }
  return legacy;
}
let saveTimer;
function persist() {
  renderChatList();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (desktop) desktop.saveChats(state.chats).catch(error => toast(`Could not save chats: ${error.message}`));
    else try { localStorage.setItem('ollama-chats', JSON.stringify(state.chats)); } catch { toast('Browser storage is full. Delete some chats.'); }
  }, 250);
}

// ---------- models ----------
async function loadModels() {
  try {
    let data;
    if (desktop) data = await desktop.getModels();
    else { const r = await fetch(API + '/api/tags'); if (!r.ok) throw Error(); data = await r.json(); }
    state.models = (data.models || []).sort((a, b) => a.name.localeCompare(b.name));
    setConnection(true, 'Ollama connected', `${state.models.length} model${state.models.length === 1 ? '' : 's'} available`);
    const chatModels = state.models.filter(m => !(m.capabilities || []).includes('embedding') || (m.capabilities || []).includes('completion'));
    // An open chat keeps its own choice; with no chat open, a new chat starts on Auto (unless switched off).
    const preferred = activeChat()?.model || (state.modelPicked && state.model) || (state.features?.newChatsAuto !== false ? 'auto' : state.model);
    state.model = preferred === 'auto' && chatModels.length ? 'auto' : modelInfo(preferred)?.name || chatModels[0]?.name || '';
    if (state.model) { localStorage.setItem('ollama-model', state.model); localStorage.setItem('ollama-ready-once', '1'); }
    const chat = activeChat();
    if (chat && state.model && chat.model !== state.model) { chat.model = state.model; persist(); }
    clearInterval(state.reconnectTimer); state.reconnectTimer = null;
  } catch {
    state.models = [];
    setConnection(false, 'Ollama offline', 'Open Setup to start it');
    if (!state.reconnectTimer) state.reconnectTimer = setInterval(loadModels, 15000);
  }
  renderModel();
  renderSetupBanner();
  if (!$('#setupModal').classList.contains('hidden')) renderModelsTab();
}
function renderModel() {
  $('#modelName').textContent = baseName(state.model) || (state.connected ? 'Download a model' : 'Select a model');
  $('#modelTags').innerHTML = state.model ? tagChips(capabilitiesOf(state.model)) : '';
  const menu = $('#modelMenu');
  const autoRow = state.models.length ? `<button data-model="auto" class="${state.model === 'auto' ? 'selected' : ''}"><span class="model-row-name">${icon('sparkle')} Auto <span class="tag tag-fit">recommended</span></span><small>Picks the right installed model for each message and frees memory afterwards</small></button><div class="menu-divider"></div>` : '';
  const rows = autoRow + state.models.map(m => {
    const caps = m.capabilities || [];
    const embedOnly = (caps.includes('embedding') && !caps.includes('completion')) || (m.cloud && !m.cloudAllowed);
    const detail = [m.details?.parameter_size, m.details?.quantization_level, m.size ? formatBytes(m.size) : ''].filter(Boolean).join(' · ');
    return `<button data-model="${esc(m.name)}" class="${m.name === state.model ? 'selected' : ''}" ${embedOnly ? `disabled title="${m.cloud ? 'Cloud models send your data off this computer' : 'Embedding model: not for chat'}"` : ''}><span class="model-row-name">${esc(baseName(m.name))}${tagChips(caps)}</span><small>${esc(detail || 'Local model')}${m.cloud ? (m.cloudAllowed ? ' · cloud model: runs on Ollama\'s servers' : ' · cloud model, blocked by Privacy Guard') : embedOnly ? ' · embedding only' : ''}</small></button>`;
  }).join('');
  menu.innerHTML = (rows || `<div class="no-models">${state.connected ? 'No models downloaded yet.' : 'Ollama is not connected.'}</div>`) + `<div class="menu-divider"></div><button class="menu-action" data-open-setup="${state.connected ? 'models' : 'ollama'}">＋ ${state.connected ? 'Download models…' : 'Set up Ollama…'}</button>`;
  menu.querySelectorAll('[data-model]').forEach(b => b.onclick = () => { selectModel(b.dataset.model); menu.classList.add('hidden'); });
  const info = modelInfo(state.model);
  $('#ctxModelName').textContent = baseName(state.model) || (state.connected ? 'No model downloaded' : 'Ollama not connected');
  $('#ctxModelTags').innerHTML = state.model ? tagChips(capabilitiesOf(state.model)).replace('tag ', 'tag ') : '';
  if (state.model === 'auto') { $('#ctxModelInfo').textContent = state.lastAuto ? `Last reply used ${baseName(state.lastAuto)} · click to switch` : 'Chooses per message · click to switch'; $('#ctxModelTags').innerHTML = '<span class="tag tag-fit">auto</span>'; }
  else $('#ctxModelInfo').textContent = info ? [info.details?.parameter_size, info.details?.family, info.size ? formatBytes(info.size) : ''].filter(Boolean).join(' · ') + ' · click to switch' : (state.connected ? 'Download one in Models' : 'Open Models to set up Ollama');
  menu.querySelector('[data-open-setup]').onclick = (e) => { menu.classList.add('hidden'); openSetup(e.currentTarget.dataset.openSetup); };
  updateComposerHint();
}
function selectModel(name) {
  state.model = name; state.modelPicked = true;   // 4.1: a refresh of the model list keeps this choice for the new chat
  localStorage.setItem('ollama-model', name);
  const chat = activeChat();
  if (chat) { chat.model = name; persist(); }
  renderModel();
}
function updateComposerHint() {
  const hint = $('#composerHint');
  const caps = capabilitiesOf(state.model);
  let warning = '';
  if (state.model && caps.length) {
    const needsVision = state.pendingScreen || state.attachments.some(a => a.kind === 'image');
    if (needsVision && !caps.includes('vision')) warning = `${baseName(state.model)} can't see images. Switch to a vision model (for example qwen3-vl:4b).`;
    else if (state.dataSelection.length && !caps.includes('tools')) warning = `${baseName(state.model)} can't query data. Switch to a model tagged “tools” (qwen3:8b works well for analysis).`;
    else if ((dataHooks.analysableCount?.() || 0) && parseFloat(modelInfo(state.model)?.details?.parameter_size) < 7) warning = `Small models like ${baseName(state.model)} often get data and API questions wrong. For reliable analysis, use qwen3:8b (Models → Download). Check answers against the tables shown.`;
    else if (state.workspace && !caps.includes('tools')) warning = `${baseName(state.model)} can't use folder tools. Switch to a model tagged “tools” to read or edit files.`;
  }
  hint.textContent = warning || 'Models can make mistakes. Check important information.';
  updateContextBadge();
  hint.classList.toggle('warn', !!warning);
}

// ---------- the assistant's name: Overwatch (fixed; it cannot be renamed) ----------
const ASSISTANT_NAME = 'Overwatch';
function assistantLabel() { return ASSISTANT_NAME; }
function applyAssistantName() {
  state.assistantName = ASSISTANT_NAME;
  $('#prompt').placeholder = `Ask ${ASSISTANT_NAME} anything…`;
  $('#prompt').setAttribute('aria-label', `Message ${ASSISTANT_NAME}`);
  $('#ctxAssistantName').textContent = ASSISTANT_NAME;
  const voiceName = document.querySelector('.voice-brand > span:not(.voice-local)'); if (voiceName) voiceName.textContent = ASSISTANT_NAME;
}
// "Overwatch, what's on today?" → the name is how you address it, so it is taken off the front of what you ask.
function addressedTo(text) { return String(text || '').replace(/^\s*(?:hey|ok|okay|hi)?[\s,]*overwatch\b[\s,.:!?-]*/i, (m) => m && /overwatch/i.test(m) ? '' : m); }

// ---------- context panel ----------
function setContextOpen(open, remember = true) {
  document.body.classList.toggle('context-open', open);
  if (remember) try { localStorage.setItem('ollama-context', open ? 'open' : 'closed'); } catch {}
}
function updateContextBadge() {
  const dataCount = dataHooks.effectiveCount ? dataHooks.effectiveCount() : state.dataSelection.length;
  const count = dataCount + (state.workspace ? 1 : 0);
  $('#contextCount').textContent = count;
  $('#contextCount').classList.toggle('hidden', !count);
  $('#contextSubtitle').textContent = count ? `${dataCount ? `${dataCount} source${dataCount === 1 ? '' : 's'}` : ''}${dataCount && state.workspace ? ' · ' : ''}${state.workspace ? 'folder attached' : ''}` : 'Model, data and folder';
}

// ---------- chat list ----------
// Menus float above everything (fixed to the window), so a scrolling list or a card never clips them.
function placePopup(popup, button) {
  if (popup.classList.contains('hidden')) return;
  popup.classList.add('floating');
  const r = button.getBoundingClientRect(), w = popup.offsetWidth, h = popup.offsetHeight;
  const left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w));
  const below = r.bottom + 4, above = r.top - h - 4;
  const top = below + h > innerHeight - 8 && above > 8 ? above : Math.min(below, innerHeight - h - 8);
  popup.style.left = left + 'px'; popup.style.top = top + 'px';
  // A panel that slides in (transform) becomes the reference for fixed elements; correct for its offset.
  const actual = popup.getBoundingClientRect();
  popup.style.left = (left - (actual.left - left)) + 'px'; popup.style.top = (top - (actual.top - top)) + 'px';
}
document.addEventListener('scroll', (e) => { if (!e.target.closest?.('.chat-popup')) $$('.chat-popup.floating:not(.hidden)').forEach(p => p.classList.add('hidden')); }, true);
addEventListener('resize', () => $$('.chat-popup.floating:not(.hidden)').forEach(p => p.classList.add('hidden')));
function activeChat() { return state.chats.find(c => c.id === state.active); }
// A new chat only exists once something happens in it; this creates it on demand.
function ensureActiveChat() {
  if (!state.active) { state.active = crypto.randomUUID(); state.chats.unshift({ id: state.active, title: 'New chat', messages: [], model: state.model, workspace: state.workspace || null, dataSources: [...state.dataSelection], updated: Date.now() }); renderChatList(); }
  return activeChat();
}
function chatMatches(chat, query) {
  if (!query) return true;
  const q = query.toLocaleLowerCase();
  return chat.title.toLocaleLowerCase().includes(q) || chat.messages.some(m => typeof m.content === 'string' && m.content.toLocaleLowerCase().includes(q));
}
function renderChatList() {
  const list = $('#chatList');
  const chats = state.chats.filter(c => chatMatches(c, state.search) && (window.ccHooks?.keep ? window.ccHooks.keep(c) : true)).sort((a, b) => (!!b.pinned - !!a.pinned) || ((b.updated || 0) - (a.updated || 0)));
  if (!chats.length) { list.innerHTML = `<div class="chat-empty">${state.search ? 'No tasks match your filter' : state.chats.length ? 'No tasks in this view' : 'Your tasks will appear here'}</div>`; window.ccHooks?.after?.(); return; }
  const row = (c) => `<div class="chat-row"><button class="chat-item${window.ccHooks ? ' cc-task' : ''} ${c.id === state.active ? 'active' : ''}" data-open-chat="${esc(c.id)}" title="${esc(c.title)}">${window.ccHooks ? window.ccHooks.taskInner(c) : `${c.pinned ? icon('pin', 'pin') : ''}${c.dataSources?.length ? icon('database') : c.workspace ? icon('folder') : ''}<span>${esc(c.title)}</span>`}</button><button class="chat-overflow" data-toggle-chat-menu="${esc(c.id)}" title="Chat options" aria-label="Options for ${esc(c.title)}">···</button><div class="chat-popup hidden" data-chat-popup="${esc(c.id)}"><button data-rename-chat="${esc(c.id)}">Rename</button><button data-pin-chat="${esc(c.id)}">${c.pinned ? 'Unpin' : 'Pin to top'}</button><button data-export-chat="${esc(c.id)}">Export as Markdown</button><button class="danger" data-delete-chat="${esc(c.id)}">Delete chat</button></div></div>`;
  list.innerHTML = groupChats(chats).map(([label, items]) => `<div class="chat-group-label">${label}</div>${items.map(row).join('')}`).join('');
  window.ccHooks?.after?.();
  const find = (id) => state.chats.find(c => c.id === id);
  list.querySelectorAll('[data-open-chat]').forEach(b => b.onclick = () => openChat(b.dataset.openChat));
  list.querySelectorAll('.chat-overflow').forEach(b => b.innerHTML = icon('more'));
  list.querySelectorAll('[data-toggle-chat-menu]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = b.dataset.toggleChatMenu;
    $$('.chat-popup').forEach(menu => { if (menu.dataset.chatPopup !== id) menu.classList.add('hidden'); });
    const popup = document.querySelector(`[data-chat-popup="${CSS.escape(id)}"]`);
    popup.classList.toggle('hidden'); placePopup(popup, e.currentTarget);
  });
  list.querySelectorAll('[data-rename-chat]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const chat = find(b.dataset.renameChat); if (!chat) return;
    closePopups?.();
    askText('Rename chat', chat.title, { placeholder: 'Chat name' }).then(title => { if (title?.trim()) { chat.title = title.trim().slice(0, 100); persist(); renderChatList(); } });
  });
  list.querySelectorAll('[data-pin-chat]').forEach(b => b.onclick = e => { e.stopPropagation(); const chat = find(b.dataset.pinChat); if (chat) { chat.pinned = !chat.pinned; persist(); } });
  list.querySelectorAll('[data-export-chat]').forEach(b => b.onclick = e => { e.stopPropagation(); exportChat(find(b.dataset.exportChat)); });
  list.querySelectorAll('[data-delete-chat]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = b.dataset.deleteChat; const chat = find(id);
    if (!chat || !window.confirm(`Delete “${chat.title}” and its saved conversation?`)) return;
    state.chats = state.chats.filter(c => c.id !== id); persist();
    desktop?.removeWorkspace(id).catch(() => {});
    desktop?.data.clearChat(id).catch(() => {});
    if (state.active === id) newChat();
    clearDraft(id, ' ');
  });
}
function groupChats(chats) {
  if (state.search) return [['Results', chats]];
  const day = 864e5, startToday = new Date().setHours(0, 0, 0, 0);
  const groups = [['Pinned', []], ['Today', []], ['Yesterday', []], ['Previous 7 days', []], ['Previous 30 days', []], ['Older', []]];
  for (const c of chats) {
    const t = c.updated || 0;
    const index = c.pinned ? 0 : t >= startToday ? 1 : t >= startToday - day ? 2 : t >= startToday - 7 * day ? 3 : t >= startToday - 30 * day ? 4 : 5;
    groups[index][1].push(c);
  }
  return groups.filter(g => g[1].length);
}
function newChat() {
  if (state.busy) stopGenerating();
  state.chatSwitch++; state.modelPicked = false;
  saveDraft();
  state.active = null; state.workspace = null; state.files = []; state.currentFile = null; state.pendingScreen = null; state.attachments = [];
  state.dataSelection = [];
  if (state.features?.newChatsAuto !== false && state.models.length) { state.model = 'auto'; localStorage.setItem('ollama-model', 'auto'); }
  renderScreenAttachment(); renderAttachments(); dataHooks.chatChanged?.();
  $('#workspaceModal').classList.add('hidden'); $('#messages').innerHTML = ''; $('#welcome').classList.remove('hidden');
  updateWorkspaceUI(); renderChatList(); renderModel(); restoreDraft(); updateJumpButton(); $('#prompt').focus();
}
function openChat(id) {
  const c = state.chats.find(x => x.id === id); if (!c) return;
  // 4.1: clicking the chat that is being answered no longer stops its answer.
  if (state.busy && !state.stopping && state.active === id && state.activityChat === id) { if (innerWidth < 701) $('#sidebar').classList.remove('open'); scrollToBottom(true); return; }
  if (state.busy) stopGenerating();
  saveDraft(); state.chatSwitch++; state.modelPicked = false;
  state.active = id;
  if (c.model === 'auto' && state.models.length) { state.model = 'auto'; localStorage.setItem('ollama-model', 'auto'); }
  else if (c.model && modelInfo(c.model)) { state.model = modelInfo(c.model).name; localStorage.setItem('ollama-model', state.model); }
  $('#workspaceModal').classList.add('hidden');
  state.workspace = c.workspace || null; state.files = []; state.currentFile = null; state.pendingScreen = null; state.attachments = [];
  state.dataSelection = Array.isArray(c.dataSources) ? [...c.dataSources] : [];
  renderScreenAttachment(); renderAttachments(); updateWorkspaceUI(); refreshWorkspace(id); dataHooks.chatChanged?.();
  $('#welcome').classList.toggle('hidden', c.messages.length > 0);
  $('#messages').innerHTML = '';
  c.messages.forEach(m => appendMessage(m.role, m.content, false, m));
  // A question whose reply failed (or was stopped before any words) has no saved answer: offer to send it again.
  if (c.messages.at(-1)?.role === 'user' && !state.busy) showUnanswered(c);
  updateRetryButtons(); renderChatList(); renderModel(); scrollToBottom(true); restoreDraft(); updateJumpButton();
  if (innerWidth < 701) $('#sidebar').classList.remove('open');
}

// ---------- markdown ----------
function codeBlock(lang, code) { return `<div class="code-block"><div class="code-head"><span>${lang || 'code'}</span><button type="button" class="copy-btn">Copy</button></div><pre><code>${code}</code></pre></div>`; }
// Bold and italic, in the text and in table cells.
function inlineMarkdown(s) { return s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>'); }
function renderTable(lines) {
  const cells = (line) => line.replace(/^\s*\|/, '').replace(/(?<!\\)\|\s*$/, '').split(/(?<!\\)\|/).map(c => inlineMarkdown(c.trim().replace(/\\\|/g, '|')));
  const head = cells(lines[0]);
  const body = lines.slice(2).map(cells);
  return `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function renderMarkdown(text) {
  // Finished pieces are kept apart as private-use characters. 4.1: they were "@@T0@@", which showed up as text inside
  // tables and link names, and a text that held "@@T0@@" itself was replaced by "undefined".
  const tokens = [];
  const keep = (html) => `\uE000${tokens.push(html) - 1}\uE001`;
  const restore = (t) => t.replace(/\uE000(\d+)\uE001/g, (_, i) => restore(tokens[+i]));
  let s = esc(text).replace(/[\uE000\uE001]/g, '');
  s = s.replace(/```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g, (_, lang, code) => `\n${keep(codeBlock(lang, code.replace(/\n$/, '')))}\n`);
  s = s.replace(/`([^`\n]+)`/g, (_, code) => keep(`<code>${code}</code>`));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)\uE000]+)\)/g, (_, label, url) => keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${inlineMarkdown(label)}</a>`));
  s = s.replace(/(^|[\s(])(https:\/\/[^\s<)\uE000]+[^\s<).,;:!?'"\uE000])/g, (_, lead, url) => lead + keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`));
  // tables
  const lines = s.split('\n'); const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\|.*\|\s*$/.test(lines[i]) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      const block = [lines[i], lines[i + 1]]; i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) block.push(lines[i++]);
      i--; out.push(keep(renderTable(block)));
    } else out.push(lines[i]);
  }
  s = out.join('\n');
  s = s.replace(/^#{4,6} (.*)$/gm, '<h4>$1</h4>').replace(/^### (.*)$/gm, '<h3>$1</h3>').replace(/^## (.*)$/gm, '<h2>$1</h2>').replace(/^# (.*)$/gm, '<h2>$1</h2>')
    .replace(/^\s*(?:---|\*\*\*)\s*$/gm, '<hr>')
    .replace(/^&gt; ?(.*)$/gm, '<blockquote>$1</blockquote>').replace(/<\/blockquote>\n<blockquote>/g, '<br>')
    .replace(/^[ \t]*[-*+][ \t]+(.*)$/gm, '<li>$1</li>').replace(/(?:<li>[^\n]*<\/li>\n?)+/g, m => `<ul>${m.replace(/\n/g, '')}</ul>\n`)
    .replace(/^[ \t]*(\d+)[.)][ \t]+(.*)$/gm, '<li class="ordered-item" value="$1">$2</li>').replace(/(?:<li class="ordered-item"[^\n]*<\/li>\n?)+/g, m => `<ol>${m.replace(/\n/g, '')}</ol>\n`);
  s = inlineMarkdown(s).replace(/\n/g, '<br>')
    .replace(/(<br>)*(<\/?(?:ul|ol|h[2-4]|hr|blockquote)>)(<br>)*/g, '$2');
  return restore(s).replace(/(<br>)+(<div class="(?:code-block|table-wrap)">)/g, '$2').replace(/(<\/div>)(<br>)+/g, '$1');
}

// ---------- messages ----------
function messageMeta(meta) {
  const bits = [];
  if (meta.model) bits.push(meta.auto ? `Auto → ${baseName(meta.model)}${meta.autoWhy ? ` (${meta.autoWhy})` : ''}` : baseName(meta.model));
  if (meta.agent?.name) bits.push(`${meta.agent.emoji ? meta.agent.emoji + ' ' : ''}${meta.agent.name}`);
  if (meta.stats?.tokensPerSecond) bits.push(`${meta.stats.tokensPerSecond} tok/s`);
  if (meta.stats?.seconds) bits.push(`${meta.stats.seconds}s`);
  return bits.join(' · ');
}
function addMessageActions(holder, content, meta = {}) {
  holder.querySelector('.message-actions')?.remove();
  const actions = document.createElement('div');
  actions.className = 'message-actions';
  actions.innerHTML = `<button data-act="copy" title="Copy response">${icon('copy')}<span>Copy</span></button><button data-act="listen" title="Read this answer aloud (made on this computer)">${icon('wave')}<span>Listen</span></button><button data-act="retry" class="retry-btn hidden" title="Generate this answer again">${icon('retry')}<span>Retry</span></button><span class="message-stats">${esc(messageMeta(meta))}</span>`;
  actions.querySelector('[data-act="copy"]').onclick = (e) => copyText(content, e.currentTarget);
  actions.querySelector('[data-act="retry"]').onclick = retryLast;
  actions.querySelector('[data-act="listen"]').onclick = (e) => toggleReadAloud(e.currentTarget, content);
  holder.append(actions);
}
// One answer is read aloud at a time; pressing again (or another answer's button) stops it.
let readingButton = null;
function setListenLabel(button, reading) { button.classList.toggle('reading', reading); button.querySelector('span').textContent = reading ? 'Stop' : 'Listen'; }
function toggleReadAloud(button, content) {
  if (typeof VoiceEngine === 'undefined') return;
  const wasThis = readingButton === button;
  if (readingButton) { setListenLabel(readingButton, false); readingButton = null; VoiceEngine.stopReading(); }
  if (wasThis) return;
  readingButton = button; setListenLabel(button, true);
  VoiceEngine.readAloud(content, () => { if (readingButton === button) { setListenLabel(button, false); readingButton = null; } });
}
function updateRetryButtons() {
  const buttons = $$('#messages .retry-btn');
  buttons.forEach((b, i) => b.classList.toggle('hidden', state.busy || i !== buttons.length - 1 || $('#messages').lastElementChild !== b.closest('.message')));
}
function appendMessage(role, content, scroll = true, meta = {}) {
  const el = document.createElement('div');
  el.className = 'message ' + role;
  el.innerHTML = `<div class="face" title="${role === 'assistant' ? esc(assistantLabel()) : 'You'}">${role === 'user' ? 'Y' : '◉'}</div><div class="message-content"><details class="thinking hidden"><summary>Thought process</summary><div class="thinking-text"></div></details><div class="message-body">${role === 'assistant' ? renderMarkdown(content) : esc(content).replace(/\n/g, '<br>')}</div>${role === 'assistant' ? '<div class="artifacts"></div>' : ''}</div>`;
  const body = el.querySelector('.message-content');
  if (role === 'user') {
    const badges = [];
    if (meta.mode === 'plan') badges.push('Plan request');
    if (meta.mode === 'recommend') badges.push('Recommendation request');
    if (meta.screen) badges.push('▣ Screen capture');
    (meta.imageNames || []).forEach(n => badges.push(`▨ ${n}`));
    (meta.files || []).forEach(f => badges.push(`▤ ${f.name}`));
    if (badges.length) { const wrap = document.createElement('div'); wrap.className = 'badges'; wrap.innerHTML = badges.map(b => `<small class="screen-badge">${esc(b)}</small>`).join(''); body.append(wrap); }
  }
  if (role === 'assistant') {
    if (meta.artifacts?.length) { dataHooks.renderArtifacts?.(body.querySelector('.artifacts'), meta.artifacts); if (typeof citeLinks === 'function') citeLinks(body.querySelector('.message-body'), meta.artifacts); }
    if (meta.activity?.length) { const log = document.createElement('div'); log.className = 'file-activity'; log.textContent = meta.activity.join('\n'); body.append(log); }
    if (content) addMessageActions(body, content, meta);
  }
  $('#messages').append(el);
  if (scroll) scrollToBottom(true);
  return body;
}
function toModelMessage(m) {
  const files = (m.files || []).map(f => `\n\n<file name="${f.name}">\n${f.text}\n</file>`).join('');
  return { role: m.role, content: m.content + files };
}

// ---------- sending ----------
// 4.1: a question asked while the last answer is still being stopped (New chat, Home, Documents) waits for that.
const idleWaiters = [];
function whenIdle(ms = 15000) { return state.busy ? new Promise(go => { idleWaiters.push(go); setTimeout(go, ms); }) : Promise.resolve(); }
function setBusy(busy) {
  state.busy = busy;
  if (!busy) { state.stopping = false; idleWaiters.splice(0).forEach(go => go()); }
  window.ccHooks?.busy?.(busy);
  $('#sendBtn').innerHTML = icon(busy ? 'stop' : 'arrow-up');
  $('#sendBtn').title = busy ? 'Stop generating' : 'Send message';
  $('#sendBtn').classList.toggle('stop', busy);
  updateRetryButtons();
}
function stopGenerating() { if (state.busy) state.stopping = true; state.controller?.abort(); desktop?.stop(); }
async function sendMessage(text, extra = {}) {
  text = text.trim();
  const typed = $('#prompt').value.trim(), fromBox = typed === text;
  if (state.busy) {
    // 4.1: never lost without a word: it waits for a stopping answer, and otherwise goes into the message box.
    if (!text || state.sendWaits) { if (text && !fromBox) prefillPrompt(text); return; }
    const at = state.chatSwitch;
    if (state.stopping) { state.sendWaits = true; await whenIdle(); state.sendWaits = false; }
    if (state.busy || at !== state.chatSwitch) { if ($('#prompt').value.trim() !== text) prefillPrompt(text); toast('Not sent yet: your question is in the message box.'); return; }
  }
  const screenCapture = state.pendingScreen;
  const attachments = state.attachments;
  if (!text && screenCapture) text = 'Please describe what you see on my screen and suggest useful next steps.';
  if (!text && attachments.length) text = attachments.some(a => a.kind === 'image') ? 'What is in this image?' : 'Please review the attached file.';
  if (!text) return;
  if (!state.model) { if (!fromBox) prefillPrompt(text); toast(state.connected ? 'Download a model first' : 'Ollama is not running yet'); openSetup(state.connected ? 'models' : 'ollama'); return; }
  const images = attachments.filter(a => a.kind === 'image'), sent = text;
  text = addressedTo(text) || text;
  if (desktop) offerMemory(text);
  const files = attachments.filter(a => a.kind === 'text').map(a => ({ name: a.name, text: a.text }));
  state.pendingScreen = null; state.attachments = []; renderScreenAttachment(); renderAttachments();
  // A question from another screen (Home, a data source) leaves what you were typing here alone.
  const own = $('#prompt').value.trim();
  if (!own || own === typed && fromBox || own === sent) { clearDraft(state.active, sent); $('#prompt').value = ''; }
  else if (!state.active) { saveDraft(); $('#prompt').value = ''; }
  $('#welcome').classList.add('hidden'); resizePrompt();
  if (!state.active) { state.active = crypto.randomUUID(); state.chats.unshift({ id: state.active, title: 'New chat', messages: [], model: state.model, workspace: state.workspace || null, dataSources: [...state.dataSelection], updated: Date.now() }); }
  const chat = activeChat();
  chat.dataSources = [...state.dataSelection];
  if (extra.ask) chat.ask = true;   // 4.0: asked from Home: answers come from your own things, with sources
  if (chat.messages.length === 0 && chat.title === 'New chat') chat.title = text.length > 40 ? text.slice(0, 40) + '…' : text;
  chat.model = state.model;
  chat.workspace = state.workspace || chat.workspace || null;
  const userMessage = { role: 'user', content: text, ...(screenCapture ? { screen: true } : {}), ...(images.length ? { imageNames: images.map(i => i.name) } : {}), ...(files.length ? { files } : {}) };
  chat.messages.push(userMessage); chat.updated = Date.now();
  appendMessage('user', text, true, userMessage); persist(); dataHooks.chatChanged?.();
  const ok = await runAssistant(chat, { screenCapture, images: images.map(i => i.data) });
  if (!ok && (screenCapture || images.length) && state.active === chat.id) {
    state.pendingScreen ||= screenCapture; state.attachments = [...images, ...state.attachments].slice(0, 8); renderScreenAttachment(); renderAttachments();
  }
}
// The end of the last finished paragraph (a blank line outside a code block), so it can be laid out for good.
function paragraphBoundary(text) {
  let at = text.lastIndexOf('\n\n');
  while (at > 0) {
    if (((text.slice(0, at).match(/^```/gm) || []).length) % 2 === 0) return at + 2;
    at = text.lastIndexOf('\n\n', at - 1);
  }
  return 0;
}
async function runAssistant(chat, { screenCapture = null, images = [] } = {}) {
  setBusy(true);
  const holder = appendMessage('assistant', '');
  const bodyEl = holder.querySelector('.message-body');
  const thinkingEl = holder.querySelector('.thinking');
  bodyEl.innerHTML = '<span class="typing">Thinking<span class="dots"></span></span>';
  const activity = document.createElement('div'); activity.className = 'file-activity'; holder.append(activity);
  state.activityLine = activity; state.activityLog = []; state.activityChat = chat.id; state.controller = new AbortController();
  let answer = '', thinking = '', stats = null, frame = 0, autoWhy = '';
  const artifacts = [];
  const artifactsEl = holder.querySelector('.artifacts');
  // While a reply streams in, finished paragraphs are laid out once and kept; only the paragraph still being written
  // is redrawn, at most ten times a second. (Re-rendering the whole answer for every word used up to ~90% of a core
  // on long answers.) The whole answer is laid out once more when it is complete.
  let settled = 0, settledEl = null, liveEl = null;
  const render = () => {
    frame = 0;
    if (thinking) { thinkingEl.classList.remove('hidden'); thinkingEl.querySelector('.thinking-text').textContent = thinking; }
    if (answer) {
      if (!settledEl?.isConnected) { bodyEl.innerHTML = '<div class="md-part"></div><div class="md-part"></div>'; settledEl = bodyEl.firstChild; liveEl = bodyEl.lastChild; settled = 0; }
      const boundary = paragraphBoundary(answer);
      if (boundary > settled) { settledEl.insertAdjacentHTML('beforeend', renderMarkdown(answer.slice(settled, boundary))); settled = boundary; }
      liveEl.innerHTML = renderMarkdown(answer.slice(settled));
    }
    scrollToBottom();
  };
  const schedule = () => { if (!frame) frame = setTimeout(render, 100); };
  const model = state.model;
  let usedModel = model;
  const unsubscribers = [];
  try {
    if (desktop) {
      unsubscribers.push(desktop.onChunk(d => { answer += d; schedule(); }));
      unsubscribers.push(desktop.onThinking(d => { thinking += d; schedule(); }));
      unsubscribers.push(desktop.onModelChosen(info => { usedModel = info.model; state.lastAuto = info.model; activity.textContent = [`Auto → ${baseName(info.model)} (${info.summary.split(' — ')[1] || 'best fit'})`, ...state.activityLog].join('\n'); state.autoLine = activity.textContent; renderModel(); }));
      unsubscribers.push(desktop.onArtifact(item => { artifacts.push(item); dataHooks.renderArtifacts?.(artifactsEl, artifacts); scrollToBottom(); }));
      unsubscribers.push(desktop.onReset(() => { answer = ''; bodyEl.innerHTML = '<span class="typing">Working<span class="dots"></span></span>'; }));
      const result = await desktop.chat(model, chat.messages.map(toModelMessage), chat.id, screenCapture, images, chat.dataSources || [], { voice: !!state.voiceActive, ...(chat.ask ? { ask: true } : {}) });
      answer = typeof result === 'string' ? result : result.answer;
      stats = result?.stats || null;
      if (typeof result?.choice === 'string' && result.choice.includes(' — ')) autoWhy = result.choice.split(' — ')[1].replace(/ \(already loaded\)$/, '');
      // Cards whose event had not arrived yet come with the reply (same order), so none is lost.
      if (Array.isArray(result?.artifacts) && result.artifacts.length > artifacts.length) { artifacts.push(...result.artifacts.slice(artifacts.length)); dataHooks.renderArtifacts?.(artifactsEl, artifacts); }
      if (result?.model) usedModel = result.model;
    } else {
      const response = await fetch(API + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: chat.messages.map(toModelMessage), stream: true }), signal: state.controller.signal });
      if (!response.ok) throw Error(`Ollama returned ${response.status}`);
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buf = '';
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buf += decoder.decode(value, { stream: true }); const lines = buf.split('\n'); buf = lines.pop();
        for (const line of lines) { if (!line.trim()) continue; const item = JSON.parse(line); answer += item.message?.content || ''; thinking += item.message?.thinking || ''; schedule(); }
      }
    }
    if (frame) clearTimeout(frame); render();
    const message = { role: 'assistant', content: answer, model: usedModel, ...(model === 'auto' ? { auto: true, ...(autoWhy ? { autoWhy } : {}) } : {}), activity: [...(model === 'auto' && usedModel !== 'auto' ? [`Auto → ${baseName(usedModel)}`] : []), ...state.activityLog], ...(stats ? { stats } : {}), ...(artifacts.length ? { artifacts } : {}) };
    chat.messages.push(message); chat.updated = Date.now(); persist(); window.agentHooks?.answered();
    if (!answer) bodyEl.textContent = 'No response received.';
    else { bodyEl.innerHTML = renderMarkdown(answer); addMessageActions(holder, answer, message); }
    if (typeof citeLinks === 'function') citeLinks(bodyEl, artifacts);
    window.voiceHooks?.done(answer, true);
    return true;
  } catch (e) {
    if (frame) clearTimeout(frame);
    const aborted = e.name === 'AbortError' || /aborted|stopped/i.test(e.message || '');
    if (aborted && answer) {
      const message = { role: 'assistant', content: answer, model: usedModel, ...(model === 'auto' ? { auto: true } : {}), activity: [...(model === 'auto' && usedModel !== 'auto' ? [`Auto → ${baseName(usedModel)}`] : []), ...state.activityLog], ...(artifacts.length ? { artifacts } : {}) };
      chat.messages.push(message); persist(); bodyEl.innerHTML = renderMarkdown(answer); addMessageActions(holder, answer, message);
      return true;
    }
    if (aborted) { bodyEl.innerHTML = '<span class="typing">Generation stopped.</span>'; window.voiceHooks?.done('', false, 'aborted'); return false; }
    const detail = String(e?.message || 'Could not connect to Ollama.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    bodyEl.innerHTML = `<div class="error-box">${esc(detail)}</div>`;
    window.voiceHooks?.done(detail, false);
    if (/reach Ollama|not downloaded|Setup/i.test(detail)) {
      const btn = document.createElement('button'); btn.className = 'link-btn'; btn.textContent = 'Open setup';
      btn.onclick = () => openSetup(/not downloaded|vision/i.test(detail) ? 'models' : 'ollama');
      bodyEl.append(btn);
    }
    if (/reach Ollama/i.test(detail)) loadModels();
    return false;
  } finally {
    unsubscribers.forEach(u => u());
    state.controller = null; state.activityLine = null; state.activityChat = null;
    setBusy(false);
  }
}
function showUnanswered(chat) {
  const note = document.createElement('div');
  note.className = 'unanswered';
  note.innerHTML = `<span>No reply was saved for this message.</span><button type="button">${icon('retry')}<span>Get a reply</span></button>`;
  note.querySelector('button').onclick = async () => { if (state.busy) return; note.remove(); await runAssistant(chat); };
  $('#messages').append(note);
}
async function retryLast() {
  const chat = activeChat();
  if (!chat || state.busy) return;
  const last = chat.messages[chat.messages.length - 1];
  if (last?.role !== 'assistant') return;
  chat.messages.pop();
  const shown = $('#messages').lastElementChild; shown?.remove();
  const lastUser = chat.messages[chat.messages.length - 1];
  if (lastUser?.screen || lastUser?.imageNames?.length) toast('Images are not kept after sending, so this retry is text only.');
  // 4.1: the old answer is only gone once there is a new one.
  if (await runAssistant(chat) || chat.messages.at(-1) !== lastUser) return;
  chat.messages.push(last); persist();
  if (state.active === chat.id && shown) { $('#messages').append(shown); updateRetryButtons(); toast('No new answer. The one you had is kept.'); }
}
function exportChat(chat = activeChat()) {
  if (!chat || !chat.messages.length) { toast('Nothing to export yet'); return; }
  const lines = [`# ${chat.title}`, '', `_Exported from Overwatch on ${new Date().toLocaleString()} · model: ${chat.model || 'unknown'}_`, ''];
  for (const m of chat.messages) {
    lines.push(m.role === 'user' ? '## You' : `## ${assistantLabel()}${m.model ? ` (${baseName(m.model)})` : ''}`, '', m.content, '');
    (m.artifacts || []).filter(a => a.kind === 'plan').forEach(a => lines.push(`### Plan: ${a.objective || a.instruction || ''}`, ...(a.steps || []).map((s, i) => `${i + 1}. ${s.title}`), ''));
    (m.artifacts || []).filter(a => a.kind === 'recommendation').forEach(a => lines.push(`### Recommendation: ${a.title || ''}`, a.summary || '', ...(a.actions || []).map(x => `- ${x.action}`), ''));
    (m.artifacts || []).filter(a => a.kind === 'table').forEach(a => lines.push(`**${a.title}**`, '', `| ${a.columns.join(' | ')} |`, `| ${a.columns.map(() => '---').join(' | ')} |`, ...a.rows.slice(0, 50).map(r => `| ${r.map(v => v === null ? '' : String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ')} |`), ...(a.rows.length > 50 ? ['', `_The first 50 of ${a.rows.length} rows. Use Save on the table for all of them._`] : []), ''));
    (m.files || []).forEach(f => lines.push(`<details><summary>${f.name}</summary>`, '', '```', f.text, '```', '</details>', ''));
  }
  const markdown = lines.join('\n');
  if (desktop) desktop.exportFile(chat.title, markdown, 'md').then(p => p && toast(`Saved to ${p}`)).catch(e => toast(e.message));
  else copyText(markdown);
}

// ---------- composer & attachments ----------
function resizePrompt() { const p = $('#prompt'); p.style.height = 'auto'; p.style.height = Math.min(p.scrollHeight, 220) + 'px'; }
function renderScreenAttachment() {
  const wrap = $('#screenAttachment');
  wrap.classList.toggle('hidden', !state.pendingScreen);
  if (state.pendingScreen) { $('#screenThumbnail').src = `data:image/jpeg;base64,${state.pendingScreen.image}`; $('#screenThumbnail').alt = `Captured screen ${state.pendingScreen.width} by ${state.pendingScreen.height}`; }
  updateComposerHint();
}
function renderAttachments() {
  const wrap = $('#attachments');
  wrap.classList.toggle('hidden', !state.attachments.length);
  wrap.innerHTML = state.attachments.map((a, i) => `<div class="attachment">${a.kind === 'image' ? `<img src="data:${esc(a.type)};base64,${a.data}" alt="">` : `<span class="file-icon">${icon('file')}</span>`}<span class="attachment-name" title="${esc(a.name)}">${esc(a.name)}<small>${formatBytes(a.size)}</small></span><button type="button" data-remove-attachment="${i}" title="Remove">×</button></div>`).join('');
  wrap.querySelectorAll('[data-remove-attachment]').forEach(b => b.onclick = () => { state.attachments.splice(+b.dataset.removeAttachment, 1); renderAttachments(); });
  updateComposerHint();
}
function readAs(file, method) { return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r[method](file); }); }
async function addFiles(fileList) {
  const dataFiles = desktop ? fileList.filter(f => dataHooks.isDataFile?.(f)) : [];
  const at = state.chatSwitch;   // 4.1: a file that took a while to read never lands in the chat you opened meanwhile
  if (dataFiles.length) { await dataHooks.addDataFiles(dataFiles); fileList = fileList.filter(f => !dataFiles.includes(f)); }
  const attach = (item) => { if (at === state.chatSwitch) state.attachments.push(item); else toast(`${item.name} was not attached: you opened another chat.`); };
  for (const file of fileList) {
    if (at !== state.chatSwitch) break;
    if (state.attachments.length >= 8) { toast('You can attach up to 8 files per message'); break; }
    const name = file.name || 'pasted-image.png';
    try {
      if (/^image\/(png|jpe?g|webp|gif|bmp)$/.test(file.type)) {
        if (file.size > MAX_IMAGE_FILE) { toast(`${name} is larger than 10 MB`); continue; }
        const dataUrl = await readAs(file, 'readAsDataURL');
        attach({ kind: 'image', name, type: file.type, size: file.size, data: String(dataUrl).split(',')[1] });
      } else if (/\.pdf$/i.test(name)) {
        // PDFs: their text is read on this computer and sent with the message (scanned pages have none).
        const where = desktop?.pathForFile(file);
        if (!where) { toast(`Save ${name} to a folder first, then attach it from there.`); continue; }
        const r = await desktop.pdfText(where);
        if (r.scanned) { toast(`${name} has no text to read (it looks like scanned pages).`); continue; }
        const text = r.text.length > 200000 ? `${r.text.slice(0, 200000)}\n\n(Shortened: the rest of the PDF was left out.)` : r.text;
        attach({ kind: 'text', name, size: file.size, text: `${text}${r.pagesRead < r.pages ? `\n\n(Only the first ${r.pagesRead} of ${r.pages} pages were read.)` : ''}` });
      } else if (/\.(docx|docm|pptx|xlsx|xlsm|xls|ods)$/i.test(name)) {
        // 4.0: Word, Excel and PowerPoint text, read on this computer.
        const where = desktop?.pathForFile(file);
        if (!where) { toast(`Save ${name} to a folder first, then attach it from there.`); continue; }
        const r = await desktop.docs.text(where);
        attach({ kind: 'text', name, size: file.size, text: r.text });
      } else {
        if (file.size > MAX_TEXT_FILE) { toast(`${name} is over 512 KB. Attach a smaller text file or paste the part you need.`); continue; }
        const text = await readAs(file, 'readAsText');
        if (String(text).includes('\u0000') || /\.(docx?|xlsx?|pptx?|zip|exe)$/i.test(name)) { toast(`${name} isn't a plain text file. Word and PowerPoint files: save as PDF and attach that. Spreadsheets: add them under Data.`); continue; }
        attach({ kind: 'text', name, size: file.size, text: String(text) });
      }
    } catch (error) { toast(`Could not read ${name}: ${cleanError(error) || 'the file could not be opened'}`); }
  }
  renderAttachments();
}

// ---------- screen actions ----------
let activeScreenApproval = null, focusBeforeApproval = null;
function approvalClosed() { activeScreenApproval = null; $('#screenActionModal').classList.add('hidden'); if (focusBeforeApproval?.isConnected) focusBeforeApproval.focus(); focusBeforeApproval = null; }
function resolveScreenApproval(approved) { if (!activeScreenApproval) return; desktop.resolveScreenAction(activeScreenApproval.id, approved); approvalClosed(); if (typeof VoiceEngine !== 'undefined') VoiceEngine.cancelApproval(); }
if (desktop) {
  desktop.onScreenAction(request => {
    activeScreenApproval = request;
    $('#screenActionTitle').textContent = request.title; $('#screenActionDetail').textContent = request.detail;
    const risk = ['low', 'medium', 'high'].includes(request.risk) ? request.risk : 'medium';
    $('#screenActionRisk').textContent = `${risk[0].toUpperCase()}${risk.slice(1)} risk`; $('#screenActionRisk').className = `risk-tag r-${risk}`;
    $('#screenActionPreview').textContent = request.preview || ''; $('#screenActionPreview').classList.toggle('hidden', !request.preview);
    $('#screenActionShot').classList.toggle('hidden', !request.image);
    if (request.image) $('#screenActionImage').src = `data:image/jpeg;base64,${request.image}`;
    const marker = $('#screenActionCrosshair');
    if (Number.isInteger(request.x) && Number.isInteger(request.y)) { marker.style.left = `${request.x / request.width * 100}%`; marker.style.top = `${request.y / request.height * 100}%`; marker.classList.remove('hidden'); }
    else marker.classList.add('hidden');
    // 4.1: never the approve button: Enter or Space while you were typing would have said yes to something you had not read.
    const dialog = $('#screenActionModal .screen-action-dialog'); dialog.tabIndex = -1;
    if (!$('#screenActionModal').contains(document.activeElement)) focusBeforeApproval = document.activeElement;
    $('#screenActionModal').classList.remove('hidden'); (risk === 'high' ? $('#cancelScreenAction') : dialog).focus();
    // In voice mode the question is also asked out loud; a spoken yes or no answers it (a click still works).
    if (state.voiceActive && typeof VoiceEngine !== 'undefined') VoiceEngine.askApproval({ summary: request.detail, title: request.title, risk }).then(answer => { if (answer !== null && activeScreenApproval?.id === request.id) resolveScreenApproval(answer); });
  });
  desktop.onScreenActionCancel(request => { if (activeScreenApproval?.id !== request.id) return; approvalClosed(); if (typeof VoiceEngine !== 'undefined') VoiceEngine.cancelApproval(); });
  desktop.onActivity(activity => { if (state.activityChat) state.activityLog.push(activity); const line = state.activityLine; if (line && state.activityChat === state.active) line.textContent = state.activityLog.join('\n'); });
  desktop.onPullProgress(progress => {
    if (progress.status === 'success') return;
    state.pulls.set(progress.name, progress);
    updatePullRow(progress.name);
  });
}

// ---------- workspace ----------
function updateWorkspaceUI() {
  const active = !!state.workspace;
  $('#chooseWorkspace').classList.toggle('hidden', active); $('#workspaceActive').classList.toggle('hidden', !active); $('#workspaceHint').classList.toggle('hidden', active);
  if (active) { $('#workspacePath').textContent = state.workspace; $('#workspacePath').title = state.workspace; $('#workspaceModalPath').textContent = state.workspace; }
  updateComposerHint();
}
function renderWorkspaceFiles() {
  const host = $('#workspaceFileList'); host.innerHTML = '';
  if (!state.files.length) { host.innerHTML = '<div class="chat-empty">This folder has no visible files.</div>'; return; }
  for (const file of state.files) {
    const button = document.createElement('button');
    button.className = file.directory ? 'directory' : '';
    button.textContent = (file.directory ? '▸ ' : '') + file.path; button.title = file.path;
    if (!file.directory) button.onclick = () => openWorkspaceFile(file.path, button);
    host.append(button);
  }
}
async function refreshWorkspace(chatId = state.active) {
  if (!desktop || !chatId) return;
  try {
    const data = await desktop.getWorkspace(chatId);
    if (state.active !== chatId) return;
    state.workspace = data.path || null; state.files = data.files || [];
    const chat = state.chats.find(c => c.id === chatId);
    if (chat && chat.workspace !== state.workspace) { chat.workspace = state.workspace; persist(); }
    updateWorkspaceUI(); renderWorkspaceFiles();
  } catch { toast('Could not load this chat’s workspace'); }
}
async function openWorkspaceFile(filePath, button) {
  const chatId = state.active;
  if (state.currentFile && $('#fileContents').value !== state.originalFile && !window.confirm('Discard unsaved changes to ' + state.currentFile + '?')) return;
  try {
    const content = await desktop.readFile(chatId, filePath);
    if (state.active !== chatId) return;
    state.currentFile = filePath; state.originalFile = content;
    $('#fileName').textContent = filePath; $('#fileContents').value = content; $('#fileContents').disabled = false; $('#saveFile').disabled = true;
    $$('.workspace-file-list button').forEach(b => b.classList.remove('active')); button.classList.add('active');
  } catch (error) { toast(error.message || 'Could not open file'); }
}
function closeWorkspaceFile() { state.currentFile = null; state.originalFile = ''; $('#fileName').textContent = 'Select a file to view or edit'; $('#fileContents').value = ''; $('#fileContents').disabled = true; $('#saveFile').disabled = true; $$('.workspace-file-list button').forEach(b => b.classList.remove('active')); }
// 4.1: true when nothing would be lost, or the person says so.
function mayLeaveFile() {
  if (!state.currentFile || $('#fileContents').value === state.originalFile) return true;
  if (!window.confirm(`Close ${state.currentFile} without saving your changes?`)) return false;
  closeWorkspaceFile(); return true;
}
async function saveWorkspaceFile() {
  if (!state.currentFile || !state.active || $('#saveFile').disabled) return;
  const file = state.currentFile, text = $('#fileContents').value;
  try {
    await desktop.writeFile(state.active, file, text, state.originalFile); toast('File saved');
    // What you typed while it was being saved is still to be saved.
    if (state.currentFile === file) { state.originalFile = text; $('#saveFile').disabled = $('#fileContents').value === text; }
  }
  catch (error) { toast(error.message || 'Could not save file'); }
}
function showWorkspace() {
  if (!state.active) { toast('Start a chat before attaching a folder'); return; }
  if (!state.workspace) { toast('Attach a folder to this chat first'); return; }
  $('#workspaceModal').classList.remove('hidden'); $('#workspaceModalPath').textContent = state.workspace; refreshWorkspace(state.active);
}

// ---------- modals ----------
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(modal) {
  if (modal.id === 'dataModal' && typeof mayLeaveDataForm === 'function' && !mayLeaveDataForm()) return;
  if (modal.id === 'workspaceModal' && !modal.classList.contains('hidden') && !mayLeaveFile()) return;
  modal.classList.add('hidden');
  if (modal.id === 'textModal') textDialogDone?.(null);           // Cancel, Esc or the close button
  if (modal.id === 'setupModal') { clearInterval(state.setupTimer); state.setupTimer = null; }
}
// A small in-app dialog that asks for one line of text. Resolves with the text, or null when cancelled.
let textDialogDone = null;
// Suggested names for the assistant, offered as one-click choices when naming it.
function askText(title, value = '', { hint = '', placeholder = '', ok = 'Save', max = 100, picks = [] } = {}) {
  textDialogDone?.(null);
  $('#textModalPicks').innerHTML = picks.map(p => `<button type="button" data-pick="${esc(p)}">${esc(p)}</button>`).join('');
  $('#textModalPicks').classList.toggle('hidden', !picks.length);
  $$('#textModalPicks [data-pick]').forEach(b => b.onclick = () => { $('#textModalInput').value = b.dataset.pick; $('#textModalInput').focus(); });
  $('#textModalTitle').textContent = title; $('#textModalHint').textContent = hint;
  const input = $('#textModalInput'); input.value = value; input.placeholder = placeholder; input.maxLength = max;
  $('#textModalOk').textContent = ok;
  openModal('#textModal'); setTimeout(() => { input.focus(); input.select(); }, 30);
  return new Promise(resolve => { textDialogDone = (result) => { textDialogDone = null; resolve(result); }; });
}
$('#textForm').addEventListener('submit', e => { e.preventDefault(); const value = $('#textModalInput').value; const done = textDialogDone; textDialogDone = null; closeModal($('#textModal')); done?.(value); });
function topModal() { return $$('.help-modal:not(.hidden):not(.as-page), .workspace-modal:not(.hidden)').pop(); }
$$('[data-close-modal]').forEach(b => b.onclick = () => closeModal(b.closest('.help-modal')));
// Beside the window closes it, but only when the press began there too: selecting text and letting go outside does not (4.1).
let pressedOn = null;
document.addEventListener('mousedown', e => { pressedOn = e.target; }, true);
function besideDialog(e, modal) { return e.target === modal && (!e.isTrusted || pressedOn === modal); }
$$('.help-modal, .workspace-modal').forEach(m => m.addEventListener('click', e => { if (besideDialog(e, m)) closeModal(m); }));

// ---------- setup ----------
function switchTab(tab) {
  $$('#setupModal [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $$('#setupModal [data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== tab));
  if (tab === 'models') (typeof refreshModelsScreen === 'function' ? refreshModelsScreen() : renderModelsTab());
  if (tab === 'deploy') loadFullScript();
}
function openSetup(tab = 'ollama') {
  openModal('#setupModal'); switchTab(tab); refreshSetup();
  clearInterval(state.setupTimer);
  state.setupTimer = setInterval(() => { if (!state.setup?.reachable || !state.setup?.modelCount) refreshSetup(); }, 4000);
}
async function refreshSetup() {
  let status;
  if (desktop) status = await desktop.setupStatus().catch(() => null);
  else {
    let version = null; try { version = (await (await fetch(API + '/api/version')).json()).version; } catch {}
    status = { host: API, local: true, reachable: !!version, version, modelCount: state.models.length, installed: !!version, winget: false, memoryGB: null };
  }
  if (!status) return;
  const wasReady = state.setup?.reachable && state.setup?.modelCount;
  state.setup = status;
  renderSetupStatus();
  if ((status.reachable && !state.connected) || (status.reachable && status.modelCount !== state.models.length)) loadModels();
  if (!wasReady && status.reachable && status.modelCount) clearInterval(state.setupTimer);
}
function renderSetupStatus() {
  const s = state.setup; if (!s) return;
  const card = $('#setupStatusCard');
  let icon = '✓', title, detail, kind = 'ok';
  if (s.reachable && s.modelCount) { title = 'Ready to chat'; detail = `Ollama ${s.version} is running with ${s.modelCount} model${s.modelCount === 1 ? '' : 's'}.`; }
  else if (s.reachable) { icon = '↓'; kind = 'warn'; title = 'Almost there: download a model'; detail = `Ollama ${s.version} is running but has no models yet.`; }
  else if (!s.local) { icon = '!'; kind = 'error'; title = 'Can’t reach the Ollama server'; detail = `No answer from ${s.host}. Check that the server PC is on and Ollama allows network access, or change the address in Settings.`; }
  else if (s.installed) { icon = '▶'; kind = 'warn'; title = 'Ollama is installed but not running'; detail = 'Press Start Ollama below.'; }
  else { icon = '!'; kind = 'error'; title = 'Ollama is not installed'; detail = 'Install it below. It’s free and takes about two minutes.'; }
  card.className = `status-card ${kind}`;
  card.querySelector('.status-icon').textContent = icon;
  card.querySelector('strong').textContent = title;
  card.querySelector('small').textContent = detail;
  const mark = (id, done, current) => { const el = $(id); el.classList.toggle('done', done); el.classList.toggle('current', !done && current); };
  const installed = s.installed || s.reachable;
  mark('#stepInstall', installed, !installed);
  mark('#stepRun', s.reachable, installed && !s.reachable);
  mark('#stepModel', !!s.modelCount, s.reachable && !s.modelCount);
  $('#stepInstall').classList.toggle('hidden', !s.local);
  $('#stepRun').classList.toggle('hidden', !s.local);
  $('#installOllamaBtn').textContent = s.winget ? 'Install Ollama' : 'Get the installer';
  $('#installOllamaBtn').disabled = installed;
  $('#startOllamaBtn').disabled = !installed || s.reachable;
  $('#stepModelText').textContent = s.modelCount ? `${s.modelCount} model${s.modelCount === 1 ? ' is' : 's are'} downloaded. You can add more any time.` : 'You need at least one model to chat. Pick one in the Models tab; it downloads inside this app.';
  $('#setupHostNote').textContent = s.local ? `Connecting to ${s.host}. To use Ollama on another computer, change the address in Settings.` : `Using the Ollama server at ${s.host} (set in Settings).`;
  $('#setupFooterNote').textContent = s.appVersion ? `Overwatch ${s.appVersion}` : '';
}
function renderSetupBanner() {
  const banner = $('#setupBanner');
  const show = !state.connected || !state.models.length;
  banner.classList.toggle('hidden', !show);
  if (!show) return;
  $('#setupBannerTitle').textContent = state.connected ? 'No models downloaded yet' : 'Ollama is not running';
  $('#setupBannerText').textContent = state.connected ? 'Download a model to start chatting. It takes a few minutes.' : 'Ollama runs the AI on this computer. Setup installs or starts it for you.';
  $('#setupBannerBtn').textContent = state.connected ? 'Choose a model' : 'Open setup';
  $('#setupBannerBtn').onclick = () => openSetup(state.connected ? 'models' : 'ollama');
}
async function loadFullScript() {
  if (state.scriptLoaded || !desktop) return;
  try { $('#fullScript').textContent = await desktop.getScript('install-for-someone.ps1'); state.scriptLoaded = true; }
  catch { $('#fullScript').textContent = 'The script file is missing from this build. See the scripts folder in the project.'; }
}

// ---------- settings ----------
async function openSettings() {
  if (!desktop) { toast('Settings are available in the desktop app'); return; }
  const s = await desktop.getSettings();
  $('#setHost').value = s.host || ''; $('#setHost').placeholder = s.defaultHost;
  $('#setSystem').value = s.systemPrompt || '';
  $('#corePrinciples').textContent = s.corePrinciples || '';
  $('#setTemperature').value = s.temperature === null ? '' : String(s.temperature);
  if (s.temperature !== null && !$('#setTemperature').value) { $('#setTemperature').append(new Option(`${s.temperature} · custom`, String(s.temperature))); $('#setTemperature').value = String(s.temperature); }
  $('#setContext').value = s.numCtx > 8192 ? String(s.numCtx) : '';
  $('#setKeepAlive').value = s.keepAlive || '';
  $('#setBankUrl').value = s.bankUrl || '';
  for (const [id, key] of FEATURE_FIELDS) $(id).checked = ['debugLog', 'reduceMotion', 'leanMode'].includes(key) ? s[key] === true : s[key] !== false;
  desktop.data.savedTables().then(u => { $('#savedTablesNote').textContent = u.chats ? `Saved now: ${u.chats} chat${u.chats === 1 ? '' : 's'}, ${(u.bytes / 1048576).toFixed(1)} MB.` : ''; }).catch(() => {});
  const info = await desktop.appInfo();
  $('#appVersionNote').textContent = `Overwatch ${info.version} · data folder: ${info.dataFolder}`;
  renderBackups(); showSettingsTab('general');
  settingsOpened = settingsForm();
  openModal('#settingsModal');
}
// 4.1: what is on the form, to know if leaving it would lose something.
let settingsOpened = '';
function settingsForm() { return JSON.stringify([...['#setHost', '#setSystem', '#setTemperature', '#setContext', '#setKeepAlive', '#setBankUrl'].map(id => $(id).value), ...FEATURE_FIELDS.map(([id]) => $(id).checked)]); }
function settingsUnsaved() { return !$('#settingsModal').classList.contains('hidden') && !!settingsOpened && settingsForm() !== settingsOpened; }
// ---------- chat history: automatic backups, restore, clear ----------
const BACKUP_REASON = { 'before-delete': 'before a delete', 'before-clear': 'before clearing', auto: 'automatic' };
function whenText(time) {
  const d = new Date(time), mins = Math.round((Date.now() - time) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
async function renderBackups() {
  const list = await desktop.chatBackups().catch(() => []);
  const f = state.features || {};
  const when = [f.backupBeforeDelete !== false && 'before any delete or clear', f.backupTimed !== false && 'every 10 minutes while you chat'].filter(Boolean).join(', and ');
  $('#backupSummary').textContent = `${state.chats.length} chat${state.chats.length === 1 ? '' : 's'} now. ${list.length ? `${list.length} backup${list.length === 1 ? '' : 's'} kept (the newest 20).` : 'No backups yet.'} ${when ? `Backups are taken ${when}.` : 'Automatic backups are off (Features above).'}`;
  $('#backupList').innerHTML = list.slice(0, 20).map(b => `<div class="backup-row"><span><strong>${esc(whenText(b.time))}</strong><small>${b.chats ?? '?'} chat${b.chats === 1 ? '' : 's'} · ${b.messages ?? '?'} messages · ${esc(BACKUP_REASON[b.reason] || b.reason)}</small></span><button type="button" data-restore-backup="${esc(b.file)}">Restore</button></div>`).join('');
  $$('#backupList [data-restore-backup]').forEach(button => button.onclick = () => restoreBackup(button.dataset.restoreBackup, button));
}
// Restoring merges: chats missing now come back, and a chat that exists in both keeps the longer version.
// Nothing you have now is removed.
async function restoreBackup(file, button) {
  button.disabled = true;
  try {
    const incoming = validChats(await desktop.restoreChatBackup(file));
    let added = 0, longer = 0;
    for (const chat of incoming) {
      const i = state.chats.findIndex(c => c.id === chat.id);
      if (i < 0) { state.chats.push({ ...chat, workspace: null }); added++; }
      else if (chat.messages.length > state.chats[i].messages.length) { state.chats[i] = { ...chat, workspace: state.chats[i].workspace }; longer++; }
    }
    state.chats.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    persist(); renderBackups();
    toast(added || longer ? `Restored ${added} chat${added === 1 ? '' : 's'}${longer ? ` and ${longer} longer version${longer === 1 ? '' : 's'}` : ''}.` : 'Nothing to restore: every chat in that backup is already here.');
  } catch (e) { toast(cleanError(e)); }
  button.disabled = false;
}
$('#clearAllChats').onclick = async () => {
  if (!state.chats.length) { toast('There are no chats to clear.'); return; }
  if (!window.confirm(`Clear all ${state.chats.length} chats?\n\n${state.features?.backupBeforeDelete === false ? 'The backup before clearing is switched off, so this cannot be undone.' : 'A backup is kept first, so you can bring them back from Settings → Chat history.'}`)) return;
  try {
    clearTimeout(saveTimer);
    await desktop.clearChats();
    state.chats = []; newChat(); clearChatDrafts(); renderChatList(); renderBackups();
    toast(state.features?.backupBeforeDelete === false ? 'All chats cleared.' : 'All chats cleared. A backup was kept.');
  } catch (e) { toast(cleanError(e)); }
};
$('#openBackups').onclick = () => desktop.openChatBackups();
// ---------- 3.11.1: everything in one backup file; back up, then clear; restore ----------
const backupNote = (text) => { const n = $('#backupEverythingNote'); if (n) n.textContent = text; };
async function backupEverything() {
  try {
    toast('Backing up…');
    const r = await desktop.backup.create(window.__backupFolder);
    const msg = `Backed up ${r.counts.chats} chat${r.counts.chats === 1 ? '' : 's'} and ${r.counts.images} picture${r.counts.images === 1 ? '' : 's'} to ${r.file.split(/[\\/]/).pop()} (${formatBytes(r.bytes)}).`;
    backupNote(msg); toast(msg);
    return r;
  } catch (e) { toast(cleanError(e)); return null; }
}
async function backupAndClear() {
  let c; try { c = await desktop.backup.counts(); } catch (e) { toast(cleanError(e)); return; }
  if (!c.chats && !c.images) { toast('There are no chats or pictures to clear.'); return; }
  if (!window.confirm(`Back up everything, then clear ${c.chats} chat${c.chats === 1 ? '' : 's'} and ${c.images} generated picture${c.images === 1 ? '' : 's'}?\n\nThe backup goes to ${c.folder} and is checked first; nothing is cleared if it fails. Your memory, lessons, skills, settings, email and models stay.`)) return;
  try {
    clearTimeout(saveTimer);
    toast('Backing up, then clearing…');
    const r = await desktop.backup.clear(window.__backupFolder);
    state.chats = []; newChat(); clearChatDrafts(); renderChatList(); renderBackups();
    if (typeof imgState !== 'undefined') { imgState.gallery = []; if (shell?.page === 'images') renderImages(); }
    const msg = `Cleared ${r.cleared.chats} chat${r.cleared.chats === 1 ? '' : 's'} and ${r.cleared.pictures} picture${r.cleared.pictures === 1 ? '' : 's'}. The backup is ${r.backup.file.split(/[\\/]/).pop()}.`;
    backupNote(msg); toast(msg);
  } catch (e) { toast(cleanError(e)); }
}
// Restoring adds: chats missing now come back (a chat in both keeps the longer version), and pictures missing from the
// gallery are added. A backup of what is here now is made first.
async function restoreEverything() {
  try {
    const r = await desktop.backup.restore(window.__restoreFile);
    if (!r) return;
    let added = 0;
    for (const chat of validChats(r.chats)) {
      const i = state.chats.findIndex(x => x.id === chat.id);
      if (i < 0) { state.chats.push({ ...chat, workspace: null }); added++; }
      else if (chat.messages.length > state.chats[i].messages.length) state.chats[i] = { ...chat, workspace: state.chats[i].workspace };
    }
    state.chats.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    persist(); renderChatList(); renderBackups();
    if (shell?.page === 'images') renderImages();
    const msg = `Restored ${added} chat${added === 1 ? '' : 's'} and ${r.pictures} picture${r.pictures === 1 ? '' : 's'} from ${r.from}.`;
    backupNote(msg); toast(msg);
  } catch (e) { toast(cleanError(e)); }
}
$('#backupEverything').onclick = backupEverything;
$('#backupAndClear').onclick = backupAndClear;
$('#restoreEverything').onclick = restoreEverything;
$('#openBackupFolder').onclick = () => desktop.backup.openFolder();
// Settings tabs: General (the form); Actions and Memory apply at once, so Save is hidden there.
function showSettingsTab(tab) {
  $$('#settingsTabs [data-settings-tab]').forEach(b => b.classList.toggle('active', b.dataset.settingsTab === tab));
  $('#settingsForm').classList.toggle('hidden', tab !== 'general');
  $('#actionsPane').classList.toggle('hidden', tab !== 'actions');
  $('#memoryPane').classList.toggle('hidden', tab !== 'memory');
  if (tab === 'memory') renderMemory();
  $('#settingsSave').classList.toggle('hidden', tab !== 'general');
  $('#settingsCancel').textContent = tab === 'general' ? 'Cancel' : 'Done';
  $('#settingsFooterNote').textContent = tab === 'actions' ? 'Changes here apply at once.' : '';
  if (tab === 'actions') renderActions();
}
$$('#settingsTabs [data-settings-tab]').forEach(b => b.onclick = () => showSettingsTab(b.dataset.settingsTab));
// ---------- memory: what the assistant remembers about you ----------
// A lasting fact in your message is offered for saving; nothing is stored without Save.
async function offerMemory(text) {
  const offer = await desktop.memory.propose(text).catch(() => null);
  const box = $('#memoryOffer');
  if (!offer) { box.classList.add('hidden'); return; }
  const forget = offer.kind === 'forget';
  box.innerHTML = `<span class="memory-offer-label">${forget ? 'Forget this?' : 'Remember this?'}</span><input id="memoryOfferText" value="${esc(offer.text)}" maxlength="240" ${forget ? 'readonly' : ''} aria-label="What to ${forget ? 'forget' : 'remember'}"><button type="button" class="primary" id="memoryOfferYes">${forget ? 'Forget' : 'Save'}</button><button type="button" class="secondary" id="memoryOfferNo">No</button>`;
  box.classList.remove('hidden');
  $('#memoryOfferNo').onclick = () => box.classList.add('hidden');
  $('#memoryOfferYes').onclick = async () => {
    try {
      if (forget) await desktop.memory.remove(offer.id); else await desktop.memory.add($('#memoryOfferText').value);
      box.classList.add('hidden'); toast(forget ? 'Forgotten' : 'Saved. Your assistant will remember it in every chat.');
    } catch (e) { toast(cleanError(e)); }
  };
}
async function renderMemory() {
  const list = await desktop.memory.list();
  $('#memoryList').innerHTML = list.length ? list.map(f => `<div class="memory-row"><input value="${esc(f.text)}" maxlength="240" data-memory-id="${esc(f.id)}" aria-label="Remembered fact"><button type="button" class="link-btn danger-link" data-memory-del="${esc(f.id)}">Delete</button></div>`).join('') : '<div class="empty-note">Nothing saved yet.</div>';
  $$('[data-memory-id]').forEach(i => i.onchange = async () => { try { await desktop.memory.update(i.dataset.memoryId, i.value); toast('Changed'); } catch (e) { toast(cleanError(e)); renderMemory(); } });
  $$('[data-memory-del]').forEach(b => b.onclick = async () => { await desktop.memory.remove(b.dataset.memoryDel); renderMemory(); });
  // Tidy-up: duplicates and conflicts are suggested, never changed for you.
  const tidy = await desktop.memory.tidy().catch(() => []);
  $('#memoryTidy').classList.toggle('hidden', !tidy.length);
  $('#memoryTidy').innerHTML = tidy.length ? `<h4>Tidy up (${tidy.length})</h4>${tidy.map((t, i) => `<div class="tidy-row"><span>${t.type === 'duplicate' ? 'The same thing twice' : `Two answers about ${esc(t.about)}`}: ${t.texts.map(x => `“${esc(x)}”`).join(' and ')}</span><span class="tidy-actions"><button type="button" class="secondary" data-tidy-keep="${i}">Keep “${esc(t.texts[t.ids.indexOf(t.keep)].slice(0, 40))}”</button><button type="button" class="link-btn" data-tidy-both="${i}">Keep both</button></span></div>`).join('')}` : '';
  $$('[data-tidy-keep]').forEach(b => b.onclick = async () => { const t = tidy[Number(b.dataset.tidyKeep)]; for (const id of t.ids) if (id !== t.keep) await desktop.memory.remove(id); toast('Tidied'); renderMemory(); });
  $$('[data-tidy-both]').forEach(b => b.onclick = () => { b.closest('.tidy-row').remove(); if (!$('#memoryTidy .tidy-row')) $('#memoryTidy').classList.add('hidden'); });
  const st = await desktop.memory.contextStatus?.().catch(() => null);
  $('#memoryStatus').textContent = `${list.length} fact${list.length === 1 ? '' : 's'} in MEMORY.md${st ? ` · ${st.chats} finished chat${st.chats === 1 ? '' : 's'} and ${st.docs} long document${st.docs === 1 ? '' : 's'} summarised (${st.refined} refined by a local model${st.waiting ? `, ${st.waiting} waiting for a quiet moment` : ''})` : ''}.`;
}
$('#memoryOpenFolder').onclick = () => desktop.memory.openFolder();
$('#memoryAddForm').onsubmit = async (e) => { e.preventDefault(); try { await desktop.memory.add($('#memoryAddInput').value); $('#memoryAddInput').value = ''; renderMemory(); } catch (error) { toast(cleanError(error)); } };
$('#memoryClear').onclick = async () => { if (!window.confirm('Forget everything your assistant remembers about you?\n\nThis cannot be undone.')) return; await desktop.memory.clear(); renderMemory(); toast('Your assistant has forgotten everything it remembered.'); };
// Feature switches (Settings → General → Features). Listen and drafts are applied here; backups and the debug log in the main process.
const FEATURE_FIELDS = [['#setBackupBeforeDelete', 'backupBeforeDelete'], ['#setBackupTimed', 'backupTimed'], ['#setKeepDrafts', 'keepDrafts'], ['#setKeepTables', 'keepTables'], ['#setNewChatsAuto', 'newChatsAuto'], ['#setReduceMotion', 'reduceMotion'], ['#setLeanMode', 'leanMode'], ['#setDebugLog', 'debugLog'], ['#setAdultContent', 'adultContent']];
function applyFeatures(s) {
  if (!s) return;
  // Switches that default to off: they count as on only when saved as on.
  const offByDefault = ['debugLog', 'reduceMotion', 'leanMode'];
  state.features = Object.fromEntries(FEATURE_FIELDS.map(([, key]) => [key, offByDefault.includes(key) ? s[key] === true : s[key] !== false]));
  applyMotion();
  if (!state.features.keepDrafts) { try { localStorage.removeItem(DRAFTS_KEY); } catch {} }
}
$('#setKeepTables').onchange = (e) => { if (!e.target.checked && !window.confirm('Stop keeping API and image tables?\n\nThe saved copies are deleted when you press Save. Tables in open chats last until the app closes.')) e.target.checked = true; };
$('#openDebugLog').onclick = () => desktop.openDebugLog().catch(e => toast(cleanError(e)));
$('#setBackupBeforeDelete').onchange = (e) => { if (!e.target.checked && !window.confirm('Turn off the backup before deleting or clearing?\n\nWithout it, deleted or cleared chats cannot be brought back.')) e.target.checked = true; };
// Reduce motion: the switch, or Windows' "show animations" turned off.
const osReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function applyMotion() {
  const lean = !!state.features?.leanMode;
  document.body.classList.toggle('lean', lean);
  document.body.classList.toggle('calm', lean || !!state.features?.reduceMotion || osReducedMotion.matches);
}
osReducedMotion.addEventListener?.('change', applyMotion);
// Decorative animation pauses while the window is not in front (it costs drawing time and nobody is looking).
addEventListener('blur', () => document.body.classList.add('app-inactive'));
addEventListener('focus', () => document.body.classList.remove('app-inactive'));
async function openSettingsTab(tab) { await openSettings(); showSettingsTab(tab); }

// ---------- Settings → Actions: what the assistant may do outside the app (4.1 beta 5: no switches; every action approved) ----------
async function refreshActions() {
  try { state.actions = await desktop.actions.get(); } catch { state.actions = null; }
  document.dispatchEvent(new CustomEvent('actions-changed'));
  return state.actions;
}
const LOG_SHOWN = 100;
const ACTION_KIND = { api: 'API', screen: 'Screen', plan: 'Plan', email: 'Email', whatsapp: 'WhatsApp' };
async function renderActions() {
  const a = await refreshActions();
  if (!a) return;
  // Grouped, with what each one does: asks before every action, or (for reading) logged.
  let lastGroup = '';
  $('#actionSwitches').innerHTML = a.switches.map(s => `${s.group && s.group !== lastGroup ? `<h4 class="act-group">${esc(lastGroup = s.group)}</h4>` : ''}<div class="act-switch on"><span class="act-text"><strong>${esc(s.title)}</strong><small>${esc(s.detail)}</small></span><span class="act-mode">${s.mode === 'asks' ? 'Asks each time' : 'Logged'}</span></div>`).join('');
  $('#actionLocked').innerHTML = a.locked.map(l => `<div class="act-lock-row">${icon('lock')}<span><strong>${esc(l.title)}</strong><small>${esc(l.detail)}</small></span></div>`).join('');
  const log = await desktop.actions.log().catch(() => []);
  $('#actionLog').innerHTML = log.length ? log.slice(0, LOG_SHOWN).map(e => {
    const kind = !e.allowed ? 'no' : /^Done/.test(e.reason || '') ? 'done' : 'ok';
    return `<div class="act-log-row ${kind}"><span class="act-log-kind">${esc(ACTION_KIND[e.kind] || 'Action')}</span><span class="act-log-main"><strong>${esc(e.destination)}</strong><small>${esc(e.reason)}</small></span><time>${esc(whenText(new Date(e.time).getTime()))}</time></div>`;
  }).join('') + (log.length > LOG_SHOWN ? `<div class="empty-note">The newest ${LOG_SHOWN} of ${log.length} are shown.</div>` : '') : '<div class="empty-note">No actions yet. Approvals, refusals and results will be listed here.</div>';
}
$('#settingsForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const wasLean = !!state.features?.leanMode;
    const saved = await desktop.saveSettings({ host: $('#setHost').value, systemPrompt: $('#setSystem').value, temperature: $('#setTemperature').value === '' ? null : Number($('#setTemperature').value), numCtx: $('#setContext').value ? Number($('#setContext').value) : null, keepAlive: $('#setKeepAlive').value, bankUrl: $('#setBankUrl').value, ...Object.fromEntries(FEATURE_FIELDS.map(([id, key]) => [key, $(id).checked])) });
    applyFeatures(saved); settingsOpened = '';
    // The graphics-card part of the lean profile needs a restart.
    if (!!saved.leanMode !== wasLean && window.confirm(saved.leanMode ? 'Restart Overwatch now so it stops using the graphics card?\n\nIts graphics memory then goes to your AI models. You can also restart later.' : 'Restart Overwatch now so it uses the graphics card again?')) { desktop.relaunch(); return; }
    applyAssistantName();
    closeModal($('#settingsModal')); toast('Settings saved'); loadModels();
  } catch (error) { toast(String(error.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
});
$('#testHost').onclick = async () => {
  const button = $('#testHost'); button.disabled = true; button.textContent = 'Testing…';
  const result = await desktop.testHost($('#setHost').value).catch(e => ({ ok: false, error: e.message }));
  button.disabled = false; button.textContent = 'Test';
  toast(result.ok ? `Connected to Ollama ${result.version} at ${result.host}` : `No connection to ${result.host || 'that address'}: ${result.error}`);
};
$('#openDataFolder').onclick = () => desktop?.openDataFolder();
$('#exportAllChats').onclick = async () => {
  const path = await desktop.exportFile(`Overwatch-chats-${localDay()}`, JSON.stringify(state.chats, null, 2), 'json').catch(e => { toast(e.message); return null; });
  if (path) toast(`Backed up ${state.chats.length} chats to ${path}`);
};
$('#importChats').onclick = () => $('#importInput').click();
$('#importInput').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const incoming = validChats(JSON.parse(await file.text()));
    const known = new Set(state.chats.map(c => c.id));
    const added = incoming.filter(c => !known.has(c.id)).map(c => ({ ...c, workspace: null }));
    state.chats.push(...added); persist();
    toast(added.length ? `Restored ${added.length} chat${added.length === 1 ? '' : 's'}` : 'Those chats are already here');
  } catch { toast('That file is not an Overwatch backup'); }
};

// ---------- event wiring ----------
if (!desktop) { $$('[data-action="data"], [data-action="folder"], [data-action="screen"]').forEach(b => b.classList.add('hidden')); $('#workspaceBox').classList.add('hidden'); $('#captureScreen').classList.add('hidden'); $('#openSettings').classList.add('hidden'); }
$('#captureScreen').onclick = async () => {
  const at = state.chatSwitch;
  try { const capture = await desktop.captureScreen(); if (!capture) return; if (at !== state.chatSwitch) { toast('The screen was not attached: you opened another chat.'); return; } state.pendingScreen = capture; renderScreenAttachment(); toast('Screen attached. Add a request and send it.'); }
  catch (error) { toast(error.message || 'Could not capture the screen'); }
};
$('#removeScreen').onclick = () => { state.pendingScreen = null; renderScreenAttachment(); };
$('#attachFile').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('#prompt').addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
let dragDepth = 0;
window.addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('#dropOverlay').classList.remove('hidden'); } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropOverlay').classList.add('hidden'); });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('#dropOverlay').classList.add('hidden'); if (e.dataTransfer?.files?.length) addFiles([...e.dataTransfer.files]); });

$('#approveScreenAction').onclick = () => resolveScreenApproval(true);
$('#cancelScreenAction').onclick = () => resolveScreenApproval(false);
$('#screenActionModal').addEventListener('click', e => { if (besideDialog(e, $('#screenActionModal'))) resolveScreenApproval(false); });

$('#helpBtn').onclick = () => openModal('#helpModal');
$('#openSetup').onclick = () => openSetup(state.connected && state.models.length ? 'models' : 'ollama');
$('#openSettings').onclick = openSettings;
$$('#setupModal [data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$$('[data-goto-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.gotoTab));
$('#setupRecheck').onclick = async () => {
  $('#setupRecheck').textContent = 'Checking…'; $('#setupRecheck').disabled = true;
  try { await refreshSetup(); await loadModels(); toast(`Checked: ${$('#setupStatusCard strong')?.textContent || 'done'}`); }
  finally { $('#setupRecheck').textContent = 'Check again'; $('#setupRecheck').disabled = false; }
};
// The logo goes back to the start screen (a new chat).
$('.brand').addEventListener('click', e => { e.preventDefault(); newChat(); });
$('#installOllamaBtn').onclick = async () => {
  try {
    const result = await desktop.installOllama();
    if (result === 'started') toast('A PowerShell window is installing Ollama. This page updates when it finishes.');
    if (result === 'browser') toast('The Ollama download page opened in your browser. Run the installer, then come back.');
  } catch (e) { toast(e.message); }
};
$('#startOllamaBtn').onclick = async () => {
  const button = $('#startOllamaBtn'); button.disabled = true; button.textContent = 'Starting…';
  try { await desktop.startOllama(); toast('Ollama is running'); await loadModels(); }
  catch (e) { toast(String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  button.textContent = 'Start Ollama'; refreshSetup();
};
$('#saveKitBtn').onclick = async () => {
  try { const folder = await desktop.saveInstallKit(); if (folder) toast(`Install kit saved to ${folder}. Add the setup .exe to it.`); }
  catch (e) { toast(e.message); }
};
$('#fullScriptDetails').addEventListener('toggle', loadFullScript);

document.addEventListener('click', e => {
  const copy = e.target.closest('.copy-btn');
  if (copy) { const code = copy.closest('.code-block, .script')?.querySelector('code'); if (code) copyText(code.textContent, copy); }
  if (!e.target.closest('.chat-row')) $$('.chat-popup').forEach(menu => menu.classList.add('hidden'));
  if (!e.target.closest('.model-wrap')) $('#modelMenu').classList.add('hidden');
});
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!$('#workspaceModal').classList.contains('hidden') && !mayLeaveFile()) return; if (typeof shell !== 'undefined' && shell.page === 'home' && $('#homeAskInput')) { $('#homeAskInput').focus(); NovaOrb?.kick(1); } else newChat(); }
  if (mod && e.key === ',') { e.preventDefault(); openSettings(); }
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'f' && !topModal()) { e.preventDefault(); $('#sidebar').classList.remove('collapsed'); $('#chatSearch')?.focus(); }
  if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); $('#collapse')?.click(); }
  if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); $('#contextToggle').click(); }
  if (mod && e.shiftKey && e.code === 'Space') { e.preventDefault(); if (!document.body.classList.contains('fn-off-voice')) $('#voiceBtn').click(); }
  if (mod && e.key.toLowerCase() === 's' && !$('#workspaceModal').classList.contains('hidden')) { e.preventDefault(); saveWorkspaceFile(); }
  if (e.key === 'Escape') {
    if (activeScreenApproval) { resolveScreenApproval(false); return; }
    if (!$('#modelMenu').classList.contains('hidden')) { $('#modelMenu').classList.add('hidden'); return; }
    const modal = topModal(); if (modal) closeModal(modal);
  }
});

$('#chooseWorkspace').onclick = async () => {
  try {
    if (!state.active) { state.active = crypto.randomUUID(); state.chats.unshift({ id: state.active, title: 'New chat', messages: [], model: state.model, workspace: null, updated: Date.now() }); renderChatList(); }
    const chatId = state.active;
    const data = await desktop.chooseWorkspace(chatId); if (!data) return;
    const chat = state.chats.find(c => c.id === chatId); if (chat) chat.workspace = data.path;
    if (state.active !== chatId) { persist(); toast('Folder attached to that chat'); return; }
    state.workspace = data.path; state.files = data.files || []; closeWorkspaceFile();
    persist(); updateWorkspaceUI(); renderWorkspaceFiles(); $('#workspaceModal').classList.remove('hidden');
    toast(capabilitiesOf(state.model).includes('tools') ? 'Folder attached. Ask the assistant to read or change files.' : 'Folder attached. Pick a model tagged “tools” for file actions.');
  } catch (error) { toast(error.message || 'Could not choose a folder'); }
};
$('#browseFiles').onclick = showWorkspace;
$('#openWorkspaceFolder').onclick = () => state.active && desktop?.openWorkspaceFolder(state.active);
$('#closeWorkspace').onclick = () => closeModal($('#workspaceModal'));
$('#removeWorkspace').onclick = async () => {
  if (!desktop || !state.active || !mayLeaveFile()) return;
  const chatId = state.active;
  try { await desktop.removeWorkspace(chatId); } catch (error) { toast(cleanError(error)); return; }
  const chat = state.chats.find(c => c.id === chatId); if (chat) chat.workspace = null;
  persist(); toast('Folder detached from this chat');
  if (state.active !== chatId) return;
  state.workspace = null; state.files = []; closeWorkspaceFile(); updateWorkspaceUI(); $('#workspaceModal').classList.add('hidden');
};
$('#fileContents').addEventListener('input', () => { $('#saveFile').disabled = !state.currentFile || $('#fileContents').value === state.originalFile; });
$('#saveFile').onclick = saveWorkspaceFile;

$('#composer').addEventListener('submit', e => { e.preventDefault(); if (state.busy && !state.stopping) { stopGenerating(); return; } sendMessage($('#prompt').value); });
$('#prompt').addEventListener('input', resizePrompt);
$('#conversation').addEventListener('scroll', () => requestAnimationFrame(updateJumpButton), { passive: true });
$('#jumpLatest').onclick = () => { const c = $('#conversation'); c.scrollTo({ top: c.scrollHeight, behavior: 'smooth' }); };
$('#prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); } });
$('#newChat').onclick = newChat;
$('#contextToggle').onclick = () => setContextOpen(!document.body.classList.contains('context-open'));
$('#contextClose').onclick = () => setContextOpen(false);
$('#ctxManageModels').onclick = () => openSetup(state.connected ? 'models' : 'ollama');
$('#ctxModelPick').onclick = (e) => { e.stopPropagation(); if (!state.models.length) { openSetup(state.connected ? 'models' : 'ollama'); return; } $('#modelMenu').classList.toggle('hidden'); };
$$('[data-action]').forEach(b => b.onclick = () => {
  const action = b.dataset.action;
  if (action === 'data') { if (typeof openDataModal === 'function') openDataModal(); }
  else if (action === 'folder') { setContextOpen(true); $('#chooseWorkspace').click(); }
  else if (action === 'screen') $('#captureScreen').click();
  else if (action === 'models') openSetup(state.connected ? 'models' : 'ollama');
});
$('#chatSearch').addEventListener('input', e => { state.search = e.target.value.trim(); renderChatList(); });
$('#refresh').onclick = loadModels;
$('#exportChat').onclick = () => exportChat();
$('#modelPicker').onclick = () => $('#modelMenu').classList.toggle('hidden');
$('#collapse').onclick = () => innerWidth < 701 ? $('#sidebar').classList.remove('open') : $('#sidebar').classList.add('collapsed');
$('#openSidebar').onclick = () => { $('#sidebar').classList.remove('collapsed'); $('#sidebar').classList.toggle('open'); };
$$('[data-prompt]').forEach(b => b.onclick = () => sendMessage(b.dataset.prompt));

// ---------- start ----------
(async function init() {
  let contextPref = null; try { contextPref = localStorage.getItem('ollama-context'); } catch {}
  setContextOpen(contextPref ? contextPref === 'open' : innerWidth >= 1280, false);
  try { localStorage.removeItem('ollama-theme'); } catch {}   // 3.13: dark only
  state.chats = await loadChats();
  if (desktop) desktop.getSettings().then(s => { applyAssistantName(); applyFeatures(s); }).catch(() => {});
  if (desktop) refreshActions();
  renderChatList();
  if (desktop) {
    desktop.appInfo().then(info => { state.appVersion = info.version; $$('[data-app-version]').forEach(el => el.textContent = info.version); }).catch(() => {});
    desktop.activePulls().then(names => names.forEach(n => state.pulls.set(n, { name: n, status: 'Downloading…' }))).catch(() => {});
  }
  await loadModels();
  const lastOpen = state.chats.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
  if (lastOpen && !state.active && !state.busy) openChat(lastOpen.id);   // not over a question asked while starting
  // First run on a new computer: walk the person through setup automatically.
  if ((!state.connected || !state.models.length) && !localStorage.getItem('ollama-ready-once')) openSetup(state.connected ? 'models' : 'ollama');
  $('#prompt').focus();
})();
