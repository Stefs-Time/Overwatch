// Security audits (3.6) in the real window, against mock Ollama, a stand-in GitHub API, a local bare repository with
// planted fake secrets and weaknesses, a stand-in osv.dev and a stand-in site (test profile; nothing leaves): the
// Audit button, the findings (most severe first, secrets redacted), filters, your marks, Audit again keeping them,
// "Ask the assistant to fix it", the dependency switch, the chat tool github_audit, and checking your own site.
// Usage: node tests/ui/audits.mjs <devtools port> <scratch folder>
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
const [port = '9335', scratch = ''] = process.argv.slice(2);
if (!scratch) { console.log('Give a scratch folder'); process.exit(1); }
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
const root = path.join(scratch, 'audits-ui'); fs.rmSync(root, { recursive: true, force: true });
const remotes = path.join(root, 'remotes'); fs.mkdirSync(path.join(remotes, 'acme'), { recursive: true });
const seed = path.join(root, 'seed'); fs.mkdirSync(path.join(seed, 'src'), { recursive: true });
const FAKE_AWS = 'AKIA' + 'Z3XQ7K2M9P4L8R6T', FAKE_STRIPE = 'sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc9X';
git(['init', '-q', '-b', 'main'], seed);
fs.writeFileSync(path.join(seed, 'src', 'pay.js'), `const stripe = require('stripe')('${FAKE_STRIPE}');\n`);
git(['add', '.'], seed); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'key'], seed);
fs.writeFileSync(path.join(seed, 'src', 'pay.js'), "const stripe = require('stripe')(process.env.STRIPE_KEY);\n");
fs.writeFileSync(path.join(seed, 'src', 'config.js'), `module.exports = { aws: '${FAKE_AWS}' };\n`);
fs.writeFileSync(path.join(seed, 'src', 'app.js'), 'const r = eval(input);\nel.innerHTML = `<b>${name}</b>`;\n');
fs.writeFileSync(path.join(seed, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': { version: '4.17.15' } } }));
git(['add', '.'], seed); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'app'], seed);
git(['clone', '-q', '--bare', seed, path.join(remotes, 'acme', 'shop.git')]);
const api = http.createServer((req, res) => { const out = (c, b) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (req.headers.authorization !== 'Bearer test_token_audit') return out(401, { message: 'Bad credentials' });
  if (req.url === '/user') return out(200, { login: 'acme', id: 42 });
  if (req.url.startsWith('/user/repos')) return out(200, [{ full_name: 'acme/shop', private: false, default_branch: 'main', permissions: { push: true }, size: 12, language: 'JavaScript' }]);
  if (req.url.startsWith('/repos/acme/shop/rules/branches/')) return out(200, []);
  if (req.url.startsWith('/repos/acme/shop/branches/main/protection')) return out(404, { message: 'Branch not protected' });
  return out(404, { message: 'Not Found' }); });
await new Promise(r => api.listen(0, '127.0.0.1', r));
const osvSent = [];
const osv = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' });
  if (req.url === '/v1/querybatch') { osvSent.push(JSON.parse(b)); return res.end(JSON.stringify({ results: JSON.parse(b).queries.map(q => q.package.name === 'lodash' ? { vulns: [{ id: 'GHSA-p6mc-m468-83gw' }] } : {}) })); }
  res.end(JSON.stringify({ id: 'GHSA-p6mc-m468-83gw', summary: 'Prototype Pollution in lodash', aliases: ['CVE-2020-8203'], database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'lodash' }, ranges: [{ events: [{ fixed: '4.17.19' }] }] }] })); }); });
await new Promise(r => osv.listen(0, '127.0.0.1', r));
const site = http.createServer((req, res) => { if (req.url === '/.git/HEAD') { res.writeHead(200); return res.end('ref: refs/heads/main\n'); } res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>ok</html>'); });
await new Promise(r => site.listen(0, '127.0.0.1', r));
await page(async (a, g, o) => { window.confirm = () => true; await ollamaDesktop.setShell({ functions: { github: true, folders: true }, toolOffer: 'rank' }); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: a, git: g }); await ollamaDesktop.audit.test({ osv: o }); await ollamaDesktop.github.connect('test_token_audit'); return true; }, `http://127.0.0.1:${api.address().port}`, remotes, `http://127.0.0.1:${osv.address().port}`);

