// The chat page (2.0, trimmed in 3.12), against mock Ollama: the chat list shows statuses, the header follows the
// selected chat, each answer's activity becomes a trace, and the keyboard shortcuts work. 3.12 removed the KPI cards,
// the model mesh, the list filters, the start-up animation and specialists; this checks they stay gone.
// Usage: node tests/ui/command-center.mjs <devtools port>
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
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const key = (k, mods = 0) => cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, modifiers: mods, text: k.length === 1 && !mods ? k : undefined, windowsVirtualKeyCode: k === '/' ? 191 : k === 'Escape' ? 27 : k.toUpperCase().charCodeAt(0) }).then(() => cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, modifiers: mods }));

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 80 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await loadModels(); newChat(); selectModel('auto'); return true; });

// 1. Layout and start-up.
check('header, chat list, chat header and message box are there', await page(() => !!($('#ccHeader') && $('#chatList') && $('#ccTaskHead') && $('#prompt'))));
check('3.12: no KPI cards, model mesh, list filters or start-up animation', await page(() => !$('#ccKpis') && !$('#ccMesh') && !document.querySelector('[data-cc-filter]') && !$('#ccBoot')));
check('a new task shows NEW / Ready in the header', await page(() => $('#ccTaskId').textContent === 'NEW' && $('#ccTaskStatus').dataset.status === 'idle'));
check('the version is shown', /^v\d+\.\d+\.\d+(-[\w.]+)?$/.test(await until(() => /^v\d/.test($('#ccVersion').textContent) && /\d+\.\d+\.\d+/.test($('#ccVersion').textContent) && $('#ccVersion').textContent)));

// 2. A task: running, then done, with a trace, and the KPI cards fill in.
await mock('/mock/reset', { delayMs: 2500 });   // slow enough to see it running
await mock('/mock/script', { replies: [{ tool_calls: [{ function: { name: 'list_files', arguments: {} } }] }, { stream: 'All done, the tests are written and ready to run.', wordsPerSecond: 4 }] });
await page(() => { sendMessage('Write unit tests for the login function please'); });
check('while it runs, the task shows Running in the queue and the header', await until(() => $('#ccTaskStatus').dataset.status === 'running' && !!document.querySelector('#chatList .cc-badge[data-status="running"]'), 8000));
await until(() => !state.busy, 30000); await wait(400);
await mock('/mock/reset', { delayMs: 80 });
check('when it finishes, Done', await until(() => $('#ccTaskStatus').dataset.status === 'done' && !!document.querySelector('#chatList .cc-badge[data-status="done"]'), 5000));
check('the header shows the chat id and route, and no specialist', await page(() => /^T-[0-9A-F]{4}$/.test($('#ccTaskId').textContent) && /route/.test($('#ccTaskMeta').textContent) && !/specialist/i.test($('#ccTaskMeta').textContent)), await page(() => $('#ccTaskMeta').textContent));
const trace = await until(() => { const t = [...document.querySelectorAll('.message.assistant .cc-trace li[data-kind]')].map(li => li.dataset.kind + ':' + li.textContent); return t.length && t; }, 5000);
check('the answer has a trace with the route and the tool call, and no specialist', trace && trace.some(t => /^tool:/.test(t)) && !trace.some(t => /^agent:|Specialist/.test(t)), JSON.stringify(trace));
check('…and the plain activity text is still there for screen readers and exports', await page(() => (document.querySelector('.message.assistant .file-activity')?.textContent || '').length > 0));
// Statuses in the chat list.
await page(() => { const c = { id: crypto.randomUUID(), title: 'Waiting task', messages: [{ role: 'user', content: 'unanswered' }], model: 'auto', updated: Date.now() - 5000 }; state.chats.push(c); const s = { id: crypto.randomUUID(), title: 'Task: morning brief', messages: [{ role: 'user', content: 'brief' }], model: 'auto', scheduled: true, updated: Date.now() - 9000 }; state.chats.push(s); renderChatList(); return true; });
check('statuses: Needs reply and Scheduled', await page(() => !!document.querySelector('#chatList .cc-badge[data-status="waiting"]') && !!document.querySelector('#chatList .cc-badge[data-status="scheduled"]')));
await page(() => { state.chats = state.chats.filter(c => !['Waiting task', 'Task: morning brief'].includes(c.title)); persist(); renderChatList(); return true; });

// 5. Keyboard.
await page(() => { document.activeElement?.blur(); document.body.focus(); return true; });
await key('/');
check('"/" puts the cursor in the command bar', await until(() => document.activeElement?.id === 'prompt', 3000));
await page(() => { document.activeElement?.blur(); return true; });
await key('D', 2 | 8);   // Ctrl+Shift+D
check('Ctrl+Shift+D opens diagnostics (the system monitor)', await until(() => !$('#systemModal').classList.contains('hidden'), 3000));
await page(() => { closeModal($('#systemModal')); return true; });
await mock('/mock/reset', { delayMs: 3000 });
await page(() => { newChat(); selectModel('auto'); sendMessage('Explain how rainbows form in detail please'); });
await until(() => state.busy, 5000);
await page(() => { document.activeElement?.blur(); return true; });
await key('Escape');
check('Esc stops a running task', await until(() => !state.busy, 6000));
await mock('/mock/reset', { delayMs: 80 });

await page(() => { newChat(); return true; });
for (const name of (await mock('/mock/state')).loaded || []) await page(async (n) => { await ollamaDesktop.registry.unload(n); return true; }, name);
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
