// Run with: npx electron tests/engine/tool-args.cjs   (see tests/README.md)
// Odd but real tool-call arguments from small models must still give the intended request.
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const data = require(ROOT + '/electron/data.cjs');
const standIn = require('../api-stand-in.cjs');   // never the internet
app.whenReady().then(async () => {
  data.init({ saved: [], save: async () => {}, ollamaFetch: fetch, visionModel: async () => '', saveExport: async () => null, confirm: async () => false });
  const web = await standIn.start();
  const api = await data.saveApi({ name: 'todos', baseUrl: web.url, docs: 'GET /todos?userId={id}' });
  const ctx = { dataSourceIds: [api.id], chatId: 'z', model: 'x', activity: () => {}, artifact: () => {} };
  let failures = 0;
  const cases = [
    ['path with query written into "endpoint"', { body: null, endpoint: 'todos?userId=1', method: 'GET', paginate: null, path: '/todos', query: null, rows_path: null, source: api.key, title: 'User 1 todos' }],
    ['empty paginate object', { source: api.key, method: 'GET', path: '/todos', query: { userId: 1 }, paginate: {}, rows_path: '' }],
    ['paginate with null fields', { source: api.key, method: 'GET', path: '/todos', query: { userId: 1 }, paginate: { param: null, max_pages: null }, rows_path: null }]
  ];
  for (const [label, args] of cases) {
    try {
      const r = await data.runTool('api_request', args, ctx);
      const ok = /Loaded 20 records/.test(r) && web.calls.at(-1) === 'GET /todos?userId=1';   // one request, the intended one
      if (!ok) failures++;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${label} — ${r.split('\n')[0].slice(0, 110)}`);
    } catch (e) { failures++; console.log(`FAIL ${label} — ${e.message.slice(0, 200)}`); }
  }
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  await web.close();
  app.exit(failures ? 1 : 0);
});
