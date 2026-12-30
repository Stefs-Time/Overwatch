// 3.12: Home and scheduled tasks in the real window, against mock Ollama. The old assistant dashboard (charts, token
// use, activity, switches) is gone; scheduled tasks moved to Home (no tools, nothing on screen touched, result in its
// own chat). Replaces assistant-home.mjs. Usage: node tests/ui/home-tasks.mjs <devtools port> [screenshot.png]
import fs from 'node:fs';
const [port = '9335', shotFile] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
await cdp('Page.bringToFront');
await new Promise(r => setTimeout(r, 600));
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 190)})` : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

await mock('/mock/reset', { delayMs: 20 });
await page(async () => { await loadModels(); newChat(); return true; });
// The parts 3.12 removed are gone, and Home shows the tasks.
const shape = await page(async () => { showPage('home'); await new Promise(r => setTimeout(r, 400)); return {
  hub: !!$('#assistantHub'), kpis: !!$('#ccKpis'), mesh: !!$('#ccMesh'), layout: !!$('#uiMode'), modes: !!$('#modeSwitch'), agents: !!$('#agentsModal'),
  specialists: !!$('#appNav [data-page="specialists"]'), roadmap: !!document.querySelector('[data-settings-tab="roadmap"]'),
  tasks: !$('#homeTasks').classList.contains('hidden') && !!$('#hubNewTask'), learningInMenu: !!$('#appNav [data-page="learning"]'), browserInMenu: !!$('#appNav [data-page="browser"]') }; });
check('the dashboard, KPI cards, model mesh, layout switch, Plan/Recommend and specialists are gone', !shape.hub && !shape.kpis && !shape.mesh && !shape.layout && !shape.modes && !shape.agents && !shape.specialists && !shape.roadmap, JSON.stringify(shape));
check('Home shows Scheduled tasks with New task', shape.tasks);
check('Learning and Browser are in the menu (4.1 beta 5)', shape.learningInMenu && shape.browserInMenu);

// Scheduled tasks.
await mock('/mock/reset', { delayMs: 20 });
const made = await page(async () => {
  openHubTask();
  $('#taskPrompt').value = 'Open Notepad and tell me how my PC is doing'; $('#taskName').value = 'UAT task'; $('#taskRepeat').value = 'hours'; hubTaskFields();
  const hidden = { time: $('#taskTimeField').classList.contains('hidden'), hours: !$('#taskHoursField').classList.contains('hidden') };
  $('#hubTaskForm').requestSubmit();
  await new Promise(r => setTimeout(r, 500));
  return { hidden, list: $('#hubTasks').innerText, closed: $('#hubTaskModal').classList.contains('hidden'), tasks: hub.tasks };
});
check('New task: fields follow the schedule, and it saves', made.hidden.time && made.hidden.hours && made.closed && /UAT task/.test(made.list) && /Every 4 hours/.test(made.list), made.list.slice(0, 120));
const id = made.tasks.find(t => t.title === 'UAT task').id;
// Screen actions on, so a task asking to open an app proves it still cannot.
const ran = await page(async (taskId) => {
  
  newChat();
  const count = state.chats.length, drawn = $('#messages').innerHTML;
  await runHubTask(hub.tasks.find(t => t.id === taskId));
  await refreshActions();
  const chat = state.chats[0];
  return { added: state.chats.length - count, title: chat.title, roles: chat.messages.map(m => m.role).join(), answer: chat.messages[1]?.content, untouched: $('#messages').innerHTML === drawn, active: state.active, modal: !$('#screenActionModal').classList.contains('hidden'), chatId: chat.id, tasks: await ollamaDesktop.assistant.tasks() };
}, id);
const sent = await (await fetch(MOCK + '/mock/last')).json();
check('task writes its result into its own chat', ran.added === 1 && /^Task: UAT task/.test(ran.title) && ran.roles === 'user,assistant' && /Answer from/.test(ran.answer), ran.title);
check('the chat on screen is left alone', ran.untouched && ran.active === null);
check('a task gets no tools, even with screen actions on and "open" in its text', (sent.tools || []).length === 0 && !ran.modal, `${(sent.tools || []).length} tools`);
const task = ran.tasks.find(t => t.id === id);
check('the task records its last run and result', task.lastChatId === ran.chatId && /^Done/.test(task.lastStatus), task.lastStatus);
check('the task is not due again straight after running', !(await page(async () => await ollamaDesktop.assistant.dueTasks())).some(t => t.id === id));
const busy = await page(async (taskId) => { state.busy = true; const t = hub.tasks.find(x => x.id === taskId); const count = state.chats.length; await runHubTask(t); const same = state.chats.length === count; state.busy = false; return same; }, id);
check('a task never runs over an answer in progress', busy);
for (const model of ['mini:1b', 'seer:4b', 'thinker:14b']) await mock('/mock/fail', { model, on: true });
const failedRun = await page(async (taskId) => { const count = state.chats.length; await runHubTask(hub.tasks.find(t => t.id === taskId)); return { busy: hub.taskBusy, added: state.chats.length - count, status: (await ollamaDesktop.assistant.tasks()).find(t => t.id === taskId).lastStatus, chatId: state.chats[0]?.id }; }, id);
await mock('/mock/reset', { delayMs: 20 });
check('a task that fails says so, leaves no empty chat, and frees the queue', failedRun.busy === false && failedRun.added === 0 && /^Failed/.test(failedRun.status), failedRun.status);
const edited = await page(async (taskId) => { await renderHubTasks(); document.querySelector(`[data-task-on="${taskId}"]`).click(); await new Promise(r => setTimeout(r, 400)); return (await ollamaDesktop.assistant.tasks()).find(t => t.id === taskId).active; }, id);
check('a task can be paused', edited === false);
const opened = await page(async (chatId) => { await renderHubTasks(); document.querySelector(`[data-task-open="${chatId}"]`).click(); await new Promise(r => setTimeout(r, 300)); return state.active === chatId; }, ran.chatId);
check('Result opens the task\'s chat', opened);

// Scheduled tasks switched off: the section leaves Home.
const offHome = await page(async () => { await ollamaDesktop.setShell({ functions: { scheduled: false } }); shell.functions.scheduled = false; showPage('home'); await new Promise(r => setTimeout(r, 300)); const hidden = $('#homeTasks').classList.contains('hidden'); await ollamaDesktop.setShell({ functions: { scheduled: true } }); shell.functions.scheduled = true; showPage('home'); await new Promise(r => setTimeout(r, 300)); return { hidden, back: !$('#homeTasks').classList.contains('hidden') }; });
check('Scheduled tasks switched off hides the section; on shows it again', offHome.hidden && offHome.back, JSON.stringify(offHome));
if (shotFile) { await page(async () => { showPage('home'); return true; }); await sleep(600); const shot = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(shotFile, Buffer.from(shot.result.data, 'base64')); }
await page(async (taskId) => { await ollamaDesktop.assistant.removeTask(taskId); await renderHubTasks(); return true; }, id);
check('no script errors', errors.length === 0, errors[0]);
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
