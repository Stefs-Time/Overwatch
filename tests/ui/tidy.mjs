// 3.13: Tidy up, in the real window against mock Ollama on a test profile. Connects a CSV, a file that is then
// deleted, an API, a folder and a scheduled task; checks they are all listed, "Select test leftovers" picks the
// test ones and the missing file, Remove takes them out of the app, and the files on disk are untouched.
// Usage: node tests/ui/tidy.mjs <devtools port> <scratch folder (path containing "test")> [screenshot.png]
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratchArg, shotFile] = process.argv.slice(2);
const scratch = path.join(scratchArg || path.join(process.env.TEMP, 'ollama-chat-tests'), 'tidy-ui');
if (!/test/i.test(scratch)) throw new Error('Use a scratch folder whose path contains "test".');
fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(path.join(scratch, 'notes'), { recursive: true });
const csv = path.join(scratch, 'sales_test.csv'), gone = path.join(scratch, 'gone.csv');
fs.writeFileSync(csv, 'month,sales\nJan,10\nFeb,12\n'); fs.writeFileSync(gone, 'a,b\n1,2\n');

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'error'); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 220)})` : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
// Start from an empty list of connections on this test profile.
await page(async () => { window.confirm = () => true; for (const s of await ollamaDesktop.data.list()) await ollamaDesktop.data.remove(s.id); for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); for (const t of await ollamaDesktop.assistant.tasks()) await ollamaDesktop.assistant.removeTask(t.id); for (const m of (await ollamaDesktop.email.list()).accounts) await ollamaDesktop.email.remove(m.id); for (const r of (await ollamaDesktop.github.status()).repos || []) await ollamaDesktop.github.forget(r.full); return true; });
await page(async (a) => {
  await ollamaDesktop.data.addPaths([a.csv, a.gone]);
  await ollamaDesktop.data.saveApi({ name: 'Shop API', baseUrl: 'http://127.0.0.1:11500/shop', authType: 'none', endpoints: [{ name: 'Orders', method: 'GET', path: '/orders' }] });
  await ollamaDesktop.folders.addPath(a.notes, 'read');
  await ollamaDesktop.assistant.saveTask({ name: 'Morning check', prompt: 'How is my PC doing?', repeat: 'daily', time: '08:00' });
  return true;
}, { csv, gone, notes: path.join(scratch, 'notes') });
fs.rmSync(gone);

await page(() => { showPage('home'); return true; });
check('Home has a Tidy up quick action', await page(() => [...document.querySelectorAll('#homeQuick button')].some(b => /Tidy up/.test(b.textContent))));
const needs = await page(async () => { for (let i = 0; i < 40; i++) { const t = $('#homeNeeds').textContent; if (/no longer there/.test(t)) return t; await new Promise(r => setTimeout(r, 200)); } return $('#homeNeeds').textContent; });
check('Needs you says a connection points to something no longer there', /1 connection points to something no longer there/.test(needs), needs);

const listed = await page(async () => { showPage('tidy'); for (let i = 0; i < 40 && !document.querySelector('#tidyBody [data-tidy]'); i++) await new Promise(r => setTimeout(r, 150)); return { rows: [...document.querySelectorAll('#tidyBody [data-tidy]')].map(c => c.closest('li').textContent.replace(/\s+/g, ' ').trim()), groups: [...document.querySelectorAll('.tidy-group h3')].map(h => h.textContent.trim()), menu: !!$('#appNav [data-page="tidy"]') }; });
check('Tidy up lists every connection by kind', listed.rows.length === 5 && listed.groups.some(g => /Files, databases and APIs/.test(g)) && listed.groups.some(g => /Folders/.test(g)) && listed.groups.some(g => /Scheduled tasks/.test(g)), listed.groups.join(' | '));
check('…and marks the deleted file as no longer there', listed.rows.some(r => /gone/.test(r) && /no longer there/.test(r)), listed.rows.join(' | '));
check('4.1 beta 5: Tidy up is in the menu', await page(() => { showPage('home'); return !!$('#appNav [data-page="tidy"]'); }));

const picked = await page(async () => { showPage('tidy'); await new Promise(r => setTimeout(r, 600)); $('#tidyTest').click(); await new Promise(r => setTimeout(r, 200)); return { picked: [...connTidy.picked], button: $('#tidyRemove').textContent, disabled: $('#tidyRemove').disabled }; });
check('Select test leftovers picks the test file, the test folder and the missing file, not the API or the task', picked.picked.length === 3 && !picked.picked.some(k => k.startsWith('tasks:')) && picked.button === 'Remove 3 selected' && !picked.disabled, JSON.stringify(picked));

const none = await page(async () => { $('#tidyNone').click(); await new Promise(r => setTimeout(r, 100)); return $('#tidyRemove').disabled; });
check('Select none clears it and disables Remove', none);

const removed = await page(async () => {
  let asked = '';
  window.confirm = (m) => { asked = m; return true; };
  $('#tidyTest').click(); await new Promise(r => setTimeout(r, 100));
  document.querySelector('[data-tidy-all="tasks"]').click(); await new Promise(r => setTimeout(r, 100));
  $('#tidyRemove').click();
  for (let i = 0; i < 60 && connTidy.picked.size; i++) await new Promise(r => setTimeout(r, 150));
  await new Promise(r => setTimeout(r, 800));
  return { asked, left: [...document.querySelectorAll('#tidyBody [data-tidy]')].map(c => c.dataset.tidy), sources: (await ollamaDesktop.data.list()).map(s => s.name), folders: (await ollamaDesktop.folders.list()).length, tasks: (await ollamaDesktop.assistant.tasks()).length };
});
check('Remove asks first, saying what goes and that files stay', /Remove from the app/.test(removed.asked) && /stay where they are/.test(removed.asked), removed.asked);
check('the picked connections are gone from the app; the API stays', removed.left.length === 1 && removed.sources.length === 1 && /Shop API/.test(removed.sources[0]) && removed.folders === 0 && removed.tasks === 0, JSON.stringify(removed));
check('the files and folder on disk are untouched', fs.existsSync(csv) && fs.existsSync(path.join(scratch, 'notes')));

const declined = await page(async () => { window.confirm = () => false; document.querySelector('#tidyBody [data-tidy]').click(); await new Promise(r => setTimeout(r, 100)); $('#tidyRemove').click(); await new Promise(r => setTimeout(r, 500)); return (await ollamaDesktop.data.list()).length; });
check('saying no to the question removes nothing', declined === 1);

if (shotFile) { const shot = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(shotFile, Buffer.from(shot.result.data, 'base64')); }
await page(async () => { window.confirm = () => true; for (const s of await ollamaDesktop.data.list()) await ollamaDesktop.data.remove(s.id); showPage('home'); return true; });
check('no script errors', !errors.length, errors.join(' | '));
fs.rmSync(scratch, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
ws.close();
process.exit(failed ? 1 : 0);
