// The smaller items (3.10.1), in the real window against mock Ollama (test profile only):
//   - Models page: a model under 3B you did not choose is marked "Background only", with its own filter and a note
//     above the models; Remove asks first (declined: nothing removed), then removes it; your default is never marked.
//   - Settings → Functions: Web pages, Weather, Voice and Scheduled tasks are rows there. Off, Voice leaves the top
//     bar and the Listen buttons, Scheduled tasks leaves the home and runs nothing, Web pages leaves the assistant;
//     Weather keeps its own setting.
// Usage: node tests/ui/small-items.mjs <devtools port>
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
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies) => { await mock('/mock/script', { replies }); await page((t) => { newChat(); sendMessage(t); }, text); await until(() => state.busy, 5000); await until(() => !state.busy, 30000); await wait(400); return last(); };
const poll = async (fn, ms = 3000) => { for (let t = 0; t < ms; t += 150) { if (await fn()) return true; await wait(150); } return false; };
const fnRow = (key) => page((k) => { const c = document.querySelector(`#fnList [data-fn="${k}"]`); return c ? { on: c.checked, text: c.closest('.fn-row').textContent } : null; }, key);
const setFn = (key, on) => page(async (k, v) => { const c = document.querySelector(`#fnList [data-fn="${k}"]`); c.checked = v; c.dispatchEvent(new Event('change')); for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); if ((shell.functions[k] !== false) === v) return true; } return false; }, key, on);

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.registry.setPrefs({ defaultModel: '' }); await ollamaDesktop.setShell({ functions: { web: true, voice: true, scheduled: true } }); shell.functions = (await ollamaDesktop.getSettings()).functions; await loadModels(); return true; });

// 1. The Models page
await page(async () => { showPage('models'); await refreshModelsScreen(); return true; });
const card = await until(() => document.querySelector('[data-row="mini:1b"]')?.textContent, 8000);
check('a model under 3B is marked “Background only”, saying why', /Background only/.test(card || '') && /does not choose it for chats/.test(card || ''), card);
check('larger models are not marked', await page(() => !/Background only/.test(document.querySelector('[data-row="thinker:14b"]')?.textContent || 'x') && !!document.querySelector('[data-row="thinker:14b"]')));
const note = await until(() => !$('#modelBgNote').classList.contains('hidden') && $('#modelBgNote').textContent, 5000);
check('a note above the models offers to remove it, with its size', /1 small model does background work only/.test(note || '') && /mini:1b/.test(note || '') && /0\.8 GB/.test(note || ''), note);
check('a “Background only” filter shows just those', await page(() => { $('#modelBgShow').click(); return [...document.querySelectorAll('#modelGrid [data-row]')].map(c => c.dataset.row).join() === 'mini:1b' && /Background only/.test($('#modelChips .active').textContent); }));
await page(async () => { await ollamaDesktop.registry.setPrefs({ defaultModel: 'mini:1b' }); await refreshModelsScreen(); return true; });
check('a model you made your default is never marked', await page(() => !/Background only/.test(document.querySelector('[data-row="mini:1b"]')?.textContent || '') && $('#modelBgNote').classList.contains('hidden')));
await page(async () => { await ollamaDesktop.registry.setPrefs({ defaultModel: '' }); mstate.filter = 'all'; await refreshModelsScreen(); return true; });
await page(async () => { window.__bgAnswer = false; $('#modelBgRemove').click(); await new Promise(r => setTimeout(r, 800)); return true; });
check('Remove asks first; declined, nothing is removed', await page(async () => ((r) => r.models || r)(await ollamaDesktop.getModels()).some(m => m.name === 'mini:1b')));
await page(async () => { window.__bgAnswer = true; $('#modelBgRemove').click(); return true; });
check('confirmed, the model is removed and the note goes', !!(await until(async () => !((r) => r.models || r)(await ollamaDesktop.getModels()).some(m => m.name === 'mini:1b') && $('#modelBgNote').classList.contains('hidden'), 8000)));
check('…and the other models stay', await page(async () => ((r) => r.models || r)(await ollamaDesktop.getModels()).some(m => m.name === 'thinker:14b')));
check('a model that is not background-only cannot be removed this way', await page(async () => { try { await ollamaDesktop.deleteBackgroundModels(['thinker:14b'], true); return false; } catch (e) { return /No background-only/.test(e.message); } }));
await mock('/mock/reset', { delayMs: 30 });
await page(async () => { delete window.__bgAnswer; await loadModels(); return true; });

