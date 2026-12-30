// Stand-in web APIs for the API tests, on 127.0.0.1, so no test needs the internet (or fails when a public test site is
// slow or away). One server gives three things:
//   a small "users, posts, comments, todos" API (10 users, 10 posts each, 5 comments a post, 20 todos a user), with
//   _page, _limit and any field as a filter; an "echo" API that answers with what it received (/headers, /get, /post,
//   /bearer), for checking what the app sends; and an OpenAPI document at /openapi.json.
//   const { start } = require('../api-stand-in.cjs');
//   const api = await start();   api.url, api.calls (method and address of every request), await api.close()
const http = require('node:http');

const NAMES = ['Leanne Graham', 'Ervin Howell', 'Clementine Bauch', 'Test Four', 'Test Five', 'Test Six', 'Test Seven', 'Test Eight', 'Test Nine', 'Test Ten'];
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const users = range(10, id => ({ id, name: NAMES[id - 1], email: `user${id}@example.test`, address: { city: id === 1 ? 'Gwenborough' : `Town ${id}`, geo: { lat: `-3${id}.5`, lng: `2${id}.1` } } }));
const posts = range(100, id => ({ userId: Math.ceil(id / 10), id, title: `Post ${id}`, body: `Text of post ${id}.` }));
const comments = range(500, id => ({ postId: Math.ceil(id / 5), id, name: `Comment ${id}`, body: `Text of comment ${id}.` }));
const todos = range(200, id => ({ userId: Math.ceil(id / 20), id, title: `To do ${id}`, completed: id % 3 === 0 }));
const tables = { users, posts, comments, todos };

// Sixteen operations, with a path value, choices, and a key: enough to check the import of a real-sized document.
function openApi() {
  const paths = {
    '/pet/findByStatus': { get: { summary: 'Finds pets by status', tags: ['pet'], parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['available', 'pending', 'sold'] } }] } },
    '/pet/{petId}': { get: { summary: 'Find pet by ID', tags: ['pet'], parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'integer' } }] }, delete: { summary: 'Deletes a pet', tags: ['pet'] } }
  };
  for (const thing of ['order', 'customer', 'invoice', 'supplier']) {
    paths[`/${thing}`] = { get: { summary: `List every ${thing}`, tags: [thing] }, post: { summary: `Create a new ${thing}`, tags: [thing] } };
    paths[`/${thing}/{id}`] = { get: { summary: `Get one ${thing}`, tags: [thing], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }] } };
  }
  paths['/inventory'] = { get: { summary: 'Returns the stock by status', tags: ['store'] } };
  return { openapi: '3.0.4', info: { title: 'Pet shop (stand-in)', version: '1.0', description: 'A made-up API for tests.' }, servers: [{ url: '/api/v3' }], components: { securitySchemes: { api_key: { type: 'apiKey', name: 'api_key', in: 'header' } } }, paths };
}

function start(port = 0) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => raw += d);
    req.on('end', () => {
      const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      const url = new URL(req.url, 'http://127.0.0.1');
      calls.push(`${req.method} ${req.url}`);
      const q = Object.fromEntries(url.searchParams);
      if (url.pathname === '/openapi.json') return send(200, openApi());
      if (url.pathname === '/headers') return send(200, { headers: req.headers });
      if (url.pathname === '/bearer') return /^Bearer .+/.test(req.headers.authorization || '') ? send(200, { authenticated: true, token: req.headers.authorization.slice(7) }) : send(401, { authenticated: false });
      if (url.pathname === '/get' || (url.pathname === '/post' && req.method === 'POST')) return send(200, { args: q, headers: req.headers, url: `http://${req.headers.host}${req.url}`, data: raw });
      // /posts, /posts/1, /users/1/posts, /posts/1/comments
      const [table, id, child] = url.pathname.split('/').filter(Boolean);
      let rows = tables[child || table];
      if (!rows || !tables[table]) return send(404, {});
      if (id && !child) { const one = rows.find(r => String(r.id) === id); return one ? send(200, one) : send(404, {}); }
      if (child) rows = rows.filter(r => String(r[`${table.slice(0, -1)}Id`]) === id);
      const { _page, _limit, ...filters } = q;
      for (const [k, v] of Object.entries(filters)) if (k in (rows[0] || {})) rows = rows.filter(r => String(r[k]) === v);
      const size = Number(_limit) || (_page ? 10 : rows.length), from = ((Number(_page) || 1) - 1) * size;
      send(200, rows.slice(from, from + size));
    });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) })));
}

module.exports = { start };

// On its own (for tests/ui/api-flows.js): node tests/api-stand-in.cjs [port]
if (require.main === module) start(Number(process.argv[2]) || 11630).then(s => console.log(`stand-in API on ${s.url}`));
