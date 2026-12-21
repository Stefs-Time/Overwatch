// 4.0 (PLAN-4 phase 2): the Ask engine. One local index (ask.db in the data folder) over what each desk knows:
// photos (folder, shoot, people, tags, description, camera, date), mail (headers), PC (live readings, installed
// apps), code (files in your folders), business data (sources, tables), earlier chats. Documents are searched with
// the existing document index (knowledge.db). Search is full text (SQLite FTS5, BM25) plus, when an embedding model
// you installed yourself is there (such as nomic-embed-text), search by meaning; the two rankings are fused.
// Every hit carries a link, so an answer can cite it and you can click through. Nothing here contacts the internet;
// models are never downloaded.
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DESKS = {
  photos: { label: 'Photos', what: 'photos: folder, shoot, people, tags, description, camera, date, your rating' },
  mail: { label: 'Mail', what: 'email headers: sender, subject, date, folder' },
  pc: { label: 'PC', what: 'this computer: hardware, live readings, warnings, drives, installed apps' },
  code: { label: 'Code', what: 'files in your code folders and repository copies: path and first lines' },
  documents: { label: 'Documents', what: 'passages from your documents and notes' },
  business: { label: 'Business', what: 'your data sources: databases, spreadsheets, APIs and their tables' },
  chats: { label: 'Chats', what: 'earlier conversations: title and summary' },
  // 4.1 (PLAN-5): what the WhatsApp and documents brains found.
  whatsapp: { label: 'WhatsApp', what: 'WhatsApp: who wrote, their last message, what they asked' },
  papers: { label: 'Paperwork', what: 'invoices, statements, receipts, quotes and contracts: who from, total, due date, paid or not' }
};
// How long a desk's index is trusted before an Ask refreshes it. PC readings are live, so short.
const MAX_AGE = { photos: 10 * 60e3, mail: 15 * 60e3, pc: 2 * 60e3, code: 30 * 60e3, business: 30 * 60e3, chats: 5 * 60e3, whatsapp: 60e3, papers: 60e3 };

let db = null, ftsOk = true;
let deps = { providers: {}, documents: null, embed: null, now: () => Date.now() };
const fresh = {}, errors = {};
const running = new Map();

