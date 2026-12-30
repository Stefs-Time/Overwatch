// Run with: npx electron tests/engine/chat-tables.cjs   (see tests/README.md)
// API tables are kept with their chat across a restart, deleted with the chat, and not kept when switched off.
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
  const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(req.url.startsWith('/orders') ? [{ id: 1, total: 120 }, { id: 2, total: 80 }, { id: 3, total: 45.5 }] : [{ id: 9, name: 'Ann' }])); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-tables-'));
  const tablesDir = path.join(dir, 'chat-tables');
  let keep = true, savedSources = [];
  // Each "start" loads a fresh copy of the data engine, as a restart of the app would.
  const start = () => {
    delete require.cache[require.resolve(ROOT + '/electron/data.cjs')];
    const data = require(ROOT + '/electron/data.cjs');
    data.init({ saved: savedSources, save: async l => { savedSources = l; }, ollamaFetch: fetch, visionModel: async () => '', saveExport: async () => null, tablesDir, keepTables: () => keep, privacy: { check: async () => {}, assertCapability: () => {}, capability: () => 'allowed', record: () => {} } });
    return data;
  };
  try {
    let data = start();
    const api = await data.saveApi({ name: 'Shop', baseUrl: `http://127.0.0.1:${server.address().port}` });
    const ctx = (chatId) => ({ dataSourceIds: [api.id], chatId, model: 'x', activity: () => {}, artifact: () => {} });
    await data.runTool('api_request', { source: api.key, path: '/orders', title: 'orders' }, ctx('chat-a'));
    await data.runTool('api_request', { source: api.key, path: '/customers', title: 'customers' }, ctx('chat-b'));
    await data.saveChatTables('chat-a'); await data.saveChatTables('chat-b');
    check('tables saved per chat', fs.existsSync(path.join(tablesDir, 'chat-a.json')) && fs.existsSync(path.join(tablesDir, 'chat-b.json')), fs.readdirSync(tablesDir).join());

    data = start();   // restart
    const sum = await data.runTool('run_sql', { source: 'local', sql: 'SELECT COUNT(*) n, SUM(total) s FROM api_orders' }, ctx('chat-a'));
    check('after a restart the table is back and queryable', /\b3\b/.test(sum) && /245\.5/.test(sum), sum.replace(/\n/g, ' / '));
    const prompt = await data.promptFor([api.id], 'chat-a', () => {});
    check('the model is told about the restored table', /api_orders/.test(prompt));
    const other = await data.runTool('run_sql', { source: 'local', sql: 'SELECT name FROM api_customers' }, ctx('chat-b'));
    check('each chat gets only its own tables', /Ann/.test(other) && !/api_orders/.test(await data.promptFor([api.id], 'chat-b', () => {})));
    await data.runTool('api_request', { source: api.key, path: '/orders?x=1', title: 'orders' }, ctx('chat-a'));
    await data.saveChatTables('chat-a');
    const saved = JSON.parse(fs.readFileSync(path.join(tablesDir, 'chat-a.json'), 'utf8'));
    check('a reloaded table replaces the saved one (no duplicates)', saved.tables.filter(t => t.name === 'api_orders').length === 1, saved.tables.map(t => t.name).join());

    await data.clearChat('chat-a');
    check('deleting the chat deletes its saved tables', !fs.existsSync(path.join(tablesDir, 'chat-a.json')) && fs.existsSync(path.join(tablesDir, 'chat-b.json')));
    data = start();
    const gone = await data.runTool('run_sql', { source: 'local', sql: 'SELECT COUNT(*) FROM api_orders' }, ctx('chat-a')).catch(e => e.message);
    check('…and they do not come back after a restart', /no such table|Error|not/i.test(gone), gone.slice(0, 120));

    const usage = await data.savedTablesUsage();
    check('usage reports saved chats and size', usage.chats === 1 && usage.bytes > 0, JSON.stringify(usage));
    keep = false;
    await data.runTool('api_request', { source: api.key, path: '/orders', title: 'orders' }, ctx('chat-c'));
    await data.saveChatTables('chat-c');
    check('switched off: nothing new is saved', !fs.existsSync(path.join(tablesDir, 'chat-c.json')));
    data = start();
    const offLoad = await data.promptFor([api.id], 'chat-b', () => {});
    check('switched off: saved tables are not loaded', !/api_customers/.test(offLoad));
    await data.forgetSavedTables();
    check('turning it off deletes all saved copies', !fs.existsSync(tablesDir));
  } catch (error) { console.log('FAIL crashed —', error.stack); failures++; }
  server.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  app.exit(failures ? 1 : 0);
});
