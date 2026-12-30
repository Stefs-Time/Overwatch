// Run with: npx electron tests/engine/spreadsheets.cjs
// Excel files: read from a project folder as sheets and rows, and loaded as data tables that can be queried.
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require(ROOT + '/node_modules/xlsx');
const data = require(ROOT + '/electron/data.cjs');

app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 220) : ''}`); if (!ok) failures++; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheets-'));
  const file = path.join(dir, 'Book1.xlsx');
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Month', 'Region', 'Sales'], ['Jan', 'North', 1200], ['Feb', 'North', 1350.5], ['Jan', 'South', 900], ['Feb', 'South', 1010]]), 'Sales');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Item', 'Cost'], ['Rent', 5000], ['Wages', 12000]]), 'Costs');
  XLSX.writeFile(book, file);
  try {
    check('an .xlsx file is recognised as a spreadsheet', data.isSpreadsheet(file) && !data.isSpreadsheet(path.join(dir, 'notes.txt')));
    const preview = await data.spreadsheetPreview(file);
    check('reading it from a folder shows every sheet, its columns and rows', /Sales — 4 rows, columns: Month, Region, Sales/.test(preview) && /Costs — 2 rows/.test(preview) && /\| Feb \| North \| 1350\.5 \|/.test(preview), preview.split('\n').slice(0, 3).join(' / '));
    check('…and says how to analyse the whole file', /add it with Data/.test(preview));
    data.init({ saved: [], save: async () => {}, ollamaFetch: fetch, visionModel: async () => '', saveExport: async () => null, privacy: { check: async () => {}, assertCapability: () => {}, capability: () => 'allowed', record: () => {} } });
    const [source] = await data.addPaths([file]);
    const ctx = { dataSourceIds: [source.id], chatId: 's1', model: 'x', activity: () => {}, artifact: () => {} };
    const prompt = await data.promptFor([source.id], 's1', () => {});
    check('attached as data, both sheets become tables', /book1_sales/i.test(prompt) && /book1_costs/i.test(prompt), (prompt.match(/book1_\w+/gi) || []).join(','));
    const total = await data.runTool('run_sql', { source: 'local', sql: 'SELECT Region, SUM(Sales) AS total FROM Book1_Sales GROUP BY Region ORDER BY Region' }, ctx);
    check('and can be totalled with SQL', /North \| 2550\.5/.test(total) && /South \| 1910/.test(total), total.replace(/\n/g, ' / '));
  } catch (error) { console.log('FAIL crashed —', error.stack); failures++; }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  app.exit(failures ? 1 : 0);
});
