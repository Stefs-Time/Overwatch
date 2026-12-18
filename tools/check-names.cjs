// The window's scripts share one global scope: a function or constant declared in two of them silently replaces
// the first (3.13: a new "renderTidy" broke the Mail tidy-up). Fails when a top-level name is declared twice.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const seen = {};
for (const f of fs.readdirSync(root).filter(f => f.endsWith('.js'))) {
  const s = fs.readFileSync(path.join(root, f), 'utf8');
  for (const m of s.matchAll(/^(?:async )?function (\w+)\(|^(?:const|let|var|class) (\w+)\b/gm)) (seen[m[1] || m[2]] ||= []).push(f);
}
const dupes = Object.entries(seen).filter(([, files]) => files.length > 1);
for (const [name, files] of dupes) console.error(`Declared more than once: ${name} (${files.join(', ')})`);
if (dupes.length) process.exit(1);
console.log('No top-level name is declared twice.');
