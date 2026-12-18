// The Audit report (3.7) in the real window, against mock Ollama, a stand-in GitHub API and two local bare
// repositories with planted fake secrets and weaknesses (test profile; nothing leaves): auditing all in the background
// from the report page (with the repository picker and the menu badge), the findings across both repositories,
// filters and sorting, marking several at once (kept for the next audit), "only new", fixing the selected ones (one
// repository at a time), and exporting as Markdown and PDF.
// Usage: node tests/ui/report.mjs <devtools port> <scratch folder>
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
const [port = '9335', scratch = '', shots = ''] = process.argv.slice(2);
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
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
const root = path.join(scratch, 'report-ui'); fs.rmSync(root, { recursive: true, force: true });
const remotes = path.join(root, 'remotes'); fs.mkdirSync(path.join(remotes, 'acme'), { recursive: true });
const FAKE_AWS = 'AKIAZ3XQ7K2M9P4L8R6T';
const make = (name, files) => {
  const seed = path.join(root, `seed-${name}`); fs.mkdirSync(seed, { recursive: true });
  git(['init', '-q', '-b', 'main'], seed);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(seed, f)), { recursive: true }); fs.writeFileSync(path.join(seed, f), text); }
  git(['add', '.'], seed); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'first'], seed);
  git(['clone', '-q', '--bare', seed, path.join(remotes, 'acme', `${name}.git`)]);
};
make('shop', { 'src/config.js': `module.exports = { aws: '${FAKE_AWS}' };\n`, 'src/app.js': 'const r = eval(input);\n' });
make('blog', { 'app.py': 'import os\nos.system("rm " + name)\nDEBUG = True\n' });
const api = http.createServer((req, res) => { const out = (c, b) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (req.headers.authorization !== 'Bearer test_token_report') return out(401, { message: 'Bad credentials' });
  if (req.url === '/user') return out(200, { login: 'acme', id: 42 });
  if (req.url.startsWith('/user/repos')) return out(200, ['shop', 'blog'].map(n => ({ full_name: `acme/${n}`, private: n === 'blog', default_branch: 'main', permissions: { push: true } })));
  if (req.url.includes('/rules/branches/')) return out(200, []);
  if (req.url.includes('/protection')) return out(404, { message: 'Branch not protected' });
  return out(404, { message: 'Not Found' }); });
await new Promise(r => api.listen(0, '127.0.0.1', r));
// Start from no audits and no clones (a run before this one may have left some).
await page(async (a, g) => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { github: true, folders: true } }); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: a, git: g }); await ollamaDesktop.github.connect('test_token_report'); for (const r of (await ollamaDesktop.github.status()).repos) await ollamaDesktop.github.forget(r.full); return true; }, `http://127.0.0.1:${api.address().port}`, remotes);
const auditsDir = path.join(info.dataFolder, 'audits'); fs.rmSync(auditsDir, { recursive: true, force: true });

// 1. The report page, empty; Audit all with the picker
await page(() => { showPage('reports'); return true; });
check('the Audit report is a tab of Code; with no audits it offers to audit all', !!(await until(() => $('#reportsPage .desk-tabs [data-desk-tab="reports"]') && /No audits yet/.test($('#reportBody').textContent) && $('#repAuditAll'), 8000)));
await page(() => { $('#repAuditAll').click(); return true; });
const picker = await until(() => !$('#repPicker')?.classList.contains('hidden') && $$('#repPicker [data-rp]').map(c => c.dataset.rp + (c.checked ? '+' : '-')).join(), 8000);
check('a picker lists every repository, all ticked', picker === 'acme/shop+,acme/blog+', picker);
await page(() => { $('#rpGo').click(); return true; });
check('the audits run in the background with a progress bar', !!(await until(() => /Auditing|Audited/.test($('#repJob')?.textContent || ''), 8000)));
check('when done, both repositories are in the report', !!(await until(() => $$('.rep-repos tbody tr').length === 2 && !$('#repJob').classList.contains('running'), 40000)), await page(() => $('#reportBody').textContent.slice(0, 200)));
const counts = await page(() => ({ total: rep.data.total, crit: rep.data.counts.critical, repos: rep.data.repos.map(r => r.full).sort().join() }));
check('findings from both repositories, most severe first', counts.repos === 'acme/blog,acme/shop' && counts.crit >= 1 && (await page(() => $$('.rep-list .finding')[0].classList.contains('sev-critical'))), JSON.stringify(counts));
if (shots) { fs.mkdirSync(shots, { recursive: true }); await page(() => { $$('.rep-list .finding')[0].querySelector('details').open = true; return true; }); await wait(300); const sh = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, 'report.png'), Buffer.from(sh.result.data, 'base64')); }
check('no secret shown in full on the page', !(await page(() => document.body.textContent)).includes(FAKE_AWS));

