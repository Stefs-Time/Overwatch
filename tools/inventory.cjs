// 5.0 (PLAN-6 phase 0): the function inventory. Reads the code and writes docs/FUNCTIONS.md: every menu page, every
// chat tool, every background job and every group of IPC channels, each with where it lives and which tests name it.
// A row with no test is the first thing its phase fixes. Run with: npm run inventory (add --check to only compare:
// it fails when docs/FUNCTIONS.md is out of date, so the table cannot drift from the code).
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const list = (dir, re) => fs.readdirSync(path.join(root, dir)).filter(f => re.test(f)).map(f => `${dir}/${f}`);

const tests = [...list('tests/engine', /\.cjs$/), ...list('tests/ui', /\.(mjs|js)$/)].map(f => ({ file: f, text: read(f) }));
// The tests whose text names one of the words (a tool name, a page id, a channel).
function covering(words) {
  const hit = tests.filter(t => words.some(w => t.text.includes(w))).map(t => t.file.replace(/^tests\//, ''));
  return hit.length ? (hit.length > 4 ? `${hit.slice(0, 4).join(', ')} +${hit.length - 4}` : hit.join(', ')) : '**none**';
}
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// Menu pages: the list in shell.js.
const pages = [];
for (const m of read('shell.js').matchAll(/^\s*\{ id: '([a-z-]+)', label: '([^']+)'(?:, tab: '([^']+)')?[^\n]*?(?:open|go): \(\) => (\w+)\(|^\s*\{ id: '(home|chat|images)', label: '([^']+)'/gm)) {
  const id = m[1] || m[5], label = m[2] || m[6], tab = m[3] || '', opener = m[4] || '';
  pages.push({ id, name: tab ? `${label} → ${tab}` : label, opener,
    tests: covering([`showPage('${id}')`, `goPage('${id}')`, `page === '${id}'`, `data-page="${id}"`, `data-nav="${id}"`].concat(opener ? [`${opener}(`] : [])) });
}

// Chat tools: every { name, description } the model can be offered.
const tools = [];
for (const f of list('electron', /\.cjs$/)) {
  for (const m of read(f).matchAll(/name: '([a-z_]+)', description: (['"`])((?:\\.|(?!\2).)*)\2/g)) {
    tools.push({ name: m[1], file: f, what: m[3].replace(/\\'/g, "'"), tests: covering([`'${m[1]}'`, `"${m[1]}"`, `\`${m[1]}\``, ` ${m[1]} `, `${m[1]}(`]) });
  }
}
tools.sort((a, b) => a.name.localeCompare(b.name));

// Background jobs: every timer that repeats in the main process.
const jobs = [];
for (const f of list('electron', /\.cjs$/)) {
  // No line numbers: they moved with every edit elsewhere in the file and made the table stale for no reason. A job
  // that only opens a function on this line is described by its first line.
  const lines = read(f).split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!/\bsetInterval\(/.test(line) || /^\s*\/\//.test(line)) return;
    const does = line.replace(/^.*?setInterval\(/, '').replace(/\.unref\?\.\(\);?\s*$/, '');
    jobs.push({ at: f, does: short(cell(/\{\s*$/.test(does) ? `${does} ${lines[i + 1] || ''}` : does), 110) });
  });
}

// IPC channels, grouped by the part before the colon.
const groups = new Map();
for (const f of list('electron', /\.cjs$/)) {
  for (const m of read(f).matchAll(/ipcMain\.handle\('([a-z0-9-]+):([a-z0-9-]+)'/gi)) {
    const g = groups.get(m[1]) || { n: 0, files: new Set() };
    g.n++; g.files.add(f); groups.set(m[1], g);
  }
}
// The name the page uses for each group (ollamaDesktop.<key>.…): the nearest "  key: {" above the channel in preload.
const preloadLines = read('electron/preload.cjs').split(/\r?\n/);
const keyOf = new Map();
let key = '';
for (const line of preloadLines) {
  const top = line.match(/^  (\w+): \{/);
  if (top) key = top[1]; else if (/^  \w+: /.test(line)) key = '';
  for (const m of line.matchAll(/invoke\('([a-z0-9-]+):/gi)) if (key && !keyOf.has(m[1])) keyOf.set(m[1], key);
}
const ipc = [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([name, g]) => {
  const k = keyOf.get(name);
  return { name, n: g.n, files: [...g.files].join(', '), tests: covering([`'${name}:`].concat(k ? [`ollamaDesktop.${k}.`, `desktop.${k}.`] : [])) };
});

const out = [
  '# Functions',
  '',
  'Every menu page, chat tool, background job and IPC group, with where it lives and the tests that name it.',
  '**Written by `npm run inventory`; do not edit by hand.** `npm run check` fails when it is out of date.',
  'A test "names" a function when the function\'s name appears in the test file; **none** means no test mentions it.',
  '',
  `## Menu pages (${pages.length})`,
  '',
  '| Page | Id | Tests |', '|---|---|---|',
  ...pages.map(p => `| ${cell(p.name)} | \`${p.id}\` | ${p.tests} |`),
  '',
  `## Chat tools (${tools.length})`,
  '',
  '| Tool | In | What the model is told | Tests |', '|---|---|---|---|',
  ...tools.map(t => `| \`${t.name}\` | ${t.file.replace('electron/', '')} | ${cell(short(t.what, 90))} | ${t.tests} |`),
  '',
  `## Background jobs (${jobs.length})`,
  '',
  '| Where | What repeats |', '|---|---|',
  ...jobs.map(j => `| ${j.at} | \`${j.does.replace(/`/g, "'")}\` |`),
  '',
  `## IPC groups (${ipc.length} groups, ${ipc.reduce((n, g) => n + g.n, 0)} channels)`,
  '',
  '| Group | Channels | In | Tests |', '|---|---|---|---|',
  ...ipc.map(g => `| \`${g.name}\` | ${g.n} | ${g.files.replace(/electron\//g, '')} | ${g.tests} |`),
  ''
].join('\n');

const target = path.join(root, 'docs', 'FUNCTIONS.md');
if (process.argv.includes('--check')) {
  const have = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : '';
  if (have !== out) { console.error('docs/FUNCTIONS.md is out of date. Run: npm run inventory'); process.exit(1); }
  console.log('docs/FUNCTIONS.md matches the code.');
} else {
  fs.writeFileSync(target, out);
  const bare = (rows) => rows.filter(r => r.tests === '**none**').length;
  console.log(`${pages.length} pages (${bare(pages)} with no test), ${tools.length} tools (${bare(tools)}), ${jobs.length} jobs, ${ipc.length} IPC groups (${bare(ipc)}).`);
}
