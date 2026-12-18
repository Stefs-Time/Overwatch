// Document search for knowledge (notes, documents, PDFs, API documentation): ranked keyword search with SQLite
// FTS5 (BM25), and, when an embedding model such as nomic-embed-text is installed, search by meaning too. The two
// rankings are combined, so a passage that says the same thing in other words is still found.
// The index lives in knowledge.db in the data folder and is rebuilt for a document only when it changes.
// Inspired by OpenJarvis's SQLite/FTS5 memory backend and hybrid search (Apache-2.0); see NOTICE.
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

let db = null;
let ftsOk = true;
function open(dataDir) {
  db = new DatabaseSync(path.join(dataDir, 'knowledge.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS docs (source_id TEXT PRIMARY KEY, sig TEXT);
    CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY, source_id TEXT, part INTEGER, text TEXT, vec BLOB, vmodel TEXT);
    CREATE INDEX IF NOT EXISTS chunks_source ON chunks(source_id);`);
  try { db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize='porter unicode61')"); }
  catch { ftsOk = false; }
}
const signature = (text) => crypto.createHash('sha1').update(String(text)).digest('hex');
// Splits text into passages of about `size` characters, on paragraph breaks where possible.
function chunksOf(text, size = 1000) {
  const parts = String(text).split(/\n\s*\n/);
  const out = [];
  let current = '';
  for (const part of parts) {
    if ((current + '\n\n' + part).length > size && current) { out.push(current); current = part; }
    else current = current ? `${current}\n\n${part}` : part;
    while (current.length > size * 2) { out.push(current.slice(0, size)); current = current.slice(size); }
  }
  if (current.trim()) out.push(current);
  return out;
}
// Keeps the index in step with a document's text.
function index(sourceId, text) {
  const sig = signature(text);
  const row = db.prepare('SELECT sig FROM docs WHERE source_id = ?').get(sourceId);
  if (row?.sig === sig) return false;
  const old = db.prepare('SELECT id, text FROM chunks WHERE source_id = ?').all(sourceId);
  if (ftsOk) { const del = db.prepare("INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES('delete', ?, ?)"); for (const c of old) del.run(c.id, c.text); }
  db.prepare('DELETE FROM chunks WHERE source_id = ?').run(sourceId);
  const add = db.prepare('INSERT INTO chunks (source_id, part, text) VALUES (?, ?, ?)');
  const addFts = ftsOk ? db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)') : null;
  chunksOf(text).forEach((chunk, i) => { const r = add.run(sourceId, i + 1, chunk); addFts?.run(r.lastInsertRowid, chunk); });
  db.prepare('INSERT INTO docs (source_id, sig) VALUES (?, ?) ON CONFLICT(source_id) DO UPDATE SET sig = excluded.sig').run(sourceId, sig);
  return true;
}
function forget(sourceId) {
  const old = db.prepare('SELECT id, text FROM chunks WHERE source_id = ?').all(sourceId);
  if (ftsOk) { const del = db.prepare("INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES('delete', ?, ?)"); for (const c of old) del.run(c.id, c.text); }
  db.prepare('DELETE FROM chunks WHERE source_id = ?').run(sourceId);
  db.prepare('DELETE FROM docs WHERE source_id = ?').run(sourceId);
}
const placeholders = (n) => Array(n).fill('?').join(',');
const words = (q) => [...new Set(String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1))].slice(0, 24);
// Ranked by BM25 (best first). Without FTS5, a simple word count.
function keyword(query, sourceIds, limit = 20) {
  const terms = words(query);
  if (!terms.length || !sourceIds.length) return [];
  if (ftsOk) {
    const match = terms.map(t => `"${t.replace(/"/g, '')}"`).join(' OR ');
    return db.prepare(`SELECT c.id, c.source_id, c.part, c.text, bm25(chunks_fts) AS rank FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid WHERE chunks_fts MATCH ? AND c.source_id IN (${placeholders(sourceIds.length)}) ORDER BY rank LIMIT ?`).all(match, ...sourceIds, limit);
  }
  return db.prepare(`SELECT id, source_id, part, text FROM chunks WHERE source_id IN (${placeholders(sourceIds.length)})`).all(...sourceIds)
    .map(c => ({ ...c, score: terms.reduce((n, w) => n + c.text.toLowerCase().split(w).length - 1, 0) })).filter(c => c.score).sort((a, b) => b.score - a.score).slice(0, limit);
}
const toBlob = (vector) => Buffer.from(new Float32Array(vector).buffer);
const fromBlob = (blob) => new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);
function cosine(a, b) { let dot = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? dot / Math.sqrt(na * nb) : 0; }
// By meaning: embeds the passages that have no vector yet (in batches), then the question.
async function meaning(query, sourceIds, embed, model, limit = 20, onProgress) {
  if (!embed || !model || !sourceIds.length) return [];
  const missing = db.prepare(`SELECT id, text FROM chunks WHERE source_id IN (${placeholders(sourceIds.length)}) AND (vec IS NULL OR vmodel IS NOT ?)`).all(...sourceIds, model);
  const save = db.prepare('UPDATE chunks SET vec = ?, vmodel = ? WHERE id = ?');
  for (let i = 0; i < missing.length; i += 32) {
    if (missing.length > 32) onProgress?.(`Reading documents for meaning search (${Math.min(i + 32, missing.length)} of ${missing.length} passages)…`);
    const batch = missing.slice(i, i + 32);
    const vectors = await embed(batch.map(c => c.text.slice(0, 2000)));
    batch.forEach((c, j) => { if (vectors[j]) save.run(toBlob(vectors[j]), model, c.id); });
  }
  const [q] = await embed([query]);
  if (!q) return [];
  return db.prepare(`SELECT id, source_id, part, text, vec FROM chunks WHERE source_id IN (${placeholders(sourceIds.length)}) AND vmodel = ?`).all(...sourceIds, model)
    .map(c => ({ id: c.id, source_id: c.source_id, part: c.part, text: c.text, similarity: cosine(q, fromBlob(c.vec)) }))
    .sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}
// Reciprocal-rank fusion: a passage high in either list ranks high.
function fuse(lists, limit) {
  const scores = new Map();
  for (const list of lists) list.forEach((c, rank) => { const s = scores.get(c.id) || { c, score: 0, via: [] }; s.score += 1 / (60 + rank); s.via.push(list.label); scores.set(c.id, s); });
  return [...scores.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
async function search(query, sources, { embed = null, model = '', limit = 6, onProgress } = {}) {
  const ids = sources.map(s => s.id);
  const byKeyword = keyword(query, ids);
  byKeyword.label = 'words';
  let byMeaning = [];
  try { byMeaning = await meaning(query, ids, embed, model, 20, onProgress); } catch { byMeaning = []; }
  const close = byMeaning.filter(c => c.similarity > 0.3);
  close.label = 'meaning';
  const names = new Map(sources.map(s => [s.id, s.name]));
  const sim = new Map(close.map(c => [c.id, c.similarity]));
  return fuse([byKeyword, close], limit).map(({ c, score, via }) => ({ score, source: names.get(c.source_id) || '', part: c.part, chunk: c.text, via, sourceId: c.source_id, similarity: sim.get(c.id) || 0 }));
}
const status = () => ({ fts: ftsOk, chunks: db ? db.prepare('SELECT COUNT(*) n FROM chunks').get().n : 0 });

module.exports = { open, index, forget, search, keyword, chunksOf, status, fuse };
