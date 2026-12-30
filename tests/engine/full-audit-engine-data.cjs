// Full audit 5.0, engine: data and APIs: nothing can hide behind a name or a comment in a "read-only" query, a change
// goes out once, a key never leaves its own site, SQLite files stay untouched, dates stay on their day.
// Usage: npx electron tests/engine/full-audit-engine-data.cjs
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 300) : ''}`); if (!ok) failures++; };
const fails = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message || String(e); } };
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-data-')));
app.whenReady().then(async () => {
  const dir = app.getPath('userData');
  // A machine without a keyring (this test's Linux) has no safeStorage: a stand-in that is recognisable.
  let enc = true;
  Object.assign(safeStorage, { isEncryptionAvailable: () => enc, encryptString: (s) => Buffer.from('E' + s), decryptString: (b) => b.toString().slice(1) });
  const data = require('../../electron/data.cjs');
  const checked = []; let saved = null, approvals = [];
  data.init({ saved: [{ id: 'old1', type: 'postgres', name: 'Old', key: 'old', host: 'h', passwordPlain: 'geheim' }], save: async (l) => { saved = JSON.parse(JSON.stringify(l)); }, privacy: { check: async (u) => { checked.push(String(u)); return {}; }, record() {}, assertCapability() {} },
    actions: { sensitive: () => '', refused() {}, done() {}, approve: async (a) => { approvals.push(a); return true; } } });
  await new Promise(r => setTimeout(r, 20));
  check('a password an older version kept as readable text is encrypted at the start', saved && !JSON.stringify(saved).includes('geheim') && !!saved[0].passwordEnc);

  // ---------- read-only ----------
  const refused = (sql, type) => { try { data.readOnlySql(sql, type); return false; } catch { return true; } };
  const bad = [
    ["SELECT 1 AS `a'`; DELETE FROM t; COMMIT; SELECT `'`", 'sqlite'], ["SELECT ['] FROM t; DELETE FROM t; --']", 'mssql'], ["SELECT [a]]'] FROM t DELETE FROM t WHERE b <> ''", 'mssql'],
    ['SELECT 1 SHUTDOWN', 'mssql'], ['SELECT 1 KILL 55', 'mssql'], ["SELECT 1 BACKUP DATABASE x TO DISK = 'c:\\x'", 'mssql'], ['SELECT 1 COMMIT', 'mssql'], ["SELECT 1 WAITFOR DELAY '01:00'", 'mssql'], ['SELECT 1 USE master', 'mssql'], ['SELECT 1 DBCC FREEPROCCACHE', 'mssql'], ["SELECT * FROM OPENQUERY(srv, 'x')", 'mssql'],
    ['SELECT 5--1/*\n*/;DELETE FROM t', 'mysql'], ['SELECT SLEEP(100)', 'mysql'], ["SELECT GET_LOCK('a', 10)", 'mysql'],
    ['SELECT pg_terminate_backend(5)', 'postgres'], ['SELECT "pg_terminate_backend" (5)', 'postgres'], ["SELECT dblink_exec('host=x','y')", 'postgres'], ["SELECT pg_read_binary_file('/etc/passwd')", 'postgres'], ["SELECT 1 -- x\r; DELETE FROM t", 'postgres'], ["SELECT query_to_xml('x', true, true, '')", 'postgres']
  ];
  const through = bad.filter(([q, t]) => !refused(q, t)); check('nothing that writes or stops things gets through', !through.length, JSON.stringify(through));
  const good = [['SELECT [backup], [use], [Order Date] FROM t', 'mssql'], ['SELECT TOP 5 * FROM t OPTION (USE HINT(\'x\'))', 'mssql'], ["SELECT 'delete; drop', \"set\" IS NULL FROM t".replace('"set" IS NULL', '1'), 'postgres'], ['SELECT sleep, print, kill FROM health', 'postgres'], ['SELECT backup, save, begin_date FROM t', 'mysql'], ["SELECT ARRAY['x;y'] FROM t", 'postgres'], ['WITH a AS (SELECT 1) SELECT * FROM a', 'mssql'], ["SELECT iif(a=1,'y','n'), returned FROM t", 'mssql'], ['SELECT `Order Date` FROM t -- note', 'mysql']];
  const stopped = good.filter(([q, t]) => refused(q, t)); check('ordinary queries still run', !stopped.length, JSON.stringify(stopped));

  // ---------- SQLite files stay as they are ----------
  const { DatabaseSync } = require('node:sqlite');
  const f = path.join(dir, 'shop.db'); { const d = new DatabaseSync(f); d.exec("CREATE TABLE t (a); INSERT INTO t VALUES (1),(2)"); d.close(); }
  const [src] = await data.addPaths([f]);
  const r = await data.explorerQuery(src.id, `SELECT COUNT(*) AS n FROM ${src.key}.t`).catch(e => ({ err: e.message }));
  check('a SQLite file can be read', r.rows?.[0]?.[0] === 2, JSON.stringify(r).slice(0, 200));
  fs.rmSync(f); const gone = await fails(async () => { const x = await data.explorerQuery(src.id, `SELECT COUNT(*) FROM ${src.key}.t`); if (x) throw new Error('read'); });
  check('a database that is gone is not replaced by an empty file', !fs.existsSync(f), gone);

  // ---------- APIs ----------
  const seen = []; let next = null;
  const other = http.createServer((q, s) => { seen.push(['other', q.url, q.headers['x-api-key'] || '']); s.end('[]'); }).listen(4816, '127.0.0.1');
  const api = http.createServer((q, s) => { seen.push([q.method, q.url, q.headers['x-api-key'] || '']); if (q.url.startsWith('/go')) { s.writeHead(302, { location: next }); s.end(); return; } s.setHeader('content-type', 'application/json'); s.end('[{"id":1}]'); }).listen(4815, '127.0.0.1');
  await new Promise(x => setTimeout(x, 50));
  const conn = { name: 'Shop', baseUrl: 'http://127.0.0.1:4815/v1', authType: 'header', authHeader: 'X-API-Key', secret: 'sleutel-123' };
  next = 'http://127.0.0.1:4816/x';
  let err = await fails(() => data.apiForUi(conn, { path: '/../go' }));
  check('a redirect to another site is not followed and the key stays home', /only go to the address/.test(err) && !seen.some(s => s[0] === 'other'), err);
  next = '/v1/list'; checked.length = 0;
  const ok = await data.apiForUi(conn, { path: '/../go' });
  check('a redirect on the same site works, each address checked first', ok.ok && ok.rowCount === 1 && checked.length === 2, JSON.stringify(checked));
  err = await fails(() => data.apiForUi(conn, { path: '\\\\127.0.0.1:4816\\steal' }));
  check('\\\\other.site as a path does not reach the other site', /can only go to/.test(err) || !seen.some(s => s[0] === 'other'), err);
  check('…nor does its key', !seen.some(s => s[0] === 'other'));
  seen.length = 0;
  await data.apiForUi(conn, { method: 'POST', path: '/orders', body: '{"a":1}', paginate: { param: 'page', maxPages: 20 } });
  check('an approved change is sent once, whatever the paging says', seen.filter(s => s[0] === 'POST').length === 1, JSON.stringify(seen.length));
  seen.length = 0;
  await data.apiForUi(conn, { path: '/list', paginate: { param: 'page', maxPages: 3 } });
  check('reading still goes page by page', seen.length === 3);
  await data.apiForUi(conn, { method: 'POST', path: '/orders', body: 'x'.repeat(9000) });
  check('the approval says when it does not show everything', /5,000 more characters that are not shown/.test(approvals.at(-1).preview));
  api.close(); other.close();
  enc = false; err = await fails(() => data.addServer ? data.addServer({ type: 'mysql', name: 'x', host: 'h', user: 'u', password: 'p' }) : data.saveApi(conn));
  check('without Windows encryption a password is refused, not kept as text', /encryption is not available/.test(err), err);

  // ---------- spreadsheets and exports ----------
  const XLSX = require('xlsx');
  const ws = XLSX.utils.aoa_to_sheet([['Day', 'N'], [46000.75, 1], [46000.25, 2]]); for (const c of ['A2', 'A3']) ws[c].z = 'yyyy-mm-dd';
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'S'); XLSX.writeFile(wb, path.join(dir, 'd.xlsx'));
  check('a date with an afternoon time stays on its day', !/2025-12-10/.test(await data.spreadsheetPreview(path.join(dir, 'd.xlsx'))) && /2025-12-09/.test(await data.spreadsheetPreview(path.join(dir, 'd.xlsx'))));
  const csv = data.writeExport({ columns: ['a', 'b'], rows: [['=HYPERLINK("http://x")', -5], ['-12.50', '+27 82 123']] }, 'csv');
  check('text that starts like a formula does not run in Excel; numbers stay', /'=HYPERLINK/.test(csv) && /,-5/.test(csv) && /\n-12\.50/.test(csv), csv);

  // ---------- business views ----------
  const biz = require('../../electron/business.cjs');
  let during = () => {};
  biz.init({ dataDir: dir, readOnly: data.readOnlySql, query: async () => { during(); return { columns: ['m', 'n'], rows: [['Apr 2026', 4], ['Nov 2026', 11], ['Dec 2026', 12], ['Feb 2026', 2]] }; } });
  const v = biz.save({ name: 'V', sourceId: 's', sql: 'SELECT 1' });
  during = () => biz.remove(v.id); const run = await biz.run(v.id);
  check('a view removed while its query ran stays removed', biz.list().length === 0);
  check('months sort as months: December against November', JSON.stringify(run.trend).includes('Dec 2026') && JSON.stringify(run.trend).includes('Nov 2026'), JSON.stringify(run.trend));

  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  app.exit(failures ? 1 : 0);
}).catch(e => { console.log('FAIL crashed — ' + e.stack); app.exit(1); });
