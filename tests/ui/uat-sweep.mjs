// UAT sweep: opens every screen and tab, finds every button, tab, toggle and menu item, checks it has something to
// do, clicks it, and records whether anything visibly happened, plus any errors. Destructive or outside-the-app
// controls are listed and skipped.
// Usage: node tests/ui/uat-sweep.mjs <devtools port> [report.json]
// Needs: mock Ollama (node tests/mock-ollama.mjs), the app on a throwaway profile (folder name containing
// "testdata-mock"), OLLAMA_HOST=127.0.0.1:11500, and for voice mode a silent fake microphone:
// --use-fake-device-for-media-stream (no file: Chromium plays a quiet beep pattern; voice volume is set to 0).
import fs from 'node:fs';
const [port = '9335', reportFile = ''] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300));
  if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));

if (!/testdata-mock/.test(await page(async () => (await ollamaDesktop.appInfo()).dataFolder))) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 150 });
await mock('/mock/pilot', { on: true });

// ---------- helpers inside the page ----------
await page(() => {
  window.__uat = {
    log: [],
    visible(el) { if (!el.isConnected) return false; const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('.hidden'); },
    label(el) { return (el.getAttribute('aria-label') || el.title || el.textContent || el.value || el.id || el.name || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 60); },
    path(el) { const ids = []; for (let n = el; n && n !== document.body; n = n.parentElement) if (n.id) { ids.push('#' + n.id); if (ids.length === 2) break; } return ids.reverse().join(' '); },
    // Does clicking this element reach any code? Own handler, a listener on it, a form submit, a label for an input,
    // or a listener on an ancestor (delegation; document/window-wide listeners do not count).
    handler(el) {
      const own = ['click', 'change', 'input', 'submit', 'mousedown', 'pointerdown', 'keydown', 'toggle'];
      if (el.onclick || el.onchange || el.oninput) return 'own';
      const listeners = getEventListeners(el); if (own.some(t => listeners[t]?.length)) return 'own';
      if (el.tagName === 'SUMMARY' || el.tagName === 'A' && el.getAttribute('href')) return 'native';
      if ((el.type === 'submit' || (el.tagName === 'BUTTON' && !el.getAttribute('type'))) && el.form) return 'form';
      if (el.hasAttribute('data-close-modal')) return 'close';
      if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes(el.type) && el.closest('label') && (el.onchange || getEventListeners(el).change)) return 'own';
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') {
        if (el.form) return 'form-field';
        for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const l = getEventListeners(n); if (l.change?.length || l.input?.length) return 'delegated'; }
        return 'none';
      }
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const l = getEventListeners(n); if (l.click?.length || n.onclick) return 'delegated'; }
      return 'none';
    },
    // What a person would notice: open dialogs, popups and menus, active tabs and toggles, field values, the toast,
    // the visible panels, and the clicked control's own label. Live meters and animations are ignored.
    signature(el) {
      const vis = (sel) => [...document.querySelectorAll(sel)].filter(n => this.visible(n)).map(n => n.id || n.className).join('|');
      const states = [...document.querySelectorAll('.active, .selected, .on, .open, [aria-selected="true"], [aria-pressed="true"]')].filter(n => this.visible(n)).map(n => n.id || n.dataset?.tab || n.dataset?.settingsTab || n.textContent.trim().slice(0, 20)).join('|');
      const fields = [...document.querySelectorAll('input, select, textarea')].filter(n => this.visible(n)).map(n => n.type === 'checkbox' || n.type === 'radio' ? (n.checked ? 1 : 0) : n.value.length).join('');
      const panels = [...document.querySelectorAll('[id]')].filter(n => this.visible(n) && n.children.length).length;
      const toast = document.querySelector('#toast.show')?.textContent || '';
      const folds = [...document.querySelectorAll('details')].filter(d => d.open).length;
      return JSON.stringify([vis('.help-modal, .workspace-modal, .voice-overlay, .screen-action-modal, .chat-popup, #modelMenu, .voice-settings'), states, fields, panels, toast, el?.isConnected ? el.textContent.trim().slice(0, 40) : 'gone', document.body.className, document.querySelectorAll('#messages .message').length, location.hash, folds]);
    },
    controls(root) { return [...document.querySelectorAll(`${root} button, ${root} [role="tab"], ${root} input[type="checkbox"], ${root} input[type="radio"], ${root} select, ${root} summary, ${root} a[href]`)].filter(el => this.visible(el)); }
  };
  window.confirm = (m) => { window.__uat.log.push('confirm: ' + String(m).split('\n')[0]); return false; };
  window.alert = (m) => { window.__uat.log.push('alert: ' + m); };
  return true;
});

