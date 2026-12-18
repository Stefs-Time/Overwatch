// Scheduled tasks (3.12: moved from the old assistant dashboard to the Home page). A task runs while the app is open,
// one at a time, as a normal answer with no tools in its own chat: it can look things up and write, but cannot open,
// change or send anything.
const hub = { tasks: [], taskBusy: false, editing: null, reading: null };
const tasksVisible = () => !!$('#hubTasks') && !$('#homePage').classList.contains('hidden') && !document.hidden;

// ---------- scheduled tasks ----------
async function renderHubTasks() {
  hub.tasks = await desktop.assistant.tasks();
  const when = (iso) => { const d = new Date(iso), today = new Date(); return d.toDateString() === today.toDateString() ? `today ${d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short' }) + ` ${d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}`; };
  $('#hubTasks').innerHTML = hub.tasks.length ? hub.tasks.map(t => `<div class="hub-task${t.active ? '' : ' off'}"><span class="act-toggle"><input type="checkbox" role="switch" data-task-on="${esc(t.id)}" ${t.active ? 'checked' : ''} aria-label="Run ${esc(t.title)}"><span class="act-track"></span></span><span class="hub-task-main"><strong>${esc(t.title)}</strong><small>${esc(t.schedule)}${t.readAloud ? ' · read aloud' : ''}${t.active ? ` · next ${esc(when(t.next))}` : ' · paused'}${t.lastStatus ? ` · last: ${esc(t.lastStatus)}` : ''}</small></span><span class="hub-task-actions">${t.lastChatId ? `<button type="button" class="link-btn" data-task-open="${esc(t.lastChatId)}">Result</button>` : ''}${hub.reading === t.id ? '<button type="button" class="link-btn" data-task-stop>Stop reading</button>' : ''}<button type="button" class="link-btn" data-task-run="${esc(t.id)}">Run now</button><button type="button" class="link-btn" data-task-edit="${esc(t.id)}">Edit</button><button type="button" class="link-btn danger-link" data-task-del="${esc(t.id)}">Delete</button></span></div>`).join('') : '<div class="empty-note">No tasks yet. For example: every weekday at 07:30, “How is my PC doing, and what came in overnight?”</div>';
  $$('[data-task-on]').forEach(i => i.onchange = async () => { const t = hub.tasks.find(x => x.id === i.dataset.taskOn); await desktop.assistant.saveTask({ ...t, active: i.checked }); renderHubTasks(); });
  $$('[data-task-open]').forEach(b => b.onclick = () => { if (state.chats.some(c => c.id === b.dataset.taskOpen)) openChat(b.dataset.taskOpen); else toast('That result chat was deleted.'); });
  $$('[data-task-run]').forEach(b => b.onclick = () => runHubTask(hub.tasks.find(x => x.id === b.dataset.taskRun), true));
  $$('[data-task-stop]').forEach(b => b.onclick = () => { VoiceEngine.stopReading?.(); hub.reading = null; renderHubTasks(); });
  $$('[data-task-edit]').forEach(b => b.onclick = () => openHubTask(hub.tasks.find(x => x.id === b.dataset.taskEdit)));
  $$('[data-task-del]').forEach(b => b.onclick = async () => { const t = hub.tasks.find(x => x.id === b.dataset.taskDel); if (!window.confirm(`Delete the task “${t.title}”?\n\nChats it already wrote stay.`)) return; await desktop.assistant.removeTask(t.id); toast('Task deleted'); renderHubTasks(); });
}
function openHubTask(task = null) {
  hub.editing = task;
  $('#hubTaskTitle').textContent = task ? 'Edit task' : 'New task';
  $('#taskPrompt').value = task?.prompt || ''; $('#taskName').value = task?.title || '';
  $('#taskReadAloud').checked = task?.readAloud === true;
  $('#taskRepeat').value = task?.repeat || 'daily'; $('#taskTime').value = task?.time || '08:00'; $('#taskWeekday').value = String(task?.weekday ?? 1); $('#taskHours').value = String(task?.everyHours ?? 4);
  hubTaskFields(); openModal('#hubTaskModal'); $('#taskPrompt').focus();
}
function hubTaskFields() { const r = $('#taskRepeat').value; $('#taskTimeField').classList.toggle('hidden', r === 'hours'); $('#taskWeekdayField').classList.toggle('hidden', r !== 'weekly'); $('#taskHoursField').classList.toggle('hidden', r !== 'hours'); }
// Runs as a normal answer with no tools, in its own chat, without touching the chat on screen.
async function runHubTask(task, byHand = false) {
  if (!task) return;
  if (hub.taskBusy || state.busy) { if (byHand) toast('Busy with another answer. Try again in a moment.'); return; }
  if (!state.models.length) { if (byHand) toast('Download a model first.'); return; }
  hub.taskBusy = true;
  if (byHand) toast(`Running “${task.title}”…`);
  const id = crypto.randomUUID();
  const chat = { id, title: `Task: ${task.title}`.slice(0, 60), messages: [{ role: 'user', content: task.prompt }], model: 'auto', workspace: null, dataSources: [], scheduled: true };
  try {
    const result = await desktop.chat('auto', [{ role: 'user', content: task.prompt }], id, null, [], [], { mode: 'chat', scheduled: true, voice: task.readAloud === true && shell.functions.voice !== false });
    chat.messages.push({ role: 'assistant', content: result.answer, stats: result.stats || undefined, model: result.model, artifacts: result.artifacts || [] });
    state.chats.unshift(chat); persist();
    await desktop.assistant.markRun(task.id, { chatId: id, status: `Done ${new Date().toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}` });
    toast(`Task finished: ${task.title}`);
    if (task.readAloud && shell.functions.voice !== false) readHubTask(task, result.answer);   // Voice switched off: nothing is read aloud
  } catch (e) {
    await desktop.assistant.markRun(task.id, { status: `Failed: ${cleanError(e).slice(0, 120)}` });
    toast(`Task failed: ${task.title}`);
  } finally { hub.taskBusy = false; }
  if (tasksVisible()) renderHubTasks();
}
// A spoken briefing: read aloud with the voice chosen in voice mode (on this PC). Not over voice mode or another reading.
function readHubTask(task, text) {
  if (typeof VoiceEngine === 'undefined' || state.voiceActive || hub.reading) return;
  hub.reading = task.id;
  VoiceEngine.readAloud(text, () => { hub.reading = null; if (tasksVisible()) renderHubTasks(); });
  if (tasksVisible()) renderHubTasks();
}
// Tasks run only while the app is open, one at a time, and never over a conversation that is being answered or voice mode.
async function checkHubTasks() {
  if (hub.taskBusy || state.busy || state.voiceActive) return;
  const due = await desktop.assistant.dueTasks().catch(() => []);
  if (due[0]) runHubTask(due[0]);
}

function startTasks() {
  if (!desktop) return;
  $('#hubNewTask').onclick = () => openHubTask();
  $('#taskRepeat').onchange = hubTaskFields;
  $('#hubTaskForm').onsubmit = async (e) => {
    e.preventDefault();
    const prompt = $('#taskPrompt').value.trim();
    if (!prompt) { toast('Write what the task should do.'); return; }
    try {
      await desktop.assistant.saveTask({ ...(hub.editing || {}), prompt, title: $('#taskName').value.trim() || prompt.slice(0, 60), repeat: $('#taskRepeat').value, time: $('#taskTime').value, weekday: Number($('#taskWeekday').value), everyHours: Number($('#taskHours').value), readAloud: $('#taskReadAloud').checked });
      closeModal($('#hubTaskModal')); toast('Task saved'); renderHubTasks();
    } catch (error) { toast(cleanError(error)); }
  };
  setTimeout(checkHubTasks, 60000);   // a minute after start, so opening the app stays quick
  setInterval(checkHubTasks, 30000);
}
if (desktop) startTasks();
