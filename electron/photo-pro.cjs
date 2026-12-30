// Photos for a photographer (3.15): shoot folders (Model Name → Date) read as people and shoots, technical quality,
// bursts folded into series, looks, picks and rejects, posting sets per platform with crops, "already posted",
// rules that move photos by their tags (preview, byte-checked moves, undo), XMP sidecars for Lightroom and Bridge,
// and shoot reports. Originals are never edited and nothing is ever deleted.
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');

let deps = {};   // { photos (photos.cjs), dataDir }
function init(options) { deps = options; }
const P = () => deps.photos;

// ---------- tables (added to each library's catalogue) ----------
const ready = new WeakSet();
function db(root) {
  const c = P().catalog(root);
  if (!ready.has(c)) {
    c.db.exec(`CREATE TABLE IF NOT EXISTS shoots (rel TEXT PRIMARY KEY, person TEXT, shoot TEXT, day TEXT);
      CREATE TABLE IF NOT EXISTS people (sha1 TEXT, person TEXT, source TEXT, at TEXT, PRIMARY KEY (sha1, person));
      CREATE TABLE IF NOT EXISTS quality (sha1 TEXT PRIMARY KEY, sharp REAL, clipHi REAL, clipLo REAL, mean REAL, tech INTEGER);
      CREATE TABLE IF NOT EXISTS series (rel TEXT PRIMARY KEY, grp TEXT, best INTEGER);
      CREATE TABLE IF NOT EXISTS ratings (sha1 TEXT PRIMARY KEY, stars INTEGER, label TEXT, by TEXT, at TEXT);
      CREATE TABLE IF NOT EXISTS posted (sha1 TEXT, platform TEXT, at TEXT, phash TEXT, PRIMARY KEY (sha1, platform));`);
    ready.add(c);
  }
  return c;
}

