// Personal assistant home: real token use per day, and scheduled tasks.
// Nothing here runs a model by itself. The window asks what is due, and runs it as a normal answer with no tools,
// so a scheduled task can look things up and write, but cannot open, change or send anything.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

let dir = '';
let usage = {};          // 'YYYY-MM-DD' -> { prompt, completion, answers, models: { name: tokens } }
let tasks = [];
let saveTimer = null;
const DAYS_KEPT = 400;
const MAX_TASKS = 50;

const usageFile = () => path.join(dir, 'usage.json');
const tasksFile = () => path.join(dir, 'tasks.json');
const readJson = async (file, fallback) => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; } };
async function init(dataDir) {
  dir = dataDir;
  const u = await readJson(usageFile(), {});
  usage = u && typeof u === 'object' && !Array.isArray(u) ? u : {};
  const t = await readJson(tasksFile(), []);
  tasks = Array.isArray(t) ? t.map(cleanTask).filter(Boolean) : [];
}
const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// ---------- token use: counted from what Ollama reports for each answer ----------
function addUsage({ model = '', prompt = 0, completion = 0, answer = false }, now = new Date()) {
  const key = dayKey(now);
  const day = usage[key] || (usage[key] = { prompt: 0, completion: 0, answers: 0, models: {} });
  day.prompt += Math.max(0, Number(prompt) || 0);
  day.completion += Math.max(0, Number(completion) || 0);
  if (answer) day.answers += 1;
  if (model) day.models[model] = (day.models[model] || 0) + (Number(prompt) || 0) + (Number(completion) || 0);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveUsage().catch(() => {}), 2000);
  saveTimer.unref?.();
}
async function saveUsage() {
  const keys = Object.keys(usage).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - DAYS_KEPT))) delete usage[old];
  await fs.writeFile(usageFile(), JSON.stringify(usage));
}
function usageReport(days = 7, now = new Date()) {
  const rows = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const day = usage[dayKey(d)] || {};
    rows.push({ date: dayKey(d), label: d.toLocaleDateString('en-ZA', { weekday: 'short' }), prompt: day.prompt || 0, completion: day.completion || 0, answers: day.answers || 0 });
  }
  const models = {};
  for (const r of rows) for (const [name, n] of Object.entries(usage[r.date]?.models || {})) models[name] = (models[name] || 0) + n;
  return { rows, totalPrompt: rows.reduce((n, r) => n + r.prompt, 0), totalCompletion: rows.reduce((n, r) => n + r.completion, 0), answers: rows.reduce((n, r) => n + r.answers, 0), topModels: Object.entries(models).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, tokens]) => ({ name, tokens })) };
}

// ---------- scheduled tasks ----------
const REPEATS = ['daily', 'weekdays', 'weekly', 'hours'];
function cleanTask(input) {
  const prompt = String(input?.prompt || '').trim().slice(0, 2000);
  if (!prompt) return null;
  const repeat = REPEATS.includes(input.repeat) ? input.repeat : 'daily';
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ? input.time : '08:00';
  return {
    id: typeof input.id === 'string' && input.id ? input.id : crypto.randomUUID(),
    title: String(input.title || prompt).trim().slice(0, 80),
    prompt, repeat, time,
    weekday: Math.min(6, Math.max(0, Number.isInteger(input.weekday) ? input.weekday : 1)),
    everyHours: Math.min(24, Math.max(1, Number(input.everyHours) || 4)),
    active: input.active !== false,
    readAloud: input.readAloud === true,
    lastRun: typeof input.lastRun === 'string' ? input.lastRun : '',
    lastChatId: typeof input.lastChatId === 'string' ? input.lastChatId : '',
    lastStatus: typeof input.lastStatus === 'string' ? input.lastStatus.slice(0, 200) : '',
    createdAt: typeof input.createdAt === 'string' && input.createdAt ? input.createdAt : new Date().toISOString()
  };
}
// The next time a task should run, after `after`.
function nextRun(task, after = new Date()) {
  const from = new Date(after);
  if (task.repeat === 'hours') return new Date(from.getTime() + task.everyHours * 3600000);
  const [h, m] = task.time.split(':').map(Number);
  for (let i = 0; i <= 8; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m, 0, 0);
    if (d <= from) continue;
    if (task.repeat === 'weekdays' && (d.getDay() === 0 || d.getDay() === 6)) continue;
    if (task.repeat === 'weekly' && d.getDay() !== task.weekday) continue;
    return d;
  }
  return new Date(from.getTime() + 86400000);
}
// Due now? Missed runs (the PC or app was off) count once, not once for each time that was missed.
function isDue(task, now = new Date()) {
  if (!task.active) return false;
  const since = new Date(task.lastRun || task.createdAt);
  return nextRun(task, since) <= now;
}
const describeRepeat = (t) => t.repeat === 'hours' ? `Every ${t.everyHours} hour${t.everyHours === 1 ? '' : 's'}` : t.repeat === 'weekly' ? `${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][t.weekday]} at ${t.time}` : t.repeat === 'weekdays' ? `Weekdays at ${t.time}` : `Daily at ${t.time}`;
const publicTask = (t, now = new Date()) => ({ ...t, schedule: describeRepeat(t), next: t.active ? nextRun(t, new Date(Math.max(now.getTime(), new Date(t.lastRun || t.createdAt).getTime()))).toISOString() : '' });
const listTasks = () => tasks.map(t => publicTask(t));
async function saveTasks() { await fs.writeFile(tasksFile(), JSON.stringify(tasks, null, 1)); }
async function saveTask(input) {
  const clean = cleanTask(input);
  if (!clean) throw new Error('Write what the task should do.');
  const i = tasks.findIndex(t => t.id === clean.id);
  if (i < 0 && tasks.length >= MAX_TASKS) throw new Error(`You can keep up to ${MAX_TASKS} tasks.`);
  if (i >= 0) tasks[i] = { ...tasks[i], ...clean, lastRun: tasks[i].lastRun, createdAt: tasks[i].createdAt };
  else tasks.push(clean);
  await saveTasks();
  return listTasks();
}
async function removeTask(id) { tasks = tasks.filter(t => t.id !== id); await saveTasks(); return listTasks(); }
const dueTasks = (now = new Date()) => tasks.filter(t => isDue(t, now)).map(t => publicTask(t, now));
async function markRun(id, { chatId = '', status = 'Done' } = {}, now = new Date()) {
  const t = tasks.find(x => x.id === id);
  // A failed run keeps the link to the last good result.
  if (t) { t.lastRun = now.toISOString(); if (chatId) t.lastChatId = chatId; t.lastStatus = status; await saveTasks(); }
  return listTasks();
}
const flush = () => saveUsage().catch(() => {});

module.exports = { init, addUsage, usageReport, cleanTask, nextRun, isDue, describeRepeat, listTasks, saveTask, removeTask, dueTasks, markRun, flush, dayKey };
