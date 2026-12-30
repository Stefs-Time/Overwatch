// The app shell (3.0): a menu on the left with one page per function, and a simple home page.
//   3.13 (PLAN-4 phase 1): Home is an Ask box with "Needs you" cards; the menu is Home, Chats and 8 desks:
//     Photos, Mail, PC, Code (GitHub, Audit report, Folders as tabs), Create, Documents, Business, Actions.
//   - Pages: Home, Chat, Email, Images, Photos, Data & APIs, Folders (3.2), GitHub, System, Models, Settings.
//     3.12: one layout only (Ultimate and the Specialists page are gone); Learning and Browser have no menu entry:
//     they keep working, and open from Settings → Functions.
//     The windows that used to pop up over the chat (Email, Photos, Data, System, Models, Settings, Specialists)
//     now open as full pages. Their own code is unchanged: openModal/closeModal are routed here.
//   - Functions: Settings → Functions switches each function on or off. Off, it leaves the menu, the home page and
//     the assistant's tools (the main process checks the same switches).
// Loaded last, after every other script.
const shell = { page: 'home', prev: 'home', functions: {}, ready: false };
const FUNCTION_INFO = {
  email: { label: 'Mail', icon: 'mail', what: 'Read, write, reply to, sort and tidy your inboxes, with several accounts side by side.', how: 'Add an account once (Gmail, Outlook, iCloud or your own server). Nothing is sent or deleted without you.' },
  images: { label: 'Create (images)', icon: 'image', what: 'Make pictures from a description, on this computer, on your graphics card.', how: 'Set it up once (a download you start), then describe what you want here or ask in a chat: "draw a…".' },
  photos: { label: 'Photos', icon: 'folder', what: 'Find duplicates, tag, search and sort your photo folders.', how: 'Add a photo folder; scanning and tagging run on this computer. Moving files always asks first.' },
  data: { label: 'Business data & APIs', icon: 'database', what: 'Ask questions about spreadsheets, databases, documents and your own API calls.', how: 'Connect a file, database or API once, then ask about it in any chat.' },
  folders: { label: 'Folders', icon: 'folder', what: 'Choose the folders the assistant may use in any chat: read only, or read and change.', how: 'Add a folder once, then name it in a chat with @. Every change to a file asks you first.' },
  browser: { label: 'Browser', icon: 'globe', what: 'A browser inside the app, with its own profile. The assistant can open, read and fill in pages in it while you watch.', how: 'Type an address on the Browser page. For the assistant: Settings → Actions → Use the built-in browser. Sending or submitting always asks you first.' },
  learning: { label: 'Learning', icon: 'bulb', what: 'What the assistant has learned from your corrections and its own mistakes, and the skills it saved for tasks done well.', how: 'Correct it once ("no, always…") and it keeps the rule. Save a task as a skill from the chat; you approve every skill before it is used.' },
  web: { label: 'Web pages', icon: 'globe', what: 'The assistant reads a web page you name, or opens a link in your own browser.', how: 'What it may do is in Settings → Actions (Read web pages, Open links), each logged or approved.' },
  voice: { label: 'Voice', icon: 'wave', what: 'Talk with the assistant, and the Listen button under answers. Speech is recognised and spoken on this computer.', how: 'Voice in the top bar (Ctrl+Shift+Space).' },
  scheduled: { label: 'Scheduled tasks', icon: 'calendar', what: 'Tasks that run by themselves while the app is open (a morning summary, a weekly check). They can look things up and write; they cannot open, change or send anything.', how: 'Add one on Home (Scheduled tasks → New task). Switched off, none run.' },
  github: { label: 'Code (GitHub)', icon: 'code', what: 'Your repositories: explain code, make changes and open pull requests, always on a new branch.', how: 'Connect once with a fine-grained token. Every push and pull request asks you first, with the diff.' },
  system: { label: 'PC monitor', icon: 'gauge', what: 'See what your PC is doing: processor, memory, graphics card, drives and the models loaded.', how: 'Open it any time; it only reads while it is open.' },
};
const PAGE_DEFS = [
  { id: 'home', label: 'Home', icon: 'sparkle' },
  { id: 'chat', label: 'Chats', icon: 'chat' },
  { id: 'photos', label: 'Photos', icon: 'folder', fn: 'photos', modal: '#photosModal', open: () => openPhotosPage() },
  { id: 'email', label: 'Mail', icon: 'mail', fn: 'email', modal: '#emailModal', open: () => openEmail() },
  { id: 'system', label: 'PC', icon: 'gauge', fn: 'system', modal: '#systemModal', open: () => openSystem('system') },
  { id: 'code', label: 'Code', tab: 'Work on code', desk: 'code', icon: 'code', fn: 'folders', open: () => renderCodeDesk() },
  { id: 'github', label: 'Code', tab: 'GitHub', desk: 'code', icon: 'code', fn: 'github', open: () => renderGithub() },
  { id: 'reports', label: 'Code', tab: 'Audit report', desk: 'code', icon: 'code', fn: 'github', open: () => renderReport() },
  { id: 'folders', label: 'Code', tab: 'Folders', desk: 'code', icon: 'code', fn: 'folders', open: () => loadFolderList() },
  { id: 'images', label: 'Create', icon: 'image', fn: 'images' },
  { id: 'documents', label: 'Documents', icon: 'file', open: () => renderDocuments() },
  { id: 'data', label: 'Business', icon: 'database', fn: 'data', open: () => renderBusiness() },
  { id: 'actions', label: 'Actions', icon: 'shield', open: () => renderActionsDesk() },
  { id: 'learning', label: 'Learning', icon: 'bulb', fn: 'learning', open: () => renderLearning() },
  // 4.1 beta 5: Browser, WhatsApp, Learning and Tidy up are in the menu. Before, they were reached only from other
  // screens, and "open the Browser page" pointed at a page nobody could find.
  { id: 'browser', label: 'Browser', icon: 'globe', fn: 'browser', open: () => renderBrowser() },
  { id: 'whatsapp', label: 'WhatsApp', icon: 'chat', go: () => openWhatsApp() },
  { id: 'social', label: 'Instagram & Facebook', icon: 'chat', go: () => briefGo({ page: 'email', tab: 'today', part: 'social' }) },   // 5.0
  { id: 'tidy', label: 'Tidy up', icon: 'sliders', open: () => renderConnTidy() },
  { id: 'models', label: 'Models', icon: 'server', modal: '#setupModal', open: () => openSetup(state.setup && !state.setup.reachable ? 'ollama' : 'models') },
  { id: 'admin', label: 'Admin', icon: 'cpu', open: () => renderAdmin() },
  { id: 'settings', label: 'Settings', icon: 'sliders', modal: '#settingsModal', open: () => openSettings() }
];
const pageDef = (id) => PAGE_DEFS.find(p => p.id === id);
function pageEnabled(def) {
  if (!def) return false;
  return !def.fn || shell.functions[def.fn] !== false;
}

// ---------- the pop-up windows become pages ----------
const pageHost = $('#pageHost');
for (const def of PAGE_DEFS.filter(p => p.modal)) {
  const modal = $(def.modal);
  if (!modal) continue;
  let section = pageHost.querySelector(`.page[data-page="${def.id}"]`);
  if (!section) { section = document.createElement('section'); section.className = 'page hidden'; section.dataset.page = def.id; pageHost.append(section); }
  section.append(modal);
  modal.classList.add('as-page');
  modal.removeAttribute('aria-modal');
  // A click beside the page is not "close", as it was for a pop-up.
  modal.addEventListener('click', (e) => { if (e.target === modal) e.stopImmediatePropagation(); }, true);
}
const baseOpenModal = openModal, baseCloseModal = closeModal;
openModal = function (id) {
  const def = PAGE_DEFS.find(p => p.modal === id);
  if (def && shell.page !== def.id) showPage(def.id, { open: false });
  baseOpenModal(id);
};
closeModal = function (modal) {
  baseCloseModal(modal);
  const def = PAGE_DEFS.find(p => p.modal === `#${modal.id}`);
  if (def && shell.page === def.id && modal.classList.contains('hidden')) {
    const back = shell.prev && shell.prev !== def.id && pageEnabled(pageDef(shell.prev)) ? pageDef(shell.prev) : pageDef('home');
    showPage(back.id, { open: !!back.modal });   // 4.1: a page made from a window is opened again, or it stayed empty
  }
};
// Sending a message or starting a chat shows the chat.
const baseSendMessage = sendMessage, baseNewChat = newChat;
sendMessage = function (...args) { if (shell.page !== 'chat') showPage('chat', { open: false }); return baseSendMessage.apply(this, args); };
newChat = function (...args) { if (shell.page !== 'chat') showPage('chat', { open: false }); return baseNewChat.apply(this, args); };