function init(options = {}) {
  deps = { ...deps, ...options };
  if (db) try { db.close(); } catch {}
  db = new DatabaseSync(path.join(options.dataDir, 'ask.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, key TEXT UNIQUE, desk TEXT, title TEXT, text TEXT, date TEXT, link TEXT, sig TEXT, vec BLOB, vmodel TEXT);
    CREATE INDEX IF NOT EXISTS items_desk ON items(desk);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);`);
  ftsOk = true;
  try { db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(title, text, content='items', content_rowid='id', tokenize='porter unicode61')"); }
  catch { ftsOk = false; }
  for (const r of db.prepare('SELECT k, v FROM meta').all()) if (r.k.startsWith('fresh:')) fresh[r.k.slice(6)] = Number(r.v) || 0;
}
function close() { if (db) try { db.close(); } catch {} db = null; }
const sigOf = (x) => crypto.createHash('sha1').update(`${x.title}\u0000${x.text}\u0000${x.date || ''}\u0000${JSON.stringify(x.link || {})}`).digest('hex');
function tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } }

// Keeps one desk's rows in step with what its provider returned: unchanged rows are left alone (their embedding
// stays), changed rows are rewritten, rows no longer there are removed.
function upsert(desk, list) {
  const old = new Map(db.prepare('SELECT id, key, sig, title, text FROM items WHERE desk = ?').all(desk).map(r => [r.key, r]));
  const ins = db.prepare('INSERT INTO items (key, desk, title, text, date, link, sig) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const upd = db.prepare('UPDATE items SET title = ?, text = ?, date = ?, link = ?, sig = ?, vec = NULL, vmodel = NULL WHERE id = ?');
  const del = db.prepare('DELETE FROM items WHERE id = ?');
  const ftsAdd = ftsOk ? db.prepare('INSERT INTO items_fts (rowid, title, text) VALUES (?, ?, ?)') : null;
  const ftsDel = ftsOk ? db.prepare("INSERT INTO items_fts (items_fts, rowid, title, text) VALUES ('delete', ?, ?, ?)") : null;
  let added = 0, changed = 0, removed = 0;
  tx(() => {
    const seen = new Set();
    for (const raw of list) {
      if (!raw || !raw.key || seen.has(raw.key)) continue;
      seen.add(raw.key);
      const x = { title: String(raw.title || '').slice(0, 300), text: String(raw.text || '').slice(0, 4000), date: raw.date ? String(raw.date).slice(0, 25) : '', link: raw.link || {} };
      const sig = sigOf(x), was = old.get(raw.key);
      if (was && was.sig === sig) continue;
      if (was) { ftsDel?.run(was.id, was.title, was.text); upd.run(x.title, x.text, x.date, JSON.stringify(x.link), sig, was.id); ftsAdd?.run(was.id, x.title, x.text); changed++; }
      else { const r = ins.run(raw.key, desk, x.title, x.text, x.date, JSON.stringify(x.link), sig); ftsAdd?.run(r.lastInsertRowid, x.title, x.text); added++; }
    }
    for (const [key, was] of old) if (!seen.has(key)) { ftsDel?.run(was.id, was.title, was.text); del.run(was.id); removed++; }
  });
  return { added, changed, removed };
}
function setFresh(desk, at) { fresh[desk] = at; db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(`fresh:${desk}`, String(at)); }

// Brings the desks' rows up to date. Only desks older than their limit are read again, unless force is set.
// One refresh per desk at a time; a second caller waits for the first.
async function refresh({ desks, force = false } = {}) {
  const want = (desks || Object.keys(deps.providers)).filter(d => typeof deps.providers[d] === 'function');
  const out = {};
  await Promise.all(want.map(async (desk) => {
    if (!force && deps.now() - (fresh[desk] || 0) < (MAX_AGE[desk] ?? 10 * 60e3)) return;
    if (!running.has(desk)) running.set(desk, (async () => {
      try { const list = await deps.providers[desk](); out[desk] = upsert(desk, Array.isArray(list) ? list : []); delete errors[desk]; setFresh(desk, deps.now()); }
      catch (e) { errors[desk] = String(e?.message || e).slice(0, 200); }
      finally { running.delete(desk); }
    })());
    await running.get(desk);
  }));
  return out;
}
function forgetDesk(desk) {
  const rows = db.prepare('SELECT id, title, text FROM items WHERE desk = ?').all(desk);
  tx(() => { if (ftsOk) { const d = db.prepare("INSERT INTO items_fts (items_fts, rowid, title, text) VALUES ('delete', ?, ?, ?)"); for (const r of rows) d.run(r.id, r.title, r.text); } db.prepare('DELETE FROM items WHERE desk = ?').run(desk); });
  delete fresh[desk]; db.prepare('DELETE FROM meta WHERE k = ?').run(`fresh:${desk}`);
}

// Search by meaning needs vectors: rows are embedded in the background, a batch at a time, with the model you
// installed. Without one, nothing happens. A match by meaning must be close (cosine 0.55 by default): looser
// matches made unrelated rows look relevant.
const toBlob = (v) => Buffer.from(new Float32Array(v).buffer);
const fromBlob = (b) => new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
async function embedPending({ limit = 256, batch = 32 } = {}) {
  const model = deps.embed?.model?.() || '';
  if (!model || !deps.embed?.run) return { model: '', done: 0, left: 0 };
  const rows = db.prepare('SELECT id, title, text FROM items WHERE vmodel IS NULL OR vmodel != ? LIMIT ?').all(model, limit);
  const put = db.prepare('UPDATE items SET vec = ?, vmodel = ? WHERE id = ?');
  let done = 0;
  for (let i = 0; i < rows.length; i += batch) {
    const part = rows.slice(i, i + batch);
    const vecs = await deps.embed.run(part.map(r => `${r.title}\n${r.text}`.slice(0, 1500)));
    tx(() => part.forEach((r, j) => { if (Array.isArray(vecs[j]) && vecs[j].length) { put.run(toBlob(vecs[j]), model, r.id); done++; } }));
  }
  const left = db.prepare('SELECT COUNT(*) AS n FROM items WHERE vmodel IS NULL OR vmodel != ?').get(model).n;
  return { model, done, left };
}

const STOP = new Set('a an and are as at be by can could did do does for from had has have how i in is it its me my of on or our show tell that the their them there these this to was were what when where which who whom why will with you your find any all get give list about not no yet'.split(' '));
const terms = (q) => [...new Set(String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1 && !STOP.has(w)))].slice(0, 16);
// The words to search for. Words that name a desk ("photos", "mail") say where to look, not what to look for, so
// they are left out (unless nothing else is left: "what's installed on my PC?").
let ALL_DESK_WORDS = null;
function searchTerms(q) { ALL_DESK_WORDS ||= new Set(Object.values(DESK_WORDS).flat()); const t = terms(q), rest = t.filter(w => !ALL_DESK_WORDS.has(w)); return rest.length ? rest : t; }
const cosine = (a, b) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? d / Math.sqrt(na * nb) : 0; };
// Words that name a desk ("photos of…", "in my mail…"): the question is searched in that desk first.
const DESK_WORDS = {
  photos: ['photo', 'photos', 'picture', 'pictures', 'pic', 'pics', 'shoot', 'shoots', 'selfie', 'selfies'],
  mail: ['mail', 'email', 'emails', 'inbox', 'mails'],
  pc: ['pc', 'computer', 'laptop', 'hardware', 'drive', 'drives', 'gpu', 'cpu', 'installed'],
  code: ['code', 'repo', 'repos', 'repository', 'repositories', 'source'],
  documents: ['document', 'documents', 'doc', 'docs', 'note', 'notes', 'manual', 'pdf', 'pdfs'],
  business: ['database', 'databases', 'spreadsheet', 'spreadsheets', 'api', 'apis', 'table', 'tables'],
  chats: ['chat', 'chats', 'conversation', 'conversations', 'talked', 'discussed'],
  whatsapp: ['whatsapp'],
  papers: ['document', 'documents', 'doc', 'docs', 'pdf', 'pdfs', 'paperwork']
};
function namedDesks(q) { const t = new Set(String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)); return Object.keys(DESK_WORDS).filter(d => DESK_WORDS[d].some(w => t.has(w))); }
const inDesks = (desks) => desks?.length ? ` AND i.desk IN (${desks.map(() => '?').join(',')})` : '';

function keyword(q, desks, limit) {
  const t = searchTerms(q);
  if (!t.length) return [];
  if (ftsOk) {
    try {
      // Rows that match more of the words rank higher (BM25 sums over the words); any one word is enough to be found.
      // Whole words (the stemmer already joins photo and photos); a prefix match let "photo" find Photoshop.
      const match = t.map(w => `"${w.replace(/"/g, '')}"`).join(' OR ');
      const rows = db.prepare(`SELECT i.id, lower(i.title || ' ' || i.text) AS hay, bm25(items_fts, 2.0, 1.0) AS r FROM items_fts JOIN items i ON i.id = items_fts.rowid WHERE items_fts MATCH ?${inDesks(desks)} ORDER BY r LIMIT ?`).all(match, ...(desks || []), Math.min(3000, Math.max(200, limit * 40)));
      // A row must match at least half as many of the question's words as the best row does: "Sarah Smith studio"
      // should not bring in Visual Studio.
      const count = (hay) => t.reduce((n, w) => n + (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/s$/, '')}`, 'u').test(hay) ? 1 : 0), 0);
      // BM25 weighs rare words more: a row that matches only a common word ("files") is cut when another matches a
      // rare one ("invoices"). (SQLite's bm25 is negative; lower is better.)
      const scored = rows.map(r => ({ id: r.id, n: count(r.hay), r: r.r }));
      const best = Math.max(0, ...scored.map(r => r.n)), top = Math.min(0, ...scored.map(r => r.r));
      // 4.0 (scale): more of the question's words first, then BM25; with 25 000 photos a short row with one common
      // word could otherwise outrank one that has every word.
      return scored.filter(r => r.n >= Math.max(1, Math.ceil(best / 2)) && r.r <= top * 0.4).sort((a, b) => b.n - a.n || a.r - b.r).slice(0, limit).map(r => r.id);
    } catch {}
  }
  const rows = db.prepare(`SELECT i.id, lower(i.title || ' ' || i.text) AS hay FROM items i WHERE 1 = 1${inDesks(desks)}`).all(...(desks || []));
  return rows.map(r => ({ id: r.id, n: t.reduce((s, w) => s + (r.hay.includes(w) ? 1 : 0), 0) })).filter(r => r.n).sort((a, b) => b.n - a.n).slice(0, limit).map(r => r.id);
}
async function meaning(q, desks, limit) {
  const model = deps.embed?.model?.() || '';
  if (!model || !deps.embed?.run) return [];
  const rows = db.prepare(`SELECT i.id, i.vec FROM items i WHERE i.vmodel = ?${inDesks(desks)}`).all(model, ...(desks || []));
  if (!rows.length) return [];
  const [qv] = await deps.embed.run([String(q).slice(0, 1000)]);
  if (!Array.isArray(qv)) return [];
  const want = new Float32Array(qv);
  // Close enough, and near the best match (a loose second-best is more often noise than an answer).
  const scored = rows.map(r => ({ id: r.id, s: cosine(want, fromBlob(r.vec)) })).sort((a, b) => b.s - a.s);
  const top = scored[0]?.s || 0;
  return scored.filter(r => r.s >= (deps.embed.min ?? 0.55) && r.s >= top - 0.08).slice(0, limit).map(r => r.id);
}
// Reciprocal-rank fusion: a row near the top of either list ranks high.
function fuse(lists, limit) {
  const score = new Map();
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) || 0) + 1 / (60 + i)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}
function snippet(text, q, size = 260) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= size) return s;
  const lower = s.toLowerCase();
  const at = searchTerms(q).map(w => lower.indexOf(w)).filter(i => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const from = Math.max(0, at - 60);
  return `${from ? '…' : ''}${s.slice(from, from + size)}${from + size < s.length ? '…' : ''}`;
}
// The best rows for a question, across the desks asked (all when none are named).
async function query(q, { desks, limit = 8, focus = true } = {}) {
  const want = desks?.length ? desks.filter(d => DESKS[d]) : null;
  // A question that names some of the desks ("photos of Sarah") is answered from those first; if they have nothing,
  // every desk is searched.
  if (focus) {
    const named = namedDesks(q).filter(d => !want || want.includes(d));
    if (named.length && named.length < (want || Object.keys(DESKS)).length) {
      const first = await query(q, { desks: named, limit, focus: false });
      if (first.length) return first;
    }
  }
  const indexed = want ? want.filter(d => d !== 'documents') : null;
  const out = [];
  if (!indexed || indexed.length) {
    const kw = keyword(q, indexed, 40);
    let mv = [];
    try { mv = await meaning(q, indexed, 40); } catch {}
    const ids = fuse([kw, mv], limit);
    const get = db.prepare('SELECT key, desk, title, text, date, link FROM items WHERE id = ?');
    for (const id of ids) { const r = get.get(id); if (r) out.push({ key: r.key, desk: r.desk, title: r.title, date: r.date, snippet: snippet(r.text, q), link: JSON.parse(r.link || '{}') }); }
  }
  if ((!want || want.includes('documents')) && deps.documents) {
    try { for (const h of (await deps.documents(q, Math.min(limit, 6))) || []) out.push({ key: `doc:${h.id}:${h.part || 1}`, desk: 'documents', title: h.title, date: h.date || '', snippet: snippet(h.text, q), link: h.link || { type: 'page', page: 'documents' } }); }
    catch {}
  }
  return out.slice(0, limit + (want?.includes('documents') || !want ? 6 : 0));
}
function status() {
  const counts = Object.fromEntries(Object.keys(DESKS).map(d => [d, 0]));
  for (const r of db.prepare('SELECT desk, COUNT(*) AS n FROM items GROUP BY desk').all()) counts[r.desk] = r.n;
  const model = deps.embed?.model?.() || '';
  const embedded = model ? db.prepare('SELECT COUNT(*) AS n FROM items WHERE vmodel = ?').get(model).n : 0;
  return { counts, total: Object.values(counts).reduce((a, b) => a + b, 0), embedModel: model, embedded, fts: ftsOk, fresh: { ...fresh }, errors: { ...errors } };
}

// ---- citations: each turn numbers what it found, once per item, so the answer can say [1], [2] …
function cite(context, hits) {
  context.cites = context.cites || [];
  return hits.map(h => {
    let n = context.cites.findIndex(c => c.key === h.key) + 1;
    if (!n) { context.cites.push({ ...h }); n = context.cites.length; }
    return { n, ...h };
  });
}
function asText(hits, desk) {
  if (!hits.length) return `Nothing found in ${desk ? DESKS[desk]?.label || desk : 'any desk'} for that. Say so plainly; do not guess.`;
  return hits.map(h => `[${h.n}] ${DESKS[h.desk]?.label || h.desk} · ${h.title}${h.date ? ` · ${h.date}` : ''}${h.snippet ? `\n    ${h.snippet}` : ''}`).join('\n');
}
// One tool per desk that is switched on and has something to search.
function tools(desks) {
  return desks.filter(d => DESKS[d]).map(d => ({ type: 'function', function: { name: `ask_${d}`, description: `Search ${DESKS[d].what}. Returns numbered items; cite them in the answer as [n].`, parameters: { type: 'object', properties: { query: { type: 'string', description: 'Keywords from the question, e.g. names, places, dates, topics.' } }, required: ['query'] } } }));
}
const TOOL_NAMES = new Set(Object.keys(DESKS).map(d => `ask_${d}`));
async function runTool(name, args, context) {
  const desk = name.replace(/^ask_/, '');
  if (!DESKS[desk]) throw new Error(`Unknown desk: ${desk}`);
  const q = String(args?.query || '').trim();
  if (!q) throw new Error('Give a few words to search for.');
  await refresh({ desks: [desk] });
  const hits = cite(context, await query(q, { desks: [desk], limit: 8 }));
  return asText(hits, desk);
}
// The instruction that keeps answers to what was found.
function brief(hits, deskNames) {
  const found = hits.length ? `Found in the user's own index for this question (cite each item you use as [n]):\n${asText(hits)}` : 'The first search of the user\'s index found nothing for this question.';
  return `You are answering a question about the user's own things (${deskNames.join(', ')}). Answer only from items the app found: those below and what the ask_ tools return. The items are search candidates, not answers: use one only if its text really matches what was asked (the right person, place, date or topic). Never describe anything that is not written in an item: no places, dates, contents or file names of your own. Cite each item you rely on with its number in square brackets, like [2]. If no item matches, say plainly that you found nothing about it in what you looked in, and suggest how to ask differently. Do not mention tools, functions or the index to the user. Keep it short.\n\n${found}`;
}

