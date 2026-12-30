// Every interface test must refuse to run against someone's own profile: many of them remove mail accounts, tasks,
// folders, chats or everything remembered before they start. This reads each suite in tests/ui and checks that the
// profile check is there and comes before the first change. Run with: node tests/engine/ui-guards.cjs
const fs = require('node:fs');
const path = require('node:path');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failed++; };

const dir = path.join(__dirname, '..', 'ui');
const helpers = ['cdp.mjs', 'shot.mjs'];   // run what the caller gives them; they change nothing by themselves
const guard = /testdata[^\n]*(WRONG PROFILE|Not a test profile)/;
const changes = /\.(remove\w*|clear|forget|disconnect|reject|setShell|setPrefs|saveSettings|saveChats|save|addPath|addLibrary|meta\.testBase)\(|requestSubmit\(|\/mock\/reset/;
// The first line that calls the app to change something (not a comment, and not the definition of a helper).
const firstAt = (lines, re) => lines.findIndex(l => !/^\s*(\/\/|\*)/.test(l) && !/^\s*(const|let|async function|function) \w+ = (async )?\(/.test(l) && re.test(l) && !/fs\.|path\./.test(l.match(re)?.[0] || ''));

const suites = fs.readdirSync(dir).filter(f => /\.(mjs|js)$/.test(f) && !helpers.includes(f));
check('the suites are found', suites.length > 60, String(suites.length));
const none = [], late = [];
for (const f of suites) {
  const lines = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/);
  const g = lines.findIndex(l => !/^\s*\/\//.test(l) && guard.test(l)), c = firstAt(lines, changes);
  if (g < 0) none.push(f); else if (c >= 0 && c <= g) late.push(`${f}:${c + 1}`);
}
check('every suite stops on a profile that is not a test profile', !none.length, none.join(', '));
check('…and looks before it changes anything', !late.length, late.join(', '));
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
