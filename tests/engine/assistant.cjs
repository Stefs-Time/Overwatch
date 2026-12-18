// Assistant home: token counts per day, and when scheduled tasks are due.
// Run with: node tests/engine/assistant.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const a = require('../../electron/assistant.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-assistant-'));
  await a.init(dir);

  // Token use. Wednesday 4 Nov 2026, 10:00 local.
  const wed = new Date(2026, 10, 4, 10, 0);
  a.addUsage({ model: 'llama3.2', prompt: 2000, completion: 100, answer: true }, wed);
  a.addUsage({ model: 'llama3.2', prompt: 2100, completion: 0 }, wed);     // a tool call: tokens count, but it is not an answer
  a.addUsage({ model: 'gemma3', prompt: 50, completion: 10, answer: true }, new Date(2026, 10, 3, 9, 0));
  let u = a.usageReport(7, wed);
  check('seven days, oldest first, ending today', u.rows.length === 7 && u.rows[6].date === '2026-11-04' && u.rows[0].date === '2026-10-29', u.rows.map(r => r.date).join());
  check('tokens add up per day', u.rows[6].prompt === 4100 && u.rows[6].completion === 100 && u.rows[5].prompt === 50);
  check('only real answers count as answers', u.answers === 2 && u.rows[6].answers === 1);
  check('the model used most comes first', u.topModels[0].name === 'llama3.2' && u.topModels[0].tokens === 4200, JSON.stringify(u.topModels));
  check('days with no use are zero, not invented', u.rows[0].prompt === 0 && u.rows[0].completion === 0);
  await a.flush();
  await a.init(dir);
  check('token counts survive a restart', a.usageReport(7, wed).totalPrompt === 4150);

  // When a task runs.
  const task = (over) => a.cleanTask({ prompt: 'Check the weather', ...over });
  const at = (d, h, m = 0) => new Date(2026, 10, d, h, m);   // November 2026: the 6th is a Friday
  let next = a.nextRun(task({ repeat: 'daily', time: '08:00' }), at(6, 7));
  check('daily: later today', next.getDate() === 6 && next.getHours() === 8);
  next = a.nextRun(task({ repeat: 'daily', time: '08:00' }), at(6, 9));
  check('daily: tomorrow once it has passed', next.getDate() === 7 && next.getHours() === 8);
  next = a.nextRun(task({ repeat: 'weekdays', time: '07:30' }), at(6, 9));
  check('weekdays: Friday afternoon goes to Monday', next.getDate() === 9 && next.getDay() === 1 && next.getMinutes() === 30, next.toString());
  next = a.nextRun(task({ repeat: 'weekly', weekday: 3, time: '18:00' }), at(6, 9));
  check('weekly: the next Wednesday', next.getDay() === 3 && next.getDate() === 11, next.toString());
  next = a.nextRun(task({ repeat: 'hours', everyHours: 4 }), at(6, 9));
  check('every 4 hours', next.getHours() === 13 && next.getDate() === 6);

  const made = { createdAt: at(6, 7).toISOString() };
  check('not due before its time', !a.isDue(task({ repeat: 'daily', time: '08:00', ...made }), at(6, 7, 59)));
  check('due at its time', a.isDue(task({ repeat: 'daily', time: '08:00', ...made }), at(6, 8)));
  check('not due again after it ran', !a.isDue(task({ repeat: 'daily', time: '08:00', ...made, lastRun: at(6, 8, 1).toISOString() }), at(6, 20)));
  check('paused: never due', !a.isDue(task({ repeat: 'daily', time: '08:00', ...made, active: false }), at(9, 12)));

  // PC off for days: one catch-up run, not one for every missed day.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-assistant-'));
  await a.init(dir2);
  let list = await a.saveTask({ prompt: 'Daily check', repeat: 'daily', time: '08:00', createdAt: at(1, 7).toISOString() });
  const id = list[0].id;
  check('saved task is listed in plain words', list[0].schedule === 'Daily at 08:00' && list[0].title === 'Daily check', list[0].schedule);
  check('missed days: due', a.dueTasks(at(6, 12)).length === 1);
  await a.markRun(id, { chatId: 'c1', status: 'Done' }, at(6, 12));
  check('missed days: runs once, then waits for the next time', a.dueTasks(at(6, 12, 1)).length === 0 && a.dueTasks(at(7, 8)).length === 1);
  await a.init(dir2);
  check('tasks survive a restart, with their last run', a.listTasks()[0].lastChatId === 'c1');
  list = await a.saveTask({ ...a.listTasks()[0], title: 'Renamed', active: false });
  check('editing keeps the same task, and its last run', list.length === 1 && list[0].title === 'Renamed' && list[0].lastChatId === 'c1' && !list[0].active && list[0].next === '');
  check('removing a task', (await a.removeTask(id)).length === 0);
  let refused = '';
  try { await a.saveTask({ prompt: '   ' }); } catch (e) { refused = e.message; }
  check('a task with nothing to do is refused', /Write what/.test(refused));
  check('a bad time or repeat falls back safely', task({ time: '99:99', repeat: 'whenever' }).time === '08:00' && task({ repeat: 'whenever' }).repeat === 'daily');
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