// ---------- 1. the shoot layout: Model Name / Date / … ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// A folder name as a date: 2024-03-12, 20240312, 12-03-2024, 2024-03, "March 2024", "12 March 2024", with text after.
function parseDay(name) {
  const s = String(name || '').toLowerCase();
  let m = s.match(/(?:^|\D)((?:19|20)\d{2})[-_. ]?([01]\d)[-_. ]?([0-3]\d)(?:\D|$)/);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(?:^|\D)([0-3]?\d)[-_. ]([01]?\d)[-_. ]((?:19|20)\d{2})(?:\D|$)/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/(?:([0-3]?\d)\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+((?:19|20)\d{2})/);
  if (m) return `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}${m[1] ? `-${m[1].padStart(2, '0')}` : ''}`;
  m = s.match(/(?:^|\D)((?:19|20)\d{2})[-_. ]([01]\d)(?:\D|$)/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2]}`;
  return '';
}
// "Sarah & Tom", "Sarah and Tom", "Sarah, Tom" → two people. Trailing words like "(boudoir)" are kept out of the name.
function peopleIn(folder) {
  return String(folder || '').replace(/\(.*?\)|\[.*?\]/g, ' ').split(/\s*(?:&|\+|,|\band\b|\bx\b)\s*/i).map(x => x.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(x => x && !parseDay(x) && x.length <= 60);
}
// Reads the folders and works out which level holds people and which holds dates.
function understandLayout(root) {
  const rows = P().catalog(root).db.prepare('SELECT rel FROM files').all();
  const levels = [0, 1, 2].map(() => ({ names: new Set(), dates: 0, total: 0 }));
  for (const r of rows) {
    const parts = r.rel.split(/[\\/]/).slice(0, -1);
    parts.slice(0, 3).forEach((p, i) => { levels[i].names.add(p); levels[i].total++; if (parseDay(p)) levels[i].dates++; });
  }
  const ratio = (l) => l.total ? l.dates / l.total : 0;
  let dateLevel = [0, 1, 2].sort((a, b) => ratio(levels[b]) - ratio(levels[a]))[0];
  if (ratio(levels[dateLevel]) < 0.5) dateLevel = -1;
  const personLevel = dateLevel === 0 ? 1 : 0;
  return summariseLayout(root, { personLevel, dateLevel, aliases: {} });
}
function placeOf(rel, layout) {
  const parts = rel.split(/[\\/]/).slice(0, -1);
  const folder = parts[layout.personLevel] || '';
  const named = layout.aliases?.[folder];
  const people = named ? named.split(/\s*,\s*/).filter(Boolean) : peopleIn(folder);
  const day = layout.dateLevel >= 0 ? parseDay(parts[layout.dateLevel] || '') : '';
  const shoot = parts.slice(0, Math.max(layout.personLevel, layout.dateLevel) + 1).join('/');
  return { people, day, shoot: day || layout.dateLevel < 0 ? shoot : '', folder };
}
function summariseLayout(root, layout) {
  const rows = P().catalog(root).db.prepare('SELECT rel, taken FROM files').all();
  const people = new Map(), shoots = new Set(), odd = new Set(); let first = '', last = '';
  for (const r of rows) {
    const p = placeOf(r.rel, layout);
    if (!p.people.length || (layout.dateLevel >= 0 && !p.day)) { odd.add(r.rel.split(/[\\/]/).slice(0, Math.max(1, layout.dateLevel + 1)).join('/') || '(top folder)'); continue; }
    for (const name of p.people) { const e = people.get(name) || { name, files: 0, shoots: new Set() }; e.files++; e.shoots.add(p.shoot); people.set(name, e); }
    shoots.add(p.shoot);
    if (p.day) { if (!first || p.day < first) first = p.day; if (!last || p.day > last) last = p.day; }
  }
  return { layout, people: [...people.values()].map(e => ({ name: e.name, files: e.files, shoots: e.shoots.size })).sort((a, b) => b.files - a.files), shoots: shoots.size, files: rows.length, from: first, to: last, odd: [...odd].slice(0, 50), oddCount: odd.size };
}
// After you confirm (or correct) the layout: every photo gets its people and shoot from where it sits.
function applyLayout(root, layout) {
  const c = db(root);
  P().setMeta(c, 'layout', JSON.stringify(layout));
  const rows = c.db.prepare('SELECT rel, sha1 FROM files').all();
  const putShoot = c.db.prepare('INSERT INTO shoots (rel, person, shoot, day) VALUES (?, ?, ?, ?) ON CONFLICT(rel) DO UPDATE SET person = excluded.person, shoot = excluded.shoot, day = excluded.day');
  const putPerson = c.db.prepare("INSERT INTO people (sha1, person, source, at) VALUES (?, ?, 'folder', ?) ON CONFLICT(sha1, person) DO NOTHING");
  const now = new Date().toISOString();
  c.db.exec('BEGIN');
  try {
    c.db.prepare("DELETE FROM people WHERE source = 'folder'").run();
    c.db.prepare('DELETE FROM shoots').run();
    for (const r of rows) {
      const p = placeOf(r.rel, layout);
      if (!p.people.length || !p.shoot) continue;
      putShoot.run(r.rel, p.people.join(', '), p.shoot, p.day);
      if (r.sha1) for (const name of p.people) putPerson.run(r.sha1, name, now);
    }
    c.db.exec('COMMIT');
  } catch (e) { c.db.exec('ROLLBACK'); throw e; }
  return summariseLayout(root, layout);
}
function layoutOf(root) { try { return JSON.parse(P().getMeta(db(root), 'layout') || 'null'); } catch { return null; } }
function setPerson(root, sha1s, person, on = true) {
  const c = db(root);
  for (const s of sha1s) {
    if (on) c.db.prepare("INSERT INTO people (sha1, person, source, at) VALUES (?, ?, 'you', ?) ON CONFLICT(sha1, person) DO UPDATE SET source = 'you'").run(s, person, new Date().toISOString());
    else c.db.prepare('DELETE FROM people WHERE sha1 = ? AND person = ?').run(s, person);
  }
  return true;
}

// ---------- 2. technical quality (measured, not guessed) ----------
// Sharpness: variance of the Laplacian on a 320 px grey copy; clipping: share of pixels near pure white or black.
function measure(bitmap, width, height) {
  const n = width * height, grey = new Float32Array(n);
  let hi = 0, lo = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    const b = bitmap[i * 4], g = bitmap[i * 4 + 1], r = bitmap[i * 4 + 2];   // BGRA
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    grey[i] = y; sum += y;
    if (r >= 250 && g >= 250 && b >= 250) hi++;
    if (y <= 4) lo++;
  }
  let lap = 0, lap2 = 0, m = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const v = grey[i - width] + grey[i + width] + grey[i - 1] + grey[i + 1] - 4 * grey[i];
    lap += v; lap2 += v * v; m++;
  }
  const mean = lap / Math.max(1, m);
  return { sharp: Math.round(lap2 / Math.max(1, m) - mean * mean), clipHi: Math.round(1000 * hi / n) / 10, clipLo: Math.round(1000 * lo / n) / 10, mean: Math.round(sum / n) };
}
// Within a shoot sharpness is compared with the shoot's own best, so a soft-light series is not all "blurry".
function techScore(q, shootSharp) {
  const rel = shootSharp ? q.sharp / shootSharp : 1;
  let t = rel >= 0.6 ? 5 : rel >= 0.4 ? 4 : rel >= 0.25 ? 3 : rel >= 0.12 ? 2 : 1;
  if (q.clipHi > 8 || q.clipLo > 25) t = Math.min(t, 2); else if (q.clipHi > 3) t = Math.min(t, 4);
  return t;
}
async function measureQuality(root, { onProgress, signal } = {}) {
  const c = db(root);
  const todo = c.db.prepare('SELECT f.rel, f.sha1 FROM files f LEFT JOIN quality q ON q.sha1 = f.sha1 WHERE f.readable = 1 AND f.sha1 IS NOT NULL AND q.sha1 IS NULL GROUP BY f.sha1').all();
  const put = c.db.prepare('INSERT INTO quality (sha1, sharp, clipHi, clipLo, mean, tech) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(sha1) DO UPDATE SET sharp = excluded.sharp, clipHi = excluded.clipHi, clipLo = excluded.clipLo, mean = excluded.mean');
  let done = 0;
  for (const r of todo) {
    if (signal?.aborted) break;
    try {
      const im = await P().pictureOf(path.join(c.root, r.rel), 'small');
      if (!im.isEmpty()) { const s = im.resize({ width: 320, quality: 'good' }); const { width, height } = s.getSize(); const q = measure(s.toBitmap(), width, height); put.run(r.sha1, q.sharp, q.clipHi, q.clipLo, q.mean); }
    } catch {}
    if (++done % 10 === 0) onProgress?.({ step: 'quality', done, total: todo.length });
  }
  rescoreTech(root);
  return { measured: done };
}
function rescoreTech(root) {
  const c = db(root);
  const rows = c.db.prepare('SELECT s.shoot, q.* FROM quality q JOIN files f ON f.sha1 = q.sha1 LEFT JOIN shoots s ON s.rel = f.rel GROUP BY q.sha1').all();
  const best = new Map();
  for (const r of rows) { const k = r.shoot || ''; const v = best.get(k) || []; v.push(r.sharp); best.set(k, v); }
  const ref = new Map([...best].map(([k, v]) => { v.sort((a, b) => b - a); return [k, v[Math.min(v.length - 1, Math.floor(v.length * 0.1))] || 1]; }));   // the 90th percentile
  const up = c.db.prepare('UPDATE quality SET tech = ? WHERE sha1 = ?');
  c.db.exec('BEGIN'); for (const r of rows) up.run(techScore(r, ref.get(r.shoot || '')), r.sha1); c.db.exec('COMMIT');
}

// ---------- 3. a shoot: series, looks, picks and rejects ----------
const hamming = (a, b) => { if (!a || !b) return 64; let d = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } } return d; };
const scoreOf = (r) => { const s = r.score || 0; return s > 5 ? s / 2 : s; };   // portfolio score on 1-5
// Overall merit, 0-1: technical quality first (a soft frame is never a pick), then the portfolio and quality tags.
const merit = (r) => ((r.tech || 3) / 5) * 0.5 + (scoreOf(r) || 3) / 5 * 0.3 + (r.quality || 3) / 5 * 0.2;
function shootList(root) {
  const c = db(root);
  return c.db.prepare("SELECT s.shoot, s.person, s.day, COUNT(DISTINCT lower(f.folder || '/' || f.stem)) AS files FROM shoots s JOIN files f ON f.rel = s.rel GROUP BY s.shoot ORDER BY s.day DESC, s.shoot").all();   // a RAW and its JPG count once
}
function shootRows(root, shoot) {
  const c = db(root);
  const rows = c.db.prepare(`SELECT f.*, s.person, s.shoot, s.day, t.kind, t.genre, t.score, t.quality, t.mature, t.data, q.sharp, q.clipHi, q.clipLo, q.tech, r.stars, r.label, r.by AS ratedBy
    FROM shoots s JOIN files f ON f.rel = s.rel LEFT JOIN tags t ON t.sha1 = f.sha1 LEFT JOIN quality q ON q.sha1 = f.sha1 LEFT JOIN ratings r ON r.sha1 = f.sha1 WHERE s.shoot = ?`).all(shoot);
  // A RAW and its JPG (same name, same folder) are one photo: the JPG stands for it (it is what gets posted).
  const byStem = new Map();
  for (const r of rows) { const k = `${r.folder}/${r.stem}`.toLowerCase(); const o = byStem.get(k); if (!o || (o.raw && !r.raw)) byStem.set(k, { ...r, tag: r.data ? JSON.parse(r.data) : null, pair: o ? o.rel : null }); else o.pair = r.rel; }
  const seen = new Set();
  return [...byStem.values()].filter(r => { if (!r.sha1 || seen.has(r.sha1)) return false; seen.add(r.sha1); return true; })
    .sort((a, b) => (a.taken || '').localeCompare(b.taken || '') || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
function analyseShoot(root, shoot) {
  const rows = shootRows(root, shoot);
  // Bursts: frames next to each other that look nearly the same (and, with times, are seconds apart).
  const series = []; let cur = null;
  for (const r of rows) {
    const prev = cur?.[cur.length - 1];
    const close = prev && hamming(prev.phash, r.phash) <= 10 && (!prev.taken || !r.taken || Math.abs(Date.parse(r.taken) - Date.parse(prev.taken)) <= 4000);
    if (close) cur.push(r); else { cur = [r]; series.push(cur); }
  }
  for (const s of series) { s.sort((a, b) => merit(b) - merit(a)); s.forEach((r, i) => { r.seriesSize = s.length; r.seriesBest = i === 0; }); }
  // Looks: a new look starts after a long pause, or when the light or treatment changes after a short one.
  const looks = []; let look = null, prev = null;
  for (const r of rows) {
    const gap = prev && r.taken && prev.taken ? (Date.parse(r.taken) - Date.parse(prev.taken)) / 60000 : 0;
    const changed = prev && ((r.tag?.treatment && prev.tag?.treatment && r.tag.treatment !== prev.tag.treatment) || (r.tag?.lighting?.[0] && prev.tag?.lighting?.[0] && r.tag.lighting[0] !== prev.tag.lighting[0]));
    if (!look || gap > 8 || (changed && gap > 1)) { look = { n: looks.length + 1, rows: [] }; looks.push(look); }
    r.look = look.n; look.rows.push(r); prev = r;
  }
  // Rejects, with the reason; your own red label or stars always win.
  for (const r of rows) {
    const why = [];
    if (r.tech != null && r.tech <= 1) why.push('soft (out of focus or motion blur)');
    if (r.clipHi > 8) why.push(`${r.clipHi}% blown highlights`);
    if (r.clipLo > 25) why.push(`${r.clipLo}% crushed shadows`);
    if (r.seriesSize > 1 && !r.seriesBest) why.push('a better frame of the same moment exists');
    r.reject = r.label === 'Red' || (r.ratedBy !== 'you' && why.length > 0);
    r.why = r.label === 'Red' && r.ratedBy === 'you' ? ['you rejected it'] : why;
    r.merit = Math.round(merit(r) * 100);
  }
  // Picks: the best of each look (about 1 in 8 frames, at least 1, at most 6 a look); your green label always counts.
  for (const l of looks) {
    const candidates = l.rows.filter(r => !r.reject).sort((a, b) => b.merit - a.merit);
    const n = Math.max(1, Math.min(6, Math.round(l.rows.length / 8)));
    candidates.slice(0, n).forEach(r => { r.pick = true; });
    for (const r of l.rows) if (r.label === 'Green') r.pick = true;
    l.picks = l.rows.filter(r => r.pick).length;
    l.lighting = mostCommon(l.rows.flatMap(r => r.tag?.lighting || []));
    l.genre = mostCommon(l.rows.map(r => r.genre).filter(Boolean));
  }
  const first = rows[0], last = rows[rows.length - 1];
  return {
    shoot, person: first?.person || '', day: first?.day || '', frames: rows.length,
    usable: rows.filter(r => !r.reject).length, rejects: rows.filter(r => r.reject).length, picks: rows.filter(r => r.pick).length,
    series: series.filter(s => s.length > 1).length, minutes: first?.taken && last?.taken ? Math.round((Date.parse(last.taken) - Date.parse(first.taken)) / 60000) : null,
    looks: looks.map(l => ({ n: l.n, frames: l.rows.length, picks: l.picks, lighting: l.lighting, genre: l.genre })),
    rows: rows.map(r => ({ rel: r.rel, sha1: r.sha1, name: r.name, pair: r.pair, width: r.width, height: r.height, taken: r.taken, look: r.look, pick: !!r.pick, reject: !!r.reject, why: r.why, merit: r.merit, tech: r.tech, score: r.score, quality: r.quality, mature: !!r.mature, genre: r.genre, composition: r.tag?.composition || [], description: r.tag?.description || r.tag?.altText || '', keywords: r.tag?.keywords || [], stars: r.stars, label: r.label, phash: r.phash, seriesSize: r.seriesSize }))
  };
}
const mostCommon = (list) => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };

// ---------- 4. posting sets, per platform ----------
const PLATFORMS = {
  'instagram-feed': { label: 'Instagram feed (carousel)', ratio: 4 / 5, size: [1080, 1350], max: 10, captionMax: 2200 },
  'instagram-story': { label: 'Instagram / Facebook story', ratio: 9 / 16, size: [1080, 1920], max: 5, captionMax: 0 },
  facebook: { label: 'Facebook post', ratio: null, long: 2048, max: 10, captionMax: 5000 },
  x: { label: 'X', ratio: null, long: 2048, max: 4, captionMax: 280 },
  threads: { label: 'Threads', ratio: 4 / 5, size: [1080, 1350], max: 10, captionMax: 500 },
  website: { label: 'Website gallery', ratio: null, long: 2560, max: 24, captionMax: 0 }
};
// The largest centred crop at the platform's shape, and how much of the frame it keeps.
function cropFor(w, h, ratio) {
  if (!ratio || !w || !h) return { x: 0, y: 0, w, h, keeps: 1 };
  const cw = Math.min(w, h * ratio), ch = cw / ratio;
  return { x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: Math.round(cw), h: Math.round(ch), keeps: Math.round((cw * ch) / (w * h) * 100) / 100 };
}
function postingSet(root, shoot, platformId, { size, allowMature = true, exclude = [] } = {}) {
  const p = PLATFORMS[platformId]; if (!p) throw new Error('Unknown platform.');
  const a = analyseShoot(root, shoot);
  const posted = postedIndex(root);
  const pool = a.rows.filter(r => !r.reject && !exclude.includes(r.sha1) && (allowMature || !r.mature)).map(r => {
    const crop = cropFor(r.width, r.height, p.ratio);
    const already = posted.find(x => x.sha1 === r.sha1 || hamming(x.phash, r.phash) <= 8);
    return { ...r, crop, already: already ? `${already.platform}, ${already.at.slice(0, 10)}` : '', fit: crop.keeps };
  });
  // Greedy, for variety: each next image is the best one that adds a new look or a new framing.
  const want = Math.min(size || p.max, p.max), chosen = [];
  const value = (r) => r.merit / 100 + (r.pick ? 0.25 : 0) - (r.fit < 0.7 ? 0.3 : 0) - (r.already ? 0.5 : 0)
    - 0.15 * chosen.filter(c => c.look === r.look).length - 0.08 * chosen.filter(c => c.composition[0] && c.composition[0] === r.composition[0]).length;
  while (chosen.length < want && pool.length) { pool.sort((x, y) => value(y) - value(x)); chosen.push(pool.shift()); }
  // The strongest image opens the set.
  chosen.sort((x, y) => y.merit - x.merit);
  const order = [chosen[0], ...chosen.slice(1).sort((x, y) => x.look - y.look || (x.taken || '').localeCompare(y.taken || ''))].filter(Boolean);
  return { shoot, person: a.person, day: a.day, platform: platformId, label: p.label, size: p.size || null, ratio: p.ratio, items: order.map((r, i) => ({ n: i + 1, ...r })), alternatives: pool.slice(0, 12).map(r => ({ sha1: r.sha1, rel: r.rel, merit: r.merit, look: r.look })) };
}
function postedIndex(root) { return db(root).db.prepare('SELECT * FROM posted').all(); }
function markPosted(root, items, platform) {
  const c = db(root), at = new Date().toISOString();
  const put = c.db.prepare('INSERT INTO posted (sha1, platform, at, phash) VALUES (?, ?, ?, ?) ON CONFLICT(sha1, platform) DO UPDATE SET at = excluded.at');
  for (const it of items) put.run(it.sha1, platform, at, it.phash || '');
  return true;
}
// Exports a posting set: cropped to the platform, resized, written as fresh JPEGs (camera data and location are not
// carried over), named in order. Originals untouched.
async function exportSet(root, set, outDir) {
  if (!outDir) throw new Error('Choose a folder for the export.');
  const c = db(root), p = PLATFORMS[set.platform];
  await fs.mkdir(outDir, { recursive: true });
  const written = [];
  const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (const it of set.items) {
    if (!c.db.prepare('SELECT 1 FROM files WHERE rel = ?').get(String(it.rel || ''))) continue;   // 5.0: only photos of this folder
    let im = await P().pictureOf(path.join(c.root, it.rel), 'large');
    if (im.isEmpty()) continue;
    const { width, height } = im.getSize();
    const crop = cropFor(width, height, p.ratio);
    if (p.ratio) im = im.crop({ x: crop.x, y: crop.y, width: crop.w, height: crop.h });
    const target = p.size ? { width: p.size[0], height: p.size[1] } : width >= height ? { width: Math.min(p.long, im.getSize().width) } : { height: Math.min(p.long, im.getSize().height) };
    im = im.resize({ ...target, quality: 'best' });
    let file = path.join(outDir, `${String(it.n).padStart(2, '0')} ${safe(set.person)} ${set.day || ''} ${set.platform}.jpg`.replace(/\s+/g, ' '));
    for (let i = 2; fsSync.existsSync(file); i++) file = file.replace(/( \(\d+\))?\.jpg$/, ` (${i}).jpg`);
    await fs.writeFile(file, im.toJPEG(90));
    written.push(file);
  }
  return { written, folder: outDir };
}

// ---------- 5. ratings and XMP sidecars ----------
// Stars from merit (1-5), a green label for picks and red for rejects; your own stars and labels always win.
function suggestedRating(r) { return { stars: r.reject ? 1 : r.pick ? Math.max(4, Math.round(r.merit / 20)) : Math.max(2, Math.min(4, Math.round(r.merit / 22))), label: r.pick ? 'Green' : r.reject ? 'Red' : '' }; }
// Stars and label: a value sets it, null clears it, left out keeps it.
function rate(root, sha1s, { stars, label } = {}) {
  const c = db(root), now = new Date().toISOString();
  for (const s of sha1s) {
    const old = c.db.prepare('SELECT stars, label FROM ratings WHERE sha1 = ?').get(s) || {};
    const st = stars === undefined ? old.stars ?? null : stars == null ? null : Math.max(1, Math.min(5, Number(stars)));
    const lb = label === undefined ? old.label ?? null : label || null;
    c.db.prepare("INSERT INTO ratings (sha1, stars, label, by, at) VALUES (?, ?, ?, 'you', ?) ON CONFLICT(sha1) DO UPDATE SET stars = excluded.stars, label = excluded.label, by = 'you', at = excluded.at").run(s, st, lb, now);
  }
  return true;
}
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function xmpFor(r, people) {
  const bag = (items) => `<rdf:Bag>${items.map(x => `<rdf:li>${xmlEsc(x)}</rdf:li>`).join('')}</rdf:Bag>`;
  const keywords = [...new Set([r.genre, r.kind, ...(r.tag?.mood || []), ...(r.tag?.lighting || []), ...(r.tag?.keywords || []), ...(r.mine || []), ...people].filter(Boolean))];
  const desc = r.tag?.description || r.tag?.altText || '';
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Overwatch">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:lr="http://ns.adobe.com/lightroom/1.0/" xmlns:oc="https://ollama-chat.local/ns/1.0/" oc:by="Overwatch"${r.stars ? ` xmp:Rating="${r.stars}"` : ''}${r.label ? ` xmp:Label="${xmlEsc(r.label)}"` : ''}>
   ${keywords.length ? `<dc:subject>${bag(keywords)}</dc:subject>` : ''}
   ${people.length ? `<Iptc4xmpExt:PersonInImage>${bag(people)}</Iptc4xmpExt:PersonInImage>` : ''}
   ${desc ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(desc)}</rdf:li></rdf:Alt></dc:description>` : ''}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}
