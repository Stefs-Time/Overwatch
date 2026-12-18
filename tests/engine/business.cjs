// Business desk (4.0, PLAN-4 phase 7b): saved views (read-only queries only), limits that make a "Needs you" card,
// trends (this period against the last), summaries from the numbers only, and the query drafted by a stand-in
// model and checked as read-only. Usage: node tests/engine/business.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const b = require('../../electron/business.cjs');
const { readOnlySql } = require('../../electron/data.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-business-'));
  const tables = {
    overdue: { columns: ['customer', 'owed', 'days_overdue'], rows: [['Acme', 12000, 45], ['Bolt', 800, 12], ['Cobalt', 3000, 31]] },
    monthly: { columns: ['month', 'invoiced', 'paid'], rows: [['2026-10', 50000, 42000], ['2026-12', 60000, 45000], ['2026-11', 48000, 47000]] }
  };
  let modelSaid = '';
  b.init({ dataDir, readOnly: readOnlySql, query: async (_id, sql) => { const t = /monthly/.test(sql) ? tables.monthly : tables.overdue; return { columns: t.columns, rows: t.rows }; }, schema: async () => ({ dialect: 'SQLite', tables: [{ name: 'invoices', columns: [{ name: 'customer' }, { name: 'amount' }, { name: 'due' }, { name: 'paid' }] }] }), ask: async () => modelSaid });

  let err = ''; try { b.save({ name: 'Bad', sourceId: 's1', sql: 'DELETE FROM invoices' }); } catch (e) { err = e.message; }
  check('a view that changes data is refused (read-only)', /read-only|cannot use/i.test(err), err);
  err = ''; try { b.save({ name: 'X', sourceId: 's1', sql: 'select 1', limit: { column: 'owed', op: '~', value: 5 } }); } catch (e) { err = e.message; } check('a limit needs a real comparison', /> >= < <= =/.test(err));
  const v = b.save({ name: 'Overdue customers', sourceId: 's1', sql: 'SELECT customer, owed, days_overdue FROM overdue', chart: 'table', limit: { column: 'owed', op: '>', value: '5000' } });
  check('a view is saved with its limit', b.list().length === 1 && v.limit.value === 5000);
  let r = await b.run(v.id); r.summary = r.summary.replace(/\s/g, " ");
  check('running it: rows, and 1 over the limit (Acme owes 12 000)', r.result.rows.length === 3 && r.crossed === 1 && /1 row with owed > 5 000/.test(r.summary), r.summary);
  check('…the totals in the summary come from the rows', /Total owed: 15 800/.test(r.summary), r.summary);
  check('"Needs you" lists it', b.alerts().length === 1 && b.alerts()[0].crossed === 1);
  const m = b.save({ name: 'Invoice summary', sourceId: 's1', sql: 'SELECT month, invoiced, paid FROM monthly', chart: 'bar' });
  r = await b.run(m.id); r.summary = r.summary.replace(/\s/g, " ");
  check('trend: December against November, in order whatever the row order', r.trend?.[0]?.period === '2026-12' && r.trend[0].before === '2026-11' && r.trend[0].change === 12000 && r.trend[0].pct === 25, JSON.stringify(r.trend));
  check('…said in words: invoiced up 12 000 (25%), paid down 2 000', /invoiced: 60 000 in 2026-12, up 12 000 \(25%\) on 2026-11/.test(r.summary) && /paid: 45 000 in 2026-12, down 2 000 \(4\.3%\)/.test(r.summary), r.summary);
  check('no trend for rows that are not periods', b.trend(tables.overdue) === null);
  b.save({ ...v, limit: { column: 'owed', op: '>', value: 50000 } });
  await b.checkAll();
  check('a raised limit clears the card after the background check', b.alerts().length === 0);
  modelSaid = '<think>hmm</think>```sql\nSELECT customer, SUM(amount) AS owed FROM invoices WHERE paid = 0 GROUP BY customer ORDER BY owed DESC\n```';
  const sql = await b.draft('s1', 'who owes us money');
  check('the drafted query is unwrapped and checked as read-only', /^SELECT customer, SUM\(amount\) AS owed/.test(sql), sql);
  modelSaid = 'DROP TABLE invoices';
  err = ''; try { await b.draft('s1', 'clean up'); } catch (e) { err = e.message; } check('a drafted query that changes data is refused', /read-only|cannot use/i.test(err), err);
  b.remove(v.id);
  check('Delete removes only the view', b.list().length === 1);

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
