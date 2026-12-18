// Run with: npx electron tests/engine/api-endpoints.cjs   (see tests/README.md)
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const data = require(ROOT + '/electron/data.cjs');
const ollamaFetch = (p, o) => fetch('http://127.0.0.1:11434' + p, o);
app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
  try {
    let saved = [];
    data.init({ saved: [], save: async l => { saved = l; }, ollamaFetch, visionModel: async () => { throw new Error('none'); }, saveExport: async () => null, confirm: async () => false, privacy: { check: async () => {}, assertCapability: () => {}, capability: () => 'allowed', record: () => {} } });

    // 1. plain text docs
    const text = `## Users\nGET /users — List all users\nGET /users/{id} — Get one user\n\nPosts\n  GET https://jsonplaceholder.typicode.com/posts?_limit=5  Latest posts\nGET /posts/:id/comments\nComments on a post\nPOST /posts creates a post\nSee also GET https://other.example.com/x`;
    const t = await data.buildEndpoints({ docs: text, baseUrl: 'https://jsonplaceholder.typicode.com' });
    const sig = t.endpoints.map(e => `${e.method} ${e.path}`);
    check('text: finds 5 endpoints on this host', t.endpoints.length === 5, sig.join(' | '));
    check('text: other host skipped', !sig.some(s => s.includes('/x')));
    const one = t.endpoints.find(e => e.path === '/users/{id}');
    check('text: name + path param', one?.name === 'Get one user' && one.params.some(p => p.name === 'id' && p.in === 'path'), JSON.stringify(one));
    check('text: query kept from URL', t.endpoints.find(e => e.path === '/posts')?.query === '_limit=5');
    check('text: description from next line', t.endpoints.find(e => e.path === '/posts/:id/comments')?.description === 'Comments on a post');

    // 2. OpenAPI spec (inline)
    const spec = { openapi: '3.0.0', info: { title: 'Shop' }, servers: [{ url: 'https://api.shop.test/v2' }], components: { parameters: { Limit: { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } } } },
      paths: { '/orders': { get: { summary: 'List orders', tags: ['Orders'], parameters: [{ $ref: '#/components/parameters/Limit' }, { name: 'status', in: 'query', schema: { enum: ['open', 'closed'] } }] }, post: { summary: 'Create order' } },
        '/orders/{orderId}': { parameters: [{ name: 'orderId', in: 'path', required: true }], get: { operationId: 'getOrder', description: 'One order with lines.' } } } };
    const s = await data.buildEndpoints({ docs: JSON.stringify(spec) });
    check('spec: 3 operations', s.endpoints.length === 3 && s.counts.spec === 3, s.endpoints.map(e => `${e.method} ${e.path}`).join(' | '));
    const lo = s.endpoints.find(e => e.name === 'List orders');
    check('spec: $ref param + defaults into query', lo?.query === 'limit=50\nstatus=open' && lo.tag === 'Orders', JSON.stringify(lo?.query));
    check('spec: path-level param', s.endpoints.find(e => e.name === 'Get order')?.params.some(p => p.name === 'orderId' && p.required));

    // 3. real OpenAPI import (Swagger petstore)
    try {
      const imp = await data.importDocs('https://petstore3.swagger.io/api/v3/openapi.json');
      check('import: petstore endpoints built', imp.endpoints.length >= 15, `${imp.endpoints.length} endpoints, base ${imp.baseUrl}, text ${imp.text.length}`);
    } catch (e) { check('import: petstore endpoints built', false, e.message); }

    // 4. running: values, batch, load into chat
    const jp = await data.saveApi({ name: 'Placeholder', baseUrl: 'https://jsonplaceholder.typicode.com', authType: 'none', endpoints: t.endpoints });
    const artifacts = [];
    const ctx = { dataSourceIds: [jp.id], chatId: 'c1', activity: () => {}, artifact: a => artifacts.push(a) };
    let err = ''; try { await data.runTool('api_request', { source: jp.key, endpoint: 'Get one user' }, ctx); } catch (e) { err = e.message; }
    check('missing path value explained', /needs a value for “id”/.test(err), err);
    const u = await data.runTool('api_request', { source: jp.key, endpoint: 'Get one user', values: { id: 3 } }, ctx);
    check('values fill {id} (single record -> 1 row)', /Loaded 1 records/.test(u) && /Clementine/.test(u), u.slice(0, 160));
    const c = await data.runTool('api_request', { source: jp.key, endpoint: 'Posts comments by id', values: { id: 1 } }, ctx);
    check('values fill :id', /Loaded 5 records/.test(c), c.slice(0, 120));
    artifacts.length = 0;
    const batch = await data.runTool('api_request', { source: jp.key, endpoints: ['List all users', 'Latest posts'] }, ctx);
    check('batch: two tables', /✓ List all users: 10 records/.test(batch) && /✓ Latest posts: 5 records/.test(batch) && artifacts.length === 2, batch);
    const joined = await data.runTool('run_sql', { source: 'local', sql: 'SELECT u.name, COUNT(*) n FROM api_list_all_users u JOIN api_latest_posts p ON p.userId = u.id GROUP BY u.name' }, ctx);
    check('batch tables joinable', /Leanne Graham \| 5/.test(joined), joined.slice(0, 200));
    const ids = saved.find(x => x.id === jp.id).endpoints.filter(e => ['List all users', 'Get one user'].includes(e.name)).map(e => e.id);
    const loaded = await data.loadEndpoints({ chatId: 'c9', dataSourceIds: [], sourceId: jp.id, endpointIds: ids, values: { [ids.find(i => saved.find(x => x.id === jp.id).endpoints.find(e => e.id === i).name === 'Get one user')]: { id: 2 } } });
    check('loadEndpoints into chat', loaded.length === 2 && loaded.every(r => r.ok), JSON.stringify(loaded.map(r => [r.name, r.ok, r.rows, r.table, r.error])));
    const prompt = await data.promptFor([jp.id], 'c1');
    check('prompt lists needs values', /\[needs values: id\]/.test(prompt) && /endpoints=\[/.test(prompt));

    // 5. AI extraction from prose docs (local model)
    const prose = `Welcome to the Acme Weather API. To fetch the current conditions for a city, send a GET request to /v1/current with the query parameter city (for example city=London). Forecasts for the next days are available from the /v1/forecast endpoint, which also takes city and an optional days parameter (1 to 7). Historical observations can be retrieved by calling /v1/history/{date} where date is formatted YYYY-MM-DD.`;
    const started = Date.now();
    const ai = await data.buildEndpoints({ docs: prose, baseUrl: 'https://api.acme.test', model: 'llama3.2:latest' });
    check('AI names readable', ai.endpoints.some(e => e.name === 'History by date'), ai.endpoints.map(e => e.name).join(', '));
    check('AI: finds the 3 prose endpoints', ['/v1/current', '/v1/forecast', '/v1/history/{date}'].every(p => ai.endpoints.some(e => e.path === p)), `${Date.now() - started} ms: ` + ai.endpoints.map(e => `${e.method} ${e.path} "${e.name}" q=${e.query.replace(/\n/g, '&')}`).join(' | '));
  } catch (e) { console.log('CRASH', e.stack); failures++; }
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  app.quit();
});