// Controls that change or delete things outside this sweep, or open other programs: listed, not clicked.
const SKIP = /delete|remove|clear all|switch everything off|uninstall|install ollama|download|unload|restore|open data folder|open backups|open debug log|open (the )?folder|open microphone|ollama\.com|website|back up all chats|restore chats|import|export|save \.md|save as|export csv|export excel|start ollama|choose folder|attach a folder|add files|add folder|^screen|capture|open in|privacy report|save report|copy script|run step|run plan|allow once|exit voice|close voice|install kit|open kit|send message|save csv|save excel|save png/i;
const screens = [];
const results = [];
async function sweep(name, open, root, opts = {}) {
  await page(open);
  await wait(opts.settle || 400);
  const list = await page((r) => window.__uat.controls(r).map((el, i) => ({ i, label: window.__uat.label(el), tag: el.tagName.toLowerCase(), type: el.type || '', path: window.__uat.path(el), handler: window.__uat.handler(el), disabled: !!el.disabled })), root);
  const screen = { name, controls: list.length, noHandler: [], noEffect: [], clicked: 0, skipped: [], errors: [] };
  for (const c of list) {
    if (c.handler === 'none') screen.noHandler.push(`${c.label} (${c.tag}${c.path ? ' in ' + c.path : ''})`);
    if (c.disabled) continue;
    if (SKIP.test(c.label) || (opts.skip && opts.skip.test(c.label))) { screen.skipped.push(c.label); continue; }
    if (opts.noClick) continue;
    const before = errors.length;
    // Re-open the screen (a previous click may have closed or changed it), find the control again by position.
    await page(open); await wait(150);
    const outcome = await page(async (r, idx, label) => {
      const el = window.__uat.controls(r)[idx];
      if (!el || window.__uat.label(el) !== label) return { missing: true };
      const before = window.__uat.signature(el);
      const logBefore = window.__uat.log.length;
      const clip = navigator.clipboard.writeText('__uat__').catch(() => {});
      await clip;
      el.click();
      await new Promise(res => setTimeout(res, 600));
      const copied = await navigator.clipboard.readText().then(t => t !== '__uat__').catch(() => false);
      const toast = document.querySelector('#toast.show')?.textContent || '';
      return { changed: window.__uat.signature(el) !== before, dialogs: window.__uat.log.slice(logBefore), copied, failure: /could not|failed|error|went wrong/i.test(toast) ? toast : '' };
    }, root, c.i, c.label).catch(e => ({ error: e.message }));
    screen.clicked++;
    if (outcome.error) screen.errors.push(`${c.label}: ${outcome.error}`);
    else if (outcome.failure) screen.errors.push(`${c.label}: shows “${outcome.failure}”`);
    else if (!outcome.missing && !outcome.changed && !outcome.dialogs.length && !outcome.copied) screen.noEffect.push(c.label);
    if (errors.length > before) screen.errors.push(`${c.label}: ${errors.slice(before).join(' | ')}`);
    // Close anything the click opened on top (text dialog, popups), without closing the screen itself.
    await page(() => { document.querySelectorAll('.chat-popup:not(.hidden)').forEach(p => p.classList.add('hidden')); if (!document.querySelector('#textModal').classList.contains('hidden')) closeModal(document.querySelector('#textModal')); });
  }
  screens.push(screen);
  console.log(`${name}: ${screen.controls} controls, ${screen.clicked} clicked, ${screen.noHandler.length} without a handler, ${screen.noEffect.length} with no visible effect, ${screen.errors.length} errors`);
}