// Writes <name>.xmp beside each photo (the Lightroom convention). A sidecar made by another program is left alone.
async function writeSidecars(root, { shoot } = {}) {
  const c = db(root);
  const rows = shoot ? analyseShoot(root, shoot).rows : c.db.prepare('SELECT f.rel, f.sha1 FROM files f').all();
  let written = 0, kept = 0;
  // 5.0: ours, and not saved by another program since. Lightroom keeps our mark but puts its own name at the top; its
  // edits were overwritten the next time the sidecars were written.
  const mine = (text) => /oc:by="(Overwatch|Ollama Chat)"/.test(text) && /x:xmptk="(Overwatch|Ollama Chat)"/.test(text);
  for (const r0 of rows) {
    const full = path.join(c.root, r0.rel);
    const row = c.db.prepare('SELECT f.*, t.kind, t.genre, t.data, r.stars, r.label FROM files f LEFT JOIN tags t ON t.sha1 = f.sha1 LEFT JOIN ratings r ON r.sha1 = f.sha1 WHERE f.rel = ?').get(r0.rel);
    if (!row) continue;
    const r = { ...row, tag: row.data ? JSON.parse(row.data) : null };
    if (shoot && !r.stars) { const s = suggestedRating(r0); r.stars = s.stars; r.label = r.label || s.label; }
    const people = c.db.prepare('SELECT person FROM people WHERE sha1 = ?').all(r.sha1).map(x => x.person);
    r.mine = c.db.prepare('SELECT tag FROM mytags WHERE sha1 = ? ORDER BY tag').all(r.sha1).map(x => x.tag);   // 5.0: your own tags travel too
    const file = path.join(path.dirname(full), `${path.basename(full, path.extname(full))}.xmp`);
    if (fsSync.existsSync(file) && !mine(await fs.readFile(file, 'utf8').catch(() => ''))) { kept++; continue; }
    await fs.writeFile(file, xmpFor(r, people), 'utf8'); written++;
  }
  return { written, kept };
}

