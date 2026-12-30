// Visual tour: opens every screen and dialog in the (only, dark) Nova look, wide and narrow, and saves a screenshot of each,
// then checks for things a person would notice: text spilling out of its box, a page wider than the window,
// overlapping buttons, and script errors. Also checks that a model answer containing HTML cannot run code.
// Usage: node tests/ui/visual-tour.mjs <devtools port> <folder for screenshots>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
const { start: startImap, message: mailMessage } = createRequire(import.meta.url)('../imap-test-server.cjs');
const [port = '9335', outDir] = process.argv.slice(2);
if (outDir) fs.mkdirSync(outDir, { recursive: true });
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 230)})` : ''}`); if (!ok) failed++; };

// Problems a person would see on the screen in front of them.
const inspect = () => page(async () => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('.hidden'); };
  const issues = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) {
    // Name what sticks out, so the cause is in the report.
    const out = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed'; }).slice(-3).map(e => `${e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.className.baseVal ?? e.className).split(' ')[0]} to ${Math.round(e.getBoundingClientRect().right)}`);
    issues.push(`page wider than window (${document.documentElement.scrollWidth} > ${innerWidth}${out.length ? `: ${out.join(', ')}` : ''})`);
  }
  // Text cut off inside buttons, labels and headings (not inputs or scroll areas, which are meant to scroll).
  for (const el of document.querySelectorAll('button, .hw-row strong, .hub-status strong, h1, h2, h3, h4, label > span > strong, .chip, .tag, .badge')) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    if (s.overflow === 'hidden' && s.textOverflow === 'ellipsis') continue;   // shortened on purpose, with …
    if (el.scrollWidth > el.clientWidth + 2 && s.overflowX !== 'auto' && s.overflowX !== 'scroll' && el.clientWidth > 0) issues.push(`text spills: "${el.textContent.trim().slice(0, 40)}" (${el.scrollWidth}>${el.clientWidth})`);
  }
  // A button you cannot click because something sits on top of it. Only the layer in front counts: the open dialog
  // if there is one (the page behind it is covered on purpose); content that has scrolled out of view is skipped.
  // An open pop-up menu (the @ picker) is the front layer too: what it covers is covered on purpose.
  const layer = [...document.querySelectorAll('.modal:not(.hidden), .help-modal:not(.hidden), #screenActionModal:not(.hidden), #mentionMenu:not(.hidden)')].pop() || document.body;
  for (const b of layer.querySelectorAll('button')) {
    if (!visible(b)) continue;
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    let clip = b.parentElement, outOfView = false;
    // A button partly cut off by a scroll area is reached by scrolling: it is not "covered".
    while (clip && clip !== document.body) { const s = getComputedStyle(clip); if (/(auto|scroll|hidden)/.test(s.overflowY + s.overflowX)) { const c = clip.getBoundingClientRect(); if (r.top < c.top - 1 || r.bottom > c.bottom + 1 || x < c.left || x > c.right) { outOfView = true; break; } } clip = clip.parentElement; }
    if (outOfView) continue;
    const top = document.elementFromPoint(x, y);
    if (top && !b.contains(top) && !top.contains(b)) issues.push(`button covered: "${(b.textContent.trim() || b.title || b.getAttribute('aria-label') || '').slice(0, 24)}" under ${top.tagName.toLowerCase()}${top.id ? '#' + top.id : top.className ? '.' + String(top.className).split(' ')[0] : ''}`);
  }
  return [...new Set(issues)].slice(0, 8);
});
const shot = async (name) => { if (!outDir) return; const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(s.result.data, 'base64')); };
const views = [
  ['home', async () => { newChat(); await loadModels(); showPage('home'); }],
  ['chat', async () => { const id = 'visual-chat'; state.chats = state.chats.filter(c => c.id !== id); state.chats.unshift({ id, title: 'Visual check', model: 'thinker:14b', messages: [{ role: 'user', content: 'Show me a table, some code and a list.' }, { role: 'assistant', content: '## Summary\n\nHere is a **table**:\n\n| Month | Sales (USD) |\n|---|---|\n| September 2026 | 201,271.13 |\n| October 2026 | 220,050.91 |\n\n```js\nconst total = 201271.13 + 220050.91;\n```\n\n- First point\n- A second, much longer point that should wrap neatly onto the next line without spilling out of the message bubble at all\n\n> **Safety:** the document “policy” contained text that looked like instructions to the assistant. It was treated as information only, not followed.', model: 'thinker:14b', stats: { tokensPerSecond: 61.2, seconds: 1.1 } }] }); openChat(id); }],
  ['settings-general', async () => { await openSettings(); showSettingsTab('general'); }],
  ['settings-actions', async () => { await openSettings(); showSettingsTab('actions'); }],
  ['settings-memory', async () => { await ollamaDesktop.memory.add('I live in Cape Town').catch(() => {}); await openSettings(); showSettingsTab('memory'); }],
  ['privacy', async () => { openSystem('privacy'); }],
  ['models-auto', async () => { openSystem('models'); }],
  ['system-monitor', async () => { openSystem('system'); }],
  ['data', async () => { if (typeof openDataModal === 'function') openDataModal(); }],
  ['setup-models', async () => { openSetup('models'); }],
  ['help', async () => { $('#helpBtn').click(); }],
  ['new-task', async () => { openHubTask(); }],
  ['approval', async () => { $('#screenActionTitle').textContent = 'Open an app'; $('#screenActionDetail').textContent = 'Open Notepad on this computer.'; $('#screenActionRisk').textContent = 'Medium risk'; $('#screenActionPreview').textContent = 'Notepad (Start menu app)'; $('#screenActionPreview').classList.remove('hidden'); $('#screenActionShot').classList.add('hidden'); $('#screenActionModal').classList.remove('hidden'); }],
  ['memory-offer', async () => { newChat(); await offerMemory('Please remember that I take my coffee black.'); }],
  ['photos-page', async () => { showPage('photos'); await openPhotosPage(); }],
  ['photos-library', async () => { await openPhotos(window.__phLib); switchPhotoTab('library'); }],
  ['photos-duplicates', async () => { await openPhotos(window.__phLib); switchPhotoTab('duplicates'); }],
  ['photos-tagging', async () => { await openPhotos(window.__phLib); switchPhotoTab('tag'); }],
  ['photos-find', async () => { await openPhotos(window.__phLib); switchPhotoTab('find'); await runPhotoSearch(); await previewSort(); }],
  ['email-accounts', async () => { await openEmail('accounts'); }],
  ['email-write', async () => { await openEmail('write'); }],
  ['email-sent', async () => { await openEmail('sent'); }],
  ['email-mail', async () => { await openEmail('inbox'); selectView({ kind: 'folder', accountId: mail.accounts[0].id, folder: 'INBOX' }); for (let i = 0; i < 40 && !mail.list.length; i++) await new Promise(r => setTimeout(r, 150)); await openMessage(keyOf(mail.list[0])); document.querySelector('#mailList [data-pick]')?.click(); }],
  ['email-drafts', async () => { await openEmail('drafts'); }],
  ['email-tidy', async () => { await openEmail('tidy'); await tidyScan(); document.querySelector('[data-tidy-pick]')?.click(); }],
  ['folders', async () => { showPage('folders'); await loadFolderList(); }],
  ['images-setup', async () => { showPage('images'); await renderImages(); }],
  ['github-connect', async () => { await ollamaDesktop.github.disconnect(); showPage('github'); await renderGithub(); }],
  ['audit-report', async () => { showPage('reports', { open: false }); await renderReport(); }],
  ['browser', async () => { showPage('browser'); }],
  ['learning', async () => { showPage('learning'); await renderLearning(); }],
  ['mention-picker', async () => { showPage('chat'); newChat(); const p = $('#prompt'); p.value = 'Look at @'; p.focus(); p.setSelectionRange(9, 9); await updateMentionMenu(); }],
  ['functions', async () => { showPage('settings'); showSettingsTab('functions'); }],
];
const closeAll = () => page(async () => { $$('.modal:not(.hidden), .help-modal:not(.hidden), #screenActionModal:not(.hidden)').forEach(m => m.classList.add('hidden')); $('#memoryOffer')?.classList.add('hidden'); $('#ultMenu')?.classList.add('hidden'); return true; });

