// 4.0 (PLAN-4 phase 8): the Code desk's "Work on code": facts about a project for the review and document tasks,
// read with git's read-only commands (status, log, diff) and a quick look at the files. Nothing here writes: changes
// are made in a chat with the folder tools (each one approved), and for a GitHub clone on a work branch (branch rule).
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const git = (dir, args, max = 2 * 1024 * 1024) => new Promise((resolve) => execFile('git', ['-C', dir, '--no-pager', ...args], { windowsHide: true, timeout: 20000, maxBuffer: max }, (e, out) => resolve(e ? null : String(out))));
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'outputs', '.next', 'venv', '.venv', '__pycache__', 'target', 'bin', 'obj']);
const LANG = { js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', jsx: 'JavaScript', py: 'Python', cs: 'C#', java: 'Java', go: 'Go', rs: 'Rust', php: 'PHP', rb: 'Ruby', cpp: 'C++', c: 'C', h: 'C/C++', html: 'HTML', css: 'CSS', sql: 'SQL', ps1: 'PowerShell', sh: 'Shell', kt: 'Kotlin', swift: 'Swift', vue: 'Vue', dart: 'Dart' };

function scan(dir, limit = 20000) {
  const langs = {}; let files = 0;
  const walk = (d, depth) => {
    if (files >= limit || depth > 12) return;
    let entries = []; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.github') continue;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(d, e.name), depth + 1); continue; }
      files++;
      const l = LANG[(e.name.split('.').pop() || '').toLowerCase()]; if (l) langs[l] = (langs[l] || 0) + 1;
    }
  };
  walk(dir, 0);
  return { files, languages: Object.entries(langs).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => ({ name, files: n })) };
}

async function info(dir) {
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('That folder is not there any more.');
  const s = scan(dir);
  const readme = ['README.md', 'readme.md', 'README.txt', 'README'].find(f => fs.existsSync(path.join(dir, f))) || '';
  const changelog = ['CHANGELOG.md', 'changelog.md', 'HISTORY.md'].find(f => fs.existsSync(path.join(dir, f))) || '';
  const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim() || '';
  const status = branch ? (await git(dir, ['status', '--porcelain'])) || '' : '';
  const changed = status.split('\n').filter(Boolean).length;
  const lastTag = branch ? (await git(dir, ['describe', '--tags', '--abbrev=0']))?.trim() || '' : '';
  return { path: dir, ...s, readme, changelog, git: !!branch, branch, changed, lastTag };
}
// Recent commits (since the last tag when there is one), for a changelog.
async function log(dir, { max = 60 } = {}) {
  const tag = (await git(dir, ['describe', '--tags', '--abbrev=0']))?.trim();
  const out = await git(dir, ['log', `--max-count=${max}`, '--date=short', '--pretty=format:%h %ad %s', ...(tag ? [`${tag}..HEAD`] : [])]);
  if (out === null) throw new Error('This folder is not a git repository, so there is no history to read.');
  return { since: tag || '', text: out.trim() };
}
// What changed and is not committed yet (or the last commit when nothing is), for a review.
async function diff(dir, { maxChars = 40000 } = {}) {
  let text = await git(dir, ['diff', 'HEAD', '--stat', '--patch', '--unified=3']);
  if (text === null) throw new Error('This folder is not a git repository. Use Review for bugs instead.');
  let what = 'the changes not committed yet';
  if (!text.trim()) { text = await git(dir, ['show', 'HEAD', '--stat', '--patch', '--unified=3']) || ''; what = 'the last commit'; }
  if (!text.trim()) throw new Error('There are no changes to review.');
  const short = text.length > maxChars;
  return { what, text: short ? text.slice(0, maxChars) + '\n… (the rest of the diff was left out)' : text, short };
}

// The tasks: each becomes a chat message naming the folder (@key) with what to do.
const TASKS = {
  explain: (k) => `@${k} Explain what this project does and how it is organised: the main parts, where things start, and how data flows. Read the files you need; cite file paths.`,
  review: (k) => `@${k} Review this project for bugs: read the main source files and list real problems (wrong logic, unhandled errors, edge cases, security issues), most serious first, each with the file path and line and a suggested fix. Do not change files; only report.`,
  readme: (k, i) => `@${k} ${i.readme ? `Update ${i.readme} so it matches the project as it is now` : 'Write a README.md for this project'}: what it is, how to install and run it, how to configure it, and the main parts. Read the code and config first; never invent commands or settings. Then write the file (I will approve the change).`,
  comments: (k, i, file) => `@${k} Add clear comments to ${file}: a short header saying what the file is for, and comments on the non-obvious parts (why, not what). Do not change any code. Then write the file (I will approve the change).`
};

module.exports = { info, log, diff, scan, TASKS };