// ---------- 6. rules: move photos by their tags ----------
const rulesFile = () => path.join(deps.dataDir, 'photo-rules.json');
async function rules() { return safe.readJson(rulesFile(), [], Array.isArray); }
async function saveRule(rule) {
  const list = await rules();
  const clean = { id: rule.id || crypto.randomUUID(), name: String(rule.name || 'Rule').slice(0, 80), match: rule.match || {}, target: String(rule.target || ''), mode: rule.mode === 'copy' ? 'copy' : 'move' };
  if (!clean.target || !path.isAbsolute(clean.target.split('{')[0] || clean.target)) throw new Error('Choose a target folder (a full path, for example D:\\Portfolio\\{person}).');
  const i = list.findIndex(r => r.id === clean.id); if (i >= 0) list[i] = clean; else list.push(clean);
  safe.writeJson(rulesFile(), list, 2); return clean;
}
async function removeRule(id) { safe.writeJson(rulesFile(), (await rules()).filter(r => r.id !== id), 2); return true; }
// Which photos a rule takes: any mix of person, kind, genre, quality, picks or rejects, keyword, mood, age, mature.
function ruleRows(root, match = {}) {
  const c = db(root);
  const rows = c.db.prepare(`SELECT f.*, s.person AS shootPerson, s.shoot, s.day, t.kind, t.genre, t.score, t.quality, t.mature, t.data, q.tech, r.stars, r.label
    FROM files f LEFT JOIN shoots s ON s.rel = f.rel LEFT JOIN tags t ON t.sha1 = f.sha1 LEFT JOIN quality q ON q.sha1 = f.sha1 LEFT JOIN ratings r ON r.sha1 = f.sha1`).all();
  const people = new Map(); for (const p of c.db.prepare('SELECT sha1, person FROM people').all()) people.set(p.sha1, [...(people.get(p.sha1) || []), p.person]);
  const picks = new Map();
  if (match.picks || match.rejects) for (const s of shootList(root)) for (const r of analyseShoot(root, s.shoot).rows) picks.set(r.rel, r);
  const lower = (v) => String(v || '').toLowerCase();
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => x.trim().toLowerCase()).filter(Boolean);
  const out = [];
  for (const r of rows) {
    const tag = r.data ? JSON.parse(r.data) : null;
    const who = people.get(r.sha1) || [];
    if (list(match.person).length && !who.some(p => list(match.person).includes(lower(p)))) continue;
    if (list(match.kind).length && !list(match.kind).includes(lower(r.kind))) continue;
    if (list(match.genre).length && !list(match.genre).includes(lower(r.genre))) continue;
    if (list(match.mood).length && !(tag?.mood || []).some(m => list(match.mood).includes(m))) continue;
    if (list(match.keyword).length && !(tag?.keywords || []).some(k => list(match.keyword).includes(k))) continue;
    if (match.minQuality && !((r.quality || 0) >= Number(match.minQuality))) continue;
    if (match.minStars && !((r.stars || 0) >= Number(match.minStars))) continue;
    if (match.picks && !(picks.get(r.rel)?.pick)) continue;
    if (match.rejects && !(picks.get(r.rel)?.reject)) continue;
    if (match.olderThanDays && !(r.taken && Date.now() - Date.parse(r.taken) > Number(match.olderThanDays) * 86400000)) continue;
    if (match.mature === false && r.mature) continue;
    if (match.mature === true && !r.mature) continue;
    if (match.camera && !lower(r.camera).includes(lower(match.camera))) continue;
    out.push({ ...r, tag, people: who });
  }
  return out;
}
const FOLDER_SAFE = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '_unknown';
function targetFor(pattern, r) {
  const d = r.taken || (r.day ? `${r.day}T00:00:00` : '');
  const tokens = { person: r.people[0] || '_no-person', people: r.people.join(', ') || '_no-person', year: d.slice(0, 4) || '_undated', month: d.slice(0, 7) || '_undated', date: (r.day || d.slice(0, 10)) || '_undated', kind: r.kind || '_untagged', genre: r.genre || '_untagged', shoot: (r.shoot || '').split(/[\\/]/).pop() || '_no-shoot', camera: r.camera || '_unknown-camera', topic: r.tag?.keywords?.[0] || '_untagged' };
  return pattern.replace(/\{(\w+)\}/g, (m, k) => k in tokens ? FOLDER_SAFE(tokens[k]) : m);
}
// The preview: every file, where it goes, what moves with it (RAW + JPG + sidecar), clashes and the space needed.
async function planRule(root, rule) {
  const c = db(root);
  const rows = ruleRows(root, rule.match);
  const items = [], used = new Set(), done = new Set();
  let bytes = 0, renamed = 0;
  for (const r of rows) {
    if (done.has(r.rel)) continue;
    const folder = targetFor(rule.target, r);
    // Brothers: same stem in the same folder (RAW and JPG) and its .xmp sidecar move together.
    const dir = path.join(c.root, r.folder || '');
    const siblings = [];
    try { for (const f of await fs.readdir(dir)) if (path.basename(f, path.extname(f)).toLowerCase() === r.stem.toLowerCase()) siblings.push(path.join(r.folder || '', f)); } catch {}
    for (const rel of siblings.length ? siblings : [r.rel]) {
      done.add(rel);
      let to = path.join(folder, path.basename(rel));
      if (path.resolve(to).toLowerCase() === path.resolve(c.root, rel).toLowerCase()) continue;   // already there
      if (used.has(to.toLowerCase()) || fsSync.existsSync(to)) { renamed++; const ext = path.extname(rel); let i = 2; do { to = path.join(folder, `${path.basename(rel, ext)} (${i++})${ext}`); } while (used.has(to.toLowerCase()) || fsSync.existsSync(to)); }
      used.add(to.toLowerCase());
      let size = 0; try { size = (await fs.stat(path.join(c.root, rel))).size; } catch {}
      bytes += size;
      items.push({ from: rel, to, size, folder: folder });
    }
  }
  const folders = new Map(); for (const it of items) folders.set(it.folder, (folders.get(it.folder) || 0) + 1);
  let free = null, sameDrive = true;
  const firstTarget = items[0]?.to;
  if (firstTarget) {
    const drive = path.parse(path.resolve(firstTarget)).root;
    sameDrive = drive.toLowerCase() === path.parse(c.root).root.toLowerCase();
    try { const s = await fs.statfs(drive); free = s.bavail * s.bsize; } catch {}
  }
  const examples = rows.slice(0, 8).map(r => r.rel);
  return { rule, mode: rule.mode, files: items.length, photos: new Set(rows.map(r => `${r.folder}/${r.stem}`.toLowerCase())).size, bytes, free, enoughSpace: sameDrive || free == null || free > bytes * 1.05, sameDrive, renamed, folders: [...folders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40), examples, items };
}
const sha1Of = (file) => new Promise((resolve, reject) => { const h = crypto.createHash('sha1'); fsSync.createReadStream(file).on('error', reject).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))); });
// A move on the same drive is a rename; across drives the copy is checked byte for byte before the original goes.
async function safeMove(from, to, copy = false) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  if (fsSync.existsSync(to)) throw new Error('a file with that name is already there');
  if (!copy) { try { await fs.rename(from, to); return 'moved'; } catch (e) { if (e.code !== 'EXDEV') throw e; } }
  await fs.copyFile(from, to, fsSync.constants.COPYFILE_EXCL);
  const [a, b] = await Promise.all([sha1Of(from), sha1Of(to)]);
  if (a !== b) { await fs.unlink(to).catch(() => {}); throw new Error('the copy did not match the original, so the original was kept'); }
  if (!copy) await fs.unlink(from);
  return copy ? 'copied' : 'moved (checked)';
}
const journals = () => path.join(deps.dataDir, 'photo-moves');
async function applyRule(root, plan, { onProgress, signal } = {}) {
  const c = db(root);
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}_${crypto.randomBytes(3).toString('hex')}`;
  const journal = { id, at: new Date().toISOString(), root: c.root, rule: plan.rule.name, mode: plan.mode, done: [], failed: [] };
  // 5.0: written while the run goes, not only at its end: when the app is closed half-way, what was moved can still be undone.
  // What comes next is written before it is moved (undo looks which of those really went), and when the list cannot be
  // written the run stops: nothing moves that cannot be put back.
  const keep = () => { try { safe.writeJson(path.join(journals(), `${id}.json`), journal, 0); } catch (e) { throw new Error(`Stopped, because the undo list could not be written (${e.message}). What was moved before this can still be put back.`); } };
  const batch = Math.max(10, Math.ceil(plan.items.length / 200));
  let at = 0;
  for (const it of plan.items) {
    if (signal?.aborted) break;
    if (at++ % batch === 0) { journal.next = plan.items.slice(at - 1, at - 1 + batch).map(x => ({ from: path.join(c.root, x.from), to: x.to })); keep(); }
    const from = path.join(c.root, it.from);
    try {
      const how = await safeMove(from, it.to, plan.mode === 'copy');
      journal.done.push({ from, to: it.to, how });
      // The catalogue follows the file when it stays inside the library; outside it, tags stay attached by content.
      const rel = path.relative(c.root, it.to);
      if (plan.mode !== 'copy' && rel && !rel.startsWith('..') && !path.isAbsolute(rel)) { P().moveInCatalog(c, it.from, rel); c.db.prepare('UPDATE shoots SET rel = ? WHERE rel = ?').run(rel, it.from); }
      else if (plan.mode !== 'copy') { c.db.prepare('UPDATE files SET rel = ?, folder = ? WHERE rel = ?').run(path.join('..', path.relative(path.dirname(c.root), it.to)), '_moved-out', it.from); }
    } catch (e) { journal.failed.push({ from, to: it.to, error: e.message }); }
    if ((journal.done.length + journal.failed.length) % 10 === 0) { onProgress?.({ step: 'move', done: journal.done.length + journal.failed.length, total: plan.items.length }); }
  }
  P().bumpVersion?.(c);
  journal.next = [];
  keep();
  return { id, moved: journal.done.length, failed: journal.failed, mode: plan.mode };
}
async function moveHistory() {
  let files = []; try { files = (await fs.readdir(journals())).filter(f => f.endsWith('.json')); } catch {}
  const out = [];
  for (const f of files.sort().reverse().slice(0, 50)) { try { const j = JSON.parse(await fs.readFile(path.join(journals(), f), 'utf8')); out.push({ id: j.id, at: j.at, rule: j.rule, mode: j.mode, files: j.done.length || (j.next || []).length, failed: j.failed.length, undone: !!j.undone }); } catch {} }
  return out;
}
// Puts every file of a run back where it was (copies are removed again, after checking they still match).
async function undoMove(id) {
  const file = path.join(journals(), `${path.basename(id)}.json`);
  const j = JSON.parse(await fs.readFile(file, 'utf8'));
  if (j.undone) throw new Error('That run was already undone.');
  const c = P().catalog(j.root);
  let back = 0; const failed = [], retry = [];
  // 5.0: the app closed during the run: of the ones it was busy with, those that arrived are put back as well.
  const listed = new Set([...j.done, ...j.failed].map(d => d.from));
  for (const n of j.next || []) if (!listed.has(n.from) && fsSync.existsSync(n.to) && (j.mode === 'copy' || !fsSync.existsSync(n.from))) j.done.push({ ...n, how: j.mode === 'copy' ? 'copied' : 'moved' });
  j.next = [];
  for (const d of [...j.done].reverse()) {
    try {
      if (d.how === 'copied') {
        // 5.0: really checked. Before, a copy you had worked on, or the only one left, was deleted with the rest.
        const same = await Promise.all([sha1Of(d.from), sha1Of(d.to)]).then(([a, b]) => a === b, () => false);
        if (!same) { if (fsSync.existsSync(d.to)) failed.push({ file: d.to, error: 'kept: it is no longer the same as the original, or the original is gone' }); continue; }
        await fs.unlink(d.to); back++; continue;
      }
      await safeMove(d.to, d.from);
      const relFrom = path.relative(c.root, d.from), relTo = path.relative(c.root, d.to);
      const inside = relTo && !relTo.startsWith('..') && !path.isAbsolute(relTo);
      if (inside) { P().moveInCatalog(c, relTo, relFrom); db(j.root).db.prepare('UPDATE shoots SET rel = ? WHERE rel = ?').run(relFrom, relTo); }
      else c.db.prepare('UPDATE files SET rel = ?, folder = ? WHERE rel = ?').run(relFrom, path.dirname(relFrom) === '.' ? '' : path.dirname(relFrom), path.join('..', path.relative(path.dirname(c.root), d.to)));
      back++;
    } catch (e) { failed.push({ file: d.to, error: e.message }); if (fsSync.existsSync(d.to)) retry.unshift(d); }
  }
  // 5.0: files that could not go back (open in another program, their place taken) stay listed, so undo can be tried again.
  if (retry.length) j.done = retry; else j.undone = new Date().toISOString();
  j.undoFailed = failed;
  safe.writeJson(file, j, 0);
  return { back, failed };
}

// ---------- 7. reports ----------
async function thumbs(root, rels, size = 260) { const out = {}; for (const rel of rels) out[rel] = await P().thumbnail(root, rel, size).catch(() => ''); return out; }
const h = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// A shoot report as one self-contained page (thumbnails inside), to open, print or save as PDF.
async function shootReport(root, shoot, { platforms = ['instagram-feed', 'instagram-story', 'facebook', 'x', 'threads', 'website'] } = {}) {
  const a = analyseShoot(root, shoot);
  const sets = platforms.map(p => postingSet(root, shoot, p));
  const t = await thumbs(root, a.rows.map(r => r.rel), 220);
  const card = (r, extra = '') => `<figure class="${r.pick ? 'pick' : ''} ${r.reject ? 'reject' : ''}"><img src="${t[r.rel] || ''}" alt=""><figcaption><b>${h(r.name)}</b> · look ${r.look} · ${r.merit}%${extra}${r.reject ? `<br><i>${h(r.why.join('; '))}</i>` : ''}</figcaption></figure>`;
  const css = `body{font:13px "Segoe UI",system-ui,sans-serif;background:#121417;color:#f3f4f6;margin:0;padding:28px}h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 10px;color:#7dd3fc}.sub{color:#9ca3af}.stats{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}.stats div{background:#22252c;border:1px solid #2e323b;border-radius:12px;padding:10px 14px}.stats b{display:block;font-size:18px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}.sheet{grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:6px}figure{margin:0;background:#22252c;border:1px solid #2e323b;border-radius:10px;overflow:hidden}figure img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#181a1f}figcaption{padding:6px 8px;font-size:11px;color:#9ca3af}figure.pick{border-color:#2dd4bf}figure.reject{opacity:.55;border-color:#fb7185}.sheet figcaption{display:none}.set{background:#181a1f;border:1px solid #2e323b;border-radius:14px;padding:12px 14px;margin:10px 0}.warn{color:#fbbf24}table{border-collapse:collapse}td{padding:3px 10px 3px 0}@media print{body{background:#fff;color:#000}figure{break-inside:avoid}}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${h(a.person)} ${h(a.day)} shoot report</title><style>${css}</style></head><body>
<h1>${h(a.person || 'Shoot')} · ${h(a.day || shoot)}</h1><p class="sub">${h(shoot)} · made on this PC by Overwatch, ${new Date().toLocaleString()}</p>
<div class="stats"><div><b>${a.frames}</b>frames</div><div><b>${a.usable}</b>usable</div><div><b>${a.picks}</b>picks</div><div><b>${a.rejects}</b>rejects</div><div><b>${a.looks.length}</b>looks</div><div><b>${a.series}</b>bursts folded</div>${a.minutes != null ? `<div><b>${a.minutes} min</b>shoot length</div>` : ''}</div>
<h2>Looks</h2><table>${a.looks.map(l => `<tr><td>Look ${l.n}</td><td>${l.frames} frames</td><td>${l.picks} picks</td><td>${h(l.genre)}</td><td>${h(l.lighting)}</td></tr>`).join('')}</table>
<h2>Picks</h2><div class="grid">${a.rows.filter(r => r.pick).map(r => card(r)).join('')}</div>
${sets.map(s => `<div class="set"><h2>${h(s.label)} · ${s.items.length} image${s.items.length === 1 ? '' : 's'}${s.size ? ` · ${s.size[0]}×${s.size[1]}` : ''}</h2><div class="grid">${s.items.map(r => card(r, `${s.ratio ? ` · crop keeps ${Math.round(r.crop.keeps * 100)}%` : ''}${r.mature ? ' · <span class="warn">mature</span>' : ''}${r.already ? ` · <span class="warn">posted before (${h(r.already)})</span>` : ''}`)).join('')}</div></div>`).join('')}
<h2>Rejects</h2><div class="grid">${a.rows.filter(r => r.reject).map(r => card(r)).join('') || '<p class="sub">None.</p>'}</div>
<h2>Contact sheet</h2><div class="grid sheet">${a.rows.map(r => card(r)).join('')}</div>
</body></html>`;
  const dir = path.join(deps.dataDir, 'photo-reports');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${FOLDER_SAFE(`${a.person} ${shoot.split(/[\\/]/).pop()}`)}.html`);
  await fs.writeFile(file, html, 'utf8');
  return { file, analysis: { ...a, rows: undefined }, sets: sets.map(s => ({ platform: s.platform, label: s.label, items: s.items.length })) };
}
// The library report: what is new, what waits, what to win back.
function libraryReport(root) {
  const c = db(root), one = (sql, ...a) => Object.values(c.db.prepare(sql).get(...a) || {})[0] || 0;
  const s = P().stats(root);
  const shoots = shootList(root);
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const people = c.db.prepare('SELECT person, COUNT(DISTINCT sha1) AS n FROM people GROUP BY person ORDER BY n DESC').all();
  const postedCount = one('SELECT COUNT(DISTINCT sha1) FROM posted');
  const health = {
    exactExtras: s.exactExtras, exactBytes: s.exactBytes, unreadable: s.files - one('SELECT COUNT(*) FROM files WHERE readable = 1'),
    rawWithoutJpg: one("SELECT COUNT(*) FROM files a WHERE a.raw = 1 AND NOT EXISTS (SELECT 1 FROM files b WHERE b.raw = 0 AND b.folder = a.folder AND lower(b.stem) = lower(a.stem))"),
    jpgWithoutRaw: one("SELECT COUNT(*) FROM files a WHERE a.raw = 0 AND a.folder IN (SELECT folder FROM files WHERE raw = 1) AND NOT EXISTS (SELECT 1 FROM files b WHERE b.raw = 1 AND b.folder = a.folder AND lower(b.stem) = lower(a.stem))"),
    undated: one("SELECT COUNT(*) FROM files WHERE taken = '' OR taken IS NULL"),
    outsideLayout: layoutOf(root) ? one('SELECT COUNT(*) FROM files f LEFT JOIN shoots s ON s.rel = f.rel WHERE s.rel IS NULL') : null
  };
  return { files: s.files, tagged: s.tagged, shoots: shoots.length, newThisWeek: one('SELECT COUNT(*) FROM files WHERE mtime > ?', weekAgo), people: people.slice(0, 50), posted: postedCount, health, recentShoots: shoots.slice(0, 10) };
}