// ---------- set up some content: a chat with answers, a data file, an API ----------
await page(async () => {
  const fsPath = (await ollamaDesktop.appInfo()).dataFolder + '\\uat.csv';
  await ollamaDesktop.saveChats(state.chats);
  return fsPath;
});
await page(async () => { newChat(); selectModel('mini:1b'); await sendMessage('Hello there'); for (let i = 0; i < 100 && state.busy; i++) await new Promise(r => setTimeout(r, 100)); return activeChat().messages.length; });
{
  const csv = (await page(async () => (await ollamaDesktop.appInfo()).dataFolder)) + '\\uat-sales.csv';
  fs.writeFileSync(csv, 'month,region,sales\nJan,North,120\nFeb,North,140\nJan,South,90\nFeb,South,110\n');
  await page(async (p) => { await ollamaDesktop.data.addPaths([p]); await refreshSources(); return true; }, csv);
  await mock('/mock/script', { replies: [
    { tool_calls: [{ function: { name: 'run_sql', arguments: { source: 'local', sql: 'SELECT region, SUM(sales) AS total FROM uat_sales GROUP BY region', title: 'Sales by region' } } }] },
    { tool_calls: [{ function: { name: 'make_chart', arguments: { source: 'local', sql: 'SELECT month, SUM(sales) AS total FROM uat_sales GROUP BY month', chart_type: 'bar', title: 'Sales by month' } } }] },
    { content: 'North sold 260 and South 200.' },
  ] });
  await page(async () => {
    newChat(); selectModel('thinker:14b'); attachSources([dataState.sources.find(s => s.type === 'file').id]);
    await sendMessage('Sales by region, and a chart by month'); for (let i = 0; i < 100 && state.busy; i++) await new Promise(r => setTimeout(r, 100));
    window.__cardsChat = state.active;
    return document.querySelectorAll('#messages .artifact').length;
  }).then(n => console.log('answer cards made:', n));
}
await page(async () => { await ollamaDesktop.data.saveApi({ name: 'Shop', baseUrl: 'http://127.0.0.1:11500/shop', authType: 'none', endpoints: [{ name: 'List orders', method: 'GET', path: '/orders' }] }); await refreshSources(); return true; });