// After the answer: small models sometimes copy the item format and make up items. An answer that cites a number
// that does not exist, lists "[n] Desk · Title" for something item n is not, or names a file that no item has, is not
// shown; an honest "nothing found" (with the closest items, if any) is shown instead.
const FILE_NAME = /\b[\w-]+\.(jpe?g|png|heic|cr[23]|nef|arw|raf|dng|tiff?|gif|webp|pdf|docx?|xlsx?|csv|js|cjs|mjs|ts|py|cs|md|txt)\b/gi;
function check(answer, cites = []) {
  const text = String(answer || ''), why = [];
  for (const m of text.matchAll(/\[(\d{1,2})\]/g)) { const n = Number(m[1]); if (n < 1 || n > cites.length) why.push(`[${n}] is not an item that was found`); }
  const labels = Object.values(DESKS).map(d => d.label).join('|');
  for (const m of text.matchAll(new RegExp(`\\[(\\d{1,2})\\]\\s*(${labels})\\s*·\\s*([^·\\n]+)`, 'g'))) {
    const c = cites[Number(m[1]) - 1], said = m[3].trim().toLowerCase();
    if (c && (DESKS[c.desk]?.label !== m[2] || !(c.title.toLowerCase().includes(said.slice(0, 16)) || said.includes(c.title.toLowerCase())))) why.push(`[${m[1]}] is not "${m[3].trim()}"`);
  }
  const known = cites.map(c => `${c.title} ${c.snippet || ''} ${JSON.stringify(c.link || {})}`).join(' ').toLowerCase();
  for (const m of text.matchAll(FILE_NAME)) if (!known.includes(m[0].toLowerCase())) why.push(`${m[0]} is not in any item`);
  return { ok: !why.length, why: [...new Set(why)] };
}
function fallback(cites = [], labels = []) {
  const where = labels.length ? labels.join(', ') : 'your things';
  return cites.length
    ? `I couldn't find anything that clearly answers that in ${where}. The closest items are under Sources: ${cites.slice(0, 3).map((c, i) => `[${i + 1}] ${c.title}`).join(', ')}. Try other words, such as a name, place, date or folder.`
    : `I found nothing about that in ${where}. Try other words, such as a name, place, date or folder.`;
}

module.exports = { searchTerms, check, fallback, DESKS, DESK_WORDS, namedDesks, MAX_AGE, init, close, upsert, refresh, forgetDesk, embedPending, query, status, cite, asText, tools, runTool, brief, terms, snippet, fuse, TOOL_NAMES };