function showPage(id, { open = true } = {}) {
  let def = pageDef(id);
  if (def?.go) { def.go(); return; }   // a menu entry that leads somewhere else (WhatsApp)
  if (!pageEnabled(def)) def = pageDef('home');
  id = def.id;
  if (def.fn) desktop?.admin?.touch(def.fn);   // 3.14: keeps a "while in use" module loaded while you use it
  const leaving = pageDef(shell.page);
  if (leaving && leaving.id !== id) {
    if (leaving.modal === '#settingsModal' && typeof settingsUnsaved === 'function' && settingsUnsaved() && !window.confirm('Leave Settings without saving your changes?')) return shell.page;
    if (leaving.modal) { const m = $(leaving.modal); if (m && !m.classList.contains('hidden')) baseCloseModal(m); }
    shell.prev = leaving.id;
  }
  shell.page = id;
  document.body.dataset.page = id;
  if (def.hidden || leaving?.hidden || def.desk || leaving?.desk) renderNav();
  if (def.desk) deskTabs(def);
  $('.cc-shell').classList.toggle('hidden', id !== 'chat');
  pageHost.classList.toggle('hidden', id === 'chat');
  $$('#pageHost > .page').forEach(s => s.classList.toggle('hidden', s.dataset.page !== id));
  $$('#appNav [data-page]').forEach(b => { const on = b.dataset.page === id || (!!def.desk && b.dataset.desk === def.desk); b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (open && def.open) { try { def.open(); } catch (e) { toast(cleanError(e)); } }
  if (id === 'home') renderHome();
  if (id === 'images') renderImages();
  if (id === 'chat') requestAnimationFrame(() => $('#prompt')?.focus());
  if (typeof brPlaceSoon === 'function') brPlaceSoon();   // the browser's tabs follow the page
  return id;
}

// ---------- the menu ----------
// A small badge on a menu entry (3.3: what is running in Photos), kept across redraws.
const navBadges = {};
const badgeHtml = (b) => `<span class="nav-badge" title="${esc(b.title)}" aria-label="${esc(b.title || b.text)}">${esc(b.text)}</span>`;
function setNavBadge(id, text, title = '') {
  const had = !!navBadges[id];
  navBadges[id] = text ? { text, title } : null;
  // 3.12: a page without a menu entry (Learning, Browser) shows in the menu while it has something to say.
  if (pageDef(id)?.hidden && had !== !!text) { renderNav(); return; }
  if (pageDef(id)?.desk) { renderNav(); return; }
  const b = $(`#appNav [data-page="${id}"]`); if (!b) return;
  b.querySelector('.nav-badge')?.remove();
  if (text) b.insertAdjacentHTML('beforeend', badgeHtml(navBadges[id]));
}
// One menu entry per desk: Code is GitHub, Audit report and Folders, shown as tabs on each of those pages.
function renderNav() {
  const seen = new Set();
  const entries = PAGE_DEFS.filter(p => pageEnabled(p) && (!p.hidden || navBadges[p.id] || p.id === shell.page)).filter(p => {
    if (!p.desk) return true;
    if (seen.has(p.desk)) return false;
    seen.add(p.desk); return true;
  });
  const cur = pageDef(shell.page);
  const button = (p) => {
    const active = p.id === shell.page || (p.desk && cur?.desk === p.desk);
    const badge = p.desk ? PAGE_DEFS.filter(x => x.desk === p.desk).map(x => navBadges[x.id]).find(Boolean) : navBadges[p.id];
    return `<button type="button" data-page="${p.id}"${p.desk ? ` data-desk="${p.desk}"` : ''} title="${esc(p.label)}"${active ? ' class="active" aria-current="page"' : ''}>${icon(p.icon)}<span>${esc(p.label)}</span>${badge ? badgeHtml(badge) : ''}</button>`;
  };
  // 3.13 (Nova look): a labelled menu that folds to icons, with the assistant's status at the bottom.
  $('#appNav').innerHTML = `<button type="button" class="nav-fold" id="navFold" title="${shell.navFolded ? 'Show labels' : 'Fold the menu'}" aria-label="${shell.navFolded ? 'Show labels' : 'Fold the menu'}">${icon('chevrons-left')}</button>`
    + entries.map(button).join('')
    + `<div class="nav-companion" id="navCompanion" title="Ollama status"><span class="nav-orb"><i></i></span><span class="nav-companion-text"><strong id="navCompanionName">${esc(shell.assistantName || 'Your assistant')}</strong><small id="navCompanionState">${esc(navCompanionState())}</small></span></div>`;
  $$('#appNav [data-page]').forEach(b => b.onclick = () => showPage(b.dataset.desk && cur?.desk === b.dataset.desk ? shell.page : b.dataset.page));
  $('#navFold').onclick = () => { shell.navFolded = !shell.navFolded; try { localStorage.setItem('ollama-nav-folded', shell.navFolded ? '1' : '0'); } catch {} document.body.classList.toggle('nav-folded', shell.navFolded); renderNav(); NovaOrb.resize(); };
  $('#navCompanion').onclick = () => showPage('models');
}
function navCompanionState() {
  const s = state.setup;
  if (!desktop) return 'Open the desktop app';
  if (s && !s.reachable) return 'Ollama is not running';
  if (!state.connected) return 'Connecting…';
  return state.models.length ? `Ready · ${state.models.length} model${state.models.length === 1 ? '' : 's'}` : 'No model yet';
}
setInterval(() => { const el = $('#navCompanionState'); if (el) { el.textContent = navCompanionState(); $('#navCompanion')?.classList.toggle('off', !(state.connected && state.models.length)); } }, 3000);
function deskTabs(def) {
  const section = $(`#pageHost > .page[data-page="${def.id}"]`); if (!section) return;
  let bar = section.querySelector(':scope > .desk-tabs');
  if (!bar) { bar = document.createElement('nav'); bar.className = 'desk-tabs'; bar.setAttribute('aria-label', def.label); section.prepend(bar); }
  bar.innerHTML = PAGE_DEFS.filter(p => p.desk === def.desk && pageEnabled(p)).map(p => `<button type="button" data-desk-tab="${p.id}" class="${p.id === def.id ? 'active' : ''}"${p.id === def.id ? ' aria-current="page"' : ''}>${esc(p.tab)}</button>`).join('');
  bar.querySelectorAll('[data-desk-tab]').forEach(b => b.onclick = () => showPage(b.dataset.deskTab));
}
// The old top-bar buttons stay (keyboard shortcuts and other code use them) but lead to the pages.
for (const [id, page] of [['#openEmail', 'email'], ['#openSetup', 'models'], ['#openSystem', 'system'], ['#openSettings', 'settings']]) {
  const b = $(id); if (!b) continue;
  const clone = b.cloneNode(true); b.replaceWith(clone);
  clone.addEventListener('click', () => showPage(page));
}

// ---------- home ----------
function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }
const QUICK = [
  { label: 'New chat', icon: 'chat', go: () => { newChat(); } },
  { label: 'Ask about a document', icon: 'file', go: () => showPage('documents') },
  { label: 'How is my PC doing?', icon: 'gauge', fn: 'system', go: () => { newChat(); sendMessage('How is my PC doing?'); } },
  { label: 'Back up and start clean', icon: 'download', go: () => backupAndClear() },
  { label: 'Tidy up connections', icon: 'sliders', go: () => showPage('tidy') }
];
async function renderHome() {
  $('#homeHello').textContent = `${greeting()}. Overwatch here.`;
  const on = (q) => !q.fn || shell.functions[q.fn] !== false;
  $('#homeQuick').innerHTML = QUICK.filter(on).map((q, i) => `<button type="button" data-quick="${i}">${icon(q.icon)}<span>${esc(q.label)}</span></button>`).join('');
  $$('#homeQuick [data-quick]').forEach(b => b.onclick = () => QUICK.filter(on)[Number(b.dataset.quick)].go());
  renderConnected();
  NovaOrb.start();
  renderHomeStatus();
  renderNeeds();
  renderHomeBrief();
  renderHomeFollow();
  $('#homeTasks')?.classList.toggle('hidden', shell.functions.scheduled === false);
  if (shell.functions.scheduled !== false && typeof renderHubTasks === 'function') renderHubTasks().catch(() => {});
}
// "Needs you": only what is waiting for a decision or worth a look, from what is already on this PC (no mail
// server or network is asked). Each check is independent; one that fails is left out.
let needsRun = 0;
async function needsItems() {
  const out = [];
  const add = (x) => out.push(x);
  const fn = (k) => shell.functions[k] !== false;
  const s = state.setup;
  if (desktop && s && !s.reachable) add({ tone: 'warn', icon: 'server', title: 'Ollama is not running', text: 'Nothing can answer until it runs.', go: 'models', button: 'Open Models' });
  else if (desktop && state.connected && !state.models.length) add({ tone: 'warn', icon: 'download', title: 'No model yet', text: 'Download one to start (you choose which).', go: 'models', button: 'Get a model' });
  const jobs = [
    // 4.0: from Mail's last triage (kept in the app; the mail server is not asked from Home).
    fn('data') && desktop?.biz?.alerts?.().then(list => { for (const a of list || []) add({ tone: 'warn', icon: 'database', title: `${a.name}: ${a.crossed} over your limit`, text: a.text, go: () => { showPage('data'); setTimeout(() => runBizView(a.id), 300); }, button: 'Open view' }); }),
    desktop?.queue?.count?.().then(n => { if (n) add({ icon: 'shield', title: `${n} message${n === 1 ? '' : 's'} waiting for your approval`, text: 'Prepared by Overwatch. Nothing is sent until you approve it.', go: 'actions', button: 'Open Actions' }); }),
    fn('email') && desktop?.email?.needs?.().then(n => { const goTriage = () => { mail.nextTab = 'triage'; showPage('email'); }; if (n?.due) add({ icon: 'mail', title: `${n.due} follow-up${n.due === 1 ? '' : 's'} due`, text: (n.top || []).map(t => `${t.subject} (${t.days} days)`).join(' · ') || 'Mail you sent has had no answer.', go: goTriage, button: 'Open Triage' }); const goToday = () => { mail.nextTab = 'today'; showPage('email'); }; const b = n?.brief; /* 4.1: the mail brain knows more than the headers */ if (b) { if (b.needs) add({ icon: 'mail', title: `${b.needs} email${b.needs === 1 ? '' : 's'} need you${b.urgent ? ` (${b.urgent} urgent)` : ''}`, text: 'Read and summed up for you, with replies ready.', go: goToday, button: 'Open Today' }); if (b.overdue || b.billsDue) add({ icon: 'mail', title: b.overdue ? `${b.overdue} overdue from your mail` : `${b.billsDue} bill${b.billsDue === 1 ? '' : 's'} due this week`, text: 'Payments and to-dos found in your email.', go: goToday, button: 'Open Today' }); } else if (n?.replies) add({ icon: 'mail', title: `${n.replies} email${n.replies === 1 ? '' : 's'} to reply to`, text: 'From people, sent to you, not answered yet.', go: goTriage, button: 'Open Triage' }); }),
    fn('email') && desktop?.email?.drafts?.().then(d => { const n = (d || []).length; if (n) add({ icon: 'mail', title: `${n} draft${n === 1 ? '' : 's'} waiting`, text: 'Written for you, not sent. Check and send, or delete.', go: 'email', button: 'Open Mail' }); }),
    // 4.0: the PC report's warnings (crashes, failing disk, nearly full drive, new startup items).
    fn('system') && desktop?.pc?.report?.().then(v => { for (const w of v?.warnings || []) add({ tone: w.tone === 'bad' ? 'bad' : undefined, icon: 'gauge', title: 'PC report', text: w.text, go: () => openSystem('report'), button: 'Open report' }); }),
    fn('system') && desktop?.registry?.hardware?.().then(h => { const w = h?.warnings || []; if (w.length) add({ tone: 'warn', icon: 'gauge', title: `PC: ${w.length} warning${w.length === 1 ? '' : 's'}`, text: w.slice(0, 2).join(' · '), go: 'system', button: 'Open PC' }); }),
    desktop?.privacy?.posture?.().then(r => { const w = (r?.checks || []).filter(c => c.status === 'warn'); if (w.length) add({ tone: 'warn', icon: 'shield', title: `PC check: ${w.length} thing${w.length === 1 ? '' : 's'} to look at`, text: w.slice(0, 2).map(c => c.title).join(' · '), go: 'system', button: 'Open PC' }); }),
    fn('github') && desktop?.audit?.report?.({ limit: 1 }).then(r => { const c = r?.counts || {}; const n = (c.critical || 0) + (c.high || 0); if (n) add({ tone: c.critical ? 'bad' : 'warn', icon: 'code', title: `Code: ${n} serious finding${n === 1 ? '' : 's'}`, text: `${c.critical || 0} critical, ${c.high || 0} high${r.newCount ? `, ${r.newCount} new` : ''}.`, go: 'reports', button: 'Open report' }); }),
    connItems().then(list => { const n = list.filter(x => x.missing).length; if (n) add({ icon: 'sliders', title: `${n} connection${n === 1 ? ' points' : 's point'} to something no longer there`, text: list.filter(x => x.missing).slice(0, 2).map(x => x.name).join(' · '), go: 'tidy', button: 'Tidy up' }); }),
    fn('learning') && desktop?.learning?.skills?.().then(list => { const n = (list || []).filter(x => x.status === 'waiting').length; if (n) add({ icon: 'bulb', title: `${n} skill${n === 1 ? '' : 's'} to approve`, text: 'Saved from tasks that went well. Used only once you approve.', go: 'learning', button: 'Review' }); })
  ].filter(Boolean).map(p => Promise.resolve(p).catch(() => {}));
  for (const [id, label] of [['photos', 'Photos'], ['images', 'Create'], ['reports', 'Code']]) if (navBadges[id]) add({ icon: 'sparkle', title: `${label}: working`, text: navBadges[id].title || navBadges[id].text, go: id, button: 'Show' });
  await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, 4000))]);
  const order = { bad: 0, warn: 1, undefined: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
// The Connected card: how many of each kind are connected, each opening its desk; Tidy up beside it.
async function renderConnected() {
  const host = $('#homeConn'); if (!host || !desktop) return;
  const list = await connItems().catch(() => []);
  const kinds = [['data', 'Files, databases, APIs', 'database', 'data'], ['photos', 'Photo libraries', 'folder', 'photos'], ['folders', 'Folders', 'folder', 'folders'], ['github', 'GitHub copies', 'code', 'github'], ['email', 'Mail accounts', 'mail', 'email'], ['tasks', 'Scheduled tasks', 'calendar', 'home']];
  const rows = kinds.map(([g, label, ic, go]) => ({ label, ic, go, n: list.filter(x => x.group === g).length, gone: list.filter(x => x.group === g && x.missing).length })).filter(r => r.n);
  const wa = await desktop.wa?.check?.().catch(() => null);   // 4.1: WhatsApp is set up from here too
  const waRow = wa ? `<button type="button" class="nova-conn-row" id="homeWa">${icon('chat')}<span>WhatsApp</span><b>${wa.linked ? 'On' : 'Sign in'}</b></button>` : '';
  host.innerHTML = (rows.length ? rows.map((r, i) => `<button type="button" class="nova-conn-row" data-conn="${i}">${icon(r.ic)}<span title="${esc(r.label)}">${esc(r.label)}</span><b>${r.n}</b>${r.gone ? `<em title="No longer there">${r.gone} gone</em>` : ''}</button>`).join('') : '') + waRow;
  if ($('#homeWa')) $('#homeWa').onclick = () => !wa.linked ? waSignIn().catch(e => toast(cleanError(e))) : briefGo({ page: 'email', tab: 'today', part: 'whatsapp' });
  host.querySelectorAll('[data-conn]').forEach(b => b.onclick = () => showPage(rows[Number(b.dataset.conn)].go));
}
$('#homeTidy')?.addEventListener('click', () => showPage('tidy'));
$('#homeAttach')?.addEventListener('click', () => { showPage('documents'); $('#docInput')?.click(); });
$('#homeMic')?.addEventListener('click', () => { if (typeof openVoiceMode === 'function') openVoiceMode(); });
async function renderNeeds() {
  const host = $('#homeNeeds'); if (!host) return;
  const run = ++needsRun;
  if (!host.innerHTML.trim()) host.innerHTML = '<p class="needs-none">Checking…</p>';
  const items = await needsItems().catch(() => []);
  if (run !== needsRun) return;
  host.innerHTML = items.length
    ? items.map((n, i) => `<div class="need-card ${n.tone || ''}"><span class="need-icon">${icon(n.icon)}</span><div><strong>${esc(n.title)}</strong><small>${esc(n.text || '')}</small></div><button type="button" class="secondary" data-need="${i}">${esc(n.button || 'Open')}</button></div>`).join('')
    : `<p class="needs-none">${icon('check')}Nothing needs you right now.</p>`;
  host.querySelectorAll('[data-need]').forEach(b => b.onclick = () => { const it = items[Number(b.dataset.need)]; if (typeof it.go === 'function') it.go(); else showPage(it.go); });
}
async function renderHomeStatus() {
  const parts = [];
  const s = state.setup;
  if (!desktop) parts.push('Open the desktop app to use everything.');
  else if (s && !s.reachable) parts.push('Ollama is not running. Open Models to install or start it.');
  else if (state.models.length) parts.push(`${state.models.length} model${state.models.length === 1 ? '' : 's'} ready`);
  else parts.push(state.connected ? 'Ollama is running, but no model is installed yet. Open Models to get one.' : 'Connecting to Ollama…');
  $('#homeStatus').textContent = parts.join(' · ');
  $('#homeStatusPill')?.classList.toggle('warn', !!(s && !s.reachable) || (state.connected && !state.models.length));
  try {
    const g = await desktop?.gpuInfo?.();
    const card = g?.cards?.slice().sort((a, b) => (b.memoryTotalMB || 0) - (a.memoryTotalMB || 0))[0];
    if (card) parts.push(`${card.name.replace(/\(R\)|\(TM\)/g, '').replace(/\s+/g, ' ').trim()}${card.memoryTotalMB ? `, ${Math.round(card.memoryTotalMB / 1024)} GB` : ''}${g.backend?.backend && g.backend.backend !== 'CPU' ? ` (Ollama uses it through ${g.backend.backend})` : g.backend?.backend === 'CPU' ? ' (Ollama is running on the processor only)' : ''}`);
    $('#homeStatus').textContent = parts.join(' · ');
  } catch {}
}
$('#homeAsk').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#homeAskInput').value.trim();
  if (!text) { newChat(); return; }
  $('#homeAskInput').value = '';
  newChat();
  sendMessage(text, { ask: true });
});
$('#homeAskInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#homeAsk').requestSubmit(); } });

