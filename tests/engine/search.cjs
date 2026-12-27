// Document search: ranked keyword search (FTS5), re-indexing only when a document changes, and search by meaning
// with the real embedding model when Ollama has one (otherwise those checks are skipped).
// Run with: npx electron tests/engine/search.cjs   (Electron's own SQLite is the one the app uses)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const search = require('../../electron/search.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };
const para = (s) => s + '\n\n';

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-search-'));
  search.open(dir);
  check('ranked full-text search (FTS5) is available', search.status().fts === true);
  const policy = { id: 'policy', name: 'Travel policy' }, handbook = { id: 'handbook', name: 'Handbook' };
  const policyText = para('Flights over R5000 need written approval from your line manager before booking.') + para('Hotel stays are booked through the travel desk; keep receipts for every night.') + para('x '.repeat(600)) + para('Mileage is paid at the AA rate for trips over 50 km.');
  const handbookText = para('Leave requests go to HR at least two weeks ahead.') + para('The office opens at 08:00 and closes at 17:00 on weekdays.');
  check('a new document is indexed', search.index(policy.id, policyText) === true);
  check('an unchanged document is not indexed again', search.index(policy.id, policyText) === false);
  search.index(handbook.id, handbookText);

  let hits = await search.search('who must approve flights', [policy, handbook]);
  check('the passage that answers comes first', /written approval/.test(hits[0]?.chunk || '') && hits[0].source === 'Travel policy', hits[0]?.chunk);
  check('word forms match (approve → approval)', hits.some(h => /approval/.test(h.chunk)));
  hits = await search.search('office hours', [handbook]);
  check('only the documents asked for are searched', hits.every(h => h.source === 'Handbook') && /08:00/.test(hits[0]?.chunk || ''));
  check('a word that is nowhere gives nothing', (await search.search('zebra', [policy, handbook])).length === 0);

  search.index(policy.id, policyText.replace('R5000', 'R8000'));
  hits = await search.search('R8000', [policy]);
  check('a changed document is re-indexed', /R8000/.test(hits[0]?.chunk || '') && !(await search.search('R5000', [policy])).length);
  search.forget(handbook.id);
  check('a removed document is no longer found', (await search.search('office', [handbook])).length === 0);

  // Search by meaning, with the embedding model Ollama has (nomic-embed-text here).
  let model = '';
  try { model = ((await (await fetch('http://127.0.0.1:11434/api/tags')).json()).models || []).map(m => m.name).find(n => /embed/i.test(n)) || ''; } catch {}
  if (!model) console.log('SKIP meaning search: no embedding model in Ollama');
  else {
    const embed = async (input) => (await (await fetch('http://127.0.0.1:11434/api/embed', { method: 'POST', body: JSON.stringify({ model, input, keep_alive: '1m' }) })).json()).embeddings;
    search.index(handbook.id, handbookText);
    // No word in the question appears in the answer: only meaning can find it.
    hits = await search.search('when can I take a holiday', [policy, handbook], { embed, model });
    check(`meaning search finds a passage with none of the words (${model})`, /Leave requests/.test(hits[0]?.chunk || ''), hits[0]?.chunk);
    check('…and says how it was found', hits[0]?.via?.includes('meaning'), hits[0]?.via?.join());
    hits = await search.search('Flights over R8000 need written approval', [policy, handbook], { embed, model });
    check('exact words still rank first', /written approval/.test(hits[0]?.chunk || '') && hits[0].via.includes('words'), hits[0]?.via?.join());
    const t = Date.now();
    await search.search('mileage for long trips', [policy, handbook], { embed, model });
    check('passages are embedded once: a later search is quick', Date.now() - t < 3000, `${Date.now() - t} ms`);
    await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }).catch(() => {});
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  // Leave through Electron, once it has started: process.exit while it is still starting can crash it on Windows.
  const { app } = require('electron');
  app.whenReady().then(() => app.exit(failed ? 1 : 0));
})();
