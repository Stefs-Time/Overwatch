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
// 4.1: the installer takes only the files named in package.json build.files. A script index.html loads but the list
// leaves out works in development and is missing from the installed app (mail-today.js went unpackaged this way).
const files = require(path.join(root, 'package.json')).build.files;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const shipped = (f) => f.startsWith('node_modules/') || files.includes(f) || files.some(g => g.endsWith('/**/*') && f.startsWith(g.slice(0, -4)));
const unpacked = [...html.matchAll(/(?:src|href)="([^"#:]+\.(?:js|mjs|css))"/g)].map(m => m[1]).filter(f => !shipped(f));
for (const f of unpacked) console.error(`index.html loads ${f}, but package.json build.files leaves it out of the installer`);
if (dupes.length || unpacked.length) process.exit(1);
console.log('No top-level name is declared twice; every script and style index.html loads is packaged.');