// ---------- the Home orb (3.13, Nova look) ----------
// A rotating sphere of points over a few soft waves. It livens up while you type and while an answer streams,
// draws only while Home is on screen, and stays still in lean mode or with reduced motion.
const NovaOrb = (() => {
  const o = { raf: 0, t: 0, energy: 0, w: 0, h: 0, pts: [], ctx: null, canvas: null };
  const N = 220;
  for (let i = 0; i < N; i++) { const phi = Math.acos(1 - 2 * (i + 0.5) / N), th = Math.PI * (1 + Math.sqrt(5)) * i; o.pts.push([Math.cos(th) * Math.sin(phi), Math.sin(th) * Math.sin(phi), Math.cos(phi), 0.7 + ((i * 37) % 13) / 10]); }
  const still = () => document.body.classList.contains('lean') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  function resize() {
    o.canvas = o.canvas || $('#homeOrb'); if (!o.canvas) return;
    const r = o.canvas.parentElement.getBoundingClientRect(); if (!r.width || !r.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    o.w = r.width; o.h = r.height; o.canvas.width = r.width * dpr; o.canvas.height = r.height * dpr;
    o.ctx = o.canvas.getContext('2d'); o.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function draw() {
    const c = o.ctx; if (!c) return;
    o.t += 0.02; o.energy *= 0.95;
    if (state.busy) o.energy = Math.max(o.energy, 0.9);
    const e = 0.25 + o.energy, cx = o.w / 2, cy = o.h / 2, R = Math.min(o.w, o.h) * 0.31;
    c.clearRect(0, 0, o.w, o.h);
    const g = c.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.45);
    g.addColorStop(0, `rgba(56,189,248,${0.13 * Math.min(1.6, e)})`); g.addColorStop(0.5, `rgba(45,212,191,${0.05 * Math.min(1.6, e)})`); g.addColorStop(1, 'rgba(18,20,23,0)');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R * 1.45, 0, Math.PI * 2); c.fill();
    for (let w = 0; w < 7; w++) {
      const p = w / 6, a = (0.12 + (1 - Math.abs(p - 0.5) * 2) * 0.25) * Math.min(1.4, 0.7 + e * 0.5);
      c.beginPath(); c.strokeStyle = w % 2 ? `rgba(45,212,191,${a * 0.85})` : `rgba(56,189,248,${a})`; c.lineWidth = w === 3 ? 1.5 : 1;
      for (let x = 0; x <= o.w; x += 5) { const nx = (x - cx) / (o.w * 0.48), env = Math.exp(-nx * nx * 3.2); const y = cy + (Math.sin(nx * 4.5 + o.t * 1.6 + w * 0.45) * 0.65 + Math.cos(nx * 2.5 - o.t * 1.1 + p * 2.2) * 0.35) * (20 + e * 24) * env; x ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.stroke();
    }
    const ry = o.t * 0.38, rx = Math.sin(o.t * 0.25) * 0.28, cY = Math.cos(ry), sY = Math.sin(ry), cX = Math.cos(rx), sX = Math.sin(rx);
    for (const [x, y, z, size] of o.pts) {
      const r = R * (1 + Math.sin(x * 4 + o.t * 2.2) * Math.cos(y * 4 + o.t * 1.8) * (0.05 + e * 0.05));
      const x1 = x * cY - z * sY, z1 = z * cY + x * sY, y2 = y * cX - z1 * sX, z2 = z1 * cX + y * sX;
      const k = 280 / (280 - z2 * r * 0.55), alpha = Math.max(0.08, (z2 + 1.2) / 2.2);
      c.fillStyle = z2 > 0 ? `rgba(125,211,252,${alpha * 0.78})` : `rgba(45,212,191,${alpha * 0.35})`;
      c.beginPath(); c.arc(cx + x1 * r * k, cy + y2 * r * k, size * k * 0.8, 0, Math.PI * 2); c.fill();
    }
    c.beginPath(); c.strokeStyle = 'rgba(56,189,248,0.16)'; c.lineWidth = 1; c.arc(cx, cy, R * (1.03 + Math.sin(o.t * 1.5) * 0.015), 0, Math.PI * 2); c.stroke();
  }
  function loop() {
    o.raf = 0;
    if (shell.page !== 'home' || document.hidden) return;
    draw();
    if (!still()) o.raf = requestAnimationFrame(loop);
  }
  function start() { resize(); if (!o.raf) o.raf = requestAnimationFrame(loop); }
  addEventListener('resize', () => { resize(); if (shell.page === 'home') start(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && shell.page === 'home') start(); });
  return { start, resize, kick: (n = 0.45) => { o.energy = Math.min(1.8, o.energy + n); if (shell.page === 'home' && !o.raf) start(); } };
})();
$('#homeAskInput')?.addEventListener('input', () => NovaOrb.kick());

// ---------- images: images.js (3.4) ----------

// ---------- Documents desk (3.13) ----------
// Attach a document or image, then ask, or pick one of the writing checks. Everything is read on this PC.
const DOC_TASKS = [
  { id: 'ask', label: 'Ask about it', prompt: '' },
  { id: 'summary', label: 'Summarise', prompt: 'Summarise this in a few short paragraphs, then list the key points.' },
  { id: 'spelling', label: 'Check spelling and grammar', check: 'spelling' },
  { id: 'flow', label: 'Check the flow and clarity', check: 'flow' },
  { id: 'tone', label: 'Make the tone friendlier', check: 'tone' },
  { id: 'plain', label: 'Rewrite in plain words', prompt: 'Rewrite this in plain, clear words, keeping every fact and number.' },
  { id: 'image', label: 'Describe the image', prompt: 'Describe this image in detail: what is in it, any text, and anything unusual.' }
];
const docDesk = { files: [] };
function renderDocuments() {
  renderDocToday();   // 4.1: what was read for you, at the top
  const list = $('#docFiles');
  list.innerHTML = docDesk.files.length ? docDesk.files.map((f, i) => `<span class="doc-file">${icon(/^image\//.test(f.type) ? 'image' : 'file')}${esc(f.name)}<button type="button" class="link-btn" data-doc-remove="${i}" aria-label="Remove ${esc(f.name)}">×</button></span>`).join('') : '<small>No file yet. Drop one here, or choose a file.</small>';
  list.querySelectorAll('[data-doc-remove]').forEach(b => b.onclick = () => { docDesk.files.splice(Number(b.dataset.docRemove), 1); renderDocuments(); });
  $('#docTasks').innerHTML = DOC_TASKS.map(t => `<button type="button" data-doc-task="${t.id}">${esc(t.label)}</button>`).join('');
  $$('#docTasks [data-doc-task]').forEach(b => b.onclick = () => runDocTask(b.dataset.docTask));
}
async function runDocTask(id) {
  const task = DOC_TASKS.find(t => t.id === id);
  if (task.check) return runDocCheck(task);
  const question = $('#docQuestion').value.trim();
  if (!docDesk.files.length && !question) { toast('Choose a file first, or paste the text into the question.'); return; }
  const text = [task.prompt, question].filter(Boolean).join('\n\n') || 'What is this about?';
  const files = docDesk.files.slice();
  newChat();
  const at = state.chatSwitch;
  if (files.length) await addFiles(files);
  if (at !== state.chatSwitch) return;                           // you went on to another chat: the files stay here
  docDesk.files = []; $('#docQuestion').value = '';
  // 4.1: a question about a file that could not be read is not sent without it.
  if (state.attachments.length + state.dataSelection.length < files.length) { prefillPrompt(text); toast('Not every file could be read, so nothing was sent yet. Your question is in the message box.'); return; }
  sendMessage(text);
}
(() => {
  const drop = $('#docDrop'), pick = $('#docPick'), input = $('#docInput');
  if (!drop) return;
  pick.onclick = () => input.click();
  const add = (files) => { const room = 8 - docDesk.files.length; docDesk.files.push(...files.slice(0, room)); if (files.length > room) toast(`Eight files at a time: ${files.length - room} ${files.length - room === 1 ? 'was' : 'were'} not added.`); renderDocuments(); };
  input.onchange = () => { add([...input.files]); input.value = ''; };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); dragDepth = 0; $('#dropOverlay').classList.add('hidden'); add([...e.dataTransfer.files]); });
  $('#docAsk').addEventListener('submit', (e) => { e.preventDefault(); runDocTask('ask'); });
})();

