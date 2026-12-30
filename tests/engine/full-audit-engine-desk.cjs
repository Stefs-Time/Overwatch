// Run with: node tests/engine/full-audit-engine-desk.cjs   (see tests/README.md)
// The browser, GitHub, audits and downloads, from the full audit (5.0): Enter in a payment form is refused like the
// Pay button, exactly the commit you approved is pushed, an audit report never holds a whole key and says when the
// history could not be read, and a download that cannot be saved stops with the reason instead of taking the app down.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const browser = require('../../electron/browser.cjs');
const github = require('../../electron/github.cjs');
const audit = require('../../electron/audit.cjs');
const safe = require('../../electron/safe-file.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 260) : ''}`); if (!ok) failures++; };
const fails = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
const git = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-desk-testdata-'));
  const privacy = { check: async () => ({ allowed: true }), record: () => {} };

  // Enter in a form.
  const typed = [];
  const page = { url: 'https://shop.test/basket', title: 'Shop', text: '', scrollY: 0, height: 500, view: 500, frames: 0, items: [
    { ref: 1, tag: 'input', type: 'text', editable: true, label: 'Voucher', inForm: true, formAction: 'https://shop.test/basket', formMethod: 'post' },
    { ref: 2, tag: 'button', type: 'submit', label: 'Pay now', inForm: true, formAction: 'https://shop.test/basket', formMethod: 'post' },
    { ref: 3, tag: 'input', type: 'text', editable: true, label: 'Name', inForm: true, formAction: 'https://shop.test/checkout', formMethod: 'post' },
    { ref: 4, tag: 'input', type: 'text', editable: true, label: 'Search', inForm: true, formAction: 'https://shop.test/search', formMethod: 'get' }] };
  const wc = { getType: () => 'webview', getURL: () => page.url, getTitle: () => 'Shop', isDestroyed: () => false, isLoading: () => false, on: () => {}, once: () => {}, setWindowOpenHandler: () => {}, invalidate: () => {}, capturePage: async () => null,
    executeJavaScriptInIsolatedWorld: async (_w, [{ code }]) => { if (/__ocRefs \|\| \[\]\)\[/.test(code)) { if (/getBoundingClientRect/.test(code) && !/'nooption'/.test(code)) return { x: 1, y: 1, w: 10, h: 10 }; typed.push(code); return 'ok'; } return page; } };
  browser.init({ privacy, send: () => {}, sensitive: () => '' });
  browser.register('t1', wc); browser.setActive('t1');
  await browser.snapshot('t1');
  let asked = 0; const yes = async () => { asked++; return true; };
  const inPay = await browser.type('t1', 1, 'SAVE10', { submit: true }, yes), toPay = await browser.type('t1', 3, 'Ann', { submit: true }, yes);
  check('Enter in a form whose button pays is refused, nothing typed or asked', !!inPay.refused && asked === 0 && typed.length === 0, JSON.stringify(inPay));
  check('…and in a form that goes to a payment page', !!toPay.refused && typed.length === 0, JSON.stringify(toPay));
  const search = await browser.type('t1', 4, 'lamps', { submit: true }, yes);
  check('a search is still sent after you say yes', !search.refused && asked === 1 && typed.length === 1, JSON.stringify(search));
  check('typing alone in that form is still fine', !(await browser.type('t1', 1, 'SAVE10', {}, yes)).refused);

  // The approved commit, and only that one.
  const dataDir = path.join(base, 'data'), remotes = path.join(base, 'remotes'), seed = path.join(base, 'seed');
  for (const d of [dataDir, path.join(remotes, 'acme'), seed]) fs.mkdirSync(d, { recursive: true });
  git(['init', '-q', '-b', 'main'], seed); fs.writeFileSync(path.join(seed, 'README.md'), 'one\n'); git(['add', '.'], seed); git(['commit', '-q', '-m', 'first'], seed);
  const bare = path.join(remotes, 'acme', 'site.git'); git(['clone', '-q', '--bare', seed, bare]);
  const http = require('node:http');
  const api = http.createServer((q, s) => { s.writeHead(q.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(q.url === '/user' ? { login: 'acme', id: 1, name: 'T' } : q.url.startsWith('/user/repos') ? [{ full_name: 'acme/site', default_branch: 'main', permissions: { push: true } }] : { number: 1, html_url: 'https://github.com/acme/site/pull/1', title: 'x', default_branch: 'main' })); });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  github.init({ dataDir, privacy, encrypt: (s) => 'enc:' + Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString(), onCloned: async () => {} });
  github.setTest({ api: `http://127.0.0.1:${api.address().port}`, git: remotes });
  await github.connect('test_token_123'); await github.repos();
  const clone = await github.clone('acme/site'), w = await github.startWork('acme/site', 'small change');
  fs.writeFileSync(path.join(clone.path, 'README.md'), 'two\n'); await github.commit('acme/site', 'two');
  const approved = git(['rev-parse', 'HEAD'], clone.path);
  await github.pushAndPr('acme/site', { title: 'x' }, async () => { fs.writeFileSync(path.join(clone.path, 'later.txt'), 'not seen'); git(['add', '.'], clone.path); git(['commit', '-q', '-m', 'after the preview'], clone.path); return true; });
  check('a commit made while you read the preview is not pushed with it', git(['rev-parse', w.branch], bare) === approved);
  check('a repository name with .. in it is refused', /owner\/name/.test(await fails(() => github.branches('../acme'))) && /owner\/name/.test(await fails(() => github.branches('acme/..'))));
  api.close();

  // The audit.
  const repo = path.join(base, 'shop'); fs.mkdirSync(path.join(repo, 'packages', 'web'), { recursive: true });
  git(['init', '-q', '-b', 'main'], repo);
  const key = 'sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc9X';
  fs.writeFileSync(path.join(repo, 'a.js'), `eval("pay('${key}')");\n`);
  fs.writeFileSync(path.join(repo, 'packages', 'web', 'b.js'), `const k = '${key.replace('4eC3', '5fD4')}';\n`);
  fs.writeFileSync(path.join(repo, 'müller.js'), `const k = '${key.replace('4eC3', '6gE5')}';\n`);
  git(['add', '.'], repo); git(['commit', '-q', '-m', 'x'], repo);
  audit.init({ dataDir, privacy });
  const report = await audit.auditRepo({ full: 'acme/shop', root: repo });
  const whole = JSON.stringify(report);
  check('a line with a weakness and a key: the report does not hold the key', report.findings.some(f => f.kind === 'code' && f.file === 'a.js') && !whole.includes(key) && !fs.readFileSync(path.join(dataDir, 'audits', 'acme__shop.json'), 'utf8').includes(key));
  check('files under packages/ and names with accents are looked at too', report.findings.some(f => /b\.js$/.test(f.file) && f.kind === 'secret') && report.findings.some(f => f.file === 'müller.js' && f.kind === 'secret'), report.findings.map(f => f.file).join());
  const lost = git(['rev-parse', 'HEAD^{tree}'], repo);
  fs.rmSync(path.join(repo, '.git', 'objects', lost.slice(0, 2), lost.slice(2)), { force: true });
  const broken = await audit.auditRepo({ full: 'acme/shop', root: repo });
  check('a history that cannot be read is a finding, not a clean result', broken.findings.some(f => /history could not be read/.test(f.title)), broken.findings.map(f => f.title).join(' | '));

  // Downloads.
  let crashed = ''; process.on('uncaughtException', (e) => { crashed = e.message; });
  const body = () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < 40; i++) c.enqueue(new Uint8Array(65536)); c.close(); } }));
  await safe.pour(body(), path.join(base, 'ok.bin'));
  check('a download arrives whole', fs.statSync(path.join(base, 'ok.bin')).size === 40 * 65536);
  const reason = await Promise.race([fails(() => safe.pour(body(), path.join(base, 'no-such-folder', 'x.bin'))), new Promise(r => setTimeout(() => r('hangs'), 3000))]);
  await new Promise(r => setTimeout(r, 50));
  check('a download that cannot be saved stops with the reason', /ENOENT/.test(reason) && !crashed, `${reason} ${crashed}`);
  if (fs.existsSync('/dev/full')) check('…also when the disk is full', /ENOSPC/.test(await Promise.race([fails(() => safe.pour(body(), '/dev/full')), new Promise(r => setTimeout(() => r('hangs'), 3000))])) && !crashed, crashed);

  fs.rmSync(base, { recursive: true, force: true });
  console.log(failures ? `${failures} failed` : 'All passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log(`FAIL crashed — ${e.stack}`); process.exit(1); });
