#!/usr/bin/env node
// Runs every engine test in tests/engine, each in its own process: with Electron when the test's first lines say
// "npx electron", otherwise with Node. Tests named real-* need a running Ollama with real models and are skipped
// unless --real is given. Prints one line per test and exits non-zero when any check failed.
//
//   npm test                 (engine tests, no real models)
//   npm test -- --real       (also the real-model tests)
//   npm test -- ask photos   (only tests whose name contains one of the words)
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'tests', 'engine');
const args = process.argv.slice(2);
const real = args.includes('--real');
const only = args.filter(a => !a.startsWith('--'));
const electron = require('electron');   // the path to the Electron binary when required from Node

const files = fs.readdirSync(dir).filter(f => f.endsWith('.cjs')).sort()
  .filter(f => real || !f.startsWith('real-'))
  .filter(f => !only.length || only.some(w => f.includes(w)));

let failedFiles = 0, passed = 0, failed = 0;
for (const f of files) {
  const file = path.join(dir, f);
  const head = fs.readFileSync(file, 'utf8').split('\n').slice(0, 3).join('\n');
  const useElectron = /npx electron/.test(head) || /require\(['"]electron['"]\)/.test(fs.readFileSync(file, 'utf8'));
  const started = Date.now();
  const r = spawnSync(useElectron ? electron : process.execPath, [file], { cwd: root, encoding: 'utf8', timeout: 10 * 60e3, env: { ...process.env, ELECTRON_ENABLE_LOGGING: '' } });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const p = (out.match(/^PASS/gm) || []).length, x = (out.match(/^FAIL/gm) || []).length;
  // A test that exits with an error, or runs no checks at all, counts as a problem (a silent test proves nothing).
  const crashed = (r.status !== 0 && x === 0) || (p === 0 && x === 0);
  passed += p; failed += x;
  if (x || crashed) failedFiles++;
  console.log(`${x || crashed ? 'FAIL' : 'ok  '} ${f.padEnd(26)} ${String(p).padStart(4)} passed${x ? `, ${x} failed` : ''}${crashed ? (p === 0 && r.status === 0 ? ', ran no checks' : `, exited with ${r.status ?? r.signal}`) : ''}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  if (x || crashed) for (const line of out.split('\n').filter(l => /^FAIL|Error/.test(l)).slice(0, 8)) console.log(`       ${line.slice(0, 200)}`);
}
console.log(`\n${files.length} test files, ${passed} checks passed, ${failed} failed${failedFiles ? ` (${failedFiles} file${failedFiles === 1 ? '' : 's'} with problems)` : ''}.`);
process.exit(failedFiles ? 1 : 0);
