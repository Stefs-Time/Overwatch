// The app shell (3.0) in the real window, against mock Ollama: the menu and pages, the simple home page, the Simple
// and Ultimate layouts, the windows shown as pages, and Settings → Functions (a function switched off leaves the
// menu, the home page and the assistant's tools).
// Usage: node tests/ui/shell.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const visible = (sel) => page((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }, sel);

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 20 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.setShell({ functions: { email: true, images: true, photos: true, data: true, system: true, learning: true, browser: true } }); shell.functions = (await ollamaDesktop.getSettings()).functions; renderNav(); showPage('home'); return true; });

// 1. The home page.
check('3.13: the menu is Home, Chats and the 8 desks (Code is Work on code, GitHub, Audit report and Folders as tabs)', JSON.stringify(await page(() => $$('#appNav [data-page]').map(b => b.dataset.page))) === JSON.stringify(['home', 'chat', 'photos', 'email', 'system', 'code', 'images', 'documents', 'data', 'actions', 'models', 'admin', 'settings']) && JSON.stringify(await page(() => $$('#appNav [data-page]').map(b => [...b.childNodes].filter(n => !n.classList?.contains('nav-badge')).map(n => n.textContent).join('').trim()))) === JSON.stringify(['Home', 'Chats', 'Photos', 'Mail', 'PC', 'Code', 'Create', 'Documents', 'Business', 'Actions', 'Models', 'Admin', 'Settings']), await page(() => $$('#appNav [data-page]').map(b => b.dataset.page).join()));
check('the home page (Nova look): status, greeting, the orb, the Ask bar, quick actions and the glance panel', await visible('#homeAskInput') && await visible('#homeOrb') && await visible('#homeStatusPill') && (await page(() => $$('#homeQuick button').length)) >= 3 && await visible('#homeNeeds') && await visible('#homeConn') && !(await visible('#homeCards')) && !(await visible('#ccKpis')) && !(await visible('#messages')));
check('the menu is labelled, folds to icons and remembers it, and shows the assistant status', await page(async () => { const labelled = $('#appNav [data-page="chat"] span')?.offsetWidth > 20 && !!$('#navCompanion'); $('#navFold').click(); await new Promise(r => setTimeout(r, 350)); const folded = document.body.classList.contains('nav-folded') && !($('#appNav [data-page="chat"] span')?.offsetWidth) && localStorage.getItem('ollama-nav-folded') === '1'; $('#navFold').click(); await new Promise(r => setTimeout(r, 350)); return labelled && folded && !document.body.classList.contains('nav-folded'); }));
check('dark only: no theme button, no light rules', await page(() => !$('#themeBtn') && ![...document.styleSheets].some(sh => { try { return [...sh.cssRules].some(r => /\.light\b/.test(r.selectorText || '')); } catch { return false; } })));
check('Ctrl+K on Home puts the cursor in the Ask bar', await page(async () => { showPage('home'); document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); await new Promise(r => setTimeout(r, 100)); return document.activeElement === $('#homeAskInput'); }));
check('Needs you shows something to do, or says nothing needs you', await until(() => $('#homeNeeds')?.textContent.trim().length > 5, 6000));
check('Code: one menu entry; its pages are tabs, and the entry stays lit on each', await page(async () => { showPage('reports'); const lit1 = $('#appNav [data-desk="code"]')?.classList.contains('active'); const tabs = $$('#reportsPage .desk-tabs [data-desk-tab]').map(b => b.textContent).join(); $('#reportsPage .desk-tabs [data-desk-tab="folders"]').click(); await new Promise(r => setTimeout(r, 200)); const lit2 = $('#appNav [data-desk="code"]')?.classList.contains('active') && !$('#foldersPage').classList.contains('hidden'); showPage('home'); return lit1 && lit2 && tabs === 'Work on code,GitHub,Audit report,Folders'; }));
check('Actions desk: recent decisions and the switches link', await page(async () => { showPage('actions'); await new Promise(r => setTimeout(r, 600)); const ok = !!$('#actLog li') && /switched/.test($('#actSummary').textContent); showPage('home'); return ok; }));
check('the old top-bar buttons are gone from view (the menu replaces them)', !(await visible('#openEmail')) && !(await visible('#openSystem')) && !(await visible('#openSettings')));

// 2. Pages: each window opens as a page, without a backdrop or a close cross, and Done goes back.
for (const [id, modal] of [['email', '#emailModal'], ['system', '#systemModal'], ['models', '#setupModal'], ['settings', '#settingsModal']]) {
  await page((p) => { showPage(p); return true; }, id);
  const ok = await until((m) => { const e = $(m); return e && !e.classList.contains('hidden') && e.classList.contains('as-page') && getComputedStyle(e).position === 'static'; }, 6000, modal);
  const cross = await page((m) => { const x = $(m).querySelector('.help-dialog > header [data-close-modal]'); return x ? getComputedStyle(x).display : 'none'; }, modal);
  check(`${id}: opens as a page in the main area, no backdrop, no close cross`, !!ok && cross === 'none' && (await page(() => document.body.dataset.page)) === id);
}
await page(() => { showPage('chat'); return true; });
await page(() => { showPage('settings'); return true; });
await until(() => !$('#settingsModal').classList.contains('hidden'), 5000);
await page(() => { closeModal($('#settingsModal')); return true; });
check('closing a page (Done) goes back to where you were', (await page(() => shell.page)) === 'chat');
await page(() => { showPage('system'); return true; });
await page(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; });
await wait(200);
check('Esc does not throw you off a page', (await page(() => shell.page)) === 'system' && !(await page(() => $('#systemModal').classList.contains('hidden'))));
const gpuText = await until(() => $('#systemModal')?.textContent.match(/GPU memory|No graphics card readings/)?.[0], 8000);
check('the System monitor page shows the graphics card (any maker) or says it has no readings', !!gpuText, gpuText);
await page(() => { showPage('photos'); return true; });
check('Photos without a library: an explanation and "Add a photo folder"', /Add a photo folder/.test(await page(() => $('#photoLibBar').textContent)) && await page(() => $('#photosModal').classList.contains('hidden')));
await page(() => { showPage('images'); return true; });
check('Images: says honestly what it needs and that nothing downloads by itself', await until(() => /Nothing downloads until you press/.test($('#imagesBody').textContent) && /Download 6.7 GB/.test($('#imagesBody').textContent), 8000));