// ---------- Tidy up (3.13) ----------
// Everything connected to the app on one list: files and databases, APIs, photo libraries, folders, GitHub copies,
// mail accounts and scheduled tasks. Tick what you no longer need and remove it in one step. Removing only takes it
// out of the app: your files, databases, mailboxes and GitHub repositories are not touched (a GitHub copy is the
// app's own clone in its data folder, and that copy is deleted).
const connTidy = { items: [], picked: new Set() };
const CONN_GROUPS = [
  ['data', 'Files, databases and APIs', 'Only the link is removed; the file or database itself stays.'],
  ['photos', 'Photo libraries', 'The app forgets the library and its catalogue; your photos stay where they are.'],
  ['folders', 'Folders the assistant may use', 'Only the permission is removed; the folder stays.'],
  ['github', 'GitHub copies', 'The app’s own copy in its data folder is deleted. The repository on GitHub is not touched.'],
  ['email', 'Mail accounts', 'The account is removed from this app (with its saved password). The mailbox on the server is not touched.'],
  ['tasks', 'Scheduled tasks', 'The task stops and is removed. Chats it already wrote stay.']
];
// Whole words only (4.1): "Latest invoices" and "Templates" are not test leftovers.
const looksLikeTest = (x) => /(^|[^a-z])(tests?|testdata|temp|tmp|samples?|demos?|examples?|scratch|mock)([^a-z]|$)/i.test(`${x.name} ${x.where}`) || x.missing;
async function connItems() {
  const out = [];
  const safe = (p) => Promise.resolve().then(p).catch(() => null);
  const [sources, fl, gh, mail, tasks] = await Promise.all([safe(() => desktop.data.list()), safe(() => desktop.folders.list()), safe(() => desktop.github.status()), safe(() => desktop.email.list()), safe(() => desktop.assistant.tasks())]);
  for (const x of sources || []) out.push({ group: x.type === 'photos' ? 'photos' : 'data', id: x.id, name: x.name || x.path || x.baseUrl || 'Unnamed', kind: x.typeLabel || x.type, where: x.path || x.baseUrl || x.url || [x.host, x.database].filter(Boolean).join(' / ') || '', path: x.path || '' });
  for (const x of fl || []) out.push({ group: 'folders', id: x.id, name: `@${x.name || x.short || ''}`.replace(/^@@/, '@'), kind: x.access === 'write' ? 'Read and change' : 'Read only', where: x.path || '', path: x.path || '' });
  for (const x of gh?.repos || []) out.push({ group: 'github', id: x.full, name: x.full, kind: 'Copy on this PC', where: x.path || '', path: x.path || '' });
  for (const x of mail?.accounts || []) out.push({ group: 'email', id: x.id, name: x.name || x.address, kind: 'Mail account', where: x.address || '' });
  for (const x of tasks || []) out.push({ group: 'tasks', id: x.id, name: x.name || String(x.prompt || '').slice(0, 60), kind: 'Scheduled task', where: String(x.prompt || '').slice(0, 120) });
  const withPath = out.filter(x => x.path);
  const exists = await safe(() => desktop.tidy.exists(withPath.map(x => x.path))) || [];
  withPath.forEach((x, i) => { if (exists[i] === false) x.missing = true; });
  out.forEach(x => { x.key = `${x.group}:${x.id}`; });
  return out;
}
async function renderConnTidy() {
  const host = $('#tidyBody'); if (!host) return;
  host.innerHTML = '<p class="empty-note">Looking at what is connected…</p>';
  connTidy.items = await connItems();
  connTidy.picked = new Set([...connTidy.picked].filter(k => connTidy.items.some(x => x.key === k)));
  drawConnTidy();
}
function drawConnTidy() {
  const host = $('#tidyBody'), at = document.activeElement?.dataset || {};
  const focused = at.tidy ? `[data-tidy="${CSS.escape(at.tidy)}"]` : at.tidyAll ? `[data-tidy-all="${CSS.escape(at.tidyAll)}"]` : '';
  const groups = CONN_GROUPS.map(([g, title, note]) => ({ g, title, note, rows: connTidy.items.filter(x => x.group === g) })).filter(x => x.rows.length);
  host.innerHTML = groups.length ? groups.map(({ g, title, note, rows }) => `<section class="page-card tidy-group"><h3><label><input type="checkbox" data-tidy-all="${g}" ${rows.every(r => connTidy.picked.has(r.key)) ? 'checked' : ''}> ${esc(title)} <small>${rows.length}</small></label></h3><p class="tidy-note">${esc(note)}</p>
      <ul>${rows.map(r => `<li class="${r.missing ? 'missing' : ''}"><label><input type="checkbox" data-tidy="${esc(r.key)}" ${connTidy.picked.has(r.key) ? 'checked' : ''}><span><strong>${esc(r.name)}</strong> <em>${esc(r.kind || '')}</em>${r.missing ? ' <b class="tidy-flag">no longer there</b>' : ''}<small>${esc(r.where)}</small></span></label></li>`).join('')}</ul></section>`).join('')
    : '<p class="empty-note">Nothing is connected. All tidy.</p>';
  host.querySelectorAll('[data-tidy]').forEach(c => c.onchange = () => { c.checked ? connTidy.picked.add(c.dataset.tidy) : connTidy.picked.delete(c.dataset.tidy); drawConnTidy(); });
  host.querySelectorAll('[data-tidy-all]').forEach(c => c.onchange = () => { for (const r of connTidy.items.filter(x => x.group === c.dataset.tidyAll)) c.checked ? connTidy.picked.add(r.key) : connTidy.picked.delete(r.key); drawConnTidy(); });
  if (focused) host.querySelector(focused)?.focus();             // the keyboard stays where it was
  const n = connTidy.picked.size;
  $('#tidyRemove').disabled = !n;
  $('#tidyRemove').textContent = n ? `Remove ${n} selected` : 'Remove selected';
  $('#tidyCount').textContent = `${connTidy.items.length} connected${connTidy.items.some(x => x.missing) ? ` · ${connTidy.items.filter(x => x.missing).length} no longer there` : ''}`;
}
async function removeConnTidy() {
  const picked = connTidy.items.filter(x => connTidy.picked.has(x.key));
  if (!picked.length) return;
  const by = (g) => picked.filter(x => x.group === g).length;
  const lines = CONN_GROUPS.filter(([g]) => by(g)).map(([g, title]) => `${by(g)} × ${title}`);
  const clones = by('github') ? '\n\nThe app’s own copies of the GitHub repositories are deleted (GitHub itself is not touched).' : '';
  if (!confirm(`Remove from the app:\n${lines.join('\n')}\n\nYour files, databases, folders, photos and mailboxes stay where they are.${clones}`)) return;
  let done = 0; const failed = [];
  for (const x of picked) {
    try {
      if (x.group === 'data' || x.group === 'photos') await desktop.data.remove(x.id);
      else if (x.group === 'folders') await desktop.folders.remove(x.id);
      else if (x.group === 'github') await desktop.github.forget(x.id);
      else if (x.group === 'email') await desktop.email.remove(x.id);
      else if (x.group === 'tasks') await desktop.assistant.removeTask(x.id);
      done++; connTidy.picked.delete(x.key);
    } catch (e) { failed.push(`${x.name}: ${cleanError(e)}`); }
  }
  try { if (typeof refreshSources === 'function') await refreshSources(); } catch {}
  toast(failed.length ? `Removed ${done}; ${failed.length} could not be removed (${failed[0]})` : `Removed ${done} from the app`);
  renderConnTidy();
}
$('#tidyRemove')?.addEventListener('click', removeConnTidy);
$('#tidyTest')?.addEventListener('click', () => { const hits = connTidy.items.filter(looksLikeTest); hits.forEach(x => connTidy.picked.add(x.key)); drawConnTidy(); toast(hits.length ? `Selected ${hits.length} that look like test leftovers or are no longer there. Check the list before removing.` : 'Nothing looks like a test leftover.'); });
$('#tidyNone')?.addEventListener('click', () => { connTidy.picked.clear(); drawConnTidy(); });

