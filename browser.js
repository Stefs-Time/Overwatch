// 3.8: the Browser page — a browser inside the app, with its own profile (not your Chrome, not the app's own data).
//   - Tabs, back and forward, reload, an address bar (an address, or words to search with DuckDuckGo), open the page
//     in your own browser, and clear this browser's data (sign-ins, cookies, cache).
//   - The tabs are <webview>s in one stage laid over the page; the stage never moves in the page (moving a webview
//     reloads it), it is placed over #browserView when the page shows and parked off screen when it does not, so the
//     assistant can keep working in a tab while you are in the chat.
//   - When the assistant uses a tab (Settings → Actions → Use the built-in browser), a banner says what it does, with
//     Stop, and the menu shows a badge. electron/browser.cjs keeps the rules (addresses, approvals, refused fields).
// Loaded before shell.js, which calls renderBrowser() when the page opens.
const brState = { tabs: [], active: null, seq: 0, agent: null, status: null, peek: false };
const brStage = document.createElement('div');
brStage.id = 'browserStage'; brStage.className = 'br-stage parked';
document.body.append(brStage);
const brErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const brTab = (id = brState.active) => brState.tabs.find(t => t.id === id);

function brPlace() {
  const view = $('#browserView');
  const shown = typeof shell !== 'undefined' && shell.page === 'browser' && view && view.offsetParent !== null;
  if (!shown && brState.peek) { brStage.classList.add('parked'); brStage.classList.remove('empty'); Object.assign(brStage.style, { left: `${Math.max(0, Math.round((innerWidth - brStage.offsetWidth) / 2))}px`, top: `${Math.max(0, Math.round((innerHeight - brStage.offsetHeight) / 2))}px` }); return; }   // behind an approval
  if (!shown) { brStage.classList.add('parked'); brStage.style.left = '-30000px'; return; }
  const r = view.getBoundingClientRect();
  brStage.classList.remove('parked');
  Object.assign(brStage.style, { left: `${Math.round(r.left)}px`, top: `${Math.round(r.top)}px`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px` });
}
// Placed at once and again a moment later (not on an animation frame: a window in the background gets none).
const brPlaceSoon = () => { brPlace(); setTimeout(brPlace, 60); };
new ResizeObserver(() => brPlace()).observe(document.body);
window.addEventListener('resize', brPlace);

function brNewTab(url = '', id = null, { focus = true } = {}) {
  const tab = { id: id || `tab${++brState.seq}`, title: 'New tab', url: '', loading: false, error: '', registered: false };
  const wv = document.createElement('webview');
  wv.setAttribute('partition', 'persist:browser');
  wv.setAttribute('src', 'about:blank');
  wv.setAttribute('allowpopups', '');   // only so a pop-up reaches the app, which opens it as a tab instead
  wv.className = 'br-view';
  wv.dataset.tab = tab.id;
  tab.view = wv;
  brState.tabs.push(tab);
  wv.addEventListener('dom-ready', async () => {
    if (tab.registered) return;
    tab.registered = true;
    try { await desktop.browser.register(tab.id, wv.getWebContentsId()); if (brState.active === tab.id) await desktop.browser.active(tab.id); if (url) await brGo(url, tab.id); } catch (e) { tab.error = brErr(e); brRender(); }
  });
  const sync = () => { try { tab.url = wv.getURL(); tab.title = wv.getTitle() || tab.url || 'New tab'; tab.canBack = wv.canGoBack(); tab.canForward = wv.canGoForward(); } catch {} brRender(); };
  wv.addEventListener('did-start-loading', () => { tab.loading = true; tab.error = ''; brRender(); });
  wv.addEventListener('did-stop-loading', () => { tab.loading = false; sync(); });
  wv.addEventListener('did-navigate', sync);
  wv.addEventListener('did-navigate-in-page', sync);
  wv.addEventListener('page-title-updated', sync);
  wv.addEventListener('did-fail-load', (e) => { if (e.isMainFrame && e.errorCode !== -3) { tab.error = tab.blocked || `The page did not load (${e.errorDescription || e.errorCode}).`; brRender(); } });
  brStage.append(wv);
  if (focus || !brState.active) brSelect(tab.id); else brRender();
  return tab;
}
function brSelect(id) {
  brState.active = id;
  for (const t of brState.tabs) t.view.classList.toggle('br-hidden', t.id !== id);
  if (brTab(id)?.registered) desktop.browser.active(id).catch(() => {});
  brRender();
}
function brClose(id) {
  const i = brState.tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  brState.tabs[i].view.remove();
  brState.tabs.splice(i, 1);
  if (brState.active === id) { const next = brState.tabs[Math.min(i, brState.tabs.length - 1)]; brState.active = null; if (next) brSelect(next.id); }
  brRender();
}
async function brGo(input, id = brState.active) {
  if (!String(input || '').trim()) return;
  let tab = brTab(id);
  if (!tab) { brNewTab(input); return; }
  tab.blocked = ''; tab.error = '';
  try { await desktop.browser.navigate(tab.id, input); } catch (e) { tab.error = brErr(e); brRender(); }
}

function renderBrowser() {
  const host = $('#browserBody');
  if (!host) return;
  if (!host.dataset.ready) {
    host.dataset.ready = '1';
    host.innerHTML = `<div class="br-bar">
        <div class="br-tabs" id="brTabs" role="tablist" aria-label="Browser tabs"></div>
        <button type="button" class="icon-btn" id="brNewTab" title="New tab" aria-label="New tab">${icon('plus')}</button>
      </div>
      <div class="br-nav">
        <button type="button" class="icon-btn br-back" id="brBack" title="Back" aria-label="Back">${icon('chevron')}</button>
        <button type="button" class="icon-btn br-fwd" id="brForward" title="Forward" aria-label="Forward">${icon('chevron')}</button>
        <button type="button" class="icon-btn" id="brReload" title="Reload" aria-label="Reload">${icon('retry')}</button>
        <form class="br-address" id="brForm"><input id="brAddress" type="text" spellcheck="false" autocomplete="off" placeholder="Type an address, or words to search" aria-label="Address"></form>
        <button type="button" class="icon-btn" id="brExternal" title="Open in your own browser" aria-label="Open in your own browser">${icon('external')}</button>
        <button type="button" class="icon-btn" id="brMore" title="Browser data" aria-label="Browser data" aria-expanded="false">${icon('more')}</button>
        <div class="br-menu hidden" id="brMenu" role="menu"><button type="button" role="menuitem" id="brClear">Clear this browser's data (sign-ins, cookies, cache)</button></div>
      </div>
      <div class="br-agent hidden" id="brAgent" role="status" aria-live="polite"></div>
      <div class="br-note hidden" id="brNote" role="alert"></div>
      <div class="br-view-host" id="browserView"><div class="br-empty" id="brEmpty">
        <h3>A browser inside the app</h3>
        <p>Its own profile: your Chrome, its sign-ins and history are not used, and nothing here reaches them. What you sign in to here stays here until you clear it.</p>
        <ul><li>Type an address above, or words to search with DuckDuckGo.</li><li id="brAssistantLine"></li><li>Pages never get your camera, microphone or location, downloads are off, and addresses on your own network open only when you type them.</li></ul>
      </div></div>`;
    $('#brNewTab').onclick = () => { brNewTab(); requestAnimationFrame(() => $('#brAddress').focus()); };
    $('#brBack').onclick = () => { const t = brTab(); if (t?.view.canGoBack()) t.view.goBack(); };
    $('#brForward').onclick = () => { const t = brTab(); if (t?.view.canGoForward()) t.view.goForward(); };
    $('#brReload').onclick = () => { const t = brTab(); if (!t) return; if (t.loading) t.view.stop(); else t.view.reload(); };
    $('#brForm').onsubmit = (e) => { e.preventDefault(); const v = $('#brAddress').value; $('#brAddress').blur(); brGo(v); };
    $('#brExternal').onclick = () => { const u = brTab()?.url; if (u && /^https:/.test(u)) desktop.browser.external(u); else toast('Only https pages open in your own browser.'); };
    $('#brMore').onclick = () => { const m = $('#brMenu'); m.classList.toggle('hidden'); $('#brMore').setAttribute('aria-expanded', !m.classList.contains('hidden')); };
    $('#brClear').onclick = async () => {
      $('#brMenu').classList.add('hidden');
      if (!confirm('Clear the built-in browser\'s data? You will be signed out of every site you signed in to here. Your own browser is not touched.')) return;
      await desktop.browser.clear(); for (const t of brState.tabs) t.view.reload(); toast('The built-in browser\'s data is cleared.');
    };
    document.addEventListener('click', (e) => { if (!e.target.closest('#brMore, #brMenu')) $('#brMenu')?.classList.add('hidden'); });
  }
  desktop.browser.status().then(s => { brState.status = s; const l = $('#brAssistantLine'); if (l) l.textContent = s.assistant ? 'The assistant can use it too: ask in a chat ("open … and find …"). Clicks that send or submit ask you first; passwords and payments are always yours.' : 'The assistant can use it too when you switch on Settings → Actions → Use the built-in browser.'; }).catch(() => {});
  brRender();
  brPlaceSoon();
}
function brRender() {
  const host = $('#brTabs');
  if (!host) return;
  const focused = document.activeElement?.closest?.('[data-br-tab]')?.dataset.brTab;
  host.innerHTML = brState.tabs.map(t => `<div class="br-tab${t.id === brState.active ? ' active' : ''}${brState.agent?.tab === t.id ? ' agent' : ''}" role="tab" tabindex="0" aria-selected="${t.id === brState.active}" data-br-tab="${esc(t.id)}" title="${esc(t.url || t.title)}"><span class="br-tab-title">${t.loading ? '<i class="br-spin" aria-hidden="true"></i>' : ''}${esc(t.title || 'New tab')}</span><button type="button" class="br-tab-x" data-br-close="${esc(t.id)}" aria-label="Close ${esc(t.title || 'tab')}">${icon('x')}</button></div>`).join('');
  host.querySelectorAll('[data-br-tab]').forEach(el => el.onclick = (e) => { if (!e.target.closest('[data-br-close]')) brSelect(el.dataset.brTab); });
  // 4.1: the tabs work from the keyboard too, and the focus stays on the tab when the strip is drawn again.
  host.querySelectorAll('[data-br-tab]').forEach(el => el.onkeydown = (e) => { if (e.target !== el || !['Enter', ' '].includes(e.key)) return; e.preventDefault(); brSelect(el.dataset.brTab); });
  if (focused) [...host.querySelectorAll('[data-br-tab]')].find(el => el.dataset.brTab === focused)?.focus();
  host.querySelectorAll('[data-br-close]').forEach(b => b.onclick = () => brClose(b.dataset.brClose));
  const t = brTab();
  const addr = $('#brAddress');
  if (addr && document.activeElement !== addr) addr.value = t && t.url !== 'about:blank' ? t.url : '';
  $('#brBack').disabled = !t?.canBack; $('#brForward').disabled = !t?.canForward; $('#brReload').disabled = !t;
  $('#brExternal').disabled = !t || !/^https:/.test(t.url || '');
  $('#brEmpty').classList.toggle('hidden', !!t && !!t.url && t.url !== 'about:blank');
  brStage.classList.toggle('empty', !t || !t.url || t.url === 'about:blank');
  const note = $('#brNote'); const msg = t?.error || '';
  note.textContent = msg; note.classList.toggle('hidden', !msg);
  const a = $('#brAgent');
  if (brState.agent) { a.innerHTML = `<span class="br-agent-dot" aria-hidden="true"></span><span>The assistant is using ${brState.agent.tab && brState.agent.tab !== brState.active ? 'another tab' : 'this tab'}: ${esc(brState.agent.what)}</span><button type="button" class="secondary" id="brAgentStop">Stop</button>`; a.classList.remove('hidden'); $('#brAgentStop').onclick = () => desktop.stop(); }
  else a.classList.add('hidden');
  brPlaceSoon();
}
if (desktop?.browser) {
  desktop.browser.onCommand((c) => {
    if (c?.op === 'peek') { brState.peek = !!c.on; brPlaceSoon(); return; }
    if (c?.op === 'close-tab') { brClose(c.id); return; }
    if (c?.op === 'new-tab') { renderBrowser(); brNewTab(c.assistant ? '' : c.url, c.id || null, { focus: true }); }
  });
  desktop.browser.onAgent((a) => {
    brState.agent = a;
    if (typeof setNavBadge === 'function') setNavBadge('browser', a ? 'AI' : '', a ? `The assistant is using the browser: ${a.what}` : '');
    brRender();
  });
  desktop.browser.onBlocked((b) => { const t = brState.tabs.find(x => x.id === b.tabId) || brTab(); if (t) { t.blocked = `Not opened: ${b.reason}`; t.error = t.blocked; brRender(); } });
  desktop.browser.onNotice((m) => toast(m));
}
