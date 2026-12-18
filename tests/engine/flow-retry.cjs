// Run with: npx electron tests/engine/flow-retry.cjs   (see tests/README.md)
// A flow call that fails for a passing reason (503, rate limit, dropped connection) is retried once; a real error is not.
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const http = require('node:http');
const data = require(ROOT + '/electron/data.cjs');

app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
  const hits = {};
  const server = http.createServer((req, res) => {
    hits[req.url] = (hits[req.url] || 0) + 1;
    const n = hits[req.url];
    if (req.url === '/flaky' && n === 1) { res.writeHead(503); return res.end('busy'); }
    if (req.url === '/limited' && n === 1) { res.writeHead(429); return res.end('slow down'); }
    if (req.url === '/dropped' && n === 1) return req.socket.destroy();
    if (req.url === '/missing') { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([{ id: 1 }, { id: 2 }]));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    data.init({ saved: [], save: async () => {}, ollamaFetch: fetch, visionModel: async () => '', saveExport: async () => null, privacy: { check: async () => {}, assertCapability: () => {}, capability: () => 'allowed', record: () => {} } });
    const api = await data.saveApi({ name: 'Local', baseUrl: `http://127.0.0.1:${server.address().port}`, endpoints: ['flaky', 'limited', 'dropped', 'missing'].map(p => ({ name: p, method: 'GET', path: '/' + p })) });
    const ctx = { dataSourceIds: [api.id], chatId: 'r1', model: 'x', activity: () => {}, artifact: () => {} };
    for (const [name, label] of [['flaky', '503 busy'], ['limited', '429 rate limit'], ['dropped', 'dropped connection']]) {
      const out = await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: name }] }, ctx);
      check(`${label}: retried once, records arrive`, /1 call, 2 records/.test(out) && !/problem/.test(out) && hits['/' + name] === 2, `${out.split('\n')[0]} (hits ${hits['/' + name]})`);
    }
    const missing = await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'missing' }] }, ctx);
    check('404 is a real answer: not retried, reported', hits['/missing'] === 1 && /HTTP 404/.test(missing), `${missing.split('\n')[0]} (hits ${hits['/missing']})`);
  } catch (error) { console.log('FAIL crashed —', error.stack); failures++; }
  server.close();
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  app.exit(failures ? 1 : 0);
});
