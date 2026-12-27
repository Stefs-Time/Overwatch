// One-click backup (3.11.1) in the real window against mock Ollama (test profile only): Back up everything, then
// Back up and clear (asks first, clears chats and generated pictures only, keeps memory and settings), the Home
// quick action, Restore (chats and pictures come back), and the Adult themes setting reaching the model.
// Usage: node tests/ui/backup.mjs <devtools port> <scratch folder>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const [port = '9335', scratch = ''] = process.argv.slice(2);
if (!scratch) { console.log('Give a scratch folder'); process.exit(1); }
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
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 20 });
const out = path.join(scratch, 'backup-ui'); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const dataDir = info.dataFolder;
const realFolders = ['Overwatch backups', 'Ollama Chat backups'].map(n => path.join(os.homedir(), 'Documents', n));
const countReal = () => realFolders.map(f => fs.existsSync(f) ? fs.readdirSync(f).length : -1).join();
const realBefore = countReal();
// Two generated pictures in the gallery (as the image engine keeps them) and something remembered.
fs.mkdirSync(path.join(dataDir, 'images'), { recursive: true });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
for (const n of ['p1.png', 'p2.png']) fs.writeFileSync(path.join(dataDir, 'images', n), png);
fs.writeFileSync(path.join(dataDir, 'images', 'index.json'), JSON.stringify([{ id: 'p1', file: 'p1.png', prompt: 'a lighthouse', at: '2026-12-01T10:00:00Z', width: 1, height: 1 }, { id: 'p2', file: 'p2.png', prompt: 'a harbour', at: '2026-12-01T11:00:00Z', width: 1, height: 1 }]));
await page(async (o) => {
  window.__backupFolder = o; window.__confirms = []; window.confirm = (m) => { window.__confirms.push(m); return true; };
  await ollamaDesktop.memory.add('My dog is called Rex');
  state.chats = [1, 2, 3].map(i => ({ id: `backup-test-${i}`, title: `Backup test ${i}`, model: 'auto', updated: Date.now() - i * 1000, messages: [{ role: 'user', content: `Question ${i}` }, { role: 'assistant', content: `Answer ${i}` }] }));
  persist(); renderChatList();
  return true;
}, out);
await wait(1500);

// 1. Back up everything
await page(async () => { showPage('settings'); await new Promise(r => setTimeout(r, 300)); showSettingsTab('general'); return true; });
check('Settings has Back up everything, Back up and clear, and Restore', await page(() => !!$('#backupEverything') && !!$('#backupAndClear') && !!$('#restoreEverything')));
await page(() => { $('#backupEverything').click(); return true; });
const note = await until(() => /Backed up/.test($('#backupEverythingNote').textContent) && $('#backupEverythingNote').textContent, 20000);
check('one click: a backup with the 3 chats and 2 pictures', /Backed up 3 chats and 2 pictures/.test(note || ''), note);
const zips = () => fs.readdirSync(out).filter(n => n.endsWith('.zip'));
check('…as one .zip in the backups folder', zips().length === 1);

// 2. Back up, then clear (from the Home quick action)
await page(() => { showPage('home'); return true; });
const quick = await until(() => [...document.querySelectorAll('#homeQuick button, .home-quick button, [data-quick]')].map(b => b.textContent).join('|'), 5000);
check('Home has the quick action “Back up and start clean”', /Back up and start clean/.test(quick || ''), quick);
await page(() => { [...document.querySelectorAll('button')].find(b => /Back up and start clean/.test(b.textContent)).click(); return true; });
const cleared = await until(() => !state.chats.some(c => /^backup-test/.test(c.id)) && window.__confirms.length && window.__confirms.slice(-1)[0], 20000);
check('it asks first, with the counts and what stays', /clear 3 chats and 2 generated pictures/.test(cleared || '') && /memory, lessons, skills, settings, email and models stay/.test(cleared || ''), cleared);
check('a second backup was made before clearing', zips().length === 2);
check('chats are gone, in the window and on disk', await page(async () => !state.chats.some(c => /^backup-test/.test(c.id))) && !fs.readFileSync(path.join(dataDir, 'chats.json'), 'utf8').includes('backup-test'));
check('the generated pictures are gone (files and gallery)', !fs.existsSync(path.join(dataDir, 'images', 'p1.png')) && JSON.parse(fs.readFileSync(path.join(dataDir, 'images', 'index.json'), 'utf8')).length === 0);
check('what it remembers stays', await page(async () => (await ollamaDesktop.memory.list()).some(f => /Rex/.test(f.text))));

// 3. Restore the first backup
const first = path.join(out, zips().sort()[0]);
await page(async (f) => { window.__restoreFile = f; showPage('settings'); await new Promise(r => setTimeout(r, 300)); showSettingsTab('general'); $('#restoreEverything').click(); return true; }, first);
const restored = await until(() => /Restored/.test($('#backupEverythingNote').textContent) && $('#backupEverythingNote').textContent, 20000);
check('Restore brings the 3 chats and 2 pictures back', /Restored 3 chats and 2 pictures/.test(restored || ''), restored);
check('…the chats are in the list again, and the pictures in the gallery', await page(async () => state.chats.filter(c => /^backup-test/.test(c.id)).length === 3 && (await ollamaDesktop.images.gallery({ limit: 10 })).items.length === 2));
await page(async () => { await new Promise(r => setTimeout(r, 300)); $('#restoreEverything').click(); return true; });
check('restoring the same backup again adds nothing twice', !!(await until(() => /Restored 0 chats and 0 pictures/.test($('#backupEverythingNote').textContent), 20000)));

// 4. Adult themes
const sys = async () => ((await last()).messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
await mock('/mock/script', { replies: [{ content: 'ok' }] });
await page(() => { newChat(); sendMessage('Write a steamy scene for my novel'); return true; });
await until(() => !state.busy, 20000); await wait(400);
check('Adult themes off by default: the model is told to stay non-explicit, with the limits', /non-explicit/.test(await sys()) && !/Adult themes are allowed/.test(await sys()) && /under 18/.test(await sys()));
check('the setting is in Settings → General, off', await page(() => $('#setAdultContent').checked === false));
await page(async () => { const s = await ollamaDesktop.getSettings(); await ollamaDesktop.saveSettings({ ...s, adultContent: true }); return true; });
await mock('/mock/script', { replies: [{ content: 'ok' }] });
await page(() => { newChat(); sendMessage('Write a steamy scene for my novel'); return true; });
await until(() => !state.busy, 20000); await wait(400);
check('switched on: adult content is allowed, the same limits', /Adult themes are allowed/.test(await sys()) && /under 18/.test(await sys()));
await page(async () => { const s = await ollamaDesktop.getSettings(); await ollamaDesktop.saveSettings({ ...s, adultContent: false }); for (const f of (await ollamaDesktop.memory.list()).filter(f => /Rex/.test(f.text))) await ollamaDesktop.memory.remove(f.id); state.chats = state.chats.filter(c => !/^backup-test/.test(c.id)); persist(); for (const x of (await ollamaDesktop.images.gallery({ limit: 50 })).items) await ollamaDesktop.images.remove(x.id).catch(() => {}); delete window.__backupFolder; delete window.__restoreFile; showPage('home'); return true; });

const plain = await page(async () => (await ollamaDesktop.backup.create()).file);
check('on a test profile, a backup with no folder named stays inside the profile', (plain || '').includes('testdata-mock') && (plain || '').includes('test-backups'), plain);
check('the test never wrote into your real backup folders (Documents\\Overwatch backups, or the old Ollama Chat backups)', countReal() === realBefore);
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
