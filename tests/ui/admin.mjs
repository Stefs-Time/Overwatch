// 3.14: the Admin panel and modules, in the real window against mock Ollama on a test profile. Checks the menu entry,
// "Check everything", switching a module off (it leaves the menu and the assistant's switches) and back, "while in
// use" being saved, the models list (Ollama, voice, pictures), the voice test (speaking and hearing; the sound and
// the microphone are skipped in tests), storage, and that a failing request lands in Recent errors.
// Needs the voice models copied into the test profile (tests/run/restart-mock.ps1 -VoiceModels does that).
// Usage: node tests/ui/admin.mjs <devtools port> [screenshot.png]
import fs from 'node:fs';
const [port = '9335', shotFile] = process.argv.slice(2);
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
const info = await page(async () => ollamaDesktop.admin.info());
if (!/testdata/i.test(info.dataDir)) throw new Error('Not a test profile.');
await page(async () => { window.confirm = () => true; window.__adminMute = true; return true; });
check('Admin is in the menu, next to Settings', await page(() => !!$('#appNav [data-page="admin"]') && $('#appNav [data-page="admin"]').nextElementSibling?.dataset.page === 'settings'));
await page(async () => { showPage('admin'); return true; }); await sleep(2500);
check('it shows the version and the data folder', await page(() => /\d+\.\d+\.\d+/.test($('#adminInfo').textContent) && /testdata/i.test($('#adminInfo').textContent)));
const mods = await page(() => [...document.querySelectorAll('#adminModules .admin-module')].map(m => m.dataset.module));
check('every module is listed', ['ollama', 'photos', 'email', 'system', 'github', 'folders', 'images', 'data', 'voice', 'browser', 'learning', 'web', 'scheduled'].every(m => mods.includes(m)), mods.join(','));
check('Ollama cannot be switched off', await page(() => [...document.querySelectorAll('[data-mode-module="ollama"]')].every(b => b.disabled)));
await page(async () => { $('#adminCheckAll').click(); return true; }); await sleep(7000);
const chips = await page(() => Object.fromEntries([...document.querySelectorAll('#adminModules .admin-module')].map(m => [m.dataset.module, m.querySelector('.admin-chip').textContent])));
check('Check everything: Ollama ready, voice ready (models copied), nothing left unchecked', chips.ollama === 'Ready' && chips.voice === 'Ready' && !Object.values(chips).includes('Not checked'), JSON.stringify(chips));
check('a module that needs setting up says what and offers the fix', await page(() => { const m = $('#adminModules [data-module="email"]'); return /Needs something/.test(m.textContent) && /Mail accounts/.test(m.textContent) && !!m.querySelector('[data-fix="open:email"]'); }));
// Off really leaves the app; "while in use" brings it back.
await page(async () => { $('#adminModules [data-mode-module="photos"][data-mode="off"]').click(); return true; }); await sleep(800);
const off = await page(async () => ({ nav: !!$('#appNav [data-page="photos"]'), shell: (await ollamaDesktop.getSettings()).functions?.photos, mode: (await ollamaDesktop.admin.modules()).find(m => m.id === 'photos').mode }));
check('switching Photos off takes it out of the menu and the assistant', !off.nav && off.shell === false && off.mode === 'off', JSON.stringify(off));
await page(async () => { $('#adminModules [data-mode-module="photos"][data-mode="use"]').click(); return true; }); await sleep(800);
const use = await page(async () => ({ nav: !!$('#appNav [data-page="photos"]'), shell: (await ollamaDesktop.getSettings()).functions?.photos, mode: (await ollamaDesktop.admin.modules()).find(m => m.id === 'photos').mode }));
check('"While in use" brings it back and is saved', use.nav && use.shell === true && use.mode === 'use', JSON.stringify(use));
await page(async () => { await ollamaDesktop.admin.setMode('photos', 'on'); shell.functions.photos = true; renderNav(); return true; });
check('the old Settings → Functions switch and the module agree', await page(async () => { await ollamaDesktop.setShell({ functions: { web: false } }); const a = (await ollamaDesktop.admin.modules()).find(m => m.id === 'web').mode; await ollamaDesktop.setShell({ functions: { web: true } }); const b = (await ollamaDesktop.admin.modules()).find(m => m.id === 'web').mode; return a === 'off' && b === 'on'; }));
// Models and downloads.
const models = await page(() => [...document.querySelectorAll('#adminModels .admin-model b')].map(b => b.textContent));
check('models list: Ollama models, both voice models and the picture engine', models.includes('seer:4b') && models.some(m => /Whisper/.test(m)) && models.some(m => /Kokoro/.test(m)) && models.includes('Image engine'), models.join(' | '));
await page(async () => { document.querySelector('[data-model-act="voice-test"][data-model-key="voice:tts"]').click(); return true; });
let steps = '';
for (let i = 0; i < 60; i++) { await sleep(2000); steps = await page(() => document.querySelector('[data-test-for="voice:tts"]')?.textContent || ''); if (/Microphone/.test(steps) && !/working…/.test(steps)) break; }
check('voice test: speaks with Kokoro and Whisper hears it back', /Speaking on the (graphics card|processor)/.test(steps) && /Hearing/.test(steps) && /morning/i.test(steps) && (await page(() => document.querySelectorAll('[data-test-for="voice:tts"] li.bad').length)) === 0, steps.slice(0, 300));
check('the file check finds every voice file', await page(async () => { const c = await ollamaDesktop.admin.check('voice'); return c.steps.find(s => /files/i.test(s.name))?.ok === true; }));
// Storage and errors.
check('storage lists what is kept, with a total', await page(() => $$('#adminStorage .admin-store').length >= 2 && /in all/.test($('#adminStorage').textContent)));
check('only caches can be cleared', await page(async () => { try { await ollamaDesktop.admin.clearStore('voice-models'); return false; } catch { return true; } }));
const logged = await page(async () => { await ollamaDesktop.admin.clearErrors(); try { await ollamaDesktop.voice.remove('no/such-model'); } catch {} return (await ollamaDesktop.admin.errors()).map(e => `${e.module}:${e.detail}`); });
check('a failing request is recorded under its module', logged.some(e => /^voice:voice:remove/.test(e)), logged.join(' | '));
await page(async () => { await drawAdminErrors(); return true; });
check('Recent errors shows it in plain words', await page(() => /voice/.test($('#adminErrors').textContent) && !/No errors/.test($('#adminErrors').textContent)));
await page(async () => { await ollamaDesktop.admin.clearErrors(); await drawAdminErrors(); return true; });
if (shotFile) { const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(shotFile, Buffer.from(s.result.data, 'base64')); }
// 4.1 beta 4: a download that trips over a leftover piece of a stopped one is tried again, not shown as an error.
const pull = (name) => page(async (name) => { try { return { ok: await ollamaDesktop.pullModel(name) }; } catch (e) { return { error: String(e.message || e) }; } }, name);
const stale = await pull('stale:1b'), stuck = await pull('stuck:1b');
const tries = await (await fetch('http://127.0.0.1:11500/mock/pulls')).json();
check('a download that fails on a leftover piece is tried again and finishes', stale.ok === true && tries['stale:1b'] === 3, JSON.stringify({ stale, tries }));
check('one that keeps failing stops after three tries and says what to do', /Close Ollama/.test(stuck.error || '') && !/partial-0/.test(stuck.error) && tries['stuck:1b'] === 3, JSON.stringify({ stuck, tries }));
check('no script errors', !errors.length, errors.join(' | '));
console.log(failed ? `${failed} failed` : 'all passed');
ws.close();
process.exit(failed ? 1 : 0);
