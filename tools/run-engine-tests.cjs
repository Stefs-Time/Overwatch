#!/usr/bin/env node
// Runs every engine test in tests/engine, each in its own process: with Electron when the test's first lines say
// "npx electron", otherwise with Node. Tests named real-* need a running Ollama with real models and are skipped
// unless --real is given. Prints one line per test and exits non-zero when any check failed. A test prints SKIP and the
// reason for a check this computer cannot do (the readings of Windows itself, a photo folder nobody gave).
//
//   npm test                 (engine tests, no real models)
//   npm test -- --real       (also the real-model tests)
//   npm test -- ask photos   (only tests whose name contains one of the words)
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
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

// Everything a test writes to the temp folder goes into this one, which is removed at the end.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'overwatch-engine-tests-'));
let failedFiles = 0, passed = 0, failed = 0, skippedFiles = 0;
for (const f of files) {
  const file = path.join(dir, f);
  const head = fs.readFileSync(file, 'utf8').split('\n').slice(0, 3).join('\n');
  const useElectron = /npx electron/.test(head) || /require\(['"]electron['"]\)/.test(fs.readFileSync(file, 'utf8'));
  const started = Date.now();
  const r = spawnSync(useElectron ? electron : process.execPath, [file], { cwd: root, encoding: 'utf8', timeout: 10 * 60e3, env: { ...process.env, ELECTRON_ENABLE_LOGGING: '', TEMP: temp, TMP: temp, TMPDIR: temp } });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const p = (out.match(/^PASS/gm) || []).length, x = (out.match(/^FAIL/gm) || []).length;
  const skips = out.split('\n').filter(l => /^SKIP/.test(l));
  // A test that exits with an error, says it crashed, or runs no checks at all without a reason counts as a problem (a
  // silent test proves nothing).
  const silent = p === 0 && x === 0 && !skips.length, crashed = (r.status !== 0 && x === 0) || /^CRASH/m.test(out) || silent;
  passed += p; failed += x;
  if (x || crashed) failedFiles++; else if (skips.length) skippedFiles++;
  console.log(`${x || crashed ? 'FAIL' : 'ok  '} ${f.padEnd(26)} ${String(p).padStart(4)} passed${x ? `, ${x} failed` : ''}${crashed ? (r.status !== 0 ? `, exited with ${r.status ?? r.signal}` : silent ? ', ran no checks' : ', crashed') : ''}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  for (const line of skips) console.log(`       ${line.slice(0, 200)}`);
  if (x || crashed) for (const line of out.split('\n').filter(l => /^FAIL|^CRASH|Error/.test(l)).slice(0, 8)) console.log(`       ${line.slice(0, 200)}`);
}
console.log(`\n${files.length} test files, ${passed} checks passed, ${failed} failed${failedFiles ? ` (${failedFiles} file${failedFiles === 1 ? '' : 's'} with problems)` : ''}${skippedFiles ? `; ${skippedFiles} file${skippedFiles === 1 ? '' : 's'} left something out (SKIP, with the reason)` : ''}.`);
try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}   // a file still in use on Windows is left for the system to clear
process.exit(failedFiles ? 1 : 0);