// ---------- Actions desk (3.13) ----------
// What the assistant did outside the app (approved, declined, refused) and what it may do. The full queue comes
// in a later phase; each step still asks in its own dialog.
// 4.1: a message put in the queue is logged as not (yet) allowed; it was shown as "declined" while it still waited.
const waitingEntry = (e) => !e.allowed && /^Waiting for your approval/.test(e.reason || '');
async function renderActionsDesk() {
  let switches = null, log = [];
  try { [switches, log] = await Promise.all([desktop.actions.get(), desktop.actions.log()]); } catch {}
  const on = (switches?.switches || []).filter(x => x.on).length;
  $('#actSummary').textContent = switches ? (on ? `${on} kind${on === 1 ? '' : 's'} of action. Nothing is switched off; each one asks you every time.` : 'Every outside action is switched off.') : '';
  const rows = (log || []).slice(0, LOG_SHOWN);
  $('#actLog').innerHTML = rows.length ? rows.map(e => `<li class="${e.allowed ? 'ok' : waitingEntry(e) ? 'wait' : 'no'}"><time>${esc(new Date(e.time).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</time><strong>${esc(e.destination || '')}</strong><small>${esc(e.reason || '')}</small></li>`).join('') + (log.length > LOG_SHOWN ? `<li class="empty">The newest ${LOG_SHOWN} of ${log.length} are shown.</li>` : '') : '<li class="empty">Nothing yet. When the assistant asks to send, change or open something, it shows here.</li>';
}
// 4.0 (PLAN-4 phase 6): the approval queue. Approve sends that one item; Edit changes the text first; Reject drops it.
// 4.1: every address it goes to (also Cc) and the account it leaves from are on the card; what you are changing is kept
// when the list is drawn again; and Approve while you are changing the text sends the changed text, not the old one.
const aqSending = new Set(); let aqAccounts = [];
async function renderActionQueue() {
  const host = $('#actQueue'); if (!host || !desktop?.queue) return;
  let items = [], all = [];
  try { [items, all] = await Promise.all([desktop.queue.list(), desktop.queue.list({ all: true })]); } catch { return; }
  if (items.some(x => x.kind === 'email')) aqAccounts = await desktop.email.list().then(r => (Array.isArray(r) ? r : r?.accounts) || []).catch(() => aqAccounts);
  const editing = {}; let focused = null;
  host.querySelectorAll('.aq-edit').forEach(t => { const key = t.closest('[data-aq]').dataset.aq; editing[key] = t.value; if (t === document.activeElement) focused = { key, at: t.selectionStart }; });
  const from = (x) => { if (x.kind !== 'email') return ''; const a = aqAccounts.find(y => y.id === x.account) || aqAccounts.find(y => y.address === x.account) || (!x.account && aqAccounts.length === 1 ? aqAccounts[0] : null); return a ? a.address || a.name : x.account ? 'an account that is no longer here' : ''; };
  const n = $('#actQueueCount'); n.textContent = items.length; n.classList.toggle('hidden', !items.length);
  setNavBadge('actions', items.length ? String(items.length) : '', `${items.length} waiting for your approval`);
  const label = { email: 'Email', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook' };
  host.innerHTML = items.length ? items.map(x => `<article class="aq-item" data-aq="${esc(x.id)}"><header><b>${label[x.kind]}</b> to ${esc(x.name && x.name !== x.to.join(', ') ? `${x.name} (${x.to.join(', ')})` : x.to.join(', '))}<small>${esc(x.by === 'you' ? 'you' : 'Overwatch')} · ${esc(new Date(x.created).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</small></header>${x.cc?.length ? `<p class="aq-subject">Cc: ${esc(x.cc.join(', '))}</p>` : ''}${from(x) ? `<p class="aq-subject">From: ${esc(from(x))}</p>` : ''}${x.subject ? `<p class="aq-subject">${esc(x.subject)}</p>` : ''}<pre class="aq-text">${esc(x.text)}</pre>${x.error ? `<p class="aq-error">Not sent: ${esc(x.error)}</p>` : ''}<div class="aq-act"><button type="button" class="primary" data-aq-approve>Approve and send</button><button type="button" class="secondary" data-aq-edit>Edit</button><button type="button" class="danger" data-aq-reject>Reject</button></div></article>`).join('') : '<p class="empty-note">Nothing is waiting.</p>';
  host.querySelectorAll('[data-aq]').forEach(el => {
    const id = el.dataset.aq, x = items.find(i => i.id === id);
    const busy = () => el.querySelectorAll('button').forEach(b => { b.disabled = true; if (b.matches('[data-aq-approve]')) b.textContent = 'Sending…'; });
    if (aqSending.has(id)) busy();
    el.querySelector('[data-aq-approve]').onclick = async () => { if (aqSending.has(id)) return; aqSending.add(id); const changed = el.querySelector('.aq-edit'); busy(); try { if (changed && changed.value !== x.text) await desktop.queue.edit(id, { text: changed.value }); changed?.remove(); const r = await desktop.queue.approve(id); toast(r.result || 'Sent'); } catch (err) { toast(cleanError(err)); if (/not signed in to WhatsApp/.test(String(err.message || err))) waSignIn().catch(e2 => toast(cleanError(e2))); } aqSending.delete(id); renderActionQueue(); renderActionsDesk(); };   // 4.1 beta 5: not signed in: the sign-in opens by itself
    el.querySelector('[data-aq-reject]').onclick = async () => { try { await desktop.queue.reject(id); toast('Rejected. Nothing was sent.'); } catch (err) { toast(cleanError(err)); } renderActionQueue(); renderActionsDesk(); };
    const startEdit = (value) => {
      const pre = el.querySelector('.aq-text');
      if (el.querySelector('textarea')) return;
      pre.outerHTML = `<textarea class="aq-edit" rows="${Math.min(12, x.text.split('\n').length + 1)}">${esc(x.text)}</textarea>`;
      if (value !== undefined) el.querySelector('.aq-edit').value = value;
      const b = el.querySelector('[data-aq-edit]'); b.textContent = 'Save';
      b.onclick = async () => { const box = el.querySelector('.aq-edit'); b.disabled = true; try { await desktop.queue.edit(id, { text: box.value }); box.remove(); toast('Saved. Still waiting for your approval.'); } catch (err) { b.disabled = false; toast(cleanError(err)); return; } renderActionQueue(); };
    };
    el.querySelector('[data-aq-edit]').onclick = () => { startEdit(); el.querySelector('.aq-edit').focus(); };
    if (editing[id] !== undefined && !aqSending.has(id)) { startEdit(editing[id]); if (focused?.key === id) { const t = el.querySelector('.aq-edit'); t.focus(); t.setSelectionRange(focused.at, focused.at); } }
  });
  const finished = all.filter(x => x.status !== 'waiting'), done = finished.slice(0, 50);
  $('#actDoneCard').classList.toggle('hidden', !done.length);
  $('#actDone').innerHTML = done.map(x => `<li class="${x.status === 'sent' ? 'ok' : 'no'}"><time>${esc(new Date(x.done).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</time> ${x.status === 'sent' ? 'Sent' : 'Rejected'}: ${label[x.kind]} to ${esc(x.to.join(', '))} · ${esc((x.subject || x.text).slice(0, 80))}</li>`).join('') + (finished.length > done.length ? `<li class="empty">The newest ${done.length} of ${finished.length} are shown.</li>` : '');
}
if (desktop?.queue) {
  desktop.queue.onChanged(() => renderActionQueue());
  $('#actWaForm')?.addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; if (f.dataset.busy) return; f.dataset.busy = '1'; try { await desktop.queue.add({ kind: 'whatsapp', phone: f.phone.value, name: f.name.value, text: f.text.value }); f.reset(); toast('Added. It waits for your approval.'); } catch (err) { toast(cleanError(err)); } delete f.dataset.busy; });
  setTimeout(() => renderActionQueue(), 1500);
}
$('#actOpenSwitches')?.addEventListener('click', () => openSettingsTab('actions'));


