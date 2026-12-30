// GitHub (3.5): your repositories, cloned on request, worked on by the assistant, and every change offered back to you
// as a pull request. The branch rule is built in and has no switch:
//   - every change goes on a new branch named ollama-chat/<task>-<date>, made from the branch being read;
//   - never on the branch being read, never on the default branch;
//   - never a force-push, a merge, or a deleted branch (this module has no code that could do them);
//   - every push and every pull request asks you first, showing the diff.
// Reading is safe by default: listing, cloning and reading need no approval.
// The token: a fine-grained personal access token only (classic tokens open every repository and are refused). It is
// encrypted with Windows (safeStorage), never shown to a model, never written to a git config or a command line: git
// gets it through environment variables for the one command that needs it. Privacy Guard allows only github.com and
// api.github.com for this function.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const { execFile } = require('node:child_process');

const API = 'https://api.github.com';
const WEB = 'https://github.com';
const BRANCH_PREFIX = 'ollama-chat/';
let deps = {};
let file = '';
let state = { tokenEnc: '', login: '', userId: 0, name: '', expires: '', connectedAt: '', repos: {} };
let apiBase = API, gitBase = WEB, testing = false;

function init(options) {
  deps = options;
  file = path.join(options.dataDir, 'github.json');
  state = { ...state, ...safe.readJson(file, {}) };
  testing = /testdata/i.test(options.dataDir);
}
// Test profiles only: a stand-in API, and local bare repositories instead of github.com.
function setTest({ api, git } = {}) {
  if (!testing) throw new Error('Only on test profiles.');
  if (api !== undefined) apiBase = api || API;
  if (git !== undefined) gitBase = git || WEB;
  return status();
}
async function save() { safe.writeJson(file, state, 2); }
const reposDir = () => path.join(deps.dataDir, 'repos');
const token = () => { if (!state.tokenEnc) throw new Error('GitHub is not connected. Connect it on the GitHub page with a fine-grained token.'); return deps.decrypt(state.tokenEnc); };

// ---------- the token ----------
function tokenKind(t) {
  if (/^github_pat_[A-Za-z0-9_]{20,}$/.test(t)) return 'fine-grained';
  if (/^ghp_/.test(t)) return 'classic';
  if (/^gh[ousr]_/.test(t)) return 'other';
  return testing && /^test_[\w-]{4,}$/.test(t) ? 'fine-grained' : 'unknown';
}
async function connect(input) {
  const t = String(input || '').trim();
  const kind = tokenKind(t);
  if (kind === 'classic') throw new Error('That is a classic token, which opens every repository you have. Make a fine-grained token instead, limited to the repositories you choose (the GitHub page says how).');
  if (kind !== 'fine-grained') throw new Error('That does not look like a fine-grained GitHub token (they start with github_pat_).');
  const r = await call('/user', { token: t });
  state.tokenEnc = deps.encrypt(t);
  state.login = r.body.login; state.userId = r.body.id; state.name = r.body.name || '';
  state.expires = r.headers.get('github-authentication-token-expiration') || '';
  state.connectedAt = new Date().toISOString();
  await save();
  deps.privacy.record({ purpose: 'github', destination: 'api.github.com', allowed: true, reason: `Connected as ${state.login} (fine-grained token, stored encrypted)` });
  return status();
}
async function disconnect() {
  state.tokenEnc = ''; state.login = ''; state.userId = 0; state.name = ''; state.expires = '';
  await save();
  return status();
}
function status() {
  return { connected: !!state.tokenEnc, login: state.login, name: state.name, expires: state.expires, connectedAt: state.connectedAt, test: apiBase !== API,
    repos: Object.entries(state.repos).map(([full, r]) => ({ full, path: r.path, defaultBranch: r.defaultBranch, readBranch: r.readBranch, work: r.work || [] })) };
}

