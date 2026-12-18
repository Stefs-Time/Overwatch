// Code desk (4.0, PLAN-4 phase 8): facts about a project from a temporary git repository made here (files,
// languages, README, branch, changes, last tag), commits since the last tag for a changelog, the diff for a review,
// and the task prompts naming the folder. Read-only git commands only. Usage: node tests/engine/code-desk.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const c = require('../../electron/code-desk.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-code-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...a], { stdio: 'pipe' }).toString();
  fs.mkdirSync(path.join(dir, 'src')); fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'function add(a, b) { return a + b; }\n');
  fs.writeFileSync(path.join(dir, 'src', 'util.py'), 'print(1)\n');
  fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'big.js'), '//');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Test\n');
  g('init', '-q', '-b', 'main'); g('add', '.'); g('commit', '-q', '-m', 'First version'); g('tag', 'v1.0');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'function add(a, b) { return a - b; }\n'); g('commit', '-q', '-am', 'Fix the sum');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'function add(a, b) { return a * b; }\n');
  let i = await c.info(dir);
  check('info: files (node_modules skipped), languages, README, branch, 1 changed, last tag', i.files === 3 && i.languages.map(l => l.name).join() === 'JavaScript,Python' && i.readme === 'README.md' && i.git && i.branch === 'main' && i.changed === 1 && i.lastTag === 'v1.0', JSON.stringify(i));
  const l = await c.log(dir);
  check('changelog: commits since the last tag only', l.since === 'v1.0' && /Fix the sum/.test(l.text) && !/First version/.test(l.text), JSON.stringify(l));
  let d = await c.diff(dir);
  check('review: the changes not committed yet', d.what === 'the changes not committed yet' && /-function add\(a, b\) \{ return a - b; \}/.test(d.text) && /\+function add\(a, b\) \{ return a \* b; \}/.test(d.text));
  g('commit', '-q', '-am', 'Multiply');
  d = await c.diff(dir);
  check('…nothing uncommitted: the last commit instead', d.what === 'the last commit' && /Multiply/.test(d.text));
  check('nothing was changed by reading', g('status', '--porcelain').trim() === '');
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-code-plain-'));
  fs.writeFileSync(path.join(plain, 'a.ts'), 'export {}');
  i = await c.info(plain);
  check('a folder without git: still described, no git', i.files === 1 && !i.git && i.languages[0].name === 'TypeScript');
  let err = ''; try { await c.log(plain); } catch (e) { err = e.message; } check('…and asking for its history says it is not a git repository', /not a git repository/.test(err));
  check('the task prompts name the folder and say that changes are approved', /^@shop Explain/.test(c.TASKS.explain('shop')) && /Do not change files/.test(c.TASKS.review('shop')) && /Update README\.md/.test(c.TASKS.readme('shop', { readme: 'README.md' })) && /I will approve/.test(c.TASKS.comments('shop', {}, 'src/a.js')));
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(plain, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
