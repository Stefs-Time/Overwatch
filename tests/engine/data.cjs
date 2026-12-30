// Run with: npx electron tests/engine/data.cjs   (see tests/README.md)
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
// Run with: electron test-data.cjs   (headless engine test)
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const PROJECT = ROOT;
const data = require(PROJECT + '/electron/data.cjs');
const XLSX = require(PROJECT + '/node_modules/xlsx');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'testdata-data-'));   // its own folder: two runs at once do not share files

function makeFixtures() {
  fs.writeFileSync(path.join(dir, 'customers.csv'), '\uFEFFcustomer_id,Name,Region,Account Code\n1,Acme,Gauteng,00123\n2,Bobs Bakery,Western Cape,00456\n3,Cape Tools,Western Cape,00789\n');
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Sales report 2026'], [],
    ['Date', 'customer_id', 'Product', 'Amount'],
    [new Date(Date.UTC(2026, 0, 15)), 1, 'Widgets', 1200.5],
    [new Date(Date.UTC(2026, 0, 20)), 2, 'Bread', 300],
    [new Date(Date.UTC(2026, 1, 3)), 1, 'Widgets', 800],
    [new Date(Date.UTC(2026, 1, 9)), 3, 'Hammers', 450.25],
    [new Date(Date.UTC(2026, 2, 1)), 2, 'Bread', 310]
  ], { cellDates: true, dateNF: 'yyyy-mm-dd' });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sales');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Target', 'Month'], [1000, 'Jan'], [1500, 'Feb']]), 'Targets');
  XLSX.writeFile(book, path.join(dir, 'sales.xlsx'));
  fs.writeFileSync(path.join(dir, 'stock.json'), JSON.stringify({ items: [{ sku: 'W1', qty: 10, meta: { colour: 'red' } }, { sku: 'B1', qty: 0, meta: { colour: 'brown' } }] }));
  const db = new DatabaseSync(path.join(dir, 'staff.db'));
  db.exec("CREATE TABLE staff(id INTEGER, name TEXT, region TEXT); INSERT INTO staff VALUES (1,'Thandi','Gauteng'),(2,'Pieter','Western Cape');");
  db.close();
}