// 1. Audit from the page
await page(() => { showPage('github'); return true; });
check('every repository has an Audit button, and the page explains what an audit does', !!(await until(() => $('#ghRepoList [data-gh="audit"][data-full="acme/shop"]') && /nothing is changed/i.test($('.gh-audits').textContent), 10000)));
const t0 = await page(() => { window.__t0 = Date.now(); $('#ghRepoList [data-gh="audit"]').click(); return window.__t0; });
// The last audit shows until the new one is done: wait for this one.
const panel = await until(() => !auditUi.running.size && auditUi.result && new Date(auditUi.result.at).getTime() >= window.__t0 && $('#auditResult .gh-audit')?.textContent, 40000);
check('Audit clones the repository (read only) and shows the findings', !!panel && /acme\/shop/.test(panel), panel?.slice(0, 160));
// A run before this one may have left decisions (they are kept on purpose): start from none.
await page(async () => { for (const f of auditUi.result.findings.filter(x => x.mark)) await ollamaDesktop.audit.mark('acme/shop', f.id, ''); auditUi.filter = { severity: '', kind: '', mark: 'open' }; await openAudit('acme/shop', false); return true; });
const rows = await page(() => $$('#auditResult .finding').map(li => ({ sev: li.className.match(/sev-(\w+)/)[1], text: li.querySelector('summary').textContent })));
check('the AWS key and the Stripe key in the history are critical; most severe first', rows[0]?.sev === 'critical' && rows.some(r => /AWS access key ID in src\/config\.js/.test(r.text)) && rows.some(r => /Stripe secret key in the history/.test(r.text) && r.sev === 'critical'), rows.map(r => r.sev + ':' + r.text.slice(0, 50)).join(' | '));
check('the page never shows a found secret in full', !(await page(() => document.body.textContent)).includes(FAKE_AWS) && !(await page(() => document.body.textContent)).includes(FAKE_STRIPE));
check('code weaknesses and the unprotected default branch are listed', rows.some(r => /eval\(\)/.test(r.text)) && rows.some(r => /HTML written from data/.test(r.text)) && rows.some(r => /"main" is not protected/.test(r.text)));
// 4.1 beta 5: no switch; the look-up goes to the stand-in osv.dev set above (never the real one from a test).
check('dependencies are looked up straight away (package names only) and the page says so', /packages \(checked\)/.test(panel) && osvSent.length === 1 && !JSON.stringify(osvSent).includes('shop'), panel.match(/\d+ packages[^·]*/)?.[0]);
check('the vulnerable lodash is found, with the version that fixes it', await page(() => $$('#auditResult .finding').some(x => /lodash 4\.17\.15: Prototype Pollution/.test(x.textContent))));
check('the repository row shows the counts per severity', !!(await page(() => $('#ghRepoList .gh-audit-badge .sev-critical')?.textContent)));
// Open a finding: why, what to do (revoke first), and the decision
await page(() => { const li = $$('#auditResult .finding').find(x => /AWS access key/.test(x.textContent)); li.querySelector('details').open = true; return true; });
check('a secret finding says why, and what to do: revoke at AWS first', /Why it matters/.test(await page(() => $$('#auditResult .finding').find(x => /AWS access key/.test(x.textContent)).textContent)) && /1\. Revoke or rotate it at AWS first/.test(await page(() => $$('#auditResult .finding').find(x => /AWS access key/.test(x.textContent)).textContent)));
await page(() => { const s = $$('#auditResult .finding').find(x => /AWS access key/.test(x.textContent)).querySelector('[data-mark]'); s.value = 'fix-now'; s.dispatchEvent(new Event('change')); return true; });
check('a finding is marked "Fix now"', !!(await until(() => $$('#auditResult .finding').some(x => /AWS access key/.test(x.textContent) && /Fix now/.test(x.querySelector('summary').textContent)), 5000)));
await page(() => { const s = $$('#auditResult .finding').find(x => /HTML written from data/.test(x.textContent)).querySelector('[data-mark]'); s.value = 'accepted'; s.dispatchEvent(new Event('change')); return true; });
check('an accepted risk leaves the "still open" list', !!(await until(() => !$$('#auditResult .finding').some(x => /HTML written from data/.test(x.textContent)), 5000)));
await page(() => { $('#afSev').value = 'critical'; $('#afSev').dispatchEvent(new Event('change')); return true; });
check('filtering by severity shows only those', !!(await until(() => $$('#auditResult .finding').length && $$('#auditResult .finding').every(x => x.classList.contains('sev-critical')), 5000)));
await page(() => { $('#afSev').value = ''; $('#afSev').dispatchEvent(new Event('change')); return true; });