// ---------- the API ----------
async function call(route, { method = 'GET', body, token: t } = {}) {
  await deps.privacy.check(apiBase, 'github');
  const r = await fetch(apiBase + route, { method, headers: { Authorization: `Bearer ${t || token()}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Overwatch', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  let data = null; try { data = await r.json(); } catch {}
  if (!r.ok) {
    const msg = data?.message || `HTTP ${r.status}`;
    if (r.status === 401) throw new Error('GitHub did not accept the token (it may have expired or been revoked). Connect again with a new fine-grained token.');
    if (r.status === 403 || r.status === 404) throw Object.assign(new Error(`GitHub says: ${msg}. The token may not include this repository, or lacks the permission (Contents and Pull requests: read and write).`), { status: r.status, data });
    throw Object.assign(new Error(`GitHub says: ${msg}`), { status: r.status, data });
  }
  return { body: data, headers: r.headers };
}
async function repos() {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const r = await call(`/user/repos?per_page=100&page=${page}&sort=updated`);
    out.push(...(r.body || []));
    if (!r.body || r.body.length < 100) break;
  }
  // The latest status of each repository, for the page and for audits across all of them (3.7–3.8).
  return out.map(x => ({ full: x.full_name, private: !!x.private, defaultBranch: x.default_branch, description: x.description || '', updated: x.pushed_at || x.updated_at, canPush: !!x.permissions?.push, cloned: !!state.repos[x.full_name] && fs.existsSync(state.repos[x.full_name].path),
    sizeKB: Number(x.size) || 0, empty: Number(x.size) === 0, language: x.language || '', archived: !!x.archived, fork: !!x.fork, openIssues: Number(x.open_issues_count) || 0, owner: x.owner?.login || x.full_name.split('/')[0] }));
}
const checkFull = (full) => { if (!/^[\w.-]+\/[\w.-]+$/.test(String(full || '')) || /(^|\/)\.{1,2}(\/|$)/.test(String(full))) throw new Error('Name the repository as owner/name.'); return String(full); };
async function branches(full) {
  const r = await call(`/repos/${checkFull(full)}/branches?per_page=100`);
  return (r.body || []).map(b => ({ name: b.name, protected: !!b.protected }));
}
async function repoInfo(full) { return (await call(`/repos/${checkFull(full)}`)).body; }
// 3.6 (audits): is the default branch protected? Branch rules (rulesets) are readable with Metadata; the classic
// protection setting needs Administration: read. { state: 'protected' | 'none' | 'unknown', why }.
async function protection(full, branch) {
  try {
    const rules = (await call(`/repos/${checkFull(full)}/rules/branches/${encodeURIComponent(branch)}`)).body || [];
    if (rules.some(r => ['pull_request', 'non_fast_forward', 'deletion', 'update'].includes(r.type))) return { state: 'protected', why: 'A branch rule protects it.' };
  } catch {}
  try { await call(`/repos/${checkFull(full)}/branches/${encodeURIComponent(branch)}/protection`); return { state: 'protected', why: 'Branch protection is on.' }; }
  catch (e) {
    if (e.status === 404 && /not protected/i.test(e.data?.message || '')) return { state: 'none', why: 'No branch rule or protection.' };
    return { state: 'unknown', why: 'The token may not read the repository\'s administration settings, so branch protection could not be checked (only branch rules could).' };
  }
}

// ---------- git ----------
// The token reaches git through environment variables for one command (an Authorization header for github.com only);
// it is never part of a URL, an argument or .git/config.
function git(args, { cwd, auth = false, timeout = 300000 } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  if (auth) {
    const header = 'AUTHORIZATION: basic ' + Buffer.from(`x-access-token:${token()}`).toString('base64');
    Object.assign(env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `http.${gitBase}/.extraheader`, GIT_CONFIG_VALUE_0: header, GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '' });
  }
  return new Promise((resolve, reject) => execFile('git', args, { cwd, env, windowsHide: true, timeout, maxBuffer: 20 * 1024 * 1024 }, (e, stdout, stderr) => {
    if (e) { const text = String(stderr || e.message).replace(/AUTHORIZATION: basic \S+/gi, '[hidden]').trim(); reject(new Error(text.split('\n').slice(-3).join(' ') || 'git failed')); }
    else resolve(String(stdout));
  }));
}
async function gitAvailable() { try { return (await git(['--version'])).trim(); } catch { return ''; } }
// github.com goes through Privacy Guard; test repositories are local folders.
const checkGit = () => gitBase === WEB ? deps.privacy.check(WEB, 'github') : Promise.resolve();
const remoteUrl = (full) => gitBase === WEB ? `${WEB}/${full}.git` : `${gitBase.replace(/\/$/, '')}/${full}.git`;
function repoState(full) { const r = state.repos[checkFull(full)]; if (!r || !fs.existsSync(r.path)) throw new Error(`${full} is not cloned yet. Clone it first (github_clone, or Clone on the GitHub page).`); return r; }

async function clone(full) {
  checkFull(full);
  if (!(await gitAvailable())) throw new Error('Git is not installed on this computer. Install Git for Windows (git-scm.com), then try again.');
  const info = gitBase === WEB ? await repoInfo(full) : { default_branch: (await branchesLocalDefault(full)) };
  const target = path.join(reposDir(), ...full.split('/'));
  if (state.repos[full] && fs.existsSync(path.join(target, '.git'))) {
    await checkGit();
    await git(['fetch', '--prune', 'origin'], { cwd: target, auth: true });
  } else {
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await checkGit();
    await git(['clone', '--origin', 'origin', remoteUrl(full), target], { auth: true });
  }
  const readBranch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: target })).trim();
  state.repos[full] = { ...(state.repos[full] || { work: [] }), path: target, defaultBranch: info.default_branch || readBranch, readBranch: state.repos[full]?.readBranch || readBranch, cloned: new Date().toISOString() };
  await save();
  await deps.onCloned?.(full, target);
  deps.privacy.record({ purpose: 'github', destination: `${full}`, allowed: true, reason: 'Cloned (read only; no approval needed)' });
  return { full, path: target, defaultBranch: state.repos[full].defaultBranch, readBranch: state.repos[full].readBranch };
}
// 3.7: bring a clone up to date before an audit: fetch, then move the branch being read forward if it is checked out
// and has no changes (never anything else: work branches and local changes are left as they are).
async function update(full) {
  const r = repoState(full);
  await checkGit();
  await git(['fetch', '--prune', 'origin'], { cwd: r.path, auth: true });
  const branch = await currentBranch(r.path);
  const clean = !(await git(['status', '--porcelain'], { cwd: r.path })).trim();
  if (branch === r.readBranch && clean) await git(['merge', '--ff-only', `origin/${r.readBranch}`], { cwd: r.path }).catch(() => {});
  return { full, branch, updated: branch === r.readBranch && clean };
}
// Tests (local bare repositories): the default branch is what the bare repository's HEAD names.
async function branchesLocalDefault(full) { try { return (await git(['--git-dir', path.join(gitBase, `${full}.git`), 'symbolic-ref', '--short', 'HEAD'])).trim(); } catch { return 'main'; } }

const slug = (s) => String(s || 'change').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'change';
const today = () => new Date().toLocaleDateString('sv').replace(/-/g, '');   // 5.0: your own day, not London's
async function currentBranch(cwd) { return (await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd })).trim(); }
// The rule, checked before anything changes, commits or pushes.
function assertSafeBranch(r, branch) {
  if (!branch.startsWith(BRANCH_PREFIX)) throw new Error(`Changes go on a branch that starts with ${BRANCH_PREFIX}; "${branch}" is not one. Start the work first (github_start_work).`);
  if (branch === r.defaultBranch || branch === r.readBranch) throw new Error(`"${branch}" is the branch being read or the default branch; changes never go there.`);
  if (!(r.work || []).some(w => w.branch === branch)) throw new Error(`"${branch}" was not started by this app; changes go only on work branches it started.`);
}
// For the file tools: a change inside a cloned repository is allowed only on a work branch.
async function assertWorkFolder(folderPath) {
  const found = Object.entries(state.repos).find(([, r]) => { const rel = path.relative(r.path, folderPath); return !rel.startsWith('..') && !path.isAbsolute(rel); });
  if (!found) return null;
  const [full, r] = found;
  const branch = await currentBranch(r.path);
  try { assertSafeBranch(r, branch); }
  catch { throw new Error(`${full} is on "${branch}", the branch being read. Changes go on a new branch: call github_start_work with the repository and a short task name first.`); }
  return { full, branch };
}
async function startWork(full, task) {
  const r = repoState(full);
  const dirty = (await git(['status', '--porcelain'], { cwd: r.path })).trim();
  const now = await currentBranch(r.path);
  if (dirty && !now.startsWith(BRANCH_PREFIX)) throw new Error(`${full} has changes on "${now}" that are not on a work branch. They were not made by the app; leave them to the user.`);
  if (dirty) throw new Error(`The work branch "${now}" has changes that are not committed yet. Commit them (github_commit) before starting other work.`);
  await checkGit();
  await git(['fetch', 'origin'], { cwd: r.path, auth: true });
  const remote = new Set((await git(['branch', '-r', '--format=%(refname:short)'], { cwd: r.path })).split('\n').map(s => s.trim().replace(/^origin\//, '')).filter(Boolean));
  const local = new Set((await git(['branch', '--format=%(refname:short)'], { cwd: r.path })).split('\n').map(s => s.trim()).filter(Boolean));
  let name = `${BRANCH_PREFIX}${slug(task)}-${today()}`, n = 2;
  while (remote.has(name) || local.has(name)) name = `${BRANCH_PREFIX}${slug(task)}-${today()}-${n++}`;
  const base = r.readBranch;
  await git(['switch', '--create', name, '--no-track', `origin/${base}`], { cwd: r.path });
  r.work = [...(r.work || []), { branch: name, task: String(task || '').slice(0, 120), base, created: new Date().toISOString(), pr: null }];
  await save();
  return { full, branch: name, base, path: r.path };
}
// Back to the branch being read (the work branch stays, with its commits).
async function backToRead(full) {
  const r = repoState(full);
  if ((await git(['status', '--porcelain'], { cwd: r.path })).trim()) throw new Error('There are changes that are not committed. Commit them first.');
  await git(['switch', r.readBranch], { cwd: r.path });
  return { full, branch: r.readBranch };
}
async function workStatus(full) {
  const r = repoState(full);
  const branch = await currentBranch(r.path);
  const changed = (await git(['status', '--porcelain'], { cwd: r.path })).split('\n').filter(Boolean).map(l => ({ state: l.slice(0, 2).trim(), file: l.slice(3) }));
  const work = (r.work || []).find(w => w.branch === branch);
  let ahead = 0;
  if (work) { try { ahead = Number((await git(['rev-list', '--count', `origin/${work.base}..HEAD`], { cwd: r.path })).trim()) || 0; } catch {} }
  // On GitHub already? (git keeps a copy of a pushed branch as origin/<branch>.)
  let pushed = false;
  if (work) { try { await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { cwd: r.path }); pushed = true; } catch {} }
  return { full, branch, onWorkBranch: !!work, base: work?.base || '', readBranch: r.readBranch, defaultBranch: r.defaultBranch, changed, commitsAhead: ahead, pushed, pr: work?.pr || null };
}
async function commit(full, message) {
  const r = repoState(full);
  const branch = await currentBranch(r.path);
  assertSafeBranch(r, branch);
  const msg = String(message || '').trim().slice(0, 2000);
  if (!msg) throw new Error('Write a commit message.');
  if (!(await git(['status', '--porcelain'], { cwd: r.path })).trim()) throw new Error('Nothing to commit: no file has changed.');
  await git(['add', '--all'], { cwd: r.path });
  const email = state.userId ? `${state.userId}+${state.login}@users.noreply.github.com` : 'ollama-chat@users.noreply.github.com';
  await git(['-c', `user.name=${state.name || state.login || 'Overwatch'}`, '-c', `user.email=${email}`, 'commit', '--no-verify', '-m', msg, '-m', 'Made with Overwatch (local assistant).'], { cwd: r.path });
  const sha = (await git(['rev-parse', '--short', 'HEAD'], { cwd: r.path })).trim();
  return { full, branch, sha };
}
// What a push would send: the commits and the diff against the base, for the approval.
async function pushPreview(full) {
  const r = repoState(full);
  const branch = await currentBranch(r.path);
  assertSafeBranch(r, branch);
  const work = r.work.find(w => w.branch === branch);
  if ((await git(['status', '--porcelain'], { cwd: r.path })).trim()) throw new Error('Some changes are not committed yet. Commit them first (github_commit).');
  // 5.0: one commit for the whole preview; exactly that one is pushed, also when something is committed while you read.
  const head = (await git(['rev-parse', 'HEAD'], { cwd: r.path })).trim();
  const range = `origin/${work.base}..${head}`;
  const commits = (await git(['log', '--format=%h %s', range], { cwd: r.path })).trim().split('\n').filter(Boolean);
  if (!commits.length) throw new Error('There is nothing to push: the work branch has no commits yet.');
  const stat = (await git(['diff', '--stat', `origin/${work.base}...${head}`], { cwd: r.path })).trim();
  const diff = await git(['diff', `origin/${work.base}...${head}`], { cwd: r.path });
  // Already on GitHub as it is here? Then only the pull request is left to open.
  let alreadyPushed = false;
  try { alreadyPushed = (await git(['rev-parse', `refs/remotes/origin/${branch}`], { cwd: r.path })).trim() === head; } catch {}
  return { full, branch, head, base: work.base, defaultBranch: r.defaultBranch, commits, stat, diff, work, alreadyPushed };
}
// Push the work branch (never forced) and open a pull request into the branch it came from. approve(preview) must
// return true: the caller shows the user the diff and waits for "Allow once".
async function pushAndPr(full, { title, body = '' } = {}, approve) {
  const p = await pushPreview(full);
  const r = state.repos[full];
  const prTitle = String(title || p.work.task || p.commits[0].slice(8)).trim().slice(0, 200);
  if (typeof approve !== 'function' || !(await approve(p, prTitle))) return { declined: true, branch: p.branch };
  assertSafeBranch(r, p.branch);   // checked again right before it goes out
  await checkGit();
  // Plain push of one named branch to the same name. No --force, no other refs, no deletes.
  try { await git(['push', '--porcelain', 'origin', `${p.head}:refs/heads/${p.branch}`], { cwd: r.path, auth: true }); }
  catch (e) {
    // Seen with a real token that could read but not write: say what to change, not git's words.
    if (/denied|403|not permitted|write access/i.test(e.message)) throw new Error(`GitHub refused the push: the token may read ${full} but not write to it. On github.com, edit the token and set Repository permissions → Contents to "Read and write" (and Pull requests to "Read and write"). Nothing was pushed; the work stays on ${p.branch} here.`);
    throw e;
  }
  let pr = null;
  // The branch is on GitHub now, whatever happens to the pull request.
  p.work.pushed = new Date().toISOString();
  await save();
  if (gitBase === WEB || apiBase !== API) try {
    const owner = full.split('/')[0];
    try {
      pr = (await call(`/repos/${full}/pulls`, { method: 'POST', body: { title: prTitle, head: p.branch, base: p.base, body: `${String(body || '').slice(0, 20000)}\n\n---\nMade with Overwatch on branch \`${p.branch}\`. Review it before merging; the app never merges.`, draft: false } })).body;
    } catch (e) {
      if (e.status !== 422) throw e;
      pr = ((await call(`/repos/${full}/pulls?head=${encodeURIComponent(`${owner}:${p.branch}`)}&state=open`)).body || [])[0] || null;
      if (!pr) throw e;
    }
  } catch (e) {
    // Seen with a real token: the push worked, the pull request was refused (Pull requests still read-only).
    deps.privacy.record({ purpose: 'github', destination: `${full} ${p.branch}`, allowed: true, reason: `Pushed ${p.commits.length} commit(s) after your approval; the pull request was refused: ${e.message}`.slice(0, 300) });
    if (e.status === 403) throw new Error(`The branch ${p.branch} is on GitHub, but GitHub refused to open the pull request: the token lacks Pull requests "Read and write". Edit the token on github.com, then press "Open the pull request…" on the GitHub page.`);
    throw new Error(`The branch ${p.branch} is on GitHub, but the pull request could not be opened: ${e.message}`);
  }
  p.work.pr = pr ? { number: pr.number, url: pr.html_url, title: pr.title } : null;
  await save();
  deps.privacy.record({ purpose: 'github', destination: `${full} ${p.branch}`, allowed: true, reason: `Pushed ${p.commits.length} commit(s) after your approval${pr ? `; pull request #${pr.number}` : ''}` });
  return { full, branch: p.branch, base: p.base, commits: p.commits.length, pr: p.work.pr };
}
async function forget(full) {
  const r = state.repos[checkFull(full)];
  if (!r) return status();
  await deps.onForget?.(full, r.path);
  await fsp.rm(r.path, { recursive: true, force: true, maxRetries: 3 });
  delete state.repos[full];
  await save();
  return status();
}

module.exports = { update, protection, init, setTest, connect, disconnect, status, repos, branches, clone, startWork, backToRead, workStatus, commit, pushPreview, pushAndPr, assertWorkFolder, assertSafeBranch, forget, tokenKind, gitAvailable, BRANCH_PREFIX };
