// Run with: node tests/engine/tool-text.cjs
// Tool calls a model wrote as text are recovered, including Windows paths with single backslashes, and a broken
// call never ends the reply with an error.
const path = require('node:path');
const { textToolCalls, fixEscapes } = require(path.join(__dirname, '..', '..', 'electron', 'tool-text.cjs'));
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const tools = ['read_file', 'run_sql', 'list_files', 'api_request'].map(name => ({ function: { name } }));
const B = '\\';   // one backslash

const winPath = `{"name": "read_file", "parameters": {"path": "C:${B}Users${B}jordan${B}Book1.xlsx"}}`;
let r;
try { r = textToolCalls(winPath, tools); } catch (e) { r = e; }
check('a Windows path with single backslashes is recovered, not an error', r?.calls?.[0]?.function.arguments.path === 'C:\\Users\\jordan\\Book1.xlsx', JSON.stringify(r?.calls || String(r)));

const relative = `I'll read it. {"name": "read_file", "parameters": {"path": "data${B}Book1.xlsx"}}`;
r = textToolCalls(relative, tools);
check('a relative path with a backslash is recovered, prose kept', r?.calls?.[0]?.function.arguments.path === 'data\\Book1.xlsx' && r.text === "I'll read it.", JSON.stringify(r));

const broken = `{"name": "run_sql", "parameters": {"source": "local", "sql": "SELECT * FROM Book1 WHERE note LIKE '%${B}d%'"`;
try { r = textToolCalls(broken, tools); } catch (e) { r = e; }
check('a call missing its closing braces, with an odd backslash, still works', r?.calls?.[0]?.function.name === 'run_sql' && /SELECT \* FROM Book1/.test(r.calls[0].function.arguments.sql), JSON.stringify(r?.calls || String(r)));

const hopeless = `{"name": "run_sql", "parameters": {"source": "local", "sql": "SELECT ${B}`;
try { r = textToolCalls(hopeless, tools); check('a call cut off in the middle does not throw, and never runs half a query', !r?.calls?.some(c => c.function.arguments.sql), JSON.stringify(r)); } catch (e) { check('a call cut off in the middle does not throw, and never runs half a query', false, e.message); }

const valid = `{"a":"line${B}nnext ${B}"q${B}" ${B}u00e9 C:${B}${B}x"}`;
check('valid JSON is left exactly as it is', fixEscapes(valid) === valid && JSON.parse(fixEscapes(valid)).a === 'line\nnext "q" é C:\\x');

const inline = `run_sql({"source": "local", "sql": "SELECT COUNT(*) FROM Book1"})`;
r = textToolCalls(inline, tools);
check('an inline call like run_sql({...}) still works', r?.calls?.[0]?.function.arguments.sql === 'SELECT COUNT(*) FROM Book1', JSON.stringify(r));

check('plain text is not mistaken for a call', textToolCalls('The total is 42.', tools) === null);
// A query printed instead of run: one plain SELECT is picked up so the app can run it (read-only); anything else is not.
{
  const { printedQuery } = require('../../electron/tool-text.cjs');
  const q = (text, sources = ['local']) => printedQuery(text, sources);
  check('printed query: bare SELECT is picked up', q('SELECT "Destination" FROM "book1"')?.sql === 'SELECT "Destination" FROM "book1"');
  check('printed query: ```sql block inside an explanation', q('Here is the query:\n```sql\nSELECT Color, SUM(Sales_USD) FROM t GROUP BY Color;\n```\nThis gives totals.', ['local', 'db'])?.sql === 'SELECT Color, SUM(Sales_USD) FROM t GROUP BY Color');
  check('printed query: plain prose is not a query', q('You could select the rows from the table you want.') === null);
  check('printed query: two statements are refused', q('SELECT a FROM t; DROP TABLE t') === null);
  check('printed query: two code blocks are refused', q('```sql\nSELECT a FROM t\n```\n```sql\nSELECT b FROM t\n```') === null);
  check('printed query: unclear source (two databases) is refused', q('SELECT a FROM t', ['db1', 'db2']) === null);
  check('printed query: single database source is used', q('SELECT a FROM t', ['sales'])?.source === 'sales');
}

// Figures in an answer that are in no query result are caught; real ones, rounded ones, years and the user's own are not.
{
  const { unsupportedFigures: u } = require('../../electron/tool-text.cjs');
  const daily = [{ rows: [['2026-09-01', 3812.40], ['2026-09-02', 9104.75]] }];
  const monthly = [{ rows: [['September 2026', 187654.32], ['October 2026', 233445.67]] }];
  check('figures: totals added up in the head are caught', u('September 2026: $185,111.51, October 2026: 151,319.45', daily).join() === '185,111.51,151,319.45');
  check('figures: figures copied from the results pass', u('October 2026: $233,445.67 and September 2026: $187,654.32', monthly).length === 0);
  check('figures: rounded figures pass', u('About 187,654 in September and 233,445.7 in October', monthly).length === 0);
  check('figures: years, small numbers and the user\'s own numbers are ignored', u('In 2026, across 2 months, the top 150 rows', monthly, 'show the top 150 rows').length === 0);
  check('figures: a near-miss (another row is R70 away) is still caught', u('October 2026: $203,729.86', [{ rows: [['2026-09-01', 3812.40, 203800.12]] }]).join() === '203,729.86');
  check('figures: per-month question, grand total given as one month is caught', u('September 2026: $421,099.99', [{ sql: 'SELECT SUM(x) FROM t', rows: [[421099.99]] }, { sql: 'SELECT Month, SUM(x) FROM t GROUP BY Month', rows: [['September', 187654.32], ['October', 233445.67]] }], '', { perGroup: true }).join() === '421,099.99');
  check('figures: the same grand total is fine when a total was asked', u('Total: $421,099.99', [{ sql: 'SELECT SUM(x) FROM t', rows: [[421099.99]] }]).length === 0);
  check('figures: IP addresses, dates, times, invoice numbers and versions are not figures', u('IPs 192.0.2.19 and 192.0.2.85, port 3389, on 2026-09-01 at 10:30, invoice INV-20231, version 4.10.38', [{ rows: [['192.0.2.19', 3389]] }]).length === 0);
  const dailyGrouped = [{ sql: 'SELECT Date, Month, SUM(x) FROM t GROUP BY Date, Month', rows: [['2026-09-01', 'September 2026', 12474.44], ['2026-09-02', 'September 2026', 9104.75]] }];
  check('figures: one day reported as a month is caught', u('September: $12,474.44', dailyGrouped, '', { perGroup: true, perPeriod: true }).join() === '12,474.44');
  check('figures: the same figure is fine if days were asked for', u('On 1 September: $12,474.44', dailyGrouped, '', { perGroup: true }).length === 0);
  const averaged = [{ sql: 'SELECT Month, AVG(x) FROM t GROUP BY Month', rows: [['September 2026', 6709.04], ['October 2026', 7098.42]] }];
  check('figures: averages given for a total are caught', u('September 2026: $6709.04', averaged, '', { perGroup: true, wantsTotal: true }).join() === '6709.04');
  check('figures: the same averages are fine when an average was asked', u('September 2026: $6709.04', averaged, '', { perGroup: true }).length === 0);
  check('figures: no result tables means nothing to check', u('Sales were 999,999', []).length === 0);
  check('figures: numbers kept as text in a result count too', u('Total 1,250.50', [{ rows: [['1,250.50']] }]).length === 0);
}

console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