// 3. Sending from home goes to the chat.
await mock('/mock/script', { replies: [{ content: 'Hello from the mock.' }] });
await page(() => { showPage('home'); $('#homeAskInput').value = 'Say hello'; $('#homeAsk').requestSubmit(); return true; });
await until(() => state.busy, 5000); await until(() => !state.busy, 20000);
check('asking on the home page opens the chat and answers there', (await page(() => shell.page)) === 'chat' && /Hello from the mock/.test(await page(() => $('#messages').textContent)));

// 4. 3.12: one layout. No layout switch, KPI strip or model mesh.
check('one layout: no layout switch, KPI strip or model mesh', !(await page(() => !!$('#uiMode'))) && !(await visible('#ccKpis')) && !(await visible('.cc-mesh')));

// 5. Settings → Functions.
await page(async () => { showPage('settings'); await new Promise(r => setTimeout(r, 300)); showSettingsTab('functions'); return true; });
check('Settings → Functions lists each function with a switch (3.12: no Weather, no Specialists)', (await page(() => $$('#fnList [data-fn]').map(c => c.dataset.fn).join())) === 'email,images,photos,data,folders,github,browser,learning,web,voice,scheduled,system');
await page(() => { $('#fnList [data-fn-open="learning"]').click(); return true; });
check('Learning, which has no menu entry, opens from Settings → Functions', await until(() => shell.page === 'learning', 4000));
await page(async () => { showPage('settings'); await new Promise(r => setTimeout(r, 300)); showSettingsTab('functions'); return true; });
await page(() => { const c = $('#fnList [data-fn="email"]'); c.checked = false; c.dispatchEvent(new Event('change')); return true; });
await until(async () => (await ollamaDesktop.getSettings()).functions?.email === false, 5000);
await page(() => { showPage('home'); return true; });
check('Email switched off: gone from the menu and the home page, and saved', await page(() => !$('#appNav [data-page="email"]') && !/Check my email/.test($('#homeQuick').textContent)));
await page(() => { showPage('email'); return true; });
check('…and its page cannot be opened (home instead)', (await page(() => shell.page)) === 'home');
// The assistant's tools: with an account and "Read email" on, an email question gets the email tools while Email is
// on, and none once Email is switched off.
await page(async () => { await ollamaDesktop.email.save({ address: 'test@example.invalid', preset: 'custom', imap: { host: 'imap.example.invalid', port: 993, secure: true, user: 'x', pass: 'y' } }); await ollamaDesktop.actions.set({ readEmail: true }); return true; });
const askEmail = async () => {
  await mock('/mock/script', { replies: [{ content: 'Noted.' }] });
  await page(() => { newChat(); selectModel('auto'); sendMessage('Check my email inbox for new messages'); return true; });
  await until(() => state.busy, 5000); await until(() => !state.busy, 20000);
  return ((await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json()).tools || []).map(t => t.function.name);
};
await page(async () => { await ollamaDesktop.setShell({ functions: { email: true } }); return true; });
const withEmail = await askEmail();
check('control: Email on, the assistant is offered the email tools', withEmail.some(n => /email|inbox|mail/i.test(n)), withEmail.join());
await page(async () => { await ollamaDesktop.setShell({ functions: { email: false } }); return true; });
const withoutEmail = await askEmail();
check('Email off: the assistant is not offered email tools', !withoutEmail.some(n => /email|inbox|mail/i.test(n)), withoutEmail.join());
await page(async () => { await ollamaDesktop.setShell({ functions: { email: true } }); shell.functions.email = true; renderNav(); return true; });
check('switched back on, Email is in the menu again', await page(() => !!$('#appNav [data-page="email"]')));
await page(async () => { const a = (await ollamaDesktop.email.list()).accounts.find(x => x.address === 'test@example.invalid'); if (a) await ollamaDesktop.email.remove(a.id); await ollamaDesktop.actions.allOff(); return true; });

// 6. No sideways scrolling on any page, at a normal and a narrow width.
for (const width of [1280, 700]) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  const wide = [];
  for (const p of ['home', 'chat', 'email', 'images', 'photos', 'data', 'folders', 'github', 'reports', 'learning', 'browser', 'system', 'models', 'settings']) {
    await page((x) => { showPage(x); return true; }, p); await wait(250);
    if (await page(() => document.documentElement.scrollWidth > innerWidth + 1 || ($('#pageHost').scrollWidth > $('#pageHost').clientWidth + 1))) wide.push(p);
  }
  check(`no page scrolls sideways at ${width} px`, !wide.length, wide.join());
}
await cdp('Emulation.clearDeviceMetricsOverride');
await page(() => { showPage('home'); return true; });
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