// ---------- photos ----------
// 3.3: every library on one page (photos.js renderPhotoLibraries); the chosen one opens below with its tabs.
async function openPhotosPage() {
  const libs = await renderPhotoLibraries();
  if (!libs.length) { $('#photosModal').classList.add('hidden'); photoState.id = null; return; }
  const pick = libs.some(l => l.id === photoState.id) ? photoState.id : libs[0].id;
  if (photoState.id !== pick || $('#photosModal').classList.contains('hidden')) { await openPhotos(pick); renderPhotoLibraries(); }
}

// 3.10.1: Voice and Scheduled tasks switched off leave the screen too (the Voice button, Listen, the task card).
function applyFunctionClasses() {
  for (const k of ['voice', 'scheduled', 'web']) document.body.classList.toggle(`fn-off-${k}`, shell.functions[k] === false);
}
// ---------- Settings → Functions ----------
// 4.1 beta 5: nothing to render: the switches, and the "offer every function" tick, are gone.
const baseShowSettingsTab = showSettingsTab;
showSettingsTab = function (tab) {
  baseShowSettingsTab(tab === 'functions' ? 'functions-x' : tab);   // the base hides every pane it knows
  $$('#settingsTabs [data-settings-tab]').forEach(b => b.classList.toggle('active', b.dataset.settingsTab === tab));
  $('#functionsPane').classList.toggle('hidden', tab !== 'functions');
  if (tab === 'functions') { $('#settingsFooterNote').textContent = ''; $('#settingsCancel').textContent = 'Done'; }
};