await sweep('Main window', () => { document.querySelectorAll('.help-modal:not(.hidden), .workspace-modal:not(.hidden)').forEach(m => closeModal(m)); if (state.voiceActive) closeVoiceMode(); document.querySelector('#modelMenu')?.classList.add('hidden'); }, 'body > :not(.help-modal):not(.workspace-modal):not(.voice-overlay):not(.screen-action-modal)', { skip: /^voice|dictate|stop generating/i });
await page(() => window.__uat.log.length);
await sweep('Model picker', () => { document.querySelector('#modelMenu').classList.remove('hidden'); }, '#modelMenu', { skip: /auto|mini|seer|thinker|pilot/i });
await sweep('Chat menu (···)', () => { renderChatList(); const b = document.querySelector('[data-toggle-chat-menu]'); const p = document.querySelector(`[data-chat-popup="${b?.dataset.toggleChatMenu}"]`); if (p?.classList.contains('hidden')) b?.click(); }, '.chat-popup:not(.hidden)', { skip: /rename/i });
await sweep('Answer buttons', () => {}, '#messages', { skip: /listen/i });
await sweep('Settings · General', () => { if (document.querySelector('#settingsModal').classList.contains('hidden')) openSettings(); showSettingsTab('general'); }, '#settingsModal', { settle: 700, skip: /save|cancel|actions|roadmap|done/i });
await sweep('Settings · Actions', () => { if (document.querySelector('#settingsModal').classList.contains('hidden')) openSettings().then(() => showSettingsTab('actions')); else showSettingsTab('actions'); }, '#actionsPane', { settle: 900 });
await page(() => { closeModal(document.querySelector('#settingsModal')); });
for (const tab of ['ollama', 'models', 'deploy']) { await page((t) => { window.__setupTab = t; }, tab); await sweep(`Setup · ${tab}`, () => { if (document.querySelector('#setupModal').classList.contains('hidden')) openSetup(window.__setupTab); document.querySelector(`#setupModal [data-tab="${window.__setupTab}"]`)?.click(); }, '#setupModal', { settle: 900 }).catch(e => console.log('setup', tab, e.message)); }
await page(() => closeModal(document.querySelector('#setupModal')));
await sweep('Knowledge & data', () => { if (document.querySelector('#dataModal').classList.contains('hidden')) openModal('#dataModal'); }, '#dataModal', { settle: 600 });
await page(() => closeModal(document.querySelector('#dataModal')));
await sweep('Explorer (API)', () => { if (document.querySelector('#explorerModal').classList.contains('hidden')) openExplorer(dataState.sources.find(s => s.type === 'api').id); }, '#explorerModal', { settle: 900 });
await page(() => closeModal(document.querySelector('#explorerModal')));
await sweep('Privacy & system', () => { if (document.querySelector('#systemModal').classList.contains('hidden')) openSystem('privacy'); }, '#systemModal', { settle: 900 });
await page(() => closeModal(document.querySelector('#systemModal')));
for (const [name, show] of [['Data · REST API form', 'showApiForm()'], ['Data · Note form', 'showNoteForm()'], ['Data · Database form', "showServerForm('postgres')"]]) {
  await page((code) => { window.__showForm = code; }, show);
  await sweep(name, () => { if (document.querySelector('#dataModal').classList.contains('hidden')) openModal('#dataModal'); if (!document.querySelector('#dataModal .settings-form:not(.hidden), #dataModal form:not(.hidden)')) (0, eval)(window.__showForm); }, '#dataModal', { settle: 600, skip: /^← all connectors$|back|connect|save/i }).catch(e => console.log(name, e.message));
  await page(() => closeModal(document.querySelector('#dataModal')));
}
await sweep('Explorer (file)', () => { if (document.querySelector('#explorerModal').classList.contains('hidden')) openExplorer(dataState.sources.find(s => s.type === 'file').id); }, '#explorerModal', { settle: 1200 });
await page(() => closeModal(document.querySelector('#explorerModal')));
await sweep('Answer cards (table, chart)', () => { if (state.active !== window.__cardsChat) openChat(window.__cardsChat); }, '#messages', { settle: 700, skip: /listen|run step by step/i });
await sweep('Voice mode', async () => { if (!state.voiceActive) { VoiceEngine.savePrefs({ volume: 0 }); await openVoiceMode(); } document.querySelector('#voiceSettings').classList.add('hidden'); }, '#voiceOverlay', { settle: 1500, skip: /settings|^close|exit|leave/i });
await page(() => closeVoiceMode());
await sweep('Help', () => { if (document.querySelector('#helpModal').classList.contains('hidden')) openModal('#helpModal'); }, '#helpModal');
await page(() => closeModal(document.querySelector('#helpModal')));
await sweep('Voice settings', async () => { if (!state.voiceActive) { VoiceEngine.savePrefs({ volume: 0 }); await openVoiceMode(); } if (document.querySelector('#voiceSettings').classList.contains('hidden')) { document.querySelector('#voiceSettings').classList.remove('hidden'); await renderVoiceSettings(); } }, '#voiceSettings', { settle: 1500, skip: /preview|check interrupting|^af_|^am_|^bf_|^bm_|bella|heart|michael|emma|george|nicole|sky|adam|fable|lewis|isabella|natural|windows/i });
await page(() => closeVoiceMode());

