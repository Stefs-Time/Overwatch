// Run with: npx electron tests/engine/api.cjs   (see tests/README.md)
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app, safeStorage } = require('electron');
const data = require(ROOT + '/electron/data.cjs');
const standIn = require('../api-stand-in.cjs');   // never the internet
app.whenReady().then(async () => {
  let failures = 0;
  // Windows always has encryption. A Linux computer without a keyring has none, and this test is about using it.
  if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 160) : ''}`); if (!ok) failures++; };
  try {
    let saved = [];
    let confirmAnswer = false;
    data.init({ saved: [], save: async l => { saved = l; }, ollamaFetch: fetch, visionModel: async () => { throw new Error('none'); }, saveExport: async () => null, actions: { approve: async () => confirmAnswer, done: () => {}, refused: () => {}, sensitive: () => '' }, privacy: { check: async () => {}, assertCapability: (c) => { if (c === 'api.write' && !confirmAnswer) {} }, capability: () => 'allowed', record: () => {} } });
    const SECRET = 'test-secret-123456';
    const web = await standIn.start();

    // 1. an open API, auto-detected rows + pagination
    const jp = await data.saveApi({ name: 'Placeholder', baseUrl: web.url, authType: 'none', docs: 'GET /posts lists posts. Supports _page and _limit query parameters. GET /users lists users with nested address.' });
    const artifacts = [];
    const ctx = { dataSourceIds: [jp.id], chatId: 'c1', model: 'x', activity: () => {}, artifact: a => artifacts.push(a) };
    const tools = (await data.toolsFor([jp.id])).map(t => t.function.name);
    check('API tools offered (search_docs only for long docs)', ['run_sql', 'api_request', 'save_api_endpoint'].every(n => tools.includes(n)) && !tools.includes('search_docs'), tools.join(','));
    const users = await data.runTool('api_request', { source: jp.key, path: '/users', title: 'users' }, ctx);
    check('GET /users → table', /Loaded 10 records/.test(users) && /api_users/.test(users), users.split('\n')[0]);
    check('nested JSON flattened', /"address\.city"/.test(users));
    const q = await data.runTool('run_sql', { source: 'local', sql: 'SELECT "address.city" FROM api_users WHERE id = 1' }, ctx);
    check('API table queryable with SQL', /Gwenborough/.test(q));
    const paged = await data.runTool('api_request', { source: jp.key, path: '/posts', query: { _limit: 10 }, paginate: { param: '_page', start: 1, max_pages: 3 }, title: 'posts' }, ctx);
    check('pagination collects 3 pages', /Loaded 30 records/.test(paged), paged.split('\n')[0]);
    const notFound = await data.runTool('api_request', { source: jp.key, path: '/nope' }, ctx);
    check('HTTP error returned to model to self-correct', /^HTTP 404/.test(notFound));
    let err = ''; try { await data.runTool('api_request', { source: jp.key, path: 'https://evil.example.com/steal' }, ctx); } catch (e) { err = e.message; }
    check('other hosts blocked', err.includes(`only go to ${web.url}`), err);
    await data.runTool('save_api_endpoint', { source: jp.key, name: 'All users', path: '/users', description: 'Every user' }, ctx);
    const viaSaved = await data.runTool('api_request', { source: jp.key, endpoint: 'all users' }, ctx);
    check('saved endpoint reusable by name', /Loaded 10 records/.test(viaSaved));
    check('saved endpoint persisted', saved.find(s => s.id === jp.id).endpoints.some(e => e.name === 'All users'));
    const docsHit = await data.runTool('search_docs', { query: 'pagination _page posts' }, ctx); // still callable when offered
    check('search_docs finds API docs', /_page/.test(docsHit));

    // 2. auth injection + redaction (the stand-in echoes what it receives)
    const bearer = await data.saveApi({ name: 'Bin', baseUrl: web.url, authType: 'bearer', secret: SECRET, allowWrite: true });
    const bctx = { ...ctx, dataSourceIds: [bearer.id], chatId: 'c2' };
    const echoed = await data.runTool('api_request', { source: bearer.key, path: '/headers' }, bctx);
    check('bearer token sent', /Bearer/.test(echoed), echoed.slice(0, 120));
    check('bearer token redacted from model output', !echoed.includes(SECRET) && echoed.includes('••••'));
    const bearerCheck = await data.apiForUi({ id: bearer.id }, { path: '/bearer' });
    check('the API accepts the token', bearerCheck.status === 200, bearerCheck.status);
    check('UI preview redacted too', !bearerCheck.preview.includes(SECRET));
    const keyApi = await data.saveApi({ name: 'Bin key', baseUrl: web.url, authType: 'query', authParam: 'api_key', secret: SECRET });
    const qr = await data.apiForUi({ id: keyApi.id }, { path: '/get', query: 'q=1' });
    check('query-string key sent and URL redacted', qr.status === 200 && !qr.url.includes(SECRET) && !qr.preview.includes(SECRET) && /api_key=••••/.test(qr.url), qr.url);
    confirmAnswer = false;
    const declined = await data.runTool('api_request', { source: bearer.key, method: 'POST', path: '/post', body: { a: 1 } }, bctx);
    check('POST asks and respects "Cancel": nothing is sent', /declined/.test(declined) && !web.calls.some(c => c.startsWith('POST')));
    confirmAnswer = true;
    const posted = await data.runTool('api_request', { source: bearer.key, method: 'POST', path: '/post', body: { a: 1 } }, bctx);
    check('POST runs after approval', /HTTP 200/.test(posted), posted.split('\n')[0]);

    // 3. docs import (OpenAPI)
    const spec = (await data.importDocs(`${web.url}/openapi.json`)).text;
    check('OpenAPI spec summarised', /GET \/pet\/findByStatus/.test(spec) && /Authentication/.test(spec), spec.split('\n')[0]);

    // 4. knowledge + scope
    const note = await data.saveNote({ name: 'Design rules', content: 'Always use the brand colour #3fe0bf for primary buttons.\n\nHeadings use sentence case.', scope: 'global' });
    check('note created as global', note.scope === 'global' && data.globalIds().includes(note.id));
    const prompt = await data.promptFor([note.id], 'c3', () => {});
    check('note text injected as standing instructions', /applies to every chat/.test(prompt) && /#3fe0bf/.test(prompt));
    check('short knowledge needs no tools at all', !data.needsTools([note.id]) && (await data.toolsFor([note.id])).length === 0);
    await data.setScope(note.id, 'chat');
    check('scope can be switched back to one chat', !data.globalIds().includes(note.id));
    check('secrets never in list()', !JSON.stringify(data.list()).includes(SECRET) && !JSON.stringify(data.list()).includes('passwordEnc'));
    check('secret encrypted at rest', !JSON.stringify(saved).includes(SECRET));
    await web.close();
  } catch (e) { console.log('FAIL crashed —', e.stack); failures++; }
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  app.exit(failures ? 1 : 0);
});