// 2. Filters and sorting
await page(() => { $('[data-rep-sev="critical"]').checked = true; $('[data-rep-sev="critical"]').dispatchEvent(new Event('change')); return true; });
check('severity filter: only critical', !!(await until(() => $$('.rep-list .finding').length && $$('.rep-list .finding').every(x => x.classList.contains('sev-critical')), 5000)));
await page(() => { $('[data-rep-sev="critical"]').checked = false; $('#repRepo').value = 'acme/blog'; $('#repRepo').dispatchEvent(new Event('change')); return true; });
check('repository filter: only acme/blog', !!(await until(() => $$('.rep-list .finding').length && $$('.rep-list .finding .muted').every(x => /acme\/blog/.test(x.textContent)), 5000)));
await page(() => { $('#repRepo').value = ''; $('#repText').value = 'eval'; $('#repText').dispatchEvent(new Event('input')); return true; });
check('search words', !!(await until(() => $$('.rep-list .finding').length === 1 && /eval/.test($('.rep-list .finding').textContent), 5000)));
await page(() => { $('#repText').value = ''; $('#repSort').value = 'effort'; $('#repSort').dispatchEvent(new Event('change')); return true; });
check('sort by least effort first', await until(() => { const e = $$('.rep-list .finding summary .muted').map(s => s.textContent.match(/effort (\w)/)?.[1]); return e.length && e.indexOf('M') > e.lastIndexOf('S') - 99 && e[0] === 'S'; }, 5000));

// 3. Mark several at once; kept for the next audit
await page(() => { $('#repSort').value = 'severity'; $('#repSort').dispatchEvent(new Event('change')); return true; });
await until(() => $$('.rep-list .finding').length > 2, 5000);
await page(() => { $$('[data-pick]').slice(0, 2).forEach(c => { c.checked = true; c.dispatchEvent(new Event('change')); }); return true; });
check('selecting shows how many and the bulk actions', !!(await until(() => /2 selected/.test($('#repBulk').textContent) && $('#repBulkMark') && $('#repFix'), 3000)));
const marked = await page(() => [...rep.selected]);
await page(() => { const s = $('#repBulkMark'); s.value = 'later'; s.dispatchEvent(new Event('change')); return true; });
check('"Mark as Later" marks both', !!(await until(() => /2 marked: Later/.test($('#toast').textContent), 5000)));
await page(() => { $('#repMark').value = 'later'; $('#repMark').dispatchEvent(new Event('change')); return true; });
check('the "Later" filter shows exactly those two', !!(await until((m) => $$('.rep-list .finding').length === 2 && $$('.rep-list .finding').every(x => m.includes(x.dataset.key)), 5000, marked)));
await page(() => { $('#repMark').value = 'open'; $('#repMark').dispatchEvent(new Event('change')); return true; });