// ---------- targeted checks for things reported or easy to get wrong ----------
const checks = [];
const check = (label, ok, extra = '') => { checks.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); };
const named = await page(async () => ({ rename: !!document.querySelector('#ctxRename') || !!document.querySelector('#setName'), label: document.querySelector('#ctxAssistantName').textContent, placeholder: document.querySelector('#prompt').placeholder, saved: (await ollamaDesktop.getSettings()).assistantName, kept: (await ollamaDesktop.saveSettings({ ...(await ollamaDesktop.getSettings()), assistantName: 'Orion' })).assistantName, addressed: addressedTo('Overwatch, what is on today?') }));
check('The assistant is Overwatch, with no way to rename it', !named.rename && named.label === 'Overwatch' && /Overwatch/.test(named.placeholder) && named.saved === 'Overwatch' && named.kept === 'Overwatch', JSON.stringify(named));
check('"Overwatch, …" is understood as talking to it', named.addressed === 'what is on today?', named.addressed);
const chatRename = await page(async () => {
  renderChatList(); const id = state.chats[0].id;
  document.querySelector(`[data-toggle-chat-menu="${id}"]`)?.click(); await new Promise(r => setTimeout(r, 100));
  document.querySelector(`[data-rename-chat="${id}"]`).click(); await new Promise(r => setTimeout(r, 150));
  document.querySelector('#textModalInput').value = 'Renamed by UAT'; document.querySelector('#textForm').requestSubmit(); await new Promise(r => setTimeout(r, 300));
  return { title: state.chats.find(c => c.id === id).title, listed: document.querySelector('.chat-list')?.textContent.includes('Renamed by UAT') };
});
check('Rename a chat from its menu', chatRename.title === 'Renamed by UAT' && chatRename.listed, JSON.stringify(chatRename));
const srcRename = await page(async () => {
  const s = dataState.sources.find(x => x.type === 'api'); attachSources([s.id]); renderSources(); document.querySelector(`[data-source-menu="${s.id}"]`)?.click(); await new Promise(r => setTimeout(r, 100));
  const btn = document.querySelector(`[data-rename-source="${s.id}"]`); if (!btn) return { missing: true };
  btn.click(); await new Promise(r => setTimeout(r, 150));
  document.querySelector('#textModalInput').value = 'Shop renamed'; document.querySelector('#textForm').requestSubmit(); await new Promise(r => setTimeout(r, 800));
  return { name: dataState.sources.find(x => x.id === s.id).name };
});
check('Rename a data source from its menu', srcRename.name === 'Shop renamed', JSON.stringify(srcRename));
const stt = await page(async () => {
  if (!state.voiceActive) { VoiceEngine.savePrefs({ volume: 0 }); await openVoiceMode(); }
  document.querySelector('#voiceSettings').classList.remove('hidden'); await renderVoiceSettings();
  const shown = { setup: !!document.querySelector('#vsSetup')?.textContent.trim(), options: document.querySelectorAll('#voiceSettings select, #voiceSettings input[type=range], #voiceSettings input[type=radio]').length };
  return { prefs: (await desktop.voice.status()).prefs, shown };
});
check('3.13: voice has no options: Whisper small and the Heart voice, set up in one step', stt.prefs.sttModel === 'Xenova/whisper-small' && stt.prefs.naturalVoice === 'af_heart' && stt.shown.setup && stt.shown.options === 0, JSON.stringify(stt));
await page(() => closeVoiceMode());

