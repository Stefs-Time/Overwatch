// Security audits (3.6) on a test repository with planted fake secrets and weaknesses (nothing real): secrets in the
// files and only in the history, placeholders ignored, evidence redacted, code weaknesses by language, comments and
// tests ranked down, hygiene (a committed .env, .gitignore, branch protection), dependencies against a stand-in
// osv.dev (only names and versions sent; off unless asked), your marks kept across audits, and the own-site check
// against a local stand-in site. Run: node tests/engine/audit.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const audit = require('../../electron/audit.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 260) : ''}`); if (!ok) failures++; };
const throws = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) || e.message : true; } };
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const commit = (cwd, msg) => { git(['add', '-A'], cwd); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg], cwd); };

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-audit-testdata-'));
  const dataDir = path.join(base, 'data'); fs.mkdirSync(dataDir);
  const repo = path.join(base, 'shop'); fs.mkdirSync(path.join(repo, 'src'), { recursive: true }); fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  git(['init', '-q', '-b', 'main'], repo);
  // Fake secrets, made up for this test.
  const FAKE_AWS = 'AKIA' + 'Z3XQ7K2M9P4L8R6T', FAKE_GH = 'ghp_' + 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z5A', FAKE_STRIPE = 'sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc9X';
  fs.writeFileSync(path.join(repo, 'src', 'pay.js'), "// a comment: eval(this) is fine here\nconst stripe = require('stripe')(process.env.STRIPE_KEY);\n");
  commit(repo, 'first');
  fs.writeFileSync(path.join(repo, 'src', 'pay.js'), `const stripe = require('stripe')('${FAKE_STRIPE}');\n`);
  commit(repo, 'oops, key in code');
  fs.writeFileSync(path.join(repo, 'src', 'pay.js'), "const stripe = require('stripe')(process.env.STRIPE_KEY);\n");
  commit(repo, 'remove key');
  fs.writeFileSync(path.join(repo, 'src', 'config.js'), [
    `const aws = { accessKeyId: '${FAKE_AWS}' };`,
    `const gh = "${FAKE_GH}";`,
    "const exampleKey = 'AKIAIOSFODNN7EXAMPLE';",
    'const api_key = "your_api_key_here";',
    'const password = process.env.DB_PASSWORD;',
    'const authToken = "q8Zr2Lx9Vt7Kp3Wm5Nb1Hy6Jd4Fs0Qa";',
    'const db = "postgres://admin:S3cretPass@db.example.org:5432/shop";',
    'module.exports = { aws, gh };'
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'src', 'app.js'), [
    'const { exec } = require("child_process");',
    'function run(dir) { exec(`ls ${dir}`); }',
    'function find(id) { return db.query("SELECT * FROM users WHERE id = " + id); }',
    'el.innerHTML = `<b>${name}</b>`;',
    'const agent = new https.Agent({ rejectUnauthorized: false });',
    'const result = eval(userInput);',
    'const token = Math.random().toString(36); // token'
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'src', 'tasks.py'), 'import subprocess, pickle\nsubprocess.run(cmd, shell=True)\nobj = pickle.loads(data)\nDEBUG = True\n');
  fs.writeFileSync(path.join(repo, 'src', 'Store.cs'), 'var f = new BinaryFormatter();\n');
  fs.writeFileSync(path.join(repo, 'tests', 'app.test.js'), 'eval("1+1");\n');
  fs.writeFileSync(path.join(repo, '.env'), 'DB_PASSWORD=hunter-two-real-one\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({ name: 'shop', lockfileVersion: 3, packages: { '': { name: 'shop' }, 'node_modules/lodash': { version: '4.17.15' }, 'node_modules/left-pad': { version: '1.3.0', dev: true } } }));
  fs.writeFileSync(path.join(repo, 'untracked-secret.txt'), `key=${FAKE_AWS}`);   // not in the repository: not reported
  git(['add', 'src', 'tests', '.env', '.gitignore', 'package-lock.json'], repo); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'app'], repo);

  const privacy = { log: [], check: async (u, p) => { privacy.log.push(`${p} ${u}`); return { allowed: true }; }, record: (r) => privacy.log.push(`record ${r.purpose}: ${r.reason}`) };
  audit.init({ dataDir, privacy });

  let r = await audit.auditRepo({ full: 'acme/shop', root: repo, isPublic: true, defaultBranch: 'main', protection: { state: 'none' } });
  const F = r.findings;
  const has = (pred) => F.find(pred);
  // Secrets
  const aws = has(f => f.rule === 'aws-access-key' && f.file === 'src/config.js');
  check('an AWS key in the files is critical, with the file and line', aws && aws.severity === 'critical' && aws.line === 1);
  check('…shown only by its start and end', aws && aws.evidence.startsWith('AKIA…') && !aws.evidence.includes(FAKE_AWS) && !JSON.stringify(F).includes(FAKE_AWS) && !JSON.stringify(F).includes(FAKE_GH) && !JSON.stringify(F).includes(FAKE_STRIPE), aws?.evidence);
  check('…with a clean-up plan: revoke at AWS first, then remove on a branch, then the history decision', aws && /^1\. Revoke or rotate it at AWS first/.test(aws.fix) && /2\. Remove it from src\/config\.js on a branch/.test(aws.fix) && /3\. Decide about the history/.test(aws.fix) && /never rewrites history/.test(aws.fix));
  check('a GitHub token is found', !!has(f => f.rule === 'github-token'));
  check('a database address with a password is found', !!has(f => f.rule === 'connection-string'));
  check('a random-looking token written in the code is found (line 6)', !!has(f => ['password-assignment', 'high-entropy'].includes(f.rule) && f.file === 'src/config.js' && f.line === 6));
  check('…the randomness check on its own catches a random value under a secret-sounding name', audit.secretHits('const sessionKeyMaterial = "Zq81Lm2Xr7Tv4Pk9Wn3Bc6Yd";').some(h => h.rule.id === 'high-entropy') && !audit.secretHits('const sessionKeyMaterial = "hello world this is text";').length);
  check('placeholders and environment variables are not reported (EXAMPLE key, your_api_key_here, process.env)', !F.some(f => f.kind === 'secret' && /EXAMPLE|your_api|process\.env/.test(JSON.stringify(f))) && F.filter(f => f.kind === 'secret' && f.file === 'src/config.js').length === 4, F.filter(f => f.kind === 'secret').map(f => f.rule + '@' + f.file + ':' + f.line).join(', '));
  const stripe = has(f => f.rule === 'stripe-key');
  check('a Stripe key removed later is still found, in the history, with its commit', stripe && /in the history/.test(stripe.title) && /^[0-9a-f]{10}$/.test(stripe.commit) && /It is no longer in the current files/.test(stripe.fix));
  check('a file that is not in the repository is not reported', !F.some(f => /untracked/.test(f.file)));
  check('a committed .env file is critical in a public repository', !!has(f => f.kind === 'repo' && f.file === '.env' && f.severity === 'critical'));
  // Code
  for (const [rule, file] of [['exec-concat', 'src/app.js'], ['sql-concat', 'src/app.js'], ['inner-html', 'src/app.js'], ['tls-off', 'src/app.js'], ['eval', 'src/app.js'], ['insecure-random', 'src/app.js'], ['py-shell', 'src/tasks.py'], ['py-pickle', 'src/tasks.py'], ['debug-on', 'src/tasks.py'], ['cs-binaryformatter', 'src/Store.cs']]) check(`code: ${rule} in ${file}`, !!has(f => f.rule === rule && f.file === file), F.filter(f => f.kind === 'code').map(f => f.rule + '@' + f.file).join(', '));
  check('a commented-out eval is not reported', !has(f => f.rule === 'eval' && f.file === 'src/pay.js'));
  check('the same weakness in a test file is ranked low', has(f => f.rule === 'eval' && f.file === 'tests/app.test.js')?.severity === 'low');
  check('each code finding says why and how to fix', F.filter(f => f.kind === 'code').every(f => f.why && f.fix && ['S', 'M', 'L'].includes(f.effort)));
  // Hygiene
  check('.gitignore without .env is reported', !!has(f => f.title === '.gitignore does not exclude .env files'));
  check('an unprotected default branch is reported (medium)', has(f => /"main" is not protected/.test(f.title))?.severity === 'medium');
  // Dependencies: off unless switched on
  check('dependencies are not looked up unless switched on (nothing sent)', r.dependencies === 'not checked (switched off)' && r.packages === 2 && !privacy.log.some(l => /osv/.test(l)));
  check('findings are sorted most severe first', F.every((f, i) => i === 0 || ['critical', 'high', 'medium', 'low'].indexOf(F[i - 1].severity) <= ['critical', 'high', 'medium', 'low'].indexOf(f.severity)));
  check('counts per severity', r.counts.critical >= 4 && r.counts.high >= 5 && r.files >= 8 && r.commits === 4, JSON.stringify(r.counts));

  // Dependencies with a stand-in osv.dev
  const sent = [];
  const osv = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/v1/querybatch') { const q = JSON.parse(b); sent.push(q); return res.end(JSON.stringify({ results: q.queries.map(x => x.package.name === 'lodash' ? { vulns: [{ id: 'GHSA-p6mc-m468-83gw' }] } : x.package.name === 'left-pad' ? { vulns: [{ id: 'GHSA-test-dev-0001' }] } : {}) })); }
    if (req.url.startsWith('/v1/vulns/GHSA-p6mc')) return res.end(JSON.stringify({ id: 'GHSA-p6mc-m468-83gw', summary: 'Prototype Pollution in lodash', aliases: ['CVE-2020-8203'], database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }] }));
    if (req.url.startsWith('/v1/vulns/GHSA-test')) return res.end(JSON.stringify({ id: 'GHSA-test-dev-0001', summary: 'Dev-only issue', database_specific: { severity: 'HIGH' }, affected: [] }));
    res.end('{}');
  }); });
  await new Promise(rr => osv.listen(0, '127.0.0.1', rr));
  audit.setTest({ osv: `http://127.0.0.1:${osv.address().port}` });
  // Your marks are kept for the next audit.
  const awsId = aws.id;
  await audit.mark('acme/shop', awsId, 'fix-now');
  check('a finding can be marked (fix now, later, accepted risk, not a problem)', (await audit.load('acme/shop')).findings.find(f => f.id === awsId).mark === 'fix-now');
  check('an unknown mark is refused', await throws(() => audit.mark('acme/shop', awsId, 'ignore-forever')) === true);
  fs.appendFileSync(path.join(repo, 'src', 'tasks.py'), 'yaml.load(text)\n'); commit(repo, 'more');
  r = await audit.auditRepo({ full: 'acme/shop', root: repo, isPublic: true, defaultBranch: 'main', checkDependencies: true, protection: { state: 'unknown', why: 'The token may not read the settings.' } });
  const lodash = r.findings.find(f => f.kind === 'dependency' && /lodash 4\.17\.15/.test(f.title));
  check('a known-vulnerable package is found, with the advisory, the CVE and the version that fixes it', lodash && lodash.severity === 'high' && /CVE-2020-8203/.test(lodash.evidence) && /Update lodash to 4\.17\.19 or later/.test(lodash.fix) && /osv\.dev\/vulnerability\/GHSA-p6mc/.test(lodash.url));
  check('a package used only while developing is ranked lower', r.findings.find(f => /left-pad/.test(f.title))?.severity === 'medium');
  check('only package names, versions and ecosystems are sent (no code, no file or repository names)', sent.length === 1 && sent[0].queries.every(q => Object.keys(q).sort().join() === 'package,version' && Object.keys(q.package).sort().join() === 'ecosystem,name') && !JSON.stringify(sent).includes('shop'), JSON.stringify(sent[0]).slice(0, 200));
  check('the lookup goes through Privacy Guard and is logged', privacy.log.some(l => l.startsWith('osv http://127.0.0.1')) && privacy.log.some(l => /record osv: Checked 2 package names and versions/.test(l)));
  check('your mark is kept in the next audit', r.findings.find(f => f.id === awsId)?.mark === 'fix-now');
  check('the next audit says what is new (the yaml.load, the dependencies)', r.newSince >= 3 && r.fixedSince >= 1, `new ${r.newSince}, gone ${r.fixedSince}`);
  check('branch protection that cannot be checked is said plainly (low)', r.findings.some(f => /Could not check whether "main" is protected/.test(f.title) && f.severity === 'low'));
  check('the list of audits shows the repository and its counts', (await audit.list()).some(a => a.full === 'acme/shop' && a.counts.critical >= 4));
  check('a repository that is not cloned is refused', await throws(() => audit.auditRepo({ full: 'x/y', root: path.join(base, 'nope') }), /not cloned/) === true);

  // 3.7: the report across repositories
  const repo2 = path.join(base, 'blog'); fs.mkdirSync(repo2);
  git(['init', '-q', '-b', 'main'], repo2);
  fs.writeFileSync(path.join(repo2, 'app.py'), 'import os\nos.system("rm " + name)\n');
  commit(repo2, 'blog');
  await audit.auditRepo({ full: 'acme/blog', root: repo2, isPublic: false, defaultBranch: 'main', protection: { state: 'protected' } });
  const rp = await audit.report();
  check('the report brings every repository\'s last audit together', rp.repos.length === 2 && rp.findings.some(f => f.repo === 'acme/blog') && rp.findings.some(f => f.repo === 'acme/shop') && rp.counts.critical >= 4);
  check('…marked "new" what the last audit found for the first time (yaml.load, the packages)', rp.findings.some(f => f.repo === 'acme/shop' && f.isNew && /Unsafe deserialisation/.test(f.title)) && !rp.findings.some(f => f.repo === 'acme/blog' && f.isNew));
  const F2 = audit.filterFindings;
  check('filter by severity (several), repository and kind', F2(rp.findings, { severity: ['critical', 'high'] }).every(f => ['critical', 'high'].includes(f.severity)) && F2(rp.findings, { repo: 'acme/blog' }).every(f => f.repo === 'acme/blog') && F2(rp.findings, { kind: 'secret' }).every(f => f.kind === 'secret'));
  check('filter by decision: still open hides accepted risks; a decision on its own', F2(rp.findings, { mark: 'fix-now' }).length === 1 && F2(rp.findings, { mark: 'open' }).length === rp.findings.length);
  check('only new, and words', F2(rp.findings, { onlyNew: true }).every(f => f.isNew) && F2(rp.findings, { text: 'app.py' }).length >= 1 && F2(rp.findings, { text: 'app.py' }).every(f => f.repo === 'acme/blog'));
  const byEffort = F2(rp.findings, {}, 'effort');
  check('sort by effort: least effort first', byEffort.findIndex(f => f.effort === 'M') > byEffort.findIndex(f => f.effort === 'S'));
  const md = audit.markdown(rp, F2(rp.findings, { severity: ['critical'] }), 'severity critical');
  check('Markdown export: a table of repositories, then every finding with where, why and what to do', /^# Security audit report/.test(md) && /\| acme\/shop \|/.test(md) && /### 1\. \[CRITICAL\]/.test(md) && /\*\*Why it matters:\*\*/.test(md) && /1\. Revoke or rotate it at/.test(md) && /\(severity critical\)/.test(md));
  check('…secrets only by their start and end there too', !md.includes(FAKE_AWS) && !md.includes(FAKE_GH) && !md.includes(FAKE_STRIPE) && /AKIA…/.test(md));
  check('…your decisions are in it', /your decision:\*\* Fix now/.test(md));

  // Your own site (a local stand-in)
  const site = http.createServer((req, res) => {
    if (req.url === '/.git/HEAD') { res.writeHead(200); return res.end('ref: refs/heads/main\n'); }
    if (req.url === '/.env') { res.writeHead(200); return res.end('DB_PASSWORD=x\nAPI_KEY=y\n'); }
    res.writeHead(200, { 'Content-Type': 'text/html', Server: 'Apache/2.4.41 (Ubuntu)' }); res.end('<html>hi</html>');
  });
  await new Promise(rr => site.listen(0, '127.0.0.1', rr));
  const url = `http://127.0.0.1:${site.address().port}/`;
  check('a site is not checked unless you confirm it is yours', await throws(() => audit.checkSite(url, { owned: false }), /only when you confirm it is yours/) === true);
  const s = await audit.checkSite(url, { owned: true });
  const t = s.findings.map(f => f.title).join(' | ');
  check('an exposed .git folder and .env file are critical', /The \.git folder can be downloaded/.test(t) && /The \.env file can be downloaded/.test(t) && s.counts.critical === 2, t);
  check('plain http, missing security headers and a version banner are reported', /served over plain http/.test(t) && /No Content-Security-Policy/.test(t) && /nosniff/.test(t) && /framed/.test(t) && /Apache\/2\.4\.41/.test(t), t);
  check('the check goes through Privacy Guard and is logged', privacy.log.some(l => l.startsWith('web http://127.0.0.1')) && privacy.log.some(l => /Your own site, checked at your request/.test(l)));

  for (const x of [osv, site]) x.close();
  try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed —', e.stack); process.exit(1); });