// ---------- start ----------
(async function startShell() {
  let s = null;
  try { s = await desktop?.getSettings(); } catch {}
  shell.functions = s?.functions || {};
  shell.toolOffer = s?.toolOffer || 'rank';
  shell.assistantName = 'Overwatch';
  try { shell.navFolded = localStorage.getItem('ollama-nav-folded') === '1'; } catch {}
  document.body.classList.toggle('nav-folded', !!shell.navFolded);
  applyFunctionClasses();
  document.body.classList.add('mode-simple');
  renderNav();
  desktop?.appInfo?.().then(i => { const v = $('#ccVersion'); if (v && i?.version) v.textContent = `v${i.version}`; }).catch(() => {});
  showPage('home', { open: false });
  shell.ready = true;
  document.body.classList.add('shell-on');
  // The home status follows the connection.
  setInterval(() => { if (shell.page === 'home' && !document.hidden) renderHomeStatus(); }, 15000);
  setInterval(() => { if (shell.page === 'home' && !document.hidden) { renderNeeds(); renderHomeBrief(); renderHomeFollow(); } }, 60000);
})();


// ---------- 4.0 (PLAN-4 phase 2): answers with sources ----------
// An Ask from Home is answered from your own things (photos, mail, PC, code, documents, business data, earlier
// chats). Each item the answer used is numbered; [n] in the answer and the Sources list open it.
const ASK_DESK_LABEL = { photos: 'Photos', mail: 'Mail', pc: 'PC', code: 'Code', documents: 'Documents', business: 'Business', chats: 'Chats', whatsapp: 'WhatsApp', papers: 'Paperwork' };
function lastSources(artifacts) { return [...(artifacts || [])].reverse().find(a => a?.kind === 'sources')?.items || null; }
function sourcesCard(a) {
  const el = document.createElement('div');
  el.className = 'ask-sources';
  el.innerHTML = `<h4>Sources</h4><ol>${(a.items || []).map((x, i) => `<li><button type="button" data-cite="${i}"><b>[${i + 1}]</b> <span class="as-desk">${esc(ASK_DESK_LABEL[x.desk] || x.desk)}</span> <span class="as-title">${esc(x.title)}</span>${x.date ? ` <small>${esc(x.date)}</small>` : ''}</button></li>`).join('')}</ol>`;
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-cite]'); if (b) openCited(a.items, Number(b.dataset.cite)); });
  return el;
}
// [n] in the answer becomes a link to item n. Code blocks are left alone.
function citeLinks(body, artifacts) {
  const items = lastSources(artifacts);
  if (!body || !items?.length) return;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest('pre, code, a, button') ? NodeFilter.FILTER_REJECT : /\[\d{1,2}\]/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of node.nodeValue.matchAll(/\[(\d{1,2})\]/g)) {
      const i = Number(m[1]) - 1;
      if (!items[i]) continue;
      frag.append(node.nodeValue.slice(last, m.index));
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cite'; b.textContent = m[0]; b.title = `${ASK_DESK_LABEL[items[i].desk] || ''}: ${items[i].title}`;
      b.onclick = () => openCited(items, i);
      frag.append(b); last = m.index + m[0].length;
    }
    frag.append(node.nodeValue.slice(last));
    node.replaceWith(frag);
  }
}
// Opens a cited item where it lives: a photo in the viewer (with the other cited photos of that library), a message
// in Mail, a file shown in its folder, an earlier chat, or the desk page.
async function openCited(items, i) {
  const x = items[i], link = x?.link || {};
  try {
    if (link.type === 'photo' && typeof openViewer === 'function') {
      const same = items.filter(y => y.link?.type === 'photo' && y.link.library === link.library);
      photoState.id = link.library;
      openViewer(same.map(y => y.link.rel), Math.max(0, same.indexOf(x)));
    } else if (link.type === 'mail') {
      showPage('email');
      const key = `${link.account}|${link.folder}|${link.uid}`;
      for (let t = 0; t < 30; t++) { if (typeof mail !== 'undefined' && mail.list?.some(m => keyOf(m) === key)) { openMessage(key); return; } await new Promise(r => setTimeout(r, 150)); }
      toast(`Open ${link.folder} in Mail to see “${x.title}”`);
    } else if (link.type === 'file') await desktop.ask.reveal(link.path);
    else if (link.type === 'chat') openChat(link.id);
    else if (link.type === 'doc') showPage('documents');
    else if (link.type === 'docfile') { const r = await desktop.papers.open({ id: link.id }); if (r.mail) await openCited([{ title: r.name, link: { type: 'mail', ...r.mail } }], 0); }
    else if (link.type === 'whatsapp') briefGo({ page: 'email', tab: 'today', part: 'whatsapp' });
    else if (link.type === 'source') showPage('data');
    else if (link.page) showPage(link.page);
  } catch (e) { toast(cleanError(e)); }
}