// Copy buttons: what lands on the Windows clipboard (read with PowerShell, outside the app).
const { execSync } = await import('node:child_process');
const clip = () => execSync('powershell -NoProfile -Command Get-Clipboard', { encoding: 'utf8' }).trim();
for (const [label, sel] of [['Copy an answer', '#messages [data-act="copy"]'], ['Copy a Setup command', '#setupModal .copy-btn']]) {
  await page((q) => { if (q.includes('setup')) openSetup('ollama'); else { document.querySelectorAll('.help-modal').forEach(m => closeModal(m)); if (typeof showPage === 'function') showPage('chat'); } return true; }, sel);
  await wait(400);
  const expected = await page((q) => { const b = [...document.querySelectorAll(q)].find(x => window.__uat.visible(x)); if (!b) return null; const code = b.closest('.code-block, .script')?.querySelector('code')?.textContent; b.click(); return code || 'answer'; }, sel);
  await wait(500);
  const got = clip();
  check(label + ' puts it on the clipboard', expected && (expected === 'answer' ? got.length > 0 && !/^__uat__$/.test(got) : got === expected.trim()), got.slice(0, 60));
}
await page(() => closeModal(document.querySelector('#setupModal')));
const logo = await page(async () => { openChat(state.chats[0].id); await new Promise(r => setTimeout(r, 200)); document.querySelector('.brand').click(); await new Promise(r => setTimeout(r, 200)); return { active: state.active, welcome: !document.querySelector('#welcome').classList.contains('hidden') }; });
check('The logo goes to the start screen', logo.active === null && logo.welcome, JSON.stringify(logo));
const recheck = await page(async () => { openSetup('ollama'); await new Promise(r => setTimeout(r, 600)); document.querySelector('#setupRecheck').click(); await new Promise(r => setTimeout(r, 1500)); const t = document.querySelector('#toast').textContent; closeModal(document.querySelector('#setupModal')); return t; });
check('Check again says what it found', /^Checked:/.test(recheck), recheck);
const unanswered = await page(async () => {
  const c = { id: crypto.randomUUID(), title: 'Unanswered', messages: [{ role: 'user', content: 'Is this answered?' }], model: 'mini:1b', updated: Date.now() };
  state.chats.unshift(c); persist(); openChat(c.id); await new Promise(r => setTimeout(r, 200));
  const note = document.querySelector('#messages .unanswered');
  if (!note) return { note: false };
  note.querySelector('button').click();
  for (let i = 0; i < 100 && (state.busy || c.messages.length < 2); i++) await new Promise(r => setTimeout(r, 100));
  return { note: true, replied: c.messages.at(-1).role === 'assistant', gone: !document.querySelector('#messages .unanswered') };
});
check('A message without a saved reply offers "Get a reply", and it works', unanswered.note && unanswered.replied && unanswered.gone, JSON.stringify(unanswered));
const pin = await page(async () => { renderChatList(); const id = state.chats[1].id; document.querySelector(`[data-toggle-chat-menu="${id}"]`).click(); await new Promise(r => setTimeout(r, 100)); document.querySelector(`[data-pin-chat="${id}"]`).click(); await new Promise(r => setTimeout(r, 200)); const pinned = state.chats.find(c => c.id === id).pinned; const first = document.querySelector('#chatList [data-open-chat]')?.dataset.openChat === id; return { pinned, first }; });
check('Pin moves a chat to the top', pin.pinned && pin.first, JSON.stringify(pin));
check('3.12: the message box has no Chat / Plan / Recommend switch', await page(() => !document.querySelector('#modeSwitch')));
const early = await page(() => { try { VoiceEngine.savePrefs({ volume: 0 }); return true; } catch (e) { return e.message; } });
check('Changing a voice setting before voice mode has loaded does not fail', early === true, String(early));

const report = { when: new Date().toISOString(), screens, checks, dialogs: await page(() => window.__uat.log), errors };
if (reportFile) fs.writeFileSync(reportFile, JSON.stringify(report, null, 1));
for (const s of screens) {
  if (s.noHandler.length) console.log(`  [${s.name}] no handler: ${s.noHandler.join('; ')}`);
  if (s.noEffect.length) console.log(`  [${s.name}] no visible effect: ${s.noEffect.join('; ')}`);
  if (s.errors.length) console.log(`  [${s.name}] errors: ${s.errors.join('; ')}`);
}
for (const c of checks) console.log(c);
console.log(`console errors: ${errors.length}`);
await mock('/mock/pilot', { on: false });
ws.close();