// 2. Settings → Functions
await page(async () => { showPage('settings'); await new Promise(r => setTimeout(r, 300)); showSettingsTab('functions'); return true; });
const rows = await page(() => $$('#fnList [data-fn]').map(c => c.dataset.fn).join());
check('Functions lists Web pages, Voice and Scheduled tasks with the rest, and no Weather (3.12)', ['web', 'voice', 'scheduled'].every(k => rows.split(',').includes(k)) && !rows.split(',').includes('weather'), rows);

// Voice
check('Voice is on: the Voice button shows', await page(() => getComputedStyle($('#voiceBtn')).display !== 'none'));
await setFn('voice', false);
check('Voice off: the Voice button leaves the top bar', await page(() => getComputedStyle($('#voiceBtn')).display === 'none'));
check('…and the Listen buttons under answers', await page(() => { const d = document.createElement('div'); d.className = 'message-actions'; d.innerHTML = '<button data-act="listen">Listen</button>'; document.body.append(d); const hidden = getComputedStyle(d.firstChild).display === 'none'; d.remove(); return hidden; }));
check('…and Ctrl+Shift+Space does not start it', await page(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true, bubbles: true })); await new Promise(r => setTimeout(r, 400)); return $('#voiceOverlay').classList.contains('hidden'); }));
await setFn('voice', true);
check('Voice on again: the button is back', await page(() => getComputedStyle($('#voiceBtn')).display !== 'none'));

// Scheduled tasks
const task = await page(async () => (await ollamaDesktop.assistant.saveTask({ title: 'Morning check', prompt: 'Say good morning.', repeat: 'hours', everyHours: 1, active: true, lastRun: '', createdAt: new Date(Date.now() - 3 * 3600000).toISOString() })).find(t => t.title === 'Morning check'));
const dueOn = await page(async () => (await ollamaDesktop.assistant.dueTasks()).length);
await setFn('scheduled', false);
check('Scheduled tasks off: nothing is due, so nothing runs', dueOn >= 1 && (await page(async () => (await ollamaDesktop.assistant.dueTasks()).length)) === 0, `due when on: ${dueOn}`);
check('…the task section leaves the home', await page(async () => { showPage('home'); await new Promise(r => setTimeout(r, 300)); const hidden = $('#homeTasks').classList.contains('hidden'); showPage('settings'); await new Promise(r => setTimeout(r, 300)); showSettingsTab('functions'); return hidden; }));
check('…and the task itself is kept for when you switch it on', await page(async (id) => (await ollamaDesktop.assistant.tasks()).some(t => t.id === id), task.id));
await setFn('scheduled', true);
check('on again: the task is due again', (await page(async () => (await ollamaDesktop.assistant.dueTasks()).length)) >= 1);
await page(async () => { for (const t of await ollamaDesktop.assistant.tasks()) await ollamaDesktop.assistant.removeTask(t.id); return true; });

// Web pages
await page(async () => { await ollamaDesktop.actions.set({ readWeb: true }); return true; });
let req = await ask('Read https://example.com/news and summarise it', [{ content: 'Off.' }]);
check('Web pages on (and Read web pages allowed): web_read is offered', (req.tools || []).some(t => t.function.name === 'web_read'), (req.tools || []).map(t => t.function.name).join());
await page(async () => { showPage('settings'); showSettingsTab('functions'); return true; });
await setFn('web', false);
req = await ask('Read https://example.com/news and summarise it', [{ content: 'Off.' }]);
check('Web pages off: no web tools, and the model is told where to switch it on', !(req.tools || []).some(t => /^web_/.test(t.function.name)) && (req.messages || []).some(m => m.role === 'system' && /Web pages function is switched off \(Settings → Functions\)/.test(m.content)));
await page(async () => { showPage('settings'); showSettingsTab('functions'); return true; });
await setFn('web', true);
await page(async () => { await ollamaDesktop.actions.allOff(); showPage('home'); return true; });

console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