// 4. Fix the selected ones: one repository at a time
await until(() => $$('[data-pick]').length > 2, 5000);
await page(async () => { await renderReport(); return true; });   // let any redraw from the marking finish first
await page(() => { rep.selected = new Set(rep.data.findings.filter(f => f.repo === 'acme/shop').slice(0, 1).concat(rep.data.findings.filter(f => f.repo === 'acme/blog').slice(0, 1)).map(f => `${f.repo}|${f.id}`)); renderRepBulk(); $("#repFix").click(); return true; });
check('findings from two repositories: asks to choose one repository', !!(await until(() => /one repository at a time/.test($('#repBulk').textContent), 3000)));
await page(() => { rep.selected = new Set(rep.data.findings.filter(f => f.repo === 'acme/blog').slice(0, 2).map(f => `${f.repo}|${f.id}`)); renderRepBulk(); $("#repFix").click(); return true; });
check('from one repository: a chat naming it and the findings, on one work branch', !!(await until(() => shell.page === 'chat' && /^@blog(-\d+)? Fix these 2 findings from the security audit of acme\/blog/.test($('#prompt').value) && /Start one work branch/.test($('#prompt').value), 5000)), await page(() => $('#prompt').value.slice(0, 140)));
await page(() => { $('#prompt').value = ''; showPage('reports'); return true; });

// 5. Audit again: "only new", decisions kept, the menu badge while it runs
fs.writeFileSync(path.join(root, 'seed-blog', 'more.py'), 'import pickle\nobj = pickle.loads(data)\n');
git(['add', '.'], path.join(root, 'seed-blog')); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'more'], path.join(root, 'seed-blog'));
git(['push', '-q', path.join(remotes, 'acme', 'blog.git'), 'main'], path.join(root, 'seed-blog'));
await page(async () => { rep.job = await ollamaDesktop.audit.runAll(['acme/blog']); return true; });
const badge = await until(() => document.querySelector('#appNav [data-desk="code"] .nav-badge')?.textContent, 10000);
check('while it runs, Code in the menu shows the progress', /\d\/1/.test(badge || ''), badge);
await until(() => !rep.job?.running, 30000);
await page(async () => { await renderReport(); $('#repNew').checked = true; $('#repNew').dispatchEvent(new Event('change')); return true; });
check('"Only new" shows what the new audit found for the first time (the pickle in more.py)', !!(await until(() => $$('.rep-list .finding').length >= 1 && $$('.rep-list .finding').every(x => /more\.py/.test(x.textContent)), 5000)), await page(() => $$('.rep-list .finding').map(x => x.querySelector('.finding-title').textContent).join(' | ')));
check('decisions made before are kept after the new audit', (await page(async () => (await ollamaDesktop.audit.report({ filter: { mark: 'later' } })).shown)) === 2);
await page(() => { $('#repNew').checked = false; $('#repNew').dispatchEvent(new Event('change')); return true; });

// 6. Export
const md = path.join(root, 'report.md'), pdf = path.join(root, 'report.pdf');
const r1 = await page(async (p) => ollamaDesktop.audit.exportTo('md', { filter: { severity: ['critical', 'high'] } }, p), md);
const text = fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : '';
check('Markdown export: the repositories, then the critical and high findings with why and what to do', r1?.findings >= 2 && /^# Security audit report/.test(text) && /\| acme\/shop \|/.test(text) && /\[CRITICAL\]/.test(text) && !/\[MEDIUM\]|\[LOW\]/.test(text) && /\(severity critical, high\)/.test(text), text.slice(0, 200));
check('…no secret in full in the file', !text.includes(FAKE_AWS) && /AKIA…/.test(text));
const r2 = await page(async (p) => ollamaDesktop.audit.exportTo('pdf', {}, p), pdf);
const head = fs.existsSync(pdf) ? fs.readFileSync(pdf).subarray(0, 5).toString() : '';
check('PDF export: a real PDF of the whole report', r2?.findings >= 4 && head === '%PDF-' && fs.statSync(pdf).size > 5000, `${head} ${fs.existsSync(pdf) ? fs.statSync(pdf).size : 0} bytes`);

// Clean up
await page(async () => { for (const r of (await ollamaDesktop.github.status()).repos) await ollamaDesktop.github.forget(r.full).catch(() => {}); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: '', git: '' }); await ollamaDesktop.actions.allOff(); showPage('home'); return true; });
fs.rmSync(auditsDir, { recursive: true, force: true });
api.close();
try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
setTimeout(() => process.exit(failures ? 1 : 0), 100);
