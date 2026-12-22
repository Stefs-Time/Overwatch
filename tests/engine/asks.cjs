// Which messages get extra help from the app: opening an app, this computer's status (3.12: weather removed). Everything
// else gets no tools and no extra instructions (fewer tokens, and the model is not pushed to "open" things).
// Run with: npx electron tests/engine/asks.cjs   (see tests/README.md)
const apps = require('../../electron/apps.cjs');
const sysinfo = require('../../electron/sysinfo.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failed++; };
const START = [{ name: 'Opera GX Browser', appId: 'opera' }, { name: 'Calculator', appId: 'calc' }, { name: 'Notepad', appId: 'np' }, { name: 'Paint', appId: 'paint' }, { name: 'Word', appId: 'word' }];

(async () => {
  for (const [text, want] of [
    ['So launch Opera GX Browser', 'Opera GX Browser'], ['open the calculator please', 'Calculator'], ['Please run Paint', 'Paint'],
    ['open my browser', 'Opera GX Browser'], ['Open Excel', 'notFound'],
    ['Start the analysis of last month', null], ['run the numbers again', null], ['What is the capital of France?', null],
    ['start a business plan for me', null], ['Can you open up about how you work?', null]
  ]) {
    const r = await apps.appRequested(text, START);
    const got = !r ? null : r.notFound ? 'notFound' : r.name;
    check(`app request: "${text}"`, got === want, `got ${got}`);
  }
  for (const [text, asks] of [
    ['How much storage do I have left?', true], ['Is my SSD healthy?', true], ['how much RAM is free', true], ['check my C drive', true],
    ['Drive me to the shops', false], ['I need more space in the kitchen', false], ['What is the capital of France?', false]
  ]) check(`system: "${text}"`, sysinfo.ASKS_SYSTEM.test(text) === asks);
  const text = sysinfo.describeSystem({ ram: { usedGB: 10, totalGB: 32 }, cpu: { model: 'CPU', cores: 8, percent: 5 } }, { drives: [{ letter: 'C', label: '', totalGB: 500, freeGB: 100, usedPercent: 80, media: 'SSD', bus: 'NVMe', disk: 'Disk', health: 'Warning', status: 'Degraded' }] });
  check('system summary names a drive that is not healthy', /health: Warning \(Degraded\)/.test(text), text.split('\n')[3]);

  // 3.12: the weather service is gone; the Privacy Guard refuses its purpose.
  const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-asks-'));
  const privacy = require('../../electron/privacy.cjs');
  privacy.init({ dataDir: dir });
  const blocked = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
  check('the old weather purpose is refused (removed in 3.12)', /Unknown purpose/.test(await blocked(() => privacy.check('https://api.open-meteo.com/v1/forecast', 'weather'))));
  // "Total for each month" answered with one grand total: the query result asks for a grouped query.
  const { groupingHint } = require('../../electron/data.cjs');
  const one = { rows: [[421322.04]] }, two = { rows: [['Sep', 1], ['Oct', 2]] };
  check('grouping hint: each month, single total, no GROUP BY', /GROUP BY/.test(groupingHint('What were total sales for each month?', 'SELECT SUM(x) FROM t', one)));
  check('grouping hint: not when the query is grouped', groupingHint('sales per month', 'SELECT Month, SUM(x) FROM t GROUP BY Month', one) === '');
  check('grouping hint: every daily row listed for "total for each month"', /GROUP BY/.test(groupingHint('What were the total sales for each month?', 'SELECT Month, Sales_USD FROM t', two)));
  check('grouping hint: not for "list each order" (no total asked)', groupingHint('List each order from last week', 'SELECT * FROM orders', two) === '');
  check('grouping hint: not for "by the way"', groupingHint('By the way, what is the total?', 'SELECT SUM(x) FROM t', one) === '');
  check('grouping hint: "each month" but grouped by Date', /single days/.test(groupingHint('How much did we sell in each month?', 'SELECT Date, SUM(Sales_USD) FROM t GROUP BY Date', two)));
  check('grouping hint: grouped by Month but Month not shown', /does not show/.test(groupingHint('total sales for each month', 'SELECT SUM(Sales_USD) FROM t GROUP BY Month', two)));
  check('grouping hint: grouped by Month and shown: no note', groupingHint('total sales for each month', 'SELECT Month, SUM(Sales_USD) FROM t GROUP BY Month', two) === '');
  check('grouping hint: "by colour" matches a Color column', groupingHint('total sales by colour', 'SELECT Color, SUM(x) FROM t GROUP BY Color', two) === '');
  check('grouping hint: GROUP BY a AND b is called out', /with commas/.test(groupingHint('total sales for each month', 'SELECT Date, Month, SUM(x) FROM t GROUP BY "Date" AND "Month"', one)));
  check('grouping hint: "each month" grouped by Date and Month is called out', /single days/.test(groupingHint('How much did we sell in each month?', 'SELECT Date, Month, SUM(x) FROM t GROUP BY Date, Month', two)));
  check('grouping hint: a month worked out from a date is fine', groupingHint('total sales for each month', "SELECT strftime('%Y-%m', Date) AS month, SUM(x) FROM t GROUP BY strftime('%Y-%m', Date)", two) === '');
  const { rankingHint } = require('../../electron/data.cjs');
  check('ranking hint: "highest" with unsorted rows asks for a sorted result', /ORDER BY/.test(rankingHint('Which colour had the highest sales?', 'SELECT Color, SUM(x) FROM t GROUP BY Color', two)));
  check('ranking hint: not when already sorted', rankingHint('Which colour had the highest sales?', 'SELECT Color, SUM(x) s FROM t GROUP BY Color ORDER BY s DESC LIMIT 1', one) === '');
  check('ranking hint: not for other questions', rankingHint('List the colours', 'SELECT Color FROM t', two) === '');
  check('total asked, average given: called out', /takes an average/.test(groupingHint('Show me total Sales_USD per month.', 'SELECT Month, AVG(x) FROM t GROUP BY Month', two)));
  check('average asked: no note', groupingHint('Show me the average sale per month.', 'SELECT Month, AVG(x) FROM t GROUP BY Month', two) === '');
  check('grouping hint: not for plain totals', groupingHint('What is the total?', 'SELECT SUM(x) FROM t', one) === '');
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  // Leave through Electron, once it has started: process.exit while it is still starting can crash it on Windows.
  const { app } = require('electron');
  app.whenReady().then(() => app.exit(failed ? 1 : 0));
})();
