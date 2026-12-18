// GitHub (3.5) in the real window, against mock Ollama, a stand-in GitHub API and local bare repositories (test
// profile only; nothing reaches github.com): connecting (a classic token refused), the repository list, cloning
// (it becomes the folder @site), the assistant starting work on a branch, committing, pushing switched off, then on:
// the approval shows the commits and the diff, approved it pushes only the work branch and opens a pull request;
// the branch rule refusing an edit on the branch being read and a forced git push by command; the page showing the
// work branch and its pull request.
// Usage: node tests/ui/github.mjs <devtools port> <scratch folder>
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
const send = async (text, replies) => { await mock('/mock/script', { replies }); await page((t) => { sendMessage(t); }, text); await until(() => state.busy, 5000); };
const settle = async () => { await until(() => !state.busy, 30000); await wait(400); };
const toolResult = async () => ((await last()).messages || []).filter(m => m.role === 'tool').pop()?.content || '';
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });

// A local "GitHub": a bare repository and a stand-in API.
const root = path.join(scratch, 'github-ui'); fs.rmSync(root, { recursive: true, force: true });
const remotes = path.join(root, 'remotes'); fs.mkdirSync(path.join(remotes, 'acme'), { recursive: true });
const seed = path.join(root, 'seed'); fs.mkdirSync(seed);
git(['init', '-b', 'main'], seed); fs.writeFileSync(path.join(seed, 'README.md'), '# Site\n\nWelcom to the site.\n'); git(['add', '.'], seed); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'first'], seed);
const bare = path.join(remotes, 'acme', 'site.git'); git(['clone', '--bare', seed, bare]);
const mainSha = git(['rev-parse', 'main'], bare);
const pulls = [];
const api = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
  const out = (code, body, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== 'Bearer test_token_ui') return out(401, { message: 'Bad credentials' });
  if (req.url === '/user') return out(200, { login: 'acme', id: 42, name: 'Jordan' }, { 'github-authentication-token-expiration': '2027-02-20 10:00:00 +0200' });
  if (req.url.startsWith('/user/repos')) return out(200, [{ full_name: 'acme/site', private: true, default_branch: 'main', description: 'The website', pushed_at: '2026-11-20T10:00:00Z', permissions: { push: true } }]);
  if (req.url === '/repos/acme/site/pulls' && req.method === 'POST') { const body = JSON.parse(b); pulls.push(body); return out(201, { number: 7, html_url: 'https://github.com/acme/site/pull/7', title: body.title }); }
  return out(404, { message: 'Not Found' });
}); });
await new Promise(r => api.listen(0, '127.0.0.1', r));
await page(async (a, g) => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { github: true, folders: true }, toolOffer: 'rank' }); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: a, git: g }); return true; }, `http://127.0.0.1:${api.address().port}`, remotes);

// 1. Connect
await page(() => { showPage('github'); return true; });
const card = await until(() => $('#githubBody .gh-connect')?.textContent, 8000);
check('not connected: the page explains the fine-grained token and its permissions', /fine-grained/.test(card || '') && /Contents Read and write/.test(card || '') && /Pull requests Read and write/.test(card || '') && /Only select repositories/.test(card || ''));
check('…and the branch rule is shown before anything is connected', /Never a force-push, a merge, or a deleted branch/.test(await page(() => $('#githubBody .gh-rule').textContent)));
await page(() => { $('#ghToken').value = 'ghp_' + 'a'.repeat(36); $('#ghConnect').click(); return true; });
check('a classic token is refused with the reason', !!(await until(() => /classic token, which opens every repository/.test($('#toast').textContent), 5000)));
await page(() => { $('#ghToken').value = 'test_token_ui'; $('#ghConnect').click(); return true; });
check('a fine-grained token connects: the account and expiry show', !!(await until(() => /Connected as acme/.test($('#githubBody').textContent) && /2027-02-20/.test($('#githubBody').textContent), 8000)));
check('the repository list shows acme/site, private, with Clone', !!(await until(() => /acme\/site/.test($('#ghRepoList').textContent) && /private/.test($('#ghRepoList').textContent) && $('#ghRepoList [data-gh="clone"]'), 8000)));

// 2. Clone
await page(() => { $('#ghRepoList [data-gh="clone"]').click(); return true; });
check('Clone: the repository is cloned and named @site for chats', !!(await until(() => /@site/.test($('#ghRepoList').textContent) && /reading main/.test($('#ghRepoList').textContent), 20000)), await page(() => $('#ghRepoList').textContent));
const clonePath = await page(async () => (await ollamaDesktop.github.status()).repos[0]?.path);
check('…in the app\'s data folder, and listed on the Folders page (read and change, branch rule applies)', !!clonePath && /repos[\\/]acme[\\/]site$/.test(clonePath) && (await page(async (p) => (await ollamaDesktop.folders.list()).some(f => f.path === p && f.access === 'change' && f.key === 'site'), clonePath)));

