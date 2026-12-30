// Run with: npx electron tests/engine/api-flows.cjs   (see tests/README.md)
// Chained API calls: run A, then B for each record of A using values from A's response, then C…
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const data = require(ROOT + '/electron/data.cjs');
const standIn = require('../api-stand-in.cjs');   // never the internet
app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 220) : ''}`); if (!ok) failures++; };
  try {
    let saved = [];
    const web = await standIn.start();
    data.init({ saved: [], save: async l => { saved = l; }, ollamaFetch: fetch, visionModel: async () => { throw new Error('none'); }, saveExport: async () => null, confirm: async () => false, privacy: { check: async () => {}, assertCapability: () => {}, capability: () => 'allowed', record: () => {} } });
    const endpoints = [
      { name: 'List users', method: 'GET', path: '/users' },
      { name: 'Posts by user', method: 'GET', path: '/users/{userId}/posts' },
      { name: 'Comments on post', method: 'GET', path: '/posts/{id}/comments' },
      { name: 'All posts', method: 'GET', path: '/posts' },
      { name: 'One user', method: 'GET', path: '/users/{id}' }
    ];
    const api = await data.saveApi({ name: 'Placeholder', baseUrl: web.url, authType: 'none', endpoints, flows: [{ name: 'Users posts comments', steps: [{ endpoint: 'List users' }, { endpoint: 'Posts by user', values: { userId: '{{1.id}}' }, forEach: 1, limit: 3 }, { endpoint: 'Comments on post', values: { id: '{{2.id}}' }, forEach: 2, limit: 4 }] }] });
    check('flows saved with the connection', saved.find(s => s.id === api.id).flows?.[0]?.steps.length === 3);

    // 1. links between endpoints are suggested from the paths
    const links = data.suggestLinks(saved.find(s => s.id === api.id));
    const has = (endpoint, param, from) => links.some(l => l.endpoint === endpoint && l.param === param && l.from === from && l.field === 'id');
    check('links: Posts by user.userId ← List users.id', has('Posts by user', 'userId', 'List users'), JSON.stringify(links));
    check('links: Comments on post.id ← All posts.id', has('Comments on post', 'id', 'All posts'));
    check('links: One user.id ← List users.id', has('One user', 'id', 'List users'));

    // 2. the saved flow, run by the assistant: A → B for each A → C for each B
    const artifacts = [], activity = [];
    const ctx = { dataSourceIds: [api.id], chatId: 'f1', activity: a => activity.push(a), artifact: a => artifacts.push(a) };
    const t0 = Date.now();
    const out = await data.runTool('api_flow', { source: api.key, flow: 'users posts comments' }, ctx);
    const ms = Date.now() - t0;
    check('flow step 1: 10 users in 1 call', /Step 1 List users: 1 call, 10 records/.test(out), out.split('\n')[0]);
    check('flow step 2: once per user (3 calls, limit) → 30 posts', /Step 2 Posts by user: 3 calls, 30 records/.test(out), out.split('\n')[1]);
    check('flow step 3: once per post (4 calls) → 20 comments', /Step 3 Comments on post: 4 calls, 20 records/.test(out), out.split('\n')[2]);
    check('queue ran calls in parallel', ms < 15000, `${ms} ms`);
    check('result spells out the joins', out.includes('join with "api_posts_by_user"."_step1_id" = "api_list_users"."id"') && out.includes('"api_comments_on_post"."_step2_id" = "api_posts_by_user"."id"'), out.split('\n')[1]);
    check('counts per earlier record are given (no SQL needed)', out.includes('records per call: Leanne Graham (id 1): 10, Ervin Howell (id 2): 10, Clementine Bauch (id 3): 10'), (out.split('\n')[1].match(/records per call: [^;]*/) || [''])[0]);
    check('one table per step shown to the user', artifacts.length === 3, artifacts.map(a => a.title).join(', '));
    const join = await data.runTool('run_sql', { source: 'local', sql: 'SELECT u.name, COUNT(DISTINCT p.id) posts, COUNT(c.id) comments FROM api_list_users u JOIN api_posts_by_user p ON p._step1_id = u.id LEFT JOIN api_comments_on_post c ON c._step2_id = p.id GROUP BY u.name ORDER BY u.name' }, ctx);
    check('link columns join the steps back together', /Leanne Graham \| 10 \| 20/.test(join) && /Ervin Howell \| 10 \| 0/.test(join), join.replace(/\n/g, ' / ').slice(0, 200));

    // 3. ad-hoc steps from the assistant, with dedupe and text templates
    const adhoc = await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'All posts' }, { endpoint: 'One user', values: { id: '{{1.userId}}' }, for_each: 1, limit: 30 }], save_as: 'Post authors' }, ctx);
    check('dedupe: 30 posts by 3 users → 3 calls', /Step 2 One user: 3 calls, 3 records/.test(adhoc), adhoc.split('\n')[1]);
    check('save_as stores the flow', saved.find(s => s.id === api.id).flows.some(f => f.name === 'Post authors'));
    const firstOnly = await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'List users' }, { endpoint: 'Posts by user', values: { userId: '{{1.id}}' } }] }, ctx);
    check('without for_each a step uses the first record only', /Step 2 Posts by user: 1 call, 10 records/.test(firstOnly), firstOnly.split('\n')[1]);

    // 4. problems are explained
    let err = ''; try { await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'Posts by user', values: { userId: '{{2.id}}' } }, { endpoint: 'List users' }] }, ctx); } catch (e) { err = e.message; }
    check('reference to a later step refused', /must point at an earlier step/.test(err), err);
    err = ''; try { await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'No such thing' }] }, ctx); } catch (e) { err = e.message; }
    check('unknown endpoint explained', /no saved endpoint “No such thing”/.test(err), err);
    const missing = await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'List users' }, { endpoint: 'One user', values: { id: '{{1.customerNumber}}' }, for_each: 1, limit: 2 }] }, ctx);
    check('missing field explained with the available fields', /needs \{\{1\.customerNumber\}\}.*fields: id, name/.test(missing), missing.split('\n')[1]);
    const nested = await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'One user', values: { id: '1' } }, { endpoint: 'All posts', values: { userId: '{{1.id}}', city: '{{1.address.city}}' } }] }, ctx);
    check('nested fields ({{1.address.city}}) resolve', /Step 2 All posts: 1 call/.test(nested), nested.split('\n')[1]);
    err = ''; try { await data.runTool('api_flow', { source: api.key, steps: [{ endpoint: 'All posts' }, { endpoint: 'Comments on post', values: { id: '{{1.id}}' }, for_each: 1, limit: 300 }, { endpoint: 'One user', values: { id: '{{2.id}}' }, for_each: 2, limit: 300 }] }, ctx); } catch (e) { err = e.message; }
    check('call cap stops a runaway flow before it starts the step', /Step 3 would make 300 calls; a flow may make at most 300/.test(err), err);

    // a replaced table must not serve old data
    await data.runTool('api_request', { source: api.key, path: '/posts', query: { _limit: 2 }, title: 'recent' }, ctx);
    await data.runTool('api_request', { source: api.key, path: '/posts', query: { _limit: 5 }, title: 'recent' }, ctx);
    const count = await data.runTool('run_sql', { source: 'local', sql: 'SELECT COUNT(*) AS n FROM api_recent' }, ctx);
    check('re-running a call refreshes its table', /\n5\n/.test(count), count.replace(/\n/g, ' / '));

    // 4b. mistakes small models really make (seen with llama3.2)
    const sloppy = await data.runTool('api_flow', { steps: JSON.stringify([{ endpoint: 'List users' }, { endpoint: 'Posts by user', values: { userId: '{1.id}' }, for_each: 1, limit: 2 }]) }, ctx);
    check('steps sent as text, no source, single-brace {1.id} still work', /Step 2 Posts by user: 2 calls, 20 records/.test(sloppy), sloppy.split('\n')[1]);
    const prefixed = await data.runTool('run_sql', { source: 'local', sql: `SELECT COUNT(*) AS n FROM local.api_list_users JOIN ${api.key}.api_posts_by_user p ON p._step1_id = local.api_list_users.id` }, ctx);
    check('local.table and <api>.table prefixes are accepted', /\n20\n/.test(prefixed), prefixed.replace(/\n/g, ' / '));
    err = ''; try { await data.runTool('run_sql', { source: 'local', sql: 'SELECT * FROM api_users' }, ctx); } catch (e) { err = e.message; }
    check('a wrong table name lists the real tables', /no such table: api_users\. Tables you can use: .*api_list_users/.test(err), err.slice(0, 160));
    const fenced = await data.runTool('run_sql', { source: 'local', sql: '```sql\nSELECT COUNT(*) AS n FROM api_list_users\n```' }, ctx);
    check('SQL in ```sql fences runs (still read-only)', /\n10\n/.test(fenced), fenced.replace(/\n/g, ' / '));

    // 5. the prompt teaches the model the links and flows
    const prompt = await data.promptFor([api.id], 'f1');
    check('prompt lists linked values and saved flows', /"Posts by user" needs userId ← the "id" of records from "List users"/.test(prompt) && /Saved flows/.test(prompt) && /api_flow/.test(prompt));

    // 6. UI path: draft connection (not saved yet), no chat → previews
    const ui = await data.runFlowUi({ input: { name: 'Draft', baseUrl: web.url, authType: 'none', endpoints }, flow: { name: 'Test', steps: [{ endpoint: 'List users' }, { endpoint: 'Posts by user', values: { userId: '{{1.id}}' }, forEach: 1, limit: 2 }] } }, () => {});
    check('UI test run returns previews per step', ui.steps[1].rows === 20 && ui.steps[1].preview.columns.includes('_step1_id'), JSON.stringify(ui.steps.map(s => [s.name, s.calls, s.rows])));
    await web.close();
  } catch (e) { console.log('FAIL crashed —', e.stack); failures++; }
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  app.exit(failures ? 1 : 0);
});
