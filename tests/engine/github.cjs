// GitHub (3.5) engine, against a stand-in GitHub API and local bare repositories (nothing reaches github.com):
// tokens (classic refused, fine-grained only), connecting, listing, cloning (the token never in .git/config), the
// branch rule (no change on the branch being read or the default branch; work branches named ollama-chat/…; a taken
// name gets a number), committing, the push preview, a declined push (nothing leaves), an approved push (only the
// work branch, the default branch untouched), the pull request, and removing a clone.
// Run: node tests/engine/github.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const github = require('../../electron/github.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 240) : ''}`); if (!ok) failures++; };
const throws = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) || e.message : true; } };
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-github-testdata-'));
  const dataDir = path.join(base, 'data'); fs.mkdirSync(dataDir);
  const remotes = path.join(base, 'remotes'); fs.mkdirSync(path.join(remotes, 'acme'), { recursive: true });
  // A bare repository acme/site.git with main and one commit.
  const seed = path.join(base, 'seed'); fs.mkdirSync(seed);
  git(['init', '-b', 'main'], seed);
  fs.writeFileSync(path.join(seed, 'README.md'), '# Site\n\nWelcom to the site.\n');
  git(['add', '.'], seed); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'first'], seed);
  const bare = path.join(remotes, 'acme', 'site.git');
  git(['clone', '--bare', seed, bare]);
  const mainSha = git(['rev-parse', 'main'], bare);

  // A stand-in API.
  const pulls = [];
  let prForbidden = false;
  const api = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      const send = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
      if (req.headers.authorization !== 'Bearer test_token_123') return send(401, { message: 'Bad credentials' });
      if (req.url === '/user') return send(200, { login: 'acme', id: 42, name: 'Jordan' }, { 'github-authentication-token-expiration': '2027-02-20 10:00:00 +0200' });
      if (req.url.startsWith('/user/repos')) return send(200, [{ full_name: 'acme/site', private: true, default_branch: 'main', description: 'The website', pushed_at: '2026-11-20T10:00:00Z', permissions: { push: true } }]);
      if (req.url.startsWith('/repos/acme/site/branches')) return send(200, [{ name: 'main', protected: true }]);
      if (req.url === '/repos/acme/site/pulls' && req.method === 'POST' && prForbidden) return send(403, { message: 'Resource not accessible by personal access token' });
      if (req.url === '/repos/acme/site/pulls' && req.method === 'POST') { const body = JSON.parse(b); pulls.push(body); return send(201, { number: 7, html_url: 'https://github.com/acme/site/pull/7', title: body.title }); }
      return send(404, { message: 'Not Found' });
    });
  });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  const privacy = { log: [], check: async (u, p) => { privacy.log.push(`${p} ${u}`); return { allowed: true }; }, record: (r) => privacy.log.push(`record ${r.reason}`) };
  const cloned = [];
  github.init({ dataDir, privacy, encrypt: (s) => 'enc:' + Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString(), onCloned: async (full, dir) => cloned.push([full, dir]), onForget: async () => {} });
  github.setTest({ api: `http://127.0.0.1:${api.address().port}`, git: remotes });

  // Tokens
  check('a classic token (ghp_) is refused, saying why', await throws(() => github.connect('ghp_' + 'a'.repeat(36)), /classic token, which opens every repository/) === true);
  check('something that is not a GitHub token is refused', await throws(() => github.connect('hello'), /fine-grained GitHub token/) === true);
  check('a fine-grained token is recognised by its form', github.tokenKind('github_pat_' + 'A1'.repeat(20)) === 'fine-grained' && github.tokenKind('gho_abc') === 'other');
  check('a token GitHub does not accept is refused', await throws(() => github.connect('test_token_wrong'), /did not accept the token/) === true);
  let s = await github.connect('test_token_123');
  check('connects, naming the account and when the token expires', s.connected && s.login === 'acme' && /2027-02-20/.test(s.expires));
  const saved = fs.readFileSync(path.join(dataDir, 'github.json'), 'utf8');
  check('the token is stored encrypted, not as typed', !saved.includes('test_token_123') && /"tokenEnc": "enc:/.test(saved));

  // Reading
  const repos = await github.repos();
  check('lists the repositories the token can see', repos.length === 1 && repos[0].full === 'acme/site' && repos[0].defaultBranch === 'main' && repos[0].private && !repos[0].cloned);
  const c = await github.clone('acme/site');
  check('cloning puts the repository in the data folder, reading the default branch', fs.existsSync(path.join(c.path, 'README.md')) && c.readBranch === 'main' && c.path.startsWith(path.join(dataDir, 'repos')));
  check('…and hands the clone over to become a folder', cloned.length === 1 && cloned[0][1] === c.path);
  const config = fs.readFileSync(path.join(c.path, '.git', 'config'), 'utf8');
  check('the token is not in the clone\'s git settings (no header, no token, no credentials in the address)', !/test_token|extraheader|AUTHORIZATION|x-access-token/i.test(config), config.match(/url = .*/)?.[0]);
  check('a bad repository name is refused', await throws(() => github.clone('../../etc'), /owner\/name/) === true);

  // The branch rule
  check('a change on the branch being read is refused, pointing to github_start_work', await throws(() => github.assertWorkFolder(path.join(c.path, 'README.md')), /branch being read.*github_start_work/) === true);
  check('a folder that is not a clone is not affected', (await github.assertWorkFolder(base)) === null);
  const w = await github.startWork('acme/site', 'Fix typo in README!');
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  check('start work: a new branch ollama-chat/<task>-<date> from the branch being read', w.branch === `ollama-chat/fix-typo-in-readme-${day}` && w.base === 'main' && git(['rev-parse', '--abbrev-ref', 'HEAD'], c.path) === w.branch);
  check('now a change in the clone is allowed', (await github.assertWorkFolder(path.join(c.path, 'README.md')))?.branch === w.branch);
  for (const b of ['main', 'feature/x', 'ollama-chat/not-ours']) check(`"${b}" is never a branch to change`, await throws(async () => github.assertSafeBranch(github.status().repos[0], b)) === true);
  check('nothing to commit is said plainly', await throws(() => github.commit('acme/site', 'x'), /Nothing to commit/) === true);
  fs.writeFileSync(path.join(c.path, 'README.md'), '# Site\n\nWelcome to the site.\n');
  check('starting other work with uncommitted changes is refused', await throws(() => github.startWork('acme/site', 'other'), /not committed/) === true);
  const cm = await github.commit('acme/site', 'Fix typo in README');
  const author = git(['log', '-1', '--format=%an <%ae>'], c.path);
  check('commit: on the work branch, as the connected account (no-reply address)', cm.branch === w.branch && author === 'Jordan <42+acme@users.noreply.github.com>', author);
  let st = await github.workStatus('acme/site');
  check('status: on the work branch, nothing uncommitted, one commit not pushed', st.onWorkBranch && st.changed.length === 0 && st.commitsAhead === 1);
  const pv = await github.pushPreview('acme/site');
  check('the push preview has the commit, the files and the diff', pv.commits.length === 1 && /README\.md/.test(pv.stat) && /-Welcom to the site\./.test(pv.diff) && /\+Welcome to the site\./.test(pv.diff));
  // Declined: nothing leaves
  let asked = null;
  let r = await github.pushAndPr('acme/site', { title: 'Fix a typo' }, async (p, title) => { asked = { p, title }; return false; });
  check('declined: nothing is pushed and no pull request is opened', r.declined && !git(['branch', '--list', w.branch], bare) && pulls.length === 0);
  check('…the approval was asked with the branch, the commits and the title', asked && asked.p.branch === w.branch && asked.title === 'Fix a typo');
  // Approved
  r = await github.pushAndPr('acme/site', { title: 'Fix a typo', body: 'One word.' }, async () => true);
  check('approved: only the work branch reaches GitHub', git(['branch', '--list', w.branch], bare).includes(w.branch) && git(['rev-parse', 'main'], bare) === mainSha);
  check('…the default branch is untouched', git(['rev-parse', 'main'], bare) === mainSha);
  check('…and a pull request is opened from the work branch into the branch it came from, marked as made here', pulls.length === 1 && pulls[0].head === w.branch && pulls[0].base === 'main' && /never merges/.test(pulls[0].body) && r.pr?.number === 7);
  check('the work branch remembers its pull request', github.status().repos[0].work[0].pr?.url === 'https://github.com/acme/site/pull/7');
  // Seen with a real token: the push is accepted, the pull request refused (Pull requests read-only). Then fixed.
  const w3 = await github.startWork('acme/site', 'second change');
  fs.appendFileSync(path.join(c.path, 'README.md'), 'More.\n');
  await github.commit('acme/site', 'Second change');
  prForbidden = true;
  const half = await throws(() => github.pushAndPr('acme/site', { title: 'Second' }, async () => true), /is on GitHub, but GitHub refused to open the pull request: the token lacks Pull requests/);
  check('push accepted, pull request refused: it says the branch is on GitHub and which permission is missing', half === true && git(['branch', '--list', w3.branch], bare).includes(w3.branch), half);
  st = await github.workStatus('acme/site');
  check('…and the branch counts as pushed, with no pull request yet', st.pushed && !st.pr);
  prForbidden = false;
  r = await github.pushAndPr('acme/site', { title: 'Second' }, async () => true);
  check('once allowed, the pull request opens for the branch already pushed', r.pr?.number === 7 && pulls.at(-1).head === w3.branch);
  await github.backToRead('acme/site');
  // Someone switches the clone to main by hand and commits: the app refuses to commit or push there.
  git(['switch', 'main'], c.path);
  fs.writeFileSync(path.join(c.path, 'NEW.md'), 'x');
  check('on main (switched by hand): commit refused', await throws(() => github.commit('acme/site', 'sneaky'), /starts with ollama-chat\//) === true);
  check('…and push refused', await throws(() => github.pushAndPr('acme/site', { title: 'x' }, async () => true), /starts with ollama-chat\//) === true);
  check('…and starting new work while main has changes is refused (they are not the app\'s)', await throws(() => github.startWork('acme/site', 'more'), /not made by the app/) === true);
  fs.rmSync(path.join(c.path, 'NEW.md'));
  // A branch name already taken (on GitHub) gets a number.
  git(['push', 'origin', `${w.branch}:refs/heads/ollama-chat/fix-typo-in-readme-${day}-x`], c.path);
  const w2 = await github.startWork('acme/site', 'Fix typo in README');
  check('a name already taken gets a number', w2.branch === `ollama-chat/fix-typo-in-readme-${day}-2`, w2.branch);
  check('the module has no merge, delete-branch or force code', !/--force|-f\b.*push|\/merges|\/merge\b|git_refs.*DELETE|branch', '-D|branch', '--delete|push', '--delete|method: 'DELETE'/.test(fs.readFileSync(require.resolve('../../electron/github.cjs'), 'utf8').replace(/\/\/.*$/gm, '')));
  // 3.7: an audit first brings the clone up to date (the branch being read only, and only without local changes).
  git(['switch', 'main'], c.path);
  const other = path.join(base, 'other'); git(['clone', '-q', bare, other]);
  fs.writeFileSync(path.join(other, 'NEWS.md'), 'news'); git(['add', '.'], other); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'news'], other); git(['push', '-q', 'origin', 'main'], other);
  const up = await github.update('acme/site');
  check('update: fetches and moves the branch being read forward', up.updated && fs.existsSync(path.join(c.path, 'NEWS.md')));
  fs.writeFileSync(path.join(c.path, 'local.txt'), 'mine');
  fs.writeFileSync(path.join(other, 'MORE.md'), 'more'); git(['add', '.'], other); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'more'], other); git(['push', '-q', 'origin', 'main'], other);
  const up2 = await github.update('acme/site');
  check('…but never over local changes (it only fetches)', !up2.updated && !fs.existsSync(path.join(c.path, 'MORE.md')) && fs.existsSync(path.join(c.path, 'local.txt')));
  fs.rmSync(path.join(c.path, 'local.txt'));
  // Removing the clone
  await github.backToRead('acme/site');
  s = await github.forget('acme/site');
  check('removing the clone deletes it from this computer, not from GitHub', !fs.existsSync(c.path) && !s.repos.length && fs.existsSync(bare));
  await github.disconnect();
  check('disconnect removes the token', !github.status().connected && !fs.readFileSync(path.join(dataDir, 'github.json'), 'utf8').includes('enc:'));

  api.close();
  try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed —', e.stack); process.exit(1); });