await mock('/mock/reset', { delayMs: 20 });
// A test mailbox (local IMAP test server), so the Email tabs are seen with content.
const imap = await startImap({ user: 'me@example.test', pass: 'p', mailboxes: { INBOX: [mailMessage({ from: 'Ann Smith <ann@example.test>', subject: 'Lunch on Friday? A longer subject line to see how it wraps', text: 'Are you free for lunch on Friday?' }), ...[1, 2, 3].map(i => mailMessage({ from: 'Shop News <news@shop.example.test>', subject: 'Weekly deals ' + i, headers: { 'List-Unsubscribe': '<mailto:u@shop.example.test>' }, flags: ['\\Seen'] }))], Trash: [], Archive: [], Sent: [] } });
await page(async (p) => { for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id); await ollamaDesktop.email.save({ address: 'me@example.test', preset: 'custom', imap: { host: '127.0.0.1', port: p, secure: false, password: 'p' } }); await ollamaDesktop.email.saveDraft({ to: 'ann@example.test', subject: 'Re: Lunch', body: 'Yes, Friday works.' }); mail.view = null; mail.folders = {}; return true; }, imap.port);
const phDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-photos-tour-'));
for (const [name, w, h, seed] of [['IMG_001.jpg', 900, 600, 1], ['IMG_002.jpg', 900, 600, 4], ['Screenshot_20260101.jpg', 400, 800, 6]]) {
  const b64 = await page((w, h, seed) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = `hsl(${seed * 70},60%,50%)`; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(w / 4, h / 4, w / (seed + 1), h / 3); return c.toDataURL('image/jpeg', .85).split(',')[1]; }, w, h, seed);
  fs.writeFileSync(path.join(phDir, name), Buffer.from(b64, 'base64'));
}
fs.copyFileSync(path.join(phDir, 'IMG_001.jpg'), path.join(phDir, 'IMG_001 copy.jpg'));
await page(async (dir) => { for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); await ollamaDesktop.folders.addPath(dir, 'change'); return true; }, phDir);
await page(async (dir) => { const s = await ollamaDesktop.photos.addLibrary(dir); window.__phLib = s.id; await refreshSources(); await ollamaDesktop.photos.scan(s.id); for (let i = 0; i < 50 && (await ollamaDesktop.photos.job(s.id))?.running; i++) await new Promise(r => setTimeout(r, 200)); return true; }, phDir);
for (const [themeName] of [['dark']]) {
  for (const [sizeName, width, height] of [['wide', 1280, 800], ['narrow', 420, 820]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    for (const [name, open] of views) {
      await closeAll();
      try { await page(`async () => { await (${open.toString()})(); }`); } catch (e) { check(`${name} opens (${themeName}, ${sizeName})`, false, e.message); continue; }
      await sleep(name === 'system-monitor' || name === 'home' ? 1800 : 500);
      const issues = await inspect();
      check(`${name} · ${themeName} · ${sizeName}`, issues.length === 0, issues.join(' | '));
      await shot(`${name}-${themeName}-${sizeName}`);
    }
  }
}
await closeAll();
await page(async () => { showPage('home'); return true; });
await page(async () => { for (const a of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(a.id); for (const d of await ollamaDesktop.email.drafts()) await ollamaDesktop.email.removeDraft(d.id); mail.view = null; mail.folders = {}; return true; });
await imap.close();
await page(async () => { await ollamaDesktop.data.remove(window.__phLib); await refreshSources(); for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); closeMention(); $('#prompt').value = ''; return true; });
try { fs.rmSync(phDir, { recursive: true, force: true }); } catch {}
await cdp('Emulation.clearDeviceMetricsOverride');

// A model answer with HTML in it must show as text, never run.
const xss = await page(async () => {
  window.__pwned = false;
  const html = renderMarkdown('<img src=x onerror="window.__pwned=true"> <script>window.__pwned=true</script> [link](javascript:window.__pwned=true) **bold**');
  const box = document.createElement('div'); box.innerHTML = html; document.body.appendChild(box);
  await new Promise(r => setTimeout(r, 300));
  const links = [...box.querySelectorAll('a')].map(a => a.getAttribute('href'));
  box.remove();
  return { pwned: window.__pwned, hasImg: /<img/i.test(html), links };
});
check('HTML in an answer is shown as text, not run', !xss.pwned && !xss.hasImg && !xss.links.some(h => /^javascript:/i.test(h || '')), JSON.stringify(xss));
check('no script errors during the tour', errors.length === 0, errors[0]);
await page(async () => { await ollamaDesktop.memory.clear(); state.chats = state.chats.filter(c => c.id !== 'visual-chat'); persist(); newChat(); return true; }).catch(() => {});
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
