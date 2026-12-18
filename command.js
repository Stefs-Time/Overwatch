// The chat page (2.0, trimmed in 3.12): the chat list rows (with status), the header of the open chat, each answer's
// trace, and keyboard shortcuts. 3.12 removed the KPI cards, the model mesh, the list filters and the start-up
// animation.
const cc = {};
const ccFmt = (n) => { n = Number(n) || 0; return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)); };
const CC_STATUS = { running: 'Running', done: 'Done', waiting: 'Needs reply', scheduled: 'Scheduled', idle: 'Ready' };
function ccStatus(chat) {
  if (!chat) return 'idle';
  // While answering: the chat being answered (activityChat is set a moment after the busy flag, so the open chat counts too).
  if (state.busy && (state.activityChat ? state.activityChat === chat.id : state.active === chat.id)) return 'running';
  if (chat.scheduled && !chat.messages.some(m => m.role === 'assistant')) return 'scheduled';
  const last = chat.messages.at(-1);
  if (!last) return 'idle';
  return last.role === 'user' ? 'waiting' : 'done';
}
const ccTaskId = (chat) => chat ? `T-${chat.id.replace(/[^a-f0-9]/gi, '').slice(0, 4).toUpperCase()}` : 'NEW';
const ccLastAnswer = (chat) => [...(chat?.messages || [])].reverse().find(m => m.role === 'assistant');
function ccAgo(t) {
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

// ---------- task queue rows and the task header (called from app.js) ----------
window.ccHooks = {
  taskInner(chat) {
    const s = ccStatus(chat), a = ccLastAnswer(chat);
    const model = a?.model ? baseName(a.model) : chat.model === 'auto' ? 'auto' : chat.model ? baseName(chat.model) : '';
    return `<span class="cc-task-top">${chat.pinned ? icon('pin', 'pin') : ''}<span class="cc-task-name">${esc(chat.title)}</span><span class="cc-badge" data-status="${s}">${CC_STATUS[s]}</span></span>`
      + `<span class="cc-task-sub"><span>${ccTaskId(chat)}</span>${model ? `<span class="cc-model">${esc(model)}</span>` : ''}${chat.dataSources?.length ? '<span>data</span>' : chat.workspace ? '<span>folder</span>' : ''}<span>${ccAgo(chat.updated)}</span></span>`;
  },
  after() { ccTaskHead(); const n = $('#ccQueueCount'); if (n) n.textContent = state.chats.length; },
  busy() { renderChatList(); }
};
function ccTaskHead() {
  const chat = activeChat(), s = ccStatus(chat), a = ccLastAnswer(chat);
  $('#ccTaskId').textContent = ccTaskId(chat);
  $('#ccTaskName').textContent = chat ? chat.title : 'New task';
  const badge = $('#ccTaskStatus'); badge.dataset.status = s; badge.textContent = CC_STATUS[s];
  const meta = [];
  const route = a?.model ? `${a.auto ? 'auto → ' : ''}${baseName(a.model)}` : state.model === 'auto' ? 'auto' : state.model ? baseName(state.model) : '';
  if (route) meta.push(['route', route]);
  if (a?.stats?.tokens) meta.push(['out', `${ccFmt(a.stats.tokens)} tok`]);
  if (a?.stats?.tokensPerSecond) meta.push(['speed', `${a.stats.tokensPerSecond} tok/s`]);
  if (a?.stats?.seconds) meta.push(['time', `${a.stats.seconds}s`]);
  if (chat) meta.push(['turns', String(chat.messages.filter(m => m.role === 'user').length)]);
  $('#ccTaskMeta').innerHTML = meta.map(([k, v]) => `<span class="cc-meta"><b>${esc(k)}</b>${esc(v)}</span>`).join('');
}

// ---------- each answer's trace (the activity lines as a timeline) ----------
function ccKind(line) {
  if (/^Auto →/.test(line)) return 'route';
  if (/hidden instructions|failed|could not|not found|switched off|Stopped|fallback|Switched to/i.test(line)) return 'warn';
  if (/^(Reading|Running|Listing|Searching|Querying|Scanning|Calling|Looking|Opening|Writing|Editing|Checking|Fetching|Starting|Tagging|Copying|Moving|Saving|Asking|Clicking|Typing|Getting|Loading|Describing)/i.test(line)) return 'tool';
  if (/^(Done|Saved|Tagged|Scanned)/i.test(line)) return 'ok';
  return 'info';
}
const CC_KIND = { route: 'ROUTE', tool: 'TOOL', warn: 'WARN', ok: 'DONE', info: 'INFO' };
function ccTrace(el) {
  const text = el.textContent || '';
  if (el.dataset.ccTrace === text) return;
  el.dataset.ccTrace = text;
  el.classList.add('cc-mirrored');
  let list = el.nextElementSibling?.classList.contains('cc-trace') ? el.nextElementSibling : null;
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) { list?.remove(); return; }
  if (!list) { list = document.createElement('ol'); list.className = 'cc-trace'; list.setAttribute('aria-label', 'What happened for this answer'); el.after(list); }
  list.innerHTML = `<li class="cc-trace-head" aria-hidden="true">Trace</li>${lines.map(l => { const k = ccKind(l); return `<li data-kind="${k}"><b>${CC_KIND[k]}</b><span>${esc(l)}</span></li>`; }).join('')}`;
  list.scrollTop = list.scrollHeight;
}
function ccWatchTraces() {
  const host = $('#messages'); if (!host) return;
  let queued = false;
  const run = () => { queued = false; host.querySelectorAll('.file-activity').forEach(ccTrace); };
  // A short timer, not an animation frame: frames do not run while the window is covered, and the trace would stall.
  new MutationObserver(() => { if (!queued) { queued = true; setTimeout(run, 40); } }).observe(host, { childList: true, subtree: true, characterData: true });
  run();
}

// ---------- keyboard: "/" for the command bar, Esc to stop, Ctrl+Shift+D for diagnostics ----------
function ccKeys() {
  addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    const modalOpen = !!document.querySelector('.help-modal:not(.hidden):not(.as-page), .workspace-modal:not(.hidden), .screen-action-modal:not(.hidden)');
    if (e.key === '/' && !typing && !modalOpen && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); $('#prompt').focus(); }
    else if (e.key === 'Escape' && state.busy && !modalOpen && typeof stopGenerating === 'function') { stopGenerating(); }
    else if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) { e.preventDefault(); if (typeof openSystem === 'function') openSystem('system'); }
  });
}

// ---------- wiring ----------
if (desktop) {
  ccWatchTraces(); ccKeys();
  ccTaskHead();
  setInterval(() => { if (!document.hidden) renderChatList(); }, 60000);   // keeps "5m ago" honest
}