app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
  try {
    makeFixtures();
    let saved = [];
    data.init({ saved: [], save: async l => { saved = l; }, ollamaFetch: fetch, visionModel: async () => { throw new Error('none'); }, saveExport: async () => null });
    const added = await data.addPaths(['customers.csv', 'sales.xlsx', 'stock.json', 'staff.db'].map(f => path.join(dir, f)));
    check('four sources added', added.length === 4, added.map(s => `${s.key}:${s.type}`).join(', '));
    const ids = added.map(s => s.id);
    const prompt = await data.promptFor(ids, 'chat1', () => {});
    console.log(prompt.split('How to work')[0]);
    const tools = await data.toolsFor(ids);
    check('data tools offered', tools.length === 4, tools.map(t => t.function.name).join(','));
    const artifacts = [];
    const ctx = { dataSourceIds: ids, chatId: 'chat1', model: 'x', activity: () => {}, artifact: a => artifacts.push(a) };
    const join = await data.runTool('run_sql', { source: 'local', sql: 'SELECT c."Name", SUM(s."Amount") AS total FROM sales_sales s JOIN customers c USING (customer_id) GROUP BY 1 ORDER BY total DESC', title: 'Sales by customer' }, ctx);
    console.log(join);
    check('join across CSV and Excel', /Acme \| 2000\.5/.test(join));
    const month = await data.runTool('run_sql', { source: 'local', sql: `SELECT strftime('%Y-%m', "Date") m, SUM("Amount") FROM sales_sales GROUP BY 1` }, ctx);
    check('Excel dates usable with strftime', /2026-01 \| 1500\.5/.test(month), month.split('\n')[1]);
    const codes = await data.runTool('run_sql', { source: 'local', sql: 'SELECT "Account Code" FROM customers LIMIT 1' }, ctx);
    check('leading zeros kept as text', /00123/.test(codes));
    const attached = await data.runTool('run_sql', { source: 'local', sql: 'SELECT name FROM staff.staff WHERE region = \'Gauteng\'' }, ctx);
    check('attached SQLite file queryable', /Thandi/.test(attached));
    const json = await data.runTool('run_sql', { source: 'local', sql: 'SELECT sku, "meta.colour" FROM stock WHERE qty > 0' }, ctx);
    check('nested JSON flattened', /W1 \| red/.test(json));
    const described = await data.runTool('describe_table', { source: 'local', table: 'sales_sales' }, ctx);
    check('describe_table with stats', /Rows: 5/.test(described) && /Amount: 5 distinct/.test(described));
    const chart = await data.runTool('make_chart', { source: 'local', sql: 'SELECT "Product", SUM("Amount") FROM sales_sales GROUP BY 1', chart_type: 'bar', title: 'By product' }, ctx);
    const chartArtifact = artifacts.find(a => a.kind === 'chart');
    check('chart artifact produced', chartArtifact && chartArtifact.labels.length === 3 && chartArtifact.datasets[0].data.every(n => typeof n === 'number'), JSON.stringify(chartArtifact?.datasets));
    check('table artifacts produced', artifacts.filter(a => a.kind === 'table').length >= 4);
    for (const bad of ['DELETE FROM customers', 'SELECT 1; DROP TABLE customers', "ATTACH DATABASE 'x.db' AS x", 'SELECT * INTO copy FROM customers', 'UPDATE customers SET Name = 1']) {
      let error = '';
      try { await data.runTool('run_sql', { source: 'local', sql: bad }, ctx); } catch (e) { error = e.message; }
      check(`blocked: ${bad}`, !!error, error);
    }
    const okReplace = await data.runTool('run_sql', { source: 'local', sql: "SELECT REPLACE(\"Name\", 'Acme', 'ACME') FROM customers WHERE \"Name\" = 'Acme; Ltd' OR 1=1 LIMIT 1" }, ctx).catch(e => 'ERR ' + e.message);
    check('REPLACE() and ; inside strings allowed', !okReplace.startsWith('ERR'), okReplace.split('\n')[1]);
    const schema = await data.explorerSchema(added[1].id);
    check('explorer sees both sheets', schema.tables.map(t => t.name).join(',') === 'sales_sales,sales_targets', schema.tables.map(t => t.name).join(','));
    const csv = data.writeExport(await data.explorerQuery(added[0].id, 'SELECT * FROM customers'), 'csv');
    check('CSV export', csv.includes('Account Code') && csv.includes('00123'));
    const xlsx = data.writeExport(await data.explorerQuery(added[0].id, 'SELECT * FROM customers'), 'xlsx');
    check('Excel export', Buffer.isBuffer(xlsx) && xlsx.length > 1000);
    const badServer = await data.testServer({ type: 'postgres', host: '127.0.0.1', port: 5999, user: 'x', password: 'y' });
    check('friendly error for unreachable Postgres', !badServer.ok && /Nothing is listening/.test(badServer.error), badServer.error);
    const badMssql = await data.testServer({ type: 'mssql', host: '127.0.0.1', port: 5998, user: 'x', password: 'y' });
    check('friendly error for unreachable SQL Server', !badMssql.ok, badMssql.error);
    const badMysql = await data.testServer({ type: 'mysql', host: 'no-such-host.invalid', user: 'x', password: 'y' });
    check('friendly error for unknown MySQL host', !badMysql.ok && /not found/.test(badMysql.error), badMysql.error);
    check('settings persisted with keys', saved.length === 4 && saved.every(s => s.key));
  } catch (error) { console.log('FAIL crashed —', error.stack); failures++; }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}   // Windows keeps the attached database open until the app ends
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  app.exit(failures ? 1 : 0);
});