// ---------- 4.0 (PLAN-4 phase 7): writing checks as tracked suggestions ----------
const docCheck = { text: '', suggestions: [], accepted: new Set(), name: '', run: 0 };
async function docTextOf(file) {
  if (/\.pdf$/i.test(file.name)) { const r = await desktop.pdfText(desktop.pathForFile(file)); if (r.scanned) throw new Error(`${file.name} has no text (scanned pages).`); return r.text; }
  if (/\.(docx|docm|pptx|xlsx|xlsm|xls|ods)$/i.test(file.name)) return (await desktop.docs.text(desktop.pathForFile(file))).text;
  if (/^image\//.test(file.type)) throw new Error('Pictures have no text to check. Use Describe the image.');
  return await file.text();
}
async function runDocCheck(task) {
  const run = ++docCheck.run;   // 4.1: only the last check you asked for fills the page
  let text = $('#docQuestion').value.trim(), name = 'your text';
  try { if (!text && docDesk.files.length) { const f = docDesk.files.find(x => !/^image\//.test(x.type)) || docDesk.files[0]; text = await docTextOf(f); name = f.name; } }
  catch (e) { toast(cleanError(e)); return; }
  if (!text) { toast('Choose a file, or paste the text into the box.'); return; }
  if (run !== docCheck.run) return;
  const box = $('#docCheck'); box.classList.remove('hidden');
  $('#dcTitle').textContent = `${task.label}: ${name}`; $('#dcSum').textContent = 'Checking…'; $('#dcText').textContent = '';
  try {
    const r = await desktop.docs.check({ text, kind: task.check });
    if (run !== docCheck.run) return;
    Object.assign(docCheck, { text, suggestions: r.suggestions, accepted: new Set(), name });
    drawDocCheck(r.model);
  } catch (e) { if (run === docCheck.run) $('#dcSum').textContent = cleanError(e); }
}
function drawDocCheck(model) {
  const { text, suggestions, accepted } = docCheck;
  let html = '', at = 0;
  for (const s of suggestions) {
    html += esc(text.slice(at, s.start));
    const on = accepted.has(s.id);
    html += `<span class="dc-s${on ? ' on' : ''}" data-dc="${s.id}" title="${esc(s.why)}"><del>${esc(s.original)}</del><ins>${esc(s.replacement)}</ins><button type="button" class="dc-yes" aria-label="Accept">✓</button><button type="button" class="dc-no" aria-label="Reject">✕</button></span>`;
    at = s.end;
  }
  html += esc(text.slice(at));
  $('#dcText').innerHTML = html;
  $('#dcSum').textContent = suggestions.length ? `${suggestions.length} suggestion${suggestions.length === 1 ? '' : 's'} · ${accepted.size} accepted${model ? ` · ${model}` : ''}` : `No suggestions${model ? ` (${model})` : ''}. It reads well.`;
  $$('#dcText [data-dc]').forEach(el => {
    const id = Number(el.dataset.dc);
    el.querySelector('.dc-yes').onclick = () => { accepted.add(id); drawDocCheck(model); };
    el.querySelector('.dc-no').onclick = () => { accepted.delete(id); el.classList.add('off'); drawDocCheck(model); };
  });
  $('#dcAll').onclick = () => { suggestions.forEach(s => accepted.add(s.id)); drawDocCheck(model); };
  $('#dcNone').onclick = () => { accepted.clear(); drawDocCheck(model); };
}
async function docCheckResult() { return desktop.docs.apply({ text: docCheck.text, suggestions: docCheck.suggestions, accepted: [...docCheck.accepted] }); }
$('#dcCopy')?.addEventListener('click', async () => { await copyText(await docCheckResult(), null, `Copied, with ${docCheck.accepted.size} change${docCheck.accepted.size === 1 ? '' : 's'}`); });
$('#dcSave')?.addEventListener('click', async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([await docCheckResult()], { type: 'text/plain' })); a.download = `${docCheck.name.replace(/\.[a-z0-9]+$/i, '') || 'text'} (checked).txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
$('#dcClose')?.addEventListener('click', () => { desktop?.docs?.stop(); $('#docCheck').classList.add('hidden'); });

// ---------- 4.0 (PLAN-4 phase 7): site tests ----------
async function loadSiteTests(pick = '') {
  if (!desktop?.siteTest) return;
  const list = await desktop.siteTest.list().catch(() => []);
  $('#stSaved').innerHTML = '<option value="">New test</option>' + list.map(t => `<option value="${esc(t.name)}">${esc(t.name)}${t.last ? (t.last.passed ? ' — passed' : ' — failed') : ''}</option>`).join('');
  $('#stSaved').value = pick;
  siteTests = list;
}
let siteTests = [];
function stStep(r) {
  const ol = $('#stResults');
  ol.insertAdjacentHTML('beforeend', `<li class="${r.ok ? 'ok' : 'no'}"><b>${r.ok ? 'Passed' : 'Failed'}</b> <code>${esc(r.step)}</code>${r.note ? ` <span>${esc(r.note)}</span>` : ''}<small>${(r.ms / 1000).toFixed(1)} s</small>${r.shot ? `<img alt="The page after this step" src="${r.shot}">` : ''}</li>`);
}
if (desktop?.siteTest) {
  loadSiteTests();
  $('#stSaved').onchange = () => { const t = siteTests.find(x => x.name === $('#stSaved').value); $('#stName').value = t?.name || ''; $('#stSteps').value = t?.steps || ''; $('#stResults').innerHTML = ''; $('#stStatus').textContent = t?.last ? `Last run ${new Date(t.last.at).toLocaleString('en-ZA')}: ${t.last.passed ? 'passed' : `failed at ${t.last.failed}`}` : ''; };
  $('#stDraft').onclick = async () => { const w = $('#stWords').value.trim(); if (!w) { toast('Describe the test first.'); return; } $('#stStatus').textContent = 'Writing steps…'; try { $('#stSteps').value = await desktop.siteTest.draft(w); $('#stStatus').textContent = 'Check the steps, then Run.'; } catch (e) { $('#stStatus').textContent = cleanError(e); } };
  $('#stSave').onclick = async () => { try { await desktop.siteTest.save({ name: $('#stName').value, steps: $('#stSteps').value }); await loadSiteTests($('#stName').value.trim()); toast('Test saved'); } catch (e) { toast(cleanError(e)); } };
  $('#stDelete').onclick = async () => { const n = $('#stSaved').value; if (!n) return; await desktop.siteTest.remove(n); $('#stName').value = ''; $('#stSteps').value = ''; loadSiteTests(); };
  $('#stRun').onclick = async () => {
    const p = await desktop.siteTest.parse($('#stSteps').value);
    if (p.errors.length) { $('#stStatus').textContent = p.errors[0]; return; }
    $('#stResults').innerHTML = ''; $('#stStatus').textContent = `Running ${p.steps.length} steps in the Browser…`; $('#stRun').disabled = true;
    try {
      const r = await desktop.siteTest.run({ steps: $('#stSteps').value, name: siteTests.some(t => t.name === $('#stName').value.trim()) ? $('#stName').value.trim() : '' });
      $('#stResults').innerHTML = ''; r.results.forEach(stStep);
      $('#stStatus').textContent = r.passed ? `Passed: all ${r.results.length} steps (${(r.ms / 1000).toFixed(1)} s).` : `Failed at line ${r.results.at(-1).line}${r.skipped ? `; ${r.skipped} step${r.skipped === 1 ? '' : 's'} not run` : ''}.`;
      $('#stStatus').className = `st-status ${r.passed ? 'ok' : 'no'}`;
      loadSiteTests($('#stSaved').value);
    } catch (e) { $('#stStatus').textContent = cleanError(e); }
    $('#stRun').disabled = false;
  };
  desktop.siteTest.onStep(r => { $('#stStatus').textContent = `${r.ok ? 'Passed' : 'Failed'}: ${r.step}`; });
}

// ---------- 4.0 (PLAN-4 phase 8): Code → Work on code ----------
let codeProjects = [];
async function renderCodeDesk() {
  if (!desktop?.code) return;
  codeProjects = await desktop.code.projects().catch(() => []);
  const sel = $('#codeProject'), keep = sel.value;
  sel.innerHTML = codeProjects.map(p => `<option value="${esc(p.id)}">${esc(p.name)} — ${esc(p.path)}</option>`).join('');
  if (codeProjects.some(p => p.id === keep)) sel.value = keep;
  $('#codeTasks').classList.toggle('hidden', !codeProjects.length);
  $('#codeEmpty').innerHTML = codeProjects.length ? '' : 'No project yet. Add a folder on the <b>Folders</b> tab, or clone a repository on the <b>GitHub</b> tab.';
  codeProjectInfo();
}
async function codeProjectInfo() {
  const id = $('#codeProject').value; if (!id) { $('#codeInfo').textContent = ''; return; }
  $('#codeInfo').textContent = 'Looking…';
  try {
    const i = await desktop.code.info(id);
    const p = codeProjects.find(x => x.id === id);
    $('#codeInfo').textContent = [`${i.files} files`, i.languages.map(l => l.name).join(', '), i.git ? `git: ${i.branch}${i.changed ? `, ${i.changed} changed` : ''}${i.lastTag ? `, last tag ${i.lastTag}` : ''}` : 'not a git repository', i.readme ? i.readme : 'no README', p?.access === 'change' ? 'read and change' : 'read only'].filter(Boolean).join(' · ');
    $('[data-code="diff"]').disabled = !i.git; $('[data-code="changelog"]').disabled = !i.git;
  } catch (e) { $('#codeInfo').textContent = cleanError(e); }
}
async function runCodeTask(task) {
  const id = $('#codeProject').value; if (!id) return;
  if (task === 'audit') { showPage('reports'); return; }
  let file = '';
  if (task === 'comments') { file = await askText('Which file?', '', { hint: 'Its path in the project, for example src/app.js', placeholder: 'src/app.js', ok: 'Comment it', max: 300 }); if (!file) return; }
  try {
    const text = await desktop.code.task({ id, task, file, write: task === 'changelog' && codeProjects.find(p => p.id === id)?.access === 'change' });
    showPage('chat'); newChat(); sendMessage(text);
  } catch (e) { toast(cleanError(e)); }
}
if (desktop?.code) {
  $('#codeProject').onchange = codeProjectInfo;
  $$('#codeTasks [data-code]').forEach(b => b.onclick = () => runCodeTask(b.dataset.code));
}
// 4.1: a Windows notification was clicked (urgent mail, the morning brief): open the page it is about.
desktop?.onOpen?.((o) => {
  if (!o?.page) return;
  if (o.week) { showPage('home'); openWeek().catch(() => {}); return; }
  briefGo(o);
});