// 3. The assistant works on it
await page(() => { showPage('chat'); newChat(); selectModel('auto'); return true; });
await send('Fix the typo in the README of @site', [toolCall('github_start_work', { repo: 'acme/site', task: 'Fix README typo' }), { content: '' }]); await settle();
check('when the model says nothing after its tools, the answer says what was done (the new branch)', /What was done:[\s\S]*github_start_work: On the new branch ollama-chat\/fix-readme-typo/.test(await page(() => $$('.message.assistant').at(-1)?.textContent || '')), await page(() => $$('.message.assistant').at(-1)?.textContent.slice(0, 200)));
let tr = await toolResult();
const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
check('github_start_work makes ollama-chat/fix-readme-typo-<date> from main', tr.includes(`ollama-chat/fix-readme-typo-${day}`) && tr.includes('from main'), tr);
check('…the request offered the GitHub tools first, with the branch rule told', ((await last()).tools || [])[0]?.function.name.startsWith('github_') && ((await last()).messages || []).some(m => m.role === 'system' && /The branch rule, always/.test(m.content)));
fs.writeFileSync(path.join(clonePath, 'README.md'), '# Site\n\nWelcome to the site.\n');   // the typo fix, by hand
// 3.5.1: the edit tool can add at the end, and asks in the app (seen with a real model, which tried to "replace" a newline).
await send('Add a line at the end of the README in @site', [toolCall('edit_file', { path: '@site/README.md', at: 'end', new_text: 'Made with care.' }), { content: 'Added.' }]);
const editAsk = await until(() => !$('#screenActionModal').classList.contains('hidden') && ({ title: $('#screenActionTitle').textContent, preview: $('#screenActionPreview').textContent }), 10000);
check('an edit asks in the app (not a Windows dialog), showing what is added at the end', editAsk && /^Edit @site\/README\.md$/.test(editAsk.title) && /Added at the end of the file:\s*Made with care\./.test(editAsk.preview), JSON.stringify(editAsk));
await page(() => { $('#approveScreenAction').click(); return true; }); await settle();
check('approved: the line is added at the end, on the work branch', fs.readFileSync(path.join(clonePath, 'README.md'), 'utf8').endsWith('Welcome to the site.\nMade with care.\n'), JSON.stringify(fs.readFileSync(path.join(clonePath, 'README.md'), 'utf8')));
await send('Commit it', [toolCall('github_commit', { repo: 'acme/site', message: 'Fix typo in README' }), { content: 'Committed.' }]); await settle();
check('github_commit commits on the work branch, locally', /Committed [0-9a-f]+ on ollama-chat\//.test(await toolResult()), await toolResult());
await send('Push it and open a pull request', [toolCall('github_push_pr', { repo: 'acme/site', title: 'Fix a typo in the README', body: 'One word.' }), { content: 'Pushing is off.' }]); await settle();
check('with pushing switched off: nothing is pushed, and the model is told how to switch it on', /Pushing is switched off/.test(await toolResult()) && !git(['branch', '--list', 'ollama-chat/*'], bare));
// Switched on: the approval shows the commits and the diff.
await page(async () => { await ollamaDesktop.actions.set({ githubPush: true }); return true; });
await send('Push it and open a pull request', [toolCall('github_push_pr', { repo: 'acme/site', title: 'Fix a typo in the README', body: 'One word.' }), { content: 'Opened the pull request.' }]);
const approval = await until(() => !$('#screenActionModal').classList.contains('hidden') && ({ title: $('#screenActionTitle').textContent, detail: $('#screenActionDetail').textContent, preview: $('#screenActionPreview').textContent }), 15000);
check('the approval names the branch, the repository and that nothing is merged or forced', approval && /Push ollama-chat\/fix-readme-typo/.test(approval.title) && /Nothing is merged; main is not touched; nothing is forced/.test(approval.detail), JSON.stringify(approval).slice(0, 220));
check('…and shows the commit and the whole diff', approval && /Fix typo in README/.test(approval.preview) && /-Welcom to the site\./.test(approval.preview) && /\+Welcome to the site\./.test(approval.preview));
await page(() => { $('#approveScreenAction').click(); return true; }); await settle();
check('approved: only the work branch is on GitHub; main is untouched', git(['branch', '--list', 'ollama-chat/*'], bare).includes(`ollama-chat/fix-readme-typo-${day}`) && git(['rev-parse', 'main'], bare) === mainSha);
check('…a pull request is opened into main, and its link shows in the chat', pulls.length === 1 && pulls[0].base === 'main' && !!(await until(() => /github\.com\/acme\/site\/pull\/7/.test($$('.message.assistant').at(-1)?.textContent || ''), 5000)));

// 4. The branch rule against the assistant
await send('Show the git log for @site', [toolCall('run_command', { command: 'git push --force origin main' }), { content: 'Refused.' }]); await settle();
check('a forced git push by command is refused by the app (no dialog)', /Refused by the app: in a GitHub repository/.test(await toolResult()), await toolResult());
await page(async () => { await ollamaDesktop.github.backToRead('acme/site'); return true; });
await send('Change the title in @site', [toolCall('edit_file', { path: '@site/README.md', old_text: '# Site', new_text: '# My site' }), { content: 'Refused.' }]); await settle();
check('an edit on the branch being read is refused before any dialog, pointing to github_start_work', /branch being read.*github_start_work/.test(await toolResult()), await toolResult());
check('…the file is unchanged', fs.readFileSync(path.join(clonePath, 'README.md'), 'utf8').startsWith('# Site'));

// 5. The page shows the work branch and its pull request
await page(() => { showPage('github'); return true; });
check('the GitHub page lists the work branch with a link to its pull request', !!(await until(() => /ollama-chat\/fix-readme-typo/.test($('#ghRepoList').textContent) && $('#ghRepoList a[href="https://github.com/acme/site/pull/7"]'), 10000)));

// Clean up
await page(async () => { await ollamaDesktop.github.forget('acme/site'); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: '', git: '' }); await ollamaDesktop.actions.allOff(); showPage('home'); return true; });
check('clean-up: clone removed, folder off the list, disconnected', !fs.existsSync(clonePath) && !(await page(async () => (await ollamaDesktop.folders.list()).some(f => f.key === 'site'))));
api.close();
try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
setTimeout(() => process.exit(failures ? 1 : 0), 100);