// One photo for the viewer: a large picture (not cached) and everything known about it.
async function view(root, rel) {
  const c = db(root);
  const r = c.db.prepare(`SELECT f.rel, f.name, f.sha1, f.width, f.height, f.camera, f.lens, f.taken, f.bytes, f.raw, t.kind, t.genre, t.score, t.mature, t.data, q.tech, g.stars, g.label, s.shoot, s.day
    FROM files f LEFT JOIN tags t ON t.sha1 = f.sha1 LEFT JOIN quality q ON q.sha1 = f.sha1 LEFT JOIN ratings g ON g.sha1 = f.sha1 LEFT JOIN shoots s ON s.rel = f.rel WHERE f.rel = ?`).get(rel);
  if (!r) throw new Error('That photo is no longer in the library.');
  const im = await P().pictureOf(path.join(c.root, rel), 'large');
  let src = '';
  if (!im.isEmpty()) { const { width } = im.getSize(); src = (width > 1800 ? im.resize({ width: 1800, quality: 'good' }) : im).toDataURL(); }
  const tag = r.data ? JSON.parse(r.data) : {};
  const people = r.sha1 ? c.db.prepare('SELECT DISTINCT person FROM people WHERE sha1 = ?').all(r.sha1).map(x => x.person) : [];
  const tags = r.sha1 ? c.db.prepare('SELECT tag FROM mytags WHERE sha1 = ? ORDER BY tag').all(r.sha1).map(x => x.tag) : [];
  return { src, tags, rel: r.rel, name: r.name, sha1: r.sha1, width: r.width, height: r.height, camera: r.camera, lens: r.lens, taken: r.taken, bytes: r.bytes, raw: !!r.raw,
    kind: r.kind, genre: r.genre, score: r.score, mature: !!r.mature, tech: r.tech, stars: r.stars, label: r.label, shoot: r.shoot, day: r.day, people,
    description: tag.description || tag.alt || '', keywords: tag.keywords || [], memeText: tag.memeText || '' };
}
module.exports = { view, init, parseDay, peopleIn, understandLayout, summariseLayout, applyLayout, layoutOf, setPerson, measure, techScore, measureQuality, rescoreTech, shootList, analyseShoot, PLATFORMS, cropFor, postingSet, markPosted, postedIndex, exportSet, suggestedRating, rate, xmpFor, writeSidecars, rules, saveRule, removeRule, ruleRows, targetFor, planRule, applyRule, safeMove, moveHistory, undoMove, shootReport, libraryReport };