// 2. Audit again keeps the decisions
await page(() => { $('#auditAgain').click(); return true; });
check('Audit again looks the dependencies up again and still lists lodash', !!(await until(() => !auditUi.running.size && $$('#auditResult .finding').some(x => /lodash 4\.17\.15: Prototype Pollution/.test(x.textContent)), 30000)) && osvSent.length === 2);
check('Audit again keeps your decision on the AWS key', await page(() => $$('#auditResult .finding').some(x => /AWS access key/.test(x.textContent) && /Fix now/.test(x.querySelector('summary').textContent))));
// Ask the assistant to fix it
await page(() => { const li = $$('#auditResult .finding').find(x => /eval\(\)/.test(x.textContent)); li.querySelector('details').open = true; li.querySelector('[data-fix]').click(); return true; });
check('"Ask the assistant to fix it" opens a chat naming the repository and the finding, with the branch rule', !!(await until(() => shell.page === 'chat' && /^@shop(-\d+)? Fix this finding from the security audit of acme\/shop/.test($('#prompt').value) && /Start a work branch/.test($('#prompt').value), 5000)), await page(() => $('#prompt').value.slice(0, 120)));
await page(() => { $('#prompt').value = ''; return true; });

// 3. In a chat: github_audit
await mock('/mock/script', { replies: [toolCall('github_audit', { repo: 'acme/shop' }), { content: 'Done.' }] });
await page(() => { newChat(); selectModel('auto'); sendMessage('Do a security audit of my shop repo'); return true; });
await until(() => state.busy, 5000); await until(() => !state.busy, 60000); await wait(400);
const req = await last();
const toolOut = (req.messages || []).filter(m => m.role === 'tool').pop()?.content || '';
check('"security audit of my shop repo" offers github_audit first', ((req.tools || [])[0]?.function.name || '').startsWith('github_'));
check('the model gets the findings with severity, why and fix, secrets redacted', /"counts":\{"critical":\d/.test(toolOut) && /AKIA…/.test(toolOut) && !toolOut.includes(FAKE_AWS) && /revoking leaked keys comes before any code change/.test(toolOut), toolOut.slice(0, 160));
check('the findings show as a table in the chat', !!(await until(() => /Security audit · acme\/shop/.test($$('.message.assistant').at(-1)?.textContent || ''), 5000)));

// 4. Your own site
await page(async () => { showPage('github', { open: false }); await renderGithub(); return true; });   // wait for the page to be drawn
await page((u) => { $('.gh-site').open = true; $('#siteUrl').value = u; $('#siteCheck').click(); return true; }, `http://127.0.0.1:${site.address().port}/`);
check('a site is not checked until you tick "This site is mine"', !!(await until(() => /never checked/.test($('#toast').textContent), 3000)) && !(await page(() => $('#siteResult').textContent)));
await page(() => { $('#siteMine').checked = true; $('#siteCheck').click(); return true; });
check('ticked: the exposed .git folder is critical, and plain http is reported', !!(await until(() => /The \.git folder can be downloaded/.test($('#siteResult').textContent) && /plain http/.test($('#siteResult').textContent), 10000)));

// Clean up
await page(async () => { await ollamaDesktop.github.forget('acme/shop').catch(() => {}); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: '', git: '' }); await ollamaDesktop.audit.test({ osv: '' }); showPage('home'); return true; });
for (const s of [api, osv, site]) s.close();
try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
setTimeout(() => process.exit(failures ? 1 : 0), 100);
