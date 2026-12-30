// Data sources for analysis: data files and folders, SQLite files, image folders, and SQL servers.
// Local sources (files, folders, SQLite, data extracted from images) are loaded into one in-memory
// SQLite engine per chat so the model can join them with plain SQL. SQL servers are queried directly
// inside read-only transactions.
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { nativeImage, safeStorage } = require('electron');
// Loaded on first use (about 0.1 s at start-up otherwise).
let xlsxLib = null;
const XLSX = new Proxy({}, { get: (_t, k) => (xlsxLib ||= require('xlsx'))[k] });
const Papa = require('papaparse');
const { pdfForModel } = require('./pdf.cjs');
const { groupsByDay } = require('./tool-text.cjs');
const guard = require('./guard.cjs');
const search = require('./search.cjs');

const DATA_EXTENSIONS = new Set(['.csv', '.tsv', '.tab', '.xlsx', '.xlsm', '.xls', '.ods', '.json', '.jsonl', '.ndjson']);
const SQLITE_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3', '.db3']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif']);
const SERVER_TYPES = { postgres: 'PostgreSQL', mysql: 'MySQL / MariaDB', mssql: 'SQL Server' };
const DEFAULT_PORTS = { postgres: 5432, mysql: 3306, mssql: 1433 };
const MAX_FILE_BYTES = 300 * 1024 * 1024;
const MAX_TABLE_ROWS = 2_000_000;
const RESULT_ROWS = 1000;

let sources = [];
let persist = async () => {};
let deps = {};
const engines = new Map();       // cache key -> { db, tables, aliases }
const pools = new Map();         // source id -> server pool
const extractVersion = new Map(); // chat id -> changes so far, so a replaced table rebuilds the engine
const extracted = new Map();     // chat id -> [{ name, columns, rows, from }]

// ---------- chat tables kept with the chat ----------
// Tables made in a chat (API results, flow steps, data read from images) are saved to chat-tables/<chat id>.json
// in the data folder, so they are still there after a restart. They load the first time the chat uses data again,
// are deleted with the chat, and are not kept when "Keep API and image tables" is off (Settings → Features).
const TABLES_MAX_BYTES = 50 * 1024 * 1024;
const tablesLoaded = new Set();
const tablesSaving = new Map();
const keepTables = () => !!deps.tablesDir && deps.keepTables?.() !== false;
function tablesFile(chatId) { return path.join(deps.tablesDir, `${String(chatId).replace(/[^\w-]/g, '').slice(0, 80)}.json`); }
async function loadChatTables(chatId) {
  if (!chatId || tablesLoaded.has(chatId)) return;
  tablesLoaded.add(chatId);
  if (!keepTables()) return;
  let saved;
  try { saved = JSON.parse(await fs.readFile(tablesFile(chatId), 'utf8')); } catch { return; }
  const valid = (Array.isArray(saved?.tables) ? saved.tables : []).filter(t => t && typeof t.name === 'string' && Array.isArray(t.columns) && Array.isArray(t.rows));
  if (!valid.length) return;
  // Anything made since the app started wins over the saved copy of a table with the same name.
  const current = extracted.get(chatId) || [];
  extracted.set(chatId, [...valid.filter(t => !current.some(c => c.name === t.name)), ...current]);
  extractVersion.set(chatId, (extractVersion.get(chatId) || 0) + 1);
}
function saveChatTables(chatId) {
  if (!chatId || !keepTables()) return Promise.resolve();
  const run = async () => {
    const tables = [...(extracted.get(chatId) || [])];
    // Over the size cap, the oldest tables are left out of the saved copy (they stay usable until the app closes).
    let text = JSON.stringify({ version: 1, savedAt: Date.now(), tables });
    while (tables.length > 1 && Buffer.byteLength(text) > TABLES_MAX_BYTES) { tables.shift(); text = JSON.stringify({ version: 1, savedAt: Date.now(), tables, trimmed: true }); }
    if (Buffer.byteLength(text) > TABLES_MAX_BYTES) return;
    await fs.mkdir(deps.tablesDir, { recursive: true });
    const file = tablesFile(chatId), temp = `${file}.tmp`;
    await fs.writeFile(temp, text, 'utf8');
    await fs.rename(temp, file);
  };
  const next = (tablesSaving.get(chatId) || Promise.resolve()).then(run).catch(() => {});
  tablesSaving.set(chatId, next);
  next.then(() => { if (tablesSaving.get(chatId) === next) tablesSaving.delete(chatId); });
  return next;
}
// One chat's saved tables, or all of them (when the switch is turned off or all chats are cleared).
async function forgetSavedTables(chatId) {
  if (!deps.tablesDir) return;
  if (chatId) { await tablesSaving.get(chatId); await fs.rm(tablesFile(chatId), { force: true }).catch(() => {}); return; }
  await Promise.all([...tablesSaving.values()]);
  await fs.rm(deps.tablesDir, { recursive: true, force: true }).catch(() => {});
}
function savedTablesUsage() {
  return fs.readdir(deps.tablesDir || '').then(async files => {
    let bytes = 0, chats = 0;
    for (const f of files.filter(f => f.endsWith('.json'))) { const st = await fs.stat(path.join(deps.tablesDir, f)).catch(() => null); if (st) { bytes += st.size; chats++; } }
    return { chats, bytes };
  }).catch(() => ({ chats: 0, bytes: 0 }));
}

function init(options) {
  if (options.knowledgeDir) { try { search.open(options.knowledgeDir); } catch {} }
  sources = Array.isArray(options.saved) ? options.saved.filter(s => s && s.id && s.type) : [];
  persist = options.save;
  deps = options;
  // 5.0: a password an older version kept as readable text is encrypted now.
  const old = sources.filter(s => s.passwordPlain);
  if (old.length && safeStorage?.isEncryptionAvailable?.()) {
    for (const s of old) { Object.assign(s, encryptPassword(s.passwordPlain)); delete s.passwordPlain; }
    Promise.resolve(persist?.(sources)).catch(() => {});
  }
}

// ---------- source registry ----------
function slug(text, fallback = 'data') {
  const value = String(text || '').toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return /^[a-z_]/.test(value) ? value : `${fallback}_${value || '1'}`;
}
function uniqueKey(base, taken) {
  let key = base, n = 2;
  while (taken.has(key)) key = `${base}_${n++}`;
  taken.add(key);
  return key;
}
function isLocal(source) { return ['file', 'folder', 'sqlite'].includes(source.type); }
function publicSource(source) {
  const { passwordEnc, passwordPlain, content, docs, ...rest } = source;
  return { ...rest, scope: source.scope === 'global' ? 'global' : 'chat', hasPassword: !!(passwordEnc || passwordPlain), typeLabel: typeLabel(source), chars: (content || docs || '').length };
}
function typeLabel(source) {
  if (source.type === 'photos') return 'Photo library';
  if (source.type === 'file') return path.extname(source.path).slice(1).toUpperCase() + ' file';
  if (source.type === 'folder') return 'Folder of data files';
  if (source.type === 'sqlite') return 'SQLite database';
  if (source.type === 'images') return 'Image folder';
  if (source.type === 'note') return 'Note';
  if (source.type === 'doc') return path.extname(source.path).slice(1).toUpperCase() + ' document';
  if (source.type === 'api') return 'REST API';
  return SERVER_TYPES[source.type] || source.type;
}
function list() { return sources.map(publicSource); }
function byId(id) { const source = sources.find(s => s.id === id); if (!source) throw new Error('That data source no longer exists.'); return source; }
async function addSource(fields) {
  const taken = new Set(sources.map(s => s.key).concat('local'));
  const source = { id: crypto.randomUUID(), created: Date.now(), ...fields };
  source.key = uniqueKey(slug(source.name, source.type), taken);
  sources.push(source);
  await persist(sources);
  return publicSource(source);
}
async function addPaths(paths) {
  const added = [];
  for (const target of paths) {
    const stat = await fs.stat(target).catch(() => null);
    if (!stat) continue;
    const ext = path.extname(target).toLowerCase();
    const existing = sources.find(s => s.path && path.resolve(s.path) === path.resolve(target));
    if (existing) { added.push(publicSource(existing)); continue; }
    if (stat.isDirectory()) added.push(await addSource({ type: 'folder', name: path.basename(target), path: target }));
    else if (DATA_EXTENSIONS.has(ext)) added.push(await addSource({ type: 'file', name: path.basename(target, ext), path: target }));
    else if (SQLITE_EXTENSIONS.has(ext)) added.push(await addSource({ type: 'sqlite', name: path.basename(target, ext), path: target }));
    else if (DOC_EXTENSIONS.has(ext)) added.push(await addSource({ type: 'doc', name: path.basename(target, ext), path: target }));   // PDFs and text documents become knowledge
  }
  return added;
}
// A photo library (scanned, de-duplicated, tagged and sorted by electron/photos.cjs).
async function addPhotoLibrary(folder) {
  const existing = sources.find(s => s.type === 'photos' && path.resolve(s.path) === path.resolve(folder));
  return existing ? publicSource(existing) : addSource({ type: 'photos', name: path.basename(folder), path: folder });
}
async function addImageFolder(folder) {
  const existing = sources.find(s => s.type === 'images' && path.resolve(s.path) === path.resolve(folder));
  return existing ? publicSource(existing) : addSource({ type: 'images', name: path.basename(folder), path: folder });
}
function encryptPassword(password) {
  if (!password) return {};
  // 5.0: never as readable text in the settings file (mail, GitHub and Meta already refused this).
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is not available, so the password or key cannot be stored safely.');
  return { passwordEnc: safeStorage.encryptString(password).toString('base64') };
}
function passwordOf(source) {
  if (source.passwordEnc) return safeStorage.decryptString(Buffer.from(source.passwordEnc, 'base64'));
  return source.passwordPlain || '';
}
function serverFields(input) {
  if (!SERVER_TYPES[input.type]) throw new Error('Choose a database type.');
  const host = String(input.host || '').trim();
  if (!host) throw new Error('Enter the server name or IP address.');
  const port = input.port ? Number(input.port) : DEFAULT_PORTS[input.type];
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The port must be a number between 1 and 65535.');
  return {
    type: input.type, host, port,
    database: String(input.database || '').trim(), user: String(input.user || '').trim(),
    ssl: !!input.ssl, trustCert: input.trustCert !== false,
    name: String(input.name || '').trim() || `${input.database || host}`
  };
}
async function saveServer(input) {
  const fields = serverFields(input);
  if (input.id) {
    const source = byId(input.id);
    Object.assign(source, fields);
    if (input.password) { delete source.passwordEnc; delete source.passwordPlain; Object.assign(source, encryptPassword(input.password)); }
    await closePool(source.id);
    await persist(sources);
    return publicSource(source);
  }
  return addSource({ ...fields, ...encryptPassword(input.password) });
}
async function testServer(input) {
  const fields = serverFields(input);
  const existing = input.id ? sources.find(s => s.id === input.id) : null;
  const temp = { id: `test-${crypto.randomUUID()}`, ...fields, passwordPlain: input.password || (existing ? passwordOf(existing) : '') };
  try {
    const schema = await serverSchema(temp);
    return { ok: true, tables: schema.tables.length };
  } catch (error) {
    return { ok: false, error: friendlyServerError(error, temp) };
  } finally { await closePool(temp.id); }
}
async function remove(id) {
  sources = sources.filter(s => s.id !== id);
  await closePool(id);
  try { search.forget(id); } catch {}
  for (const [key, engine] of engines) if (engine.sourceIds.includes(id)) dropEngine(key);
  await persist(sources);
  return true;
}
async function rename(id, name) {
  const source = byId(id);
  source.name = String(name || '').trim().slice(0, 80) || source.name;
  await persist(sources);
  return publicSource(source);
}

// ---------- parsing ----------
function decodeText(buffer) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { text = new TextDecoder('windows-1252').decode(buffer); }
  return text.replace(/^﻿/, '');
}
function cleanHeaders(raw, width) {
  const seen = new Set();
  return Array.from({ length: width }, (_, i) => {
    let name = String(raw[i] ?? '').replace(/\s+/g, ' ').trim() || `column_${i + 1}`;
    let unique = name, n = 2;
    while (seen.has(unique.toLowerCase())) unique = `${name}_${n++}`;
    seen.add(unique.toLowerCase());
    return unique;
  });
}
function headerRowIndex(rows) {
  // Spreadsheets often start with a title or blank rows; use the fullest of the first 10 rows as the header.
  let best = 0, bestCount = -1;
  rows.slice(0, 10).forEach((row, i) => {
    const count = row.filter(v => v !== null && v !== undefined && String(v).trim() !== '').length;
    if (count > bestCount) { best = i; bestCount = count; }
  });
  return best;
}
function tableFromMatrix(rows, name, from) {
  rows = rows.filter(r => Array.isArray(r) && r.some(v => v !== null && v !== undefined && String(v).trim() !== ''));
  if (!rows.length) return null;
  const headerAt = headerRowIndex(rows);
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);   // 5.0: Math.max(...rows) fails on very long sheets
  const columns = cleanHeaders(rows[headerAt], width);
  const body = rows.slice(headerAt + 1, headerAt + 1 + MAX_TABLE_ROWS).map(r => Array.from({ length: width }, (_, i) => r[i] ?? null));
  return { name, columns, rows: body, from, truncated: rows.length - headerAt - 1 > MAX_TABLE_ROWS };
}
function excelDate(serial, format = '') {
  // Date-only formats give plain dates, even if the stored value carries a stray time fraction.
  const hasTime = /[hs]|AM\/PM/i.test(String(format).replace(/"[^"]*"|\[[^\]]*\]/g, ''));
  const d = XLSX.SSF.parse_date_code(hasTime ? serial : Math.floor(serial + 0.02));   // 5.0: rounding made 15:00 the next day; the half hour covers midnights that are a little off
  if (!d) return serial;
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${d.y}-${pad(d.m)}-${pad(d.d)}`;
  return hasTime && (d.H || d.M || d.S) ? `${date} ${pad(d.H)}:${pad(d.M)}:${pad(Math.floor(d.S))}` : date;
}
function sheetMatrix(sheet, from1904 = false) {   // 5.0: workbooks made on an old Mac count their days from 1904
  if (!sheet['!ref']) return [];
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const rows = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (!cell || cell.v === undefined) { row.push(null); continue; }
      if (cell.t === 'n' && cell.z && XLSX.SSF.is_date(cell.z)) row.push(excelDate(cell.v + (from1904 ? 1462 : 0), cell.z));
      else if (cell.t === 'd') row.push(cell.v.toISOString().slice(0, 10));
      else if (cell.t === 'e') row.push(null);
      else row.push(cell.v);
    }
    rows.push(row);
  }
  return rows;
}
function flatten(value, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(value || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && prefix.split('.').length < 3) flatten(v, key, out);
    else out[key] = Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v) : v;
  }
  return out;
}
function tableFromObjects(items, name, from) {
  const records = items.filter(i => i && typeof i === 'object').map(i => flatten(i));
  if (!records.length) return null;
  const columns = [...new Set(records.flatMap(r => Object.keys(r)))];
  return tableFromMatrix([columns, ...records.map(r => columns.map(c => r[c] ?? null))], name, from);
}
async function parseDataFile(filePath) {
  const stat = await fs.stat(filePath);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`${path.basename(filePath)} is ${Math.round(stat.size / 1048576)} MB. Files up to 300 MB can be analysed; split it or use a database.`);
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath, ext);
  const buffer = await fs.readFile(filePath);
  if (['.csv', '.tsv', '.tab'].includes(ext)) {
    const parsed = Papa.parse(decodeText(buffer), { skipEmptyLines: 'greedy', ...(ext !== '.csv' ? { delimiter: '\t' } : {}) });
    return [tableFromMatrix(parsed.data, base, path.basename(filePath))].filter(Boolean);
  }
  if (['.json', '.jsonl', '.ndjson'].includes(ext)) {
    const text = decodeText(buffer);
    let items;
    if (ext === '.json') {
      const data = JSON.parse(text);
      items = Array.isArray(data) ? data : Object.values(data).find(v => Array.isArray(v)) || [data];
    } else items = text.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l));
    if (items.length && !items.some(i => i && typeof i === 'object')) items = items.map(value => ({ value }));
    return [tableFromObjects(items, base, path.basename(filePath))].filter(Boolean);
  }
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellNF: true, dense: false });
  const tables = workbook.SheetNames.map(sheetName => tableFromMatrix(sheetMatrix(workbook.Sheets[sheetName], !!workbook.Workbook?.WBProps?.date1904), workbook.SheetNames.length > 1 ? `${base}_${sheetName}` : base, `${path.basename(filePath)} › ${sheetName}`));
  return tables.filter(Boolean);
}
// Reading a spreadsheet from a project folder: its sheets as rows the model can read (it is not a text file).
const SPREADSHEETS = new Set(['.xlsx', '.xlsm', '.xls', '.ods']);
function isSpreadsheet(filePath) { return SPREADSHEETS.has(path.extname(String(filePath)).toLowerCase()); }
async function spreadsheetPreview(filePath, maxRows = 40) {
  const tables = await parseDataFile(filePath);
  if (!tables.length) return `${path.basename(filePath)} has no data in it.`;
  const cell = (v) => v === null || v === undefined ? '' : String(v).replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 80);
  const parts = tables.slice(0, 5).map(t => {
    const names = t.columns.map(c => c.name ?? c);
    return [`Sheet ${t.from} — ${t.rows.length} rows, columns: ${names.join(', ')}`, `| ${names.map(cell).join(' | ')} |`, ...t.rows.slice(0, maxRows).map(r => `| ${r.map(cell).join(' | ')} |`), t.rows.length > maxRows ? `… ${t.rows.length - maxRows} more rows` : ''].filter(Boolean).join('\n');
  });
  return `${parts.join('\n\n')}${tables.length > 5 ? `\n\n… and ${tables.length - 5} more sheets` : ''}\n\nThese are the first rows only. To total, filter or chart the whole file, tell the user to add it with Data in the message box, so it can be queried with SQL.`;
}
async function dataFilesIn(folder, depth = 0, out = []) {
  if (depth > 2 || out.length >= 60) return out;
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.startsWith('~$')) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await dataFilesIn(full, depth + 1, out);
    else if (DATA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(full);
    if (out.length >= 60) break;
  }
  return out;
}

// ---------- local SQLite engine ----------
function quoteId(name) { return `"${String(name).replace(/"/g, '""')}"`; }
function inferType(values) {
  let integer = true, real = true, any = false;
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    any = true;
    if (typeof v === 'number') { if (!Number.isInteger(v)) integer = false; continue; }
    if (typeof v === 'boolean') { real = integer = false; break; }
    const s = String(v).trim();
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s) || /^[-+]?0\d/.test(s)) { integer = real = false; break; }
    if (!/^[-+]?\d+$/.test(s) || !Number.isSafeInteger(Number(s))) integer = false;
  }
  if (!any) return 'TEXT';
  return integer ? 'INTEGER' : real ? 'REAL' : 'TEXT';
}
function convert(value, type) {
  if (value === null || value === undefined || value === '') return null;
  if (type === 'INTEGER' || type === 'REAL') return Number(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString();
  return String(value);
}
function loadTable(db, table, taken) {
  const name = uniqueKey(slug(table.name, 't'), taken);
  const types = table.columns.map((_, i) => inferType(table.rows.map(r => r[i])));
  db.exec(`CREATE TABLE ${quoteId(name)} (${table.columns.map((c, i) => `${quoteId(c)} ${types[i]}`).join(', ')})`);
  const insert = db.prepare(`INSERT INTO ${quoteId(name)} VALUES (${table.columns.map(() => '?').join(', ')})`);
  db.exec('BEGIN');
  try { for (const row of table.rows) insert.run(...row.map((v, i) => convert(v, types[i]))); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
  return { name, from: table.from, rows: table.rows.length, truncated: table.truncated, columns: table.columns.map((c, i) => ({ name: c, type: types[i] })) };
}
async function sourceStamp(source) {
  if (source.type === 'folder') {
    const files = await dataFilesIn(source.path);
    const stats = await Promise.all(files.map(f => fs.stat(f).then(s => `${f}:${s.mtimeMs}`).catch(() => f)));
    return stats.join(',');
  }
  const stat = await fs.stat(source.path).catch(() => null);
  return stat ? String(stat.mtimeMs) : 'missing';
}
function dropEngine(key) { try { engines.get(key)?.db.close(); } catch {} engines.delete(key); }
async function localEngine(localSources, chatId = '', onProgress = () => {}) {
  await loadChatTables(chatId);
  const stamps = await Promise.all(localSources.map(sourceStamp));
  const extras = extracted.get(chatId) || [];
  const key = `${chatId}|${localSources.map((s, i) => `${s.id}@${stamps[i]}`).join('|')}|x${extras.length}.${extractVersion.get(chatId) || 0}`;
  if (engines.has(key)) { const engine = engines.get(key); engines.delete(key); engines.set(key, engine); return engine; }
  for (const [oldKey] of engines) if (oldKey.startsWith(`${chatId}|`)) dropEngine(oldKey);
  const db = new DatabaseSync(':memory:');
  const taken = new Set(['main', 'temp']);
  const tables = [];
  const problems = [];
  for (const source of localSources) {
    try {
      if (source.type === 'sqlite') {
        const alias = uniqueKey(slug(source.name, 'db'), taken);
        // 5.0: SQLite makes an empty file when the database is not there (moved, a drive that is not connected).
        if (!(await fs.stat(source.path).catch(() => null))?.isFile()) throw new Error('The database file is not there any more.');
        db.exec(`ATTACH DATABASE '${source.path.replace(/'/g, "''")}' AS ${quoteId(alias)}`);
        const names = db.prepare(`SELECT name FROM ${quoteId(alias)}.sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map(r => r.name);
        for (const name of names.slice(0, 200)) {
          const columns = db.prepare(`PRAGMA ${quoteId(alias)}.table_info(${quoteId(name)})`).all().map(c => ({ name: c.name, type: c.type || 'ANY' }));
          let rows = null;
          try { rows = db.prepare(`SELECT COUNT(*) AS n FROM ${quoteId(alias)}.${quoteId(name)}`).get().n; } catch {}
          tables.push({ name: `${alias}.${name}`, from: `${path.basename(source.path)}`, rows, columns, sourceId: source.id });
        }
        continue;
      }
      const files = source.type === 'folder' ? await dataFilesIn(source.path) : [source.path];
      for (const file of files) {
        onProgress(`Loading ${path.basename(file)}…`);
        for (const table of await parseDataFile(file)) tables.push({ ...loadTable(db, table, taken), sourceId: source.id });
      }
    } catch (error) { problems.push(`${source.name}: ${error.message}`); }
  }
  for (const extra of extras) tables.push({ ...loadTable(db, extra, taken), sourceId: 'images' });
  db.exec('PRAGMA query_only = ON');   // 5.0: SQLite itself refuses to write from here on, also in your own database files
  const engine = { db, tables, problems, sourceIds: localSources.map(s => s.id), key };
  engines.set(key, engine);
  while (engines.size > 5) dropEngine(engines.keys().next().value);
  return engine;
}

// ---------- read-only guard ----------
// 5.0: read once from left to right, as the database does: whichever opens first (a text, a name in "…" or […], a
// comment) runs to its own end. Before, comments went first, so two dashes inside a text hid the rest of the query.
// The databases do not agree on what opens a name or a comment (`…` in MySQL and SQLite, a ]] inside […] in SQL
// Server, -- without a space in MySQL), and a quote inside such a name could hide a DELETE. So each is read its own
// way. names: false also blanks the names.
const TEXT_ = `'(?:[^']|'')*'`, COMMENTS = '--[^\\n\\r]*|/\\*[\\s\\S]*?\\*/';
const READS_AS = {
  mssql: new RegExp(`${TEXT_}|"(?:[^"]|"")*"|\\[(?:[^\\]]|\\]\\])*\\]|${COMMENTS}`, 'g'),
  sqlite: new RegExp(`${TEXT_}|"(?:[^"]|"")*"|\`(?:[^\`]|\`\`)*\`|\\[[^\\]]*\\]|${COMMENTS}`, 'g'),
  // Not known yet (a view being saved): checked again for the real database before it runs. A [ straight before a text
  // is a Postgres list, not a name.
  any: new RegExp(`${TEXT_}|"(?:[^"]|"")*"|\`(?:[^\`]|\`\`)*\`|\\[(?!\\s*')[^\\]]*\\]|${COMMENTS}`, 'g'),
  postgres: new RegExp(`${TEXT_}|"(?:[^"]|"")*"|${COMMENTS}`, 'g'),
  mysql: new RegExp(`${TEXT_}|"(?:[^"]|"")*"|\`(?:[^\`]|\`\`)*\`|--(?=[\\s\\x00-\\x1f]|$)[^\\n\\r]*|/\\*[\\s\\S]*?\\*/`, 'g')
};
const kindOf = (type) => READS_AS[type] ? type : type ? 'sqlite' : 'any';
function stripStringsAndComments(sql, kind = 'any', names = true) {
  return sql.replace(READS_AS[kind], (m) => {
    if (m[0] === "'") return "''";
    if (/["`[]/.test(m[0])) return names ? m : ' x ';
    if (m.startsWith('/*!') || m.slice(2).includes('/*')) throw new Error('For safety, a query cannot hold a comment inside a comment, or one that starts with /*!. Leave the comments out.');
    return ' ';
  });
}
const NEVER = /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|exec|execute|attach|detach|vacuum|call|into|copy|load_file|pg_read_file|pg_sleep|xp_cmdshell|openrowset|opendatasource|openquery|lo_import|lo_export|set)\b/i;
// Functions that change something, stop other people's work, read the server's own files or reach another server: a
// read-only transaction does not hold these back. Only as a call, so a column may have the same name.
const NEVER_CALL = /\b(pg_read_binary_file|pg_ls_\w+|pg_stat_file|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_(?:try_)?advisory\w*|pg_switch_wal|pg_logical\w*|pg_(?:create|drop)\w*|pg_sleep\w*|dblink\w*|query_to_xml\w*|cursor_to_xml\w*|(?:database|schema|table)_to_xml\w*|set_config|setval|nextval|lo_\w+|sleep|benchmark|get_lock|release_(?:all_)?locks?|master_pos_wait|load_extension|writefile|readfile)["`\]]?\s*\(/i;
// SQL Server needs no ; between statements, so a second one can simply follow the SELECT. These are its reserved words
// (never the plain name of a column) and its procedures.
const NEVER_MSSQL = /\b(shutdown|kill|backup|restore|dbcc|waitfor|reconfigure|deny|commit|rollback|begin|checkpoint|revert|save|setuser|declare|print|raiserror|writetext|updatetext|readtext|bulk|goto|while|if|return|use(?!\s+(?:hint|plan)\b)|(?:enable|disable)\s+trigger|(?:sp|xp)_\w+)\b/i;
function readOnlySql(sql, type = '') {
  // Small models wrap SQL in ```sql fences, a "sql" label or brackets; unwrap before checking.
  const text = String(sql || '').trim().replace(/^```\s*(sql)?\s*/i, '').replace(/```\s*$/, '').replace(/^sql\s*:?\s+(?=(select|with)\b)/i, '').trim().replace(/;\s*$/g, '').trim();
  if (!text) throw new Error('The query is empty.');
  // 5.0: databases do not agree on a quote after a backslash, $$…$$ or # before a quote. With one of those, everything
  // is checked as it stands, texts too.
  const odd = /\\['"`]|\$[^\s$]*\$|#[^\n]*['"`]/.test(text);
  const kind = kindOf(type), bare = odd ? text : stripStringsAndComments(text, kind);
  if (bare.includes(';')) throw new Error('Run one statement at a time (remove the extra semicolons).');
  if (!/^[\s(]*(select|with|values|pragma\s+(\w+\.)?table_info|explain|show|describe|desc)\b/i.test(bare)) throw new Error('Only read-only queries are allowed here: SELECT or WITH … SELECT.');
  const banned = bare.match(NEVER) || bare.match(NEVER_CALL) || (kind === 'mssql' && (odd ? text : stripStringsAndComments(text, kind, false)).match(NEVER_MSSQL));
  if (banned) throw new Error(`For safety, queries cannot use ${banned[1].toUpperCase()}. Only reading data is allowed.`);
  return text;
}
function isSelect(sql, kind) { return /^\s*(select|with|values)\b/i.test(stripStringsAndComments(sql, kind)); }

// ---------- query helpers ----------
function plain(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().replace('T', ' ').replace(/\.000Z$|Z$/, '');
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `<binary ${value.length} bytes>`;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}
function queryLocal(engine, sql, limit = RESULT_ROWS) {
  const started = Date.now();
  const statement = engine.db.prepare(readOnlySql(sql, 'sqlite'));
  const columns = statement.columns().map(c => c.name);
  if (typeof statement.setReturnArrays === 'function') statement.setReturnArrays(true);
  const rows = [];
  let truncated = false;
  for (const row of statement.iterate()) {
    if (rows.length >= limit) { truncated = true; break; }
    rows.push((Array.isArray(row) ? row : columns.map(c => row[c])).map(plain));
  }
  return { columns, rows, truncated, ms: Date.now() - started };
}
function serverConfig(source) {
  const password = passwordOf(source);
  if (source.type === 'postgres') return { host: source.host, port: source.port, database: source.database || undefined, user: source.user, password, ssl: source.ssl ? { rejectUnauthorized: !source.trustCert } : false, connectionTimeoutMillis: 8000, max: 2, idleTimeoutMillis: 60000 };
  if (source.type === 'mysql') return { host: source.host, port: source.port, database: source.database || undefined, user: source.user, password, ssl: source.ssl ? { rejectUnauthorized: !source.trustCert } : undefined, connectTimeout: 8000, connectionLimit: 2, dateStrings: true, decimalNumbers: true, supportBigNumbers: true, multipleStatements: false };
  const [server, instanceName] = source.host.split('\\');
  return { server, ...(instanceName ? {} : { port: source.port }), database: source.database || undefined, user: source.user, password, connectionTimeout: 8000, requestTimeout: 60000, pool: { max: 2, idleTimeoutMillis: 60000 }, options: { encrypt: source.ssl, trustServerCertificate: source.trustCert, ...(instanceName ? { instanceName } : {}) } };
}
async function poolFor(source) {
  await deps.privacy?.check(source.host, 'connector');
  if (pools.has(source.id)) return pools.get(source.id);
  // 5.0: two queries at once wait for the same connection; before, each made its own and one stayed open for ever.
  if (!opening.has(source.id)) opening.set(source.id, openPool(source).finally(() => opening.delete(source.id)));
  return opening.get(source.id);
}
const opening = new Map();
async function openPool(source) {
  let pool;
  if (source.type === 'postgres') {
    const pg = require('pg');
    pg.types.setTypeParser(1700, v => v === null ? null : Number(v));
    pg.types.setTypeParser(20, v => Number.isSafeInteger(Number(v)) ? Number(v) : v);
    // 5.0: days and times exactly as the server gives them. Turned into a moment first, a day became the day before
    // (midnight here is 22:00 UTC), and times moved two hours.
    for (const oid of [1082, 1114, 1184]) pg.types.setTypeParser(oid, v => v);
    pool = new pg.Pool(serverConfig(source));
    pool.on('error', () => {});
  } else if (source.type === 'mysql') {
    pool = require('mysql2/promise').createPool(serverConfig(source));
  } else {
    const mssql = require('mssql');
    pool = new mssql.ConnectionPool(serverConfig(source));
    pool.on('error', () => {});   // 5.0: a server that restarts must not stop the app
    await pool.connect();
  }
  pools.set(source.id, pool);
  return pool;
}
async function closePool(id) {
  const pool = pools.get(id);
  pools.delete(id);
  try { await pool?.end?.(); await pool?.close?.(); } catch {}
}
function friendlyServerError(error, source) {
  const code = error.code || error.originalError?.code || '';
  const message = error.message || String(error);
  const where = `${source.host}${source.port && !source.host.includes('\\') ? `:${source.port}` : ''}`;
  if (/ECONNREFUSED|ESOCKET|Could not connect/.test(code + message)) return `Nothing is listening at ${where}. Check the server name and port, that the database service is running, and that its firewall allows the port.`;
  if (/ENOTFOUND|EAI_AGAIN/.test(code + message)) return `The server name “${source.host}” was not found. Check the spelling, or use its IP address.`;
  if (/ETIMEOUT|ETIMEDOUT|timeout/i.test(code + message)) return `No answer from ${where} in time. A firewall may be blocking the port, or the server is offline.${source.type === 'mssql' ? ' For SQL Server, enable TCP/IP in SQL Server Configuration Manager; for a named instance (SERVER\\SQLEXPRESS) the SQL Server Browser service must run.' : ''}`;
  if (/password|login failed|authentication|Access denied/i.test(message)) return `The server refused the login for user “${source.user}”. Check the user name and password. (${message})`;
  if (/self.signed|certificate/i.test(message)) return `${message}. Turn on “Trust the server certificate” for servers with a self-signed certificate.`;
  return message;
}
async function queryServer(source, sql, limit = RESULT_ROWS) {
  const text = readOnlySql(sql, source.type);
  const started = Date.now();
  const pool = await poolFor(source);
  const wrap = isSelect(text, kindOf(source.type));
  try {
    if (source.type === 'postgres') {
      const client = await pool.connect();
      try {
        await client.query('BEGIN TRANSACTION READ ONLY');
        await client.query("SET LOCAL statement_timeout = '60s'");
        const result = await client.query({ text: wrap ? `SELECT * FROM (${text}) AS q LIMIT ${limit + 1}` : text, rowMode: 'array' });
        return finish(result.fields.map(f => f.name), result.rows);
      } finally { await client.query('ROLLBACK').catch(() => {}); client.release(); }
    }
    if (source.type === 'mysql') {
      const connection = await pool.getConnection();
      try {
        await connection.query('START TRANSACTION READ ONLY');
        await connection.query('SET SESSION MAX_EXECUTION_TIME = 60000').catch(() => {});
        let rows, fields;
        try { [rows, fields] = await connection.query({ sql: wrap ? `SELECT * FROM (${text}) AS q LIMIT ${limit + 1}` : text, rowsAsArray: true }); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; [rows, fields] = await connection.query({ sql: text, rowsAsArray: true }); }
        return finish((fields || []).map(f => f.name), rows);
      } finally { await connection.query('ROLLBACK').catch(() => {}); connection.release(); }
    }
    const mssql = require('mssql');
    const transaction = new mssql.Transaction(pool);
    await transaction.begin(mssql.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      const request = new mssql.Request(transaction);
      request.arrayRowMode = true;
      const result = await request.query(`SET ROWCOUNT ${limit + 1}; ${text}`);
      const columns = (result.columns?.[0] || []).map(c => c.name);
      return finish(columns, result.recordset || []);
    } finally { await transaction.rollback().catch(() => {}); }
  } catch (error) {
    if (/ECONN|ETIMEOUT|ENOTFOUND|socket|closed/i.test(`${error.code} ${error.message}`)) await closePool(source.id);
    throw new Error(friendlyServerError(error, source));
  }
  function finish(columns, rows) {
    const truncated = rows.length > limit;
    return { columns, rows: rows.slice(0, limit).map(r => r.map(plain)), truncated, ms: Date.now() - started };
  }
}
async function serverSchema(source) {
  const schemaSql = {
    postgres: `SELECT c.table_schema, c.table_name, c.column_name, c.data_type FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE c.table_schema NOT IN ('pg_catalog','information_schema') ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
    mysql: `SELECT table_schema, table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = DATABASE() ORDER BY table_name, ordinal_position`,
    mssql: `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`
  }[source.type];
  const result = await queryServer(source, schemaSql, 20000);
  const tables = new Map();
  for (const [schema, table, column, type] of result.rows) {
    const name = source.type === 'mysql' ? table : (schema === 'public' || schema === 'dbo' ? table : `${schema}.${table}`);
    if (!tables.has(name)) tables.set(name, { name, columns: [], rows: null });
    tables.get(name).columns.push({ name: column, type });
  }
  return { dialect: SERVER_TYPES[source.type], tables: [...tables.values()] };
}

// ---------- images ----------
async function imagesIn(folder, depth = 0, out = []) {
  if (depth > 2 || out.length >= 2000) return out;
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await imagesIn(full, depth + 1, out);
    else if (IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}
async function listImages(source) {
  const files = await imagesIn(source.path);
  const items = await Promise.all(files.map(async file => {
    const stat = await fs.stat(file).catch(() => null);
    return { file: path.relative(source.path, file).replace(/\\/g, '/'), size: stat?.size || 0, modified: stat ? new Date(stat.mtimeMs).toISOString().slice(0, 16).replace('T', ' ') : '' };
  }));
  return items.sort((a, b) => a.file.localeCompare(b.file));
}
function imagePath(source, relative) {
  const target = path.resolve(source.path, String(relative || ''));
  const rel = path.relative(path.resolve(source.path), target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`“${relative}” is not an image in ${source.name}.`);
  return target;
}
function imageForModel(file) {
  let image = nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new Error(`${path.basename(file)} could not be opened as an image.`);
  const { width, height } = image.getSize();
  const longest = Math.max(width, height);
  if (longest > 1600) image = image.resize(width >= height ? { width: 1600, quality: 'good' } : { height: 1600, quality: 'good' });
  return image.toJPEG(85).toString('base64');
}
async function askVision(model, prompt, image, signal, format) {
  const response = await deps.ollamaFetch('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: prompt, images: [image] }], options: { temperature: 0 }, ...(format ? { format } : {}) })
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).message?.content || '';
}
async function pickImageFiles(source, files, cap) {
  const chosen = Array.isArray(files) && files.length ? files.map(f => imagePath(source, f)) : await imagesIn(source.path);
  if (!chosen.length) throw new Error(`${source.name} has no images (JPG, PNG, WebP, BMP or GIF).`);
  return chosen.slice(0, cap);
}

// ---------- scope: per chat, or used in every chat ----------
function globalIds() { return sources.filter(s => s.scope === 'global').map(s => s.id); }
async function setScope(id, scope) {
  const source = byId(id);
  source.scope = scope === 'global' ? 'global' : 'chat';
  await persist(sources);
  return publicSource(source);
}
function getFull(id) {
  const { passwordEnc, passwordPlain, ...rest } = byId(id);
  return { ...rest, hasPassword: !!(passwordEnc || passwordPlain), typeLabel: typeLabel(rest) };
}

// ---------- knowledge: notes and documents ----------
const DOC_EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.markdown', '.rst', '.text', '.html', '.htm', '.xml', '.yaml', '.yml', '.log', '.ini', '.cfg']);
const KNOWLEDGE_BUDGET = 24000;
const LAYER_MIN = 3000;     // longer documents are given as layers (abstract and overview) instead of in full
const PART_SIZE = 4000;     // read_doc returns the full text in parts of this size
function htmlToText(html) {
  const web = require('./web.cjs');   // 5.0: read through once (see dropBlocks)
  return web.inTags(web.dropBlocks(web.dropComments(String(html)), ['script', 'style', 'noscript', 'svg', 'nav', 'footer', 'header']), (h) => h
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li|tr|pre|section|article|table)>/gi, '\n')
    .replace(/<h([1-6])[^>]*>/gi, (_, n) => '\n' + '#'.repeat(Number(n)) + ' ').replace(/<li[^>]*>/gi, '- ').replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ''))
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}
async function docText(source) {
  if (source.type === 'note') return source.content || '';
  if (source.type === 'api') return source.docs || '';
  if (/\.pdf$/i.test(source.path)) return pdfForModel(source.path);   // PDFs: their text, read locally
  const buffer = await fs.readFile(source.path);
  if (buffer.length > 2 * 1024 * 1024) throw new Error(`${path.basename(source.path)} is larger than 2 MB; split it into smaller documents.`);
  const text = decodeText(buffer);
  return /\.html?$/i.test(source.path) ? htmlToText(text) : text;
}
async function saveNote(input) {
  const name = String(input.name || '').trim().slice(0, 80) || 'Note';
  const content = String(input.content || '').slice(0, 200000);
  if (!content.trim()) throw new Error('Write something in the note first.');
  if (input.id) {
    const source = byId(input.id);
    Object.assign(source, { name, content, ...(input.scope ? { scope: input.scope === 'global' ? 'global' : 'chat' } : {}) });
    await persist(sources);
    return publicSource(source);
  }
  return addSource({ type: 'note', name, content, scope: input.scope === 'global' ? 'global' : 'chat' });
}
async function addDocs(paths) {
  const added = [];
  for (const target of paths) {
    const existing = sources.find(s => s.path && path.resolve(s.path) === path.resolve(target));
    if (existing) { added.push(publicSource(existing)); continue; }
    const ext = path.extname(target).toLowerCase();
    added.push(await addSource({ type: 'doc', name: path.basename(target, ext), path: target }));
  }
  return added;
}
function chunksOf(text, size = 1000) {
  const parts = String(text).split(/\n\s*\n/);
  const chunks = [];
  let current = '';
  for (const part of parts) {
    if ((current + '\n\n' + part).length > size && current) { chunks.push(current); current = part; }
    else current = current ? `${current}\n\n${part}` : part;
    while (current.length > size * 2) { chunks.push(current.slice(0, size)); current = current.slice(size); }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}
// Ranked keyword search, plus search by meaning when an embedding model is installed (electron/search.cjs).
async function searchDocs(chosen, query, limit = 6, onProgress) {
  if (!words(query).length) throw new Error('Give a few words to search for.');
  try {
    for (const source of chosen) search.index(source.id, await docText(source).catch(() => ''));
    return await search.search(query, chosen, { embed: deps.embed?.model?.() ? deps.embed.run : null, model: deps.embed?.model?.() || '', limit, onProgress });
  } catch (error) {
    // The index could not be used (for example a damaged knowledge.db): fall back to counting words.
    const hits = [];
    for (const source of chosen) {
      const text = await docText(source).catch(() => '');
      chunksOf(text).forEach((chunk, i) => { const lower = chunk.toLowerCase(); const score = words(query).reduce((sum, w) => sum + (lower.split(w).length - 1) * (w.length > 5 ? 2 : 1), 0); if (score) hits.push({ score, source: source.name, part: i + 1, chunk }); });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
const words = (q) => String(q || '').toLowerCase().split(/[^\p{L}\p{N}_/.-]+/u).filter(w => w.length > 2);

// ---------- REST APIs ----------
const API_AUTH = ['none', 'bearer', 'header', 'query', 'basic'];
const API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const API_MAX_BYTES = 8 * 1024 * 1024;
function normalizeBaseUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('Enter the API base URL, for example https://api.example.com/v1'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('The API address must start with https:// or http://');
  url.search = ''; url.hash = '';
  return url.toString().replace(/\/+$/, '');
}
function parseLines(text, separator) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const index = line.indexOf(separator);
    if (index > 0) out[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return out;
}
function queryObject(query) {
  if (query && typeof query === 'object' && !Array.isArray(query)) return Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
  const text = String(query || '').trim();
  if (!text) return {};
  if (text.includes('\n') || !text.includes('&')) return parseLines(text, '=');
  return Object.fromEntries(new URLSearchParams(text.replace(/^\?/, '')));
}
function cleanPaginate(p) {
  if (!p || typeof p !== 'object') return null;
  const maxPages = Math.min(20, Math.max(1, Number(p.maxPages ?? p.max_pages) || 5));
  if (p.nextPath || p.next_path) return { nextPath: String(p.nextPath || p.next_path).trim(), maxPages };
  if (p.param) return { param: String(p.param).trim(), start: Number(p.start ?? 1) || 0, maxPages };
  return null;
}
function cleanEndpoint(e) {
  const method = String(e.method || 'GET').toUpperCase();
  return {
    id: e.id || crypto.randomUUID(),
    name: String(e.name || '').trim().slice(0, 80) || `${method} ${e.path || ''}`.trim(),
    method: API_METHODS.includes(method) ? method : 'GET',
    path: String(e.path || '').trim().slice(0, 2000),
    query: typeof e.query === 'string' ? e.query : Object.entries(queryObject(e.query)).map(([k, v]) => `${k}=${v}`).join('\n'),
    body: typeof e.body === 'string' ? e.body : e.body ? JSON.stringify(e.body, null, 2) : '',
    rowsPath: String(e.rowsPath ?? e.rows_path ?? '').trim(),
    paginate: cleanPaginate(e.paginate),
    description: String(e.description || '').slice(0, 500),
    params: cleanParams(e.params, e.path),
    tag: String(e.tag || '').trim().slice(0, 60)
  };
}
// Path placeholders such as /orders/{id} or /orders/:id.
function pathParams(p) { return [...String(p || '').matchAll(/\{([\w.-]+)\}|\/:([A-Za-z_]\w*)/g)].map(m => m[1] || m[2]); }
function cleanParams(list, routePath) {
  const out = (Array.isArray(list) ? list : []).filter(p => p && p.name).slice(0, 40).map(p => ({
    name: String(p.name).slice(0, 80), in: p.in === 'query' ? 'query' : 'path', required: !!p.required || p.in !== 'query',
    description: String(p.description || '').replace(/\s+/g, ' ').slice(0, 200), example: String(p.example ?? '').slice(0, 200)
  }));
  for (const name of pathParams(routePath)) if (!out.some(p => p.in === 'path' && p.name === name)) out.push({ name, in: 'path', required: true, description: '', example: '' });
  return out;
}
// Fills path placeholders from values; values for anything else become query parameters.
function fillRequest(request, values = {}) {
  const given = Object.fromEntries(Object.entries(values || {}).filter(([, v]) => v !== undefined && v !== null && String(v) !== '').map(([k, v]) => [k, String(v)]));
  const used = new Set();
  const route = String(request.path || '').replace(/\{([\w.-]+)\}|\/:([A-Za-z_]\w*)/g, (match, a, b) => {
    const name = a || b;
    if (!(name in given)) return match;
    used.add(name);
    return (b ? '/' : '') + encodeURIComponent(given[name]);
  });
  const missing = pathParams(route);
  if (missing.length) throw new Error(`This request needs a value for ${missing.map(n => `“${n}”`).join(', ')} (in the path ${request.path}).`);
  const query = queryObject(request.query);
  for (const [k, v] of Object.entries(given)) if (!used.has(k)) query[k] = v;
  return { ...request, path: route, query };
}
function apiFields(input) {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  return {
    type: 'api',
    name: String(input.name || '').trim().slice(0, 80) || new URL(baseUrl).hostname,
    baseUrl,
    authType: API_AUTH.includes(input.authType) ? input.authType : 'none',
    authHeader: String(input.authHeader || '').trim() || 'X-API-Key',
    authParam: String(input.authParam || '').trim() || 'api_key',
    user: String(input.user || '').trim(),
    headers: String(input.headers || '').slice(0, 4000),
    docs: String(input.docs ?? '').slice(0, 400000),
    docsUrl: String(input.docsUrl || '').trim()
  };
}
async function saveApi(input) {
  const fields = apiFields(input);
  if (input.id) {
    const source = byId(input.id);
    Object.assign(source, fields);
    if (input.secret) { delete source.passwordEnc; delete source.passwordPlain; Object.assign(source, encryptPassword(input.secret)); }
    if (Array.isArray(input.endpoints)) source.endpoints = input.endpoints.map(cleanEndpoint);
    if (Array.isArray(input.flows)) source.flows = input.flows.map(cleanFlow);
    await persist(sources);
    return publicSource(source);
  }
  return addSource({ ...fields, ...encryptPassword(input.secret), endpoints: (input.endpoints || []).map(cleanEndpoint), flows: (input.flows || []).map(cleanFlow), scope: 'chat' });
}
function tempApi(input) {
  const existing = input.id ? sources.find(s => s.id === input.id) : null;
  return { ...(existing || {}), ...apiFields(input), passwordEnc: undefined, passwordPlain: input.secret || (existing ? passwordOf(existing) : '') };
}
function apiSecret(source) { try { return passwordOf(source); } catch { return ''; } }
function redact(text, source) {
  const secret = apiSecret(source);
  let out = String(text);
  if (secret && secret.length >= 4) out = out.split(secret).join('••••');
  if (source.authType === 'query' && source.authParam) out = out.replace(new RegExp(`([?&]${source.authParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=)[^&#\\s"]*`, 'g'), '$1••••');
  return out;
}
function apiUrl(source, pathPart, query) {
  const base = new URL(source.baseUrl + '/');
  const p = String(pathPart || '').trim();
  let target;
  if (/^https?:\/\//i.test(p)) {
    target = new URL(p);
    if (target.origin !== base.origin) throw new Error(`For safety, requests can only go to ${base.origin} (the address saved for this API).`);
  } else if (p.startsWith('/') && base.pathname !== '/' && p.startsWith(base.pathname.replace(/\/$/, ''))) target = new URL(p, base.origin);
  else target = new URL(p.replace(/^[\\/\s]+/, ''), base);
  // 5.0: checked on the finished address: \\other.site counts as another site too, and the key went along.
  if (target.origin !== base.origin) throw new Error(`For safety, requests can only go to ${base.origin} (the address saved for this API).`);
  for (const [k, v] of Object.entries(queryObject(query))) target.searchParams.set(k, v);
  return target;
}
function apiHeaders(source, hasBody) {
  const headers = { Accept: 'application/json, text/plain;q=0.8, */*;q=0.5', 'User-Agent': 'Overwatch', ...parseLines(source.headers, ':') };
  const secret = apiSecret(source);
  if (hasBody && !Object.keys(headers).some(h => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  if (source.authType === 'bearer' && secret) headers.Authorization = `Bearer ${secret}`;
  if (source.authType === 'header' && secret) headers[source.authHeader || 'X-API-Key'] = secret;
  if (source.authType === 'basic') headers.Authorization = `Basic ${Buffer.from(`${source.user}:${secret}`).toString('base64')}`;
  return headers;
}
function getPath(value, pathText) {
  if (!pathText) return value;
  let current = value;
  for (const part of String(pathText).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}
function findRows(data, rowsPath) {
  if (rowsPath) { const found = getPath(data, rowsPath); return Array.isArray(found) ? { rows: found, path: rowsPath } : null; }
  if (Array.isArray(data)) return { rows: data, path: '' };
  let best = null;
  const visit = (value, at, depth) => {
    if (!value || typeof value !== 'object' || depth > 3) return;
    for (const [key, child] of Object.entries(value)) {
      const here = at ? `${at}.${key}` : key;
      if (Array.isArray(child) && child.length && child.some(c => c && typeof c === 'object') && (!best || child.length > best.rows.length)) best = { rows: child, path: here };
      else if (child && typeof child === 'object' && !Array.isArray(child)) visit(child, here, depth + 1);
    }
  };
  visit(data, '', 0);
  return best;
}
// 5.0: redirects are followed here, one at a time: each address goes through the Privacy Guard, and only the saved site
// is followed (also from http to https, and with or without "www."). Before, a redirect took a key in its own header
// (X-API-Key) along to whatever site it named, unseen by the privacy log.
const siteOf = (u) => u.host.replace(/^www\./, '');
async function apiFetch(source, from, { method, headers, body, signal }) {
  let url = new URL(from);
  for (let hop = 0; hop < 6; hop++) {
    await deps.privacy?.check(url.toString(), 'connector');
    const response = await fetch(url, { method, headers, body, redirect: 'manual', signal });
    const to = response.status >= 300 && response.status < 400 && response.headers.get('location');
    if (!to) return response;
    await response.body?.cancel().catch(() => {});
    const next = new URL(to, url);
    if (siteOf(next) !== siteOf(url) && !(next.hostname === url.hostname && next.protocol === 'https:') || (url.protocol === 'https:' && next.protocol !== 'https:')) throw Object.assign(new Error(`The service sends this request on to ${next.origin}, and requests only go to the address saved for this API. If you trust it, save that address as the base URL.`), { plain: true });
    if (method !== 'GET' && response.status !== 307 && response.status !== 308) { method = 'GET'; body = undefined; headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'content-type')); }
    url = next;
  }
  throw Object.assign(new Error('The service keeps redirecting this request.'), { plain: true });
}
async function apiRequest(source, request, signal) {
  const method = String(request.method || 'GET').toUpperCase();
  if (!API_METHODS.includes(method)) throw new Error(`Unsupported method ${method}.`);
  if (method !== 'GET') {
    // Defence in depth: a change only goes out after approveWrite() said yes for this exact request.
    if (!request.approved) throw new Error(`${method} requests need your approval first.`);
  }
  let body;
  if (method !== 'GET' && request.body !== undefined && request.body !== null && request.body !== '') {
    body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
  }
  const headers = apiHeaders(source, !!body);
  // 5.0: only when reading. A change was sent once per page, up to 20 times, on one approval.
  const paginate = method === 'GET' ? cleanPaginate(request.paginate) : null;
  let url = apiUrl(source, request.path, request.query);
  if (source.authType === 'query' && apiSecret(source)) url.searchParams.set(source.authParam || 'api_key', apiSecret(source));
  const started = Date.now();
  let page = paginate?.start ?? 1, status = 0, contentType = '', data = null, text = '', rowsPath = request.rowsPath || '';
  const rows = [];
  for (let i = 0; i < (paginate ? paginate.maxPages : 1); i++) {
    if (paginate?.param) url.searchParams.set(paginate.param, String(page));
    const timeout = AbortSignal.timeout(30000);
    let response;
    try { response = await apiFetch(source, url, { method, headers, body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }); }
    catch (error) {
      if (signal?.aborted || error.privacy || error.plain) throw error;
      const code = error.cause?.code || error.name;
      throw new Error(code === 'TimeoutError' ? `The API did not answer within 30 seconds.${method === 'GET' ? '' : ' The change may have been made all the same: look in that service before you send it again.'}` : /ENOTFOUND|EAI_AGAIN/.test(code) ? `The address ${url.hostname} was not found. Check the base URL.` : `Could not reach the API: ${redact(error.cause?.message || error.message, source)}`);
    }
    status = response.status;
    contentType = response.headers.get('content-type') || '';
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > API_MAX_BYTES) throw new Error('The response is larger than 8 MB. Ask for fewer records (use a limit or date filter).');
    text = buffer.toString('utf8');
    try { data = JSON.parse(text); } catch { data = null; }
    if (!response.ok) break;
    const found = findRows(data, rowsPath);
    if (found) { rows.push(...found.rows); rowsPath = found.path; }
    if (!paginate || !found?.rows.length) break;
    if (paginate.nextPath) {
      const next = getPath(data, paginate.nextPath);
      if (!next) break;
      url = apiUrl(source, String(next), {});
      if (source.authType === 'query' && apiSecret(source)) url.searchParams.set(source.authParam || 'api_key', apiSecret(source));
    } else page++;
  }
  const records = rows.map(r => (r && typeof r === 'object') ? r : { value: r });
  // A single record (e.g. GET /users/3) becomes a one-row table.
  if (!records.length && status >= 200 && status < 300 && data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length) { records.push(data); rowsPath = rowsPath || '(single record)'; }
  // Never let the key reach the model or a table, even if the service echoes it back.
  const secret = apiSecret(source);
  if (secret && secret.length >= 4 && text.includes(secret)) {
    const clean = (v) => typeof v === 'string' ? redact(v, source) : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
    records.splice(0, records.length, ...records.map(clean));
  }
  return { method, status, ok: status >= 200 && status < 300, ms: Date.now() - started, contentType, url: redact(url.toString(), source), data, text: data === null ? text : '', rows: records.length ? records : null, rowsPath };
}
function apiPreview(result, source, limit = 6000) {
  const raw = result.data !== null ? JSON.stringify(result.data, null, 2) : result.text;
  const clean = redact(raw || '', source);
  return clean.length > limit ? `${clean.slice(0, limit)}\n… (${clean.length.toLocaleString()} characters in total)` : clean;
}
function rowsTable(records, name, from) {
  const table = tableFromObjects(records, name, from);
  return table ? { columns: table.columns, rows: table.rows } : null;
}
// Every change sent to an API (POST, PUT, PATCH, DELETE) passes here: no card numbers, then the user's approval of
// the exact request. (4.1 beta 5: the switch in Settings → Actions and the per-connection "Allow changes" tick are gone.)
// Returns the approved action (for the audit log), or null when the user declined.
async function approveWrite(api, request, signal, who = 'The assistant wants') {
  const method = String(request.method || 'GET').toUpperCase();
  deps.privacy?.assertCapability('api.write');
  if (!deps.actions) throw new Error('Changes are not available in this build.');
  const body = request.body === undefined || request.body === null || request.body === '' ? '' : typeof request.body === 'string' ? request.body : JSON.stringify(request.body, null, 2);
  const url = redact(apiUrl(api, request.path, request.query).toString(), api);
  const effect = method === 'DELETE' ? 'This deletes data in that service.' : method === 'POST' ? 'This creates data in that service.' : 'This changes data in that service.';
  const action = { kind: 'api', title: `${method} to ${api.name}`, summary: `${who} to send a ${method} request to ${api.name}. ${effect}`, preview: `${method} ${url}${body ? `\n\n${redact(body, api).slice(0, 4000)}${body.length > 4000 ? `\n… and ${(body.length - 4000).toLocaleString('en-US')} more characters that are not shown here` : ''}` : ''}`, risk: method === 'DELETE' ? 'high' : 'medium' };
  const why = deps.actions.sensitive(body);
  if (why) { deps.actions.refused(action, why); throw new Error(`Refused by the app: ${why}`); }
  if (!await deps.actions.approve(action, signal)) return null;
  request.approved = true;
  return action;
}
async function apiForUi(input, request) {
  const source = input.id && !input.baseUrl ? byId(input.id) : tempApi(input);
  const filled = fillRequest(request, request.values);
  const action = String(filled.method || 'GET').toUpperCase() === 'GET' ? null : await approveWrite(source, filled, null, 'You are about');
  if (String(filled.method || 'GET').toUpperCase() !== 'GET' && !action) return { declined: true };
  const result = await apiRequest(source, filled);
  if (action) deps.actions.done(action, `HTTP ${result.status}`);
  const table = result.rows ? rowsTable(result.rows, 'preview', '') : null;
  return { status: result.status, ok: result.ok, ms: result.ms, url: result.url, contentType: result.contentType, rowsPath: result.rowsPath, preview: apiPreview(result, source, 40000), columns: table?.columns || [], rows: table?.rows.slice(0, 200).map(r => r.map(plain)) || [], rowCount: table?.rows.length || 0 };
}
async function runEndpoint(id, endpointId, values, body) {
  const source = byId(id);
  const endpoint = (source.endpoints || []).find(e => e.id === endpointId);
  if (!endpoint) throw new Error('That saved request no longer exists.');
  const request = fillRequest({ ...endpoint, ...(body !== undefined && body !== null ? { body } : {}) }, values);
  if (endpoint.method !== 'GET') {
    const action = await approveWrite(source, request, null, 'You are about');
    if (!action) return { declined: true, columns: [], rows: [] };
    const result = await apiRequest(source, request);
    deps.actions.done(action, `HTTP ${result.status}`);
    return { change: true, ok: result.ok, status: result.status, columns: ['status', 'response'], rows: [[result.status, apiPreview(result, source, 20000)]], truncated: false, ms: result.ms };
  }
  const result = await apiRequest(source, request);
  if (!result.ok) throw new Error(`HTTP ${result.status}: ${apiPreview(result, source, 600)}`);
  const table = result.rows ? rowsTable(result.rows, endpoint.name, '') : null;
  if (!table) return { columns: ['response'], rows: [[apiPreview(result, source, 20000)]], truncated: false, ms: result.ms };
  return { columns: table.columns, rows: table.rows.map(r => r.map(plain)), truncated: false, ms: result.ms };
}
async function importDocs(urlText) {
  let url;
  try { url = new URL(String(urlText || '').trim()); } catch { throw new Error('Enter the full address of the documentation page.'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Documentation must be on an http(s) address.');
  // 5.0: every redirect goes through the Privacy Guard too.
  let response;
  for (let hop = 0; ; hop++) {
    await deps.privacy?.check(url.toString(), 'docs-import');
    response = await fetch(url, { redirect: 'manual', headers: { Accept: 'application/json, text/html, text/plain, */*', 'User-Agent': 'Overwatch' }, signal: AbortSignal.timeout(20000) });
    const to = response.status >= 300 && response.status < 400 && response.headers.get('location');
    if (!to) break;
    if (hop >= 5) throw new Error('That address keeps redirecting.');
    url = new URL(to, url);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Documentation must be on an http(s) address.');
  }
  if (!response.ok) throw new Error(`The page answered HTTP ${response.status}.`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 10 * 1024 * 1024) throw new Error('That page is larger than 10 MB.');
  const text = decodeText(buffer);
  let spec = null;
  try { spec = JSON.parse(text); } catch {}
  if (spec?.paths) return { text: summarizeOpenApi(spec), endpoints: endpointsFromSpec(spec).slice(0, MAX_ENDPOINTS), spec: true, baseUrl: specBaseUrl(spec, url) };
  if (spec) return { text: JSON.stringify(spec, null, 1).slice(0, 400000), endpoints: [] };
  const result = /html/i.test(response.headers.get('content-type') || '') || /^\s*</.test(text) ? htmlToText(text) : text;
  if (result.length < 200) throw new Error('That page had almost no text (it may be built with JavaScript). Copy the documentation text and paste it instead.');
  return { text: result.slice(0, 400000), endpoints: [] };
}
function specBaseUrl(spec, docsUrl) {
  const server = spec.servers?.[0]?.url || (spec.host ? `${(spec.schemes || ['https'])[0]}://${spec.host}${spec.basePath || ''}` : '');
  if (!server || server.includes('{')) return '';
  try { return normalizeBaseUrl(new URL(server, docsUrl).toString()); } catch { return ''; }
}
function summarizeOpenApi(spec) {
  const lines = [`# ${spec.info?.title || 'API'} ${spec.info?.version || ''}`.trim()];
  if (spec.info?.description) lines.push(String(spec.info.description).slice(0, 1500));
  const servers = (spec.servers || []).map(s => s.url).concat(spec.host ? [`${(spec.schemes || ['https'])[0]}://${spec.host}${spec.basePath || ''}`] : []);
  if (servers.length) lines.push(`Base URLs: ${servers.join(', ')}`);
  const schemes = spec.components?.securitySchemes || spec.securityDefinitions;
  if (schemes) lines.push(`Authentication: ${Object.entries(schemes).map(([n, s]) => `${n} = ${s.type}${s.scheme ? ` ${s.scheme}` : ''}${s.in ? ` in ${s.in}` : ''}${s.name ? ` named "${s.name}"` : ''}`).join('; ')}`);
  lines.push('', '## Endpoints');
  for (const [route, item] of Object.entries(spec.paths || {})) {
    for (const [method, op] of Object.entries(item || {})) {
      if (!API_METHODS.includes(method.toUpperCase())) continue;
      const params = [...(item.parameters || []), ...(op.parameters || [])].map(p => p.$ref ? p.$ref.split('/').pop() : `${p.name} (${p.in}${p.required ? ', required' : ''})`).join(', ');
      lines.push(`${method.toUpperCase()} ${route} — ${op.summary || op.operationId || ''}${op.description && !op.summary ? ` ${String(op.description).slice(0, 200)}` : ''}${params ? `\n  params: ${params}` : ''}`);
    }
  }
  return lines.join('\n').slice(0, 400000);
}

// ---------- endpoint catalog built from documentation ----------
const MAX_ENDPOINTS = 500;
function parseSpec(text) {
  try { const spec = typeof text === 'string' ? JSON.parse(text) : text; return spec?.paths && typeof spec.paths === 'object' ? spec : null; } catch { return null; }
}
function specRef(spec, obj) { return typeof obj?.$ref === 'string' && obj.$ref.startsWith('#/') ? obj.$ref.slice(2).split('/').reduce((o, k) => o?.[k], spec) || {} : obj || {}; }
function exampleOf(p) {
  const s = p.schema || {};
  const v = p.example ?? s.example ?? s.default ?? (Array.isArray(s.enum) ? s.enum[0] : undefined) ?? p.default;
  return v === undefined || v === null || typeof v === 'object' ? '' : String(v);
}
function shortName(text, method, route) {
  const raw = String(text || '').trim();
  // operationIds such as "getOrderLines" or "get_order_lines" read as "Get order lines".
  const words = /^[A-Za-z][\w-]*$/.test(raw) && /[a-z][A-Z]|_/.test(raw) ? raw.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase() : raw;
  const first = words.replace(/\s+/g, ' ').split(/(?<=[.!?])\s/)[0].replace(/[.:]$/, '').trim();
  return first && first.length <= 70 ? first.charAt(0).toUpperCase() + first.slice(1) : routeName(method, route);
}
// "GET /v1/orders/{id}/lines" -> "Orders lines by id"
function routeName(method, route) {
  const parts = String(route || '').split('?')[0].split('/').filter(Boolean).filter(p => !/^v\d+$/i.test(p));
  const isParam = (p) => /^\{.*\}$|^:/.test(p);
  const words = parts.filter(p => !isParam(p)).map(p => p.replace(/[_-]+/g, ' '));
  const by = parts.filter(isParam).map(p => p.replace(/[{}:]/g, ''));
  if (!words.length) return `${method} ${route}`;
  const text = ({ POST: 'Create ', PUT: 'Replace ', PATCH: 'Update ', DELETE: 'Delete ' }[method] || '') + words.join(' ') + (by.length ? ` by ${by.join(' and ')}` : '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function endpointsFromSpec(spec) {
  const out = [];
  for (const [route, item] of Object.entries(spec.paths || {})) {
    for (const [method, op] of Object.entries(item || {})) {
      const m = method.toUpperCase();
      if (!API_METHODS.includes(m) || !op || typeof op !== 'object') continue;
      const params = [...(item.parameters || []), ...(op.parameters || [])].map(p => specRef(spec, p)).filter(p => p.name && ['path', 'query'].includes(p.in));
      out.push(cleanEndpoint({
        name: shortName(op.summary || op.operationId, m, route), method: m, path: route, tag: (op.tags || [])[0],
        query: params.filter(p => p.in === 'query' && exampleOf(p)).map(p => `${p.name}=${exampleOf(p)}`).join('\n'),
        description: String(op.description && op.description !== op.summary ? op.description : op.summary || '').replace(/\s+/g, ' ').slice(0, 300),
        params: params.map(p => ({ name: p.name, in: p.in, required: p.required, description: p.description, example: exampleOf(p) }))
      }));
    }
  }
  return out;
}
// Finds "GET /path" style lines (and full URLs on the API's host) in plain documentation text.
function endpointsFromText(text, baseUrl) {
  const found = new Map();
  let base = null;
  try { base = baseUrl ? new URL(normalizeBaseUrl(baseUrl)) : null; } catch {}
  const basePath = base ? base.pathname.replace(/\/$/, '') : '';
  const lines = String(text || '').split(/\r?\n/);
  const pattern = /\b(GET|POST|PUT|PATCH|DELETE)\b[\s:`'"*]+(https?:\/\/[^\s`'"<>)\]]+|\/[^\s`'"<>)\]]*)/g;
  lines.forEach((line, i) => {
    for (const m of line.matchAll(pattern)) {
      let route = m[2].replace(/[.,;:]+$/, '');
      if (/^https?:/i.test(route)) {
        let u; try { u = new URL(route.replace(/\{/g, '%7B').replace(/\}/g, '%7D')); } catch { continue; }
        if (base && u.origin !== base.origin) continue;
        route = decodeURI(u.pathname) + u.search;
      }
      if (basePath && route.startsWith(basePath + '/')) route = route.slice(basePath.length);
      const [only, search = ''] = route.split('?');
      if (!only || only === '/' && !search) continue;
      const key = `${m[1]} ${only}`;
      if (found.has(key)) continue;
      const after = line.slice(m.index + m[0].length).replace(/^[\s—–:|`*-]+/, '').trim();
      const next = (lines[i + 1] || '').trim();
      const paramLine = /^params:\s*(.+)$/i.exec(next)?.[1] || '';
      const params = paramLine.split(/,\s*(?![^()]*\))/).map(p => /^([\w.-]+)\s*\((\w+)(, required)?\)/.exec(p.trim())).filter(Boolean).map(([, name, where, req]) => ({ name, in: where, required: !!req }));
      const description = (after || (!paramLine && !/\b(GET|POST|PUT|PATCH|DELETE)\b/.test(next) ? next : '')).slice(0, 300);
      found.set(key, { method: m[1], path: only, query: search.split('&').filter(Boolean).join('\n'), description, name: shortName(after, m[1], only), params });
    }
  });
  return [...found.values()].map(cleanEndpoint);
}
function splitDocs(text, size = 7000, max = 16) {
  const parts = [];
  for (let i = 0; i < text.length && parts.length < max; i += size) parts.push(text.slice(i, i + size + 300));
  return parts;
}
const ENDPOINT_SCHEMA = { type: 'object', properties: { endpoints: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, method: { type: 'string', enum: API_METHODS }, path: { type: 'string' }, query: { type: 'array', items: { type: 'string' } }, description: { type: 'string' } }, required: ['method', 'path'] } } }, required: ['endpoints'] };
async function endpointsWithAi(docs, baseUrl, model, onProgress, signal) {
  const parts = splitDocs(docs);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    onProgress?.({ part: i + 1, of: parts.length });
    const prompt = `Below is part ${i + 1} of ${parts.length} of the documentation for an HTTP API${baseUrl ? ` whose base URL is ${baseUrl}` : ''}.\nList EVERY endpoint this part documents. For each give: a short name (e.g. "List orders"), the HTTP method, the path relative to the base URL starting with "/" (write path parameters as {name}), useful query parameters as "name=example" strings, and a one-sentence description.\nOnly include endpoints that are really in the text. If there are none, return an empty list.\n\n"""\n${parts[i]}\n"""`;
    const response = await deps.ollamaFetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ model, stream: false, format: ENDPOINT_SCHEMA, options: { temperature: 0, num_ctx: 8192 }, messages: [{ role: 'user', content: prompt }] })
    });
    if (!response.ok) throw new Error(await response.text());
    let list = [];
    try { list = JSON.parse((await response.json()).message?.content || '{}').endpoints || []; } catch {}
    for (const e of list) {
      let route = String(e.path || '').trim();
      try { if (/^https?:/i.test(route)) route = decodeURI(new URL(route).pathname); } catch { continue; }
      if (!route.startsWith('/')) route = '/' + route;
      const basePath = baseUrl ? (() => { try { return new URL(baseUrl).pathname.replace(/\/$/, ''); } catch { return ''; } })() : '';
      if (basePath && route.startsWith(basePath + '/')) route = route.slice(basePath.length);
      if (route.length < 2) continue;
      out.push(cleanEndpoint({ name: e.name && e.name.length <= 70 ? e.name : routeName(String(e.method || 'GET').toUpperCase(), route.split('?')[0]), method: e.method, path: route.split('?')[0], query: (e.query || []).filter(q => /^[\w.[\]-]+=/.test(q)).join('\n'), description: e.description }));
    }
  }
  return out;
}
function mergeEndpoints(...lists) {
  const map = new Map();
  for (const e of lists.flat()) {
    const key = `${e.method} ${e.path.replace(/\{[^}]+\}|:\w+/g, '{}')}`;
    const old = map.get(key);
    if (!old) map.set(key, e);
    else map.set(key, { ...old, description: old.description || e.description, params: old.params.length ? old.params : e.params, query: old.query || e.query, name: /^(GET|POST|PUT|PATCH|DELETE) /.test(old.name) ? e.name : old.name });
  }
  return [...map.values()].slice(0, MAX_ENDPOINTS);
}
// Builds every endpoint the documentation describes: exact for OpenAPI/Swagger specs, pattern-matched for
// text, and (when asked) read by the local model for prose documentation.
async function buildEndpoints({ docs = '', spec = null, baseUrl = '', model = '', onProgress, signal } = {}) {
  const parsed = parseSpec(spec) || parseSpec(docs);
  const fromSpec = parsed ? endpointsFromSpec(parsed) : [];
  const fromText = endpointsFromText(docs, baseUrl);
  const fromAi = model && !parsed && docs.trim() ? await endpointsWithAi(docs, baseUrl, model, onProgress, signal) : [];
  const endpoints = mergeEndpoints(fromSpec, fromText, fromAi);
  return { endpoints, counts: { spec: fromSpec.length, text: fromText.length, ai: fromAi.length }, truncated: fromSpec.length + fromText.length + fromAi.length > MAX_ENDPOINTS };
}
// Runs several saved requests and loads each result as a table in the chat's local engine.
async function runEndpointsIntoChat(context, api, list, signal) {
  const results = [];
  for (const item of list) {
    const saved = item.endpoint;
    const label = item.title || saved?.name || item.request.path;
    try {
      const request = fillRequest(item.request, item.values);
      if (String(request.method).toUpperCase() !== 'GET') throw new Error('Only GET requests load tables. Send a change on its own (it asks you first).');
      const result = await apiRequest(api, request, signal);
      if (!result.ok) { results.push({ name: label, ok: false, status: result.status, error: apiPreview(result, api, 400) }); continue; }
      if (!result.rows) { results.push({ name: label, ok: true, status: result.status, rows: 0, note: 'No list of records found.', preview: apiPreview(result, api, 1500) }); continue; }
      const tableName = slug(`api_${label}`, 'api');
      const table = rowsTable(result.rows, tableName, `${api.name} GET ${request.path}`);
      const created = await addChatTable(context, tableName, table.columns, table.rows, `${api.name}: GET ${request.path}`);
      results.push({ name: label, ok: true, status: result.status, rows: table.rows.length, table: created.name, columns: created.columns.map(c => c.name), ms: result.ms });
    } catch (error) { results.push({ name: label, ok: false, error: redact(error.message, api) }); }
  }
  return results;
}
async function loadEndpoints({ chatId, dataSourceIds, sourceId, endpointIds, values }) {
  const api = byId(sourceId);
  const chosen = endpointIds.map(id => (api.endpoints || []).find(e => e.id === id)).filter(Boolean);
  if (!chosen.length) throw new Error('Choose at least one saved request.');
  const context = { chatId, dataSourceIds: [...new Set([...(dataSourceIds || []), sourceId])] };
  return runEndpointsIntoChat(context, api, chosen.map(e => ({ endpoint: e, request: e, values: values?.[e.id] })));
}

// ---------- API flows: run A, then B with values taken from A's response, and so on ----------
// A flow is a list of steps. A value can be fixed ("open") or point at a field of an earlier step's records
// ("{{1.id}}", "{{2.customer.id}}"). A step can run once, or once for every record of an earlier step
// ("for each"); those calls go through a small queue (a few at a time, capped in total).
const FLOW_MAX_STEPS = 8, FLOW_MAX_CALLS = 300, FLOW_PARALLEL = 4;
const REF = /\{\{\s*(\d+)\.([^}\s]+)\s*\}\}/g;
// "{1.id}", "{{ 1.id }}" and "$1.id" all mean {{1.id}} (small models rarely get the braces right).
function normalizeRefs(value) {
  return String(value ?? '').replace(/\{\{?\s*(\d+)\.([^{}\s]+)\s*\}?\}|\$(\d+)\.([\w.]+)/g, (_, a, b, c, d) => `{{${a || c}.${b || d}}}`);
}
function cleanFlow(f = {}) {
  let list = f.steps;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = []; } }
  const steps = (Array.isArray(list) ? list : []).slice(0, FLOW_MAX_STEPS).map((s, i) => ({
    endpoint: String(s.endpoint || s.endpointName || '').slice(0, 200),
    values: Object.fromEntries(Object.entries(s.values && typeof s.values === 'object' ? s.values : {}).filter(([k]) => k).slice(0, 30).map(([k, v]) => [String(k).slice(0, 80), normalizeRefs(v).slice(0, 500)])),
    forEach: Number.isInteger(Number(s.forEach ?? s.for_each)) && Number(s.forEach ?? s.for_each) >= 1 && Number(s.forEach ?? s.for_each) <= i ? Number(s.forEach ?? s.for_each) : 0,
    limit: Math.min(FLOW_MAX_CALLS, Math.max(1, Number(s.limit) || 25)),
    title: String(s.title || '').slice(0, 80)
  })).filter(s => s.endpoint);
  return { id: f.id || crypto.randomUUID(), name: String(f.name || '').trim().slice(0, 80) || 'Flow', description: String(f.description || '').slice(0, 300), steps };
}
function endpointByRef(api, ref) {
  const key = String(ref || '').trim().toLowerCase();
  return (api.endpoints || []).find(e => e.id === ref) || (api.endpoints || []).find(e => e.name.toLowerCase() === key)
    || (api.endpoints || []).find(e => `${e.method} ${e.path}`.toLowerCase() === key || e.path.toLowerCase() === key);
}
// Steps referenced by a step's values must come before it.
function flowProblems(api, flow) {
  const problems = [];
  flow.steps.forEach((s, i) => {
    const e = endpointByRef(api, s.endpoint);
    if (!e) problems.push(`Step ${i + 1}: there is no saved endpoint “${s.endpoint}”.`);
    else if (e.method !== 'GET') problems.push(`Step ${i + 1}: “${e.name}” is a ${e.method} request; only GET requests can run.`);
    for (const v of Object.values(s.values)) for (const m of v.matchAll(REF)) if (+m[1] < 1 || +m[1] > i) problems.push(`Step ${i + 1}: {{${m[1]}.${m[2]}}} must point at an earlier step (1 to ${i}).`);
  });
  if (!flow.steps.length) problems.push('The flow has no steps.');
  return problems;
}
function fieldOf(record, field) {
  if (!record || typeof record !== 'object') return undefined;
  if (field in record) return record[field];
  return getPath(record, field);
}
// Fills "{{n.field}}" from the current record of the for-each step, or the first record of any other step.
function resolveValues(values, steps, forEachIndex, row) {
  const out = {};
  for (const [name, template] of Object.entries(values)) {
    let missing = null;
    const pick = (n, field) => {
      const record = n - 1 === forEachIndex ? row : steps[n - 1]?.records[0];
      const value = fieldOf(record, field);
      if (value === undefined || value === null || typeof value === 'object') { missing = { n, field, record }; return ''; }
      return String(value);
    };
    const whole = /^\{\{\s*(\d+)\.([^}\s]+)\s*\}\}$/.exec(template.trim());
    out[name] = whole ? pick(+whole[1], whole[2]) : template.replace(REF, (_, n, field) => pick(+n, field));
    if (missing) {
      const fields = missing.record && typeof missing.record === 'object' ? Object.keys(missing.record).slice(0, 20).join(', ') : '';
      throw new Error(`“${name}” needs {{${missing.n}.${missing.field}}}, but ${missing.record ? `step ${missing.n}'s record has no usable “${missing.field}”${fields ? ` (fields: ${fields})` : ''}` : `step ${missing.n} returned no records`}.`);
    }
  }
  return out;
}
// A read that fails for a passing reason (network hiccup, rate limit, busy gateway) is tried once more after a
// short pause, so one dropped call does not leave a gap in a flow. Blocked or refused requests are not retried.
const TRANSIENT_STATUS = new Set([429, 502, 503, 504]);
async function readWithRetry(api, request, signal) {
  try {
    const result = await apiRequest(api, request, signal);
    if (!TRANSIENT_STATUS.has(result.status)) return result;
  } catch (error) { if (signal?.aborted || error.privacy || /larger than|only go to/.test(error.message)) throw error; }
  await new Promise(resolve => setTimeout(resolve, 800));
  return apiRequest(api, request, signal);
}
async function runQueue(jobs, worker, parallel = FLOW_PARALLEL) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, async () => {
    while (next < jobs.length) { const i = next++; results[i] = await worker(jobs[i], i); }
  }));
  return results;
}
async function runFlow(api, input, { signal, onProgress, context } = {}) {
  const flow = cleanFlow(input);
  const problems = flowProblems(api, flow);
  if (problems.length) throw new Error(problems.join('\n'));
  const steps = [];
  let calls = 0;
  for (const [i, step] of flow.steps.entries()) {
    const endpoint = endpointByRef(api, step.endpoint);
    const label = step.title || endpoint.name;
    const started = Date.now();
    const parent = step.forEach ? steps[step.forEach - 1] : null;
    const out = { step: i + 1, name: label, endpoint: endpoint.name, calls: 0, records: [], errors: [], skipped: '' };
    steps.push(out);
    if (parent && !parent.records.length) { out.skipped = `step ${step.forEach} returned no records`; continue; }
    const rows = parent ? parent.records.slice(0, step.limit) : [null];
    // One call per distinct set of values (two records with the same customer id share one call).
    const jobs = [];
    const seen = new Map();
    for (const row of rows) {
      let values;
      try { values = resolveValues(step.values, steps, parent ? step.forEach - 1 : -1, row); }
      catch (error) { out.errors.push(error.message); continue; }
      const key = JSON.stringify(values);
      if (!seen.has(key)) { seen.set(key, jobs.length); jobs.push({ values, rows: [row] }); } else jobs[seen.get(key)].rows.push(row);
    }
    if (calls + jobs.length > FLOW_MAX_CALLS) throw new Error(`Step ${i + 1} would make ${jobs.length} calls; a flow may make at most ${FLOW_MAX_CALLS}. Lower the “for each” limit.`);
    let done = 0;
    // Records are kept in the order of the calls, not the order the answers arrive, so a later step's "first N
    // records" are the same every run.
    const byJob = new Array(jobs.length);
    await runQueue(jobs, async (job, jobIndex) => {
      if (signal?.aborted) return;
      try {
        const result = await readWithRetry(api, fillRequest(endpoint, job.values), signal);
        calls++; out.calls++;
        if (!result.ok) { out.errors.push(`HTTP ${result.status} for ${Object.entries(job.values).map(([k, v]) => `${k}=${v}`).join(', ') || endpoint.path}: ${apiPreview(result, api, 200)}`); return; }
        // Link columns record which values each record was fetched with, so tables can be joined back.
        const link = Object.fromEntries(Object.entries(job.values).filter(([k]) => /\{\{/.test(step.values[k] || '')).map(([k, v]) => [linkColumn(step.values[k], k), v]));
        byJob[jobIndex] = (result.rows || []).map(record => ({ ...link, ...record }));
      } catch (error) { out.errors.push(redact(error.message, api)); }
      finally { done++; onProgress?.({ step: i + 1, of: flow.steps.length, name: label, done, total: jobs.length }); }
    });
    for (const records of byJob) if (records) out.records.push(...records);
    if (signal?.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
    out.ms = Date.now() - started;
  }
  // Tables: one per step, named after the step ("api_list_users"); a repeated name gets its step number.
  const used = new Set();
  for (const out of steps) {
    out.columns = [];
    if (!out.records.length) continue;
    let tableName = slug(`api_${out.name}`, 'api');
    if (used.has(tableName)) tableName = slug(`api_${out.step}_${out.name}`, 'api');
    used.add(tableName);
    const table = rowsTable(out.records, tableName, `${api.name} flow “${flow.name}” step ${out.step}`);
    out.rowCount = table.rows.length;
    out.columns = table.columns.map(c => c.name ?? c);
    if (context) { const created = await addChatTable(context, tableName, table.columns, table.rows, `${api.name}: ${flow.name} step ${out.step}`); out.table = created.name; out.columns = created.columns.map(c => c.name); }
    else out.preview = { columns: table.columns.map(c => c.name ?? c), rows: table.rows.slice(0, 50).map(r => r.map(plain)) };
  }
  // The exact join for each link, so neither the model nor the user has to guess it.
  const tableOf = (out) => out.table || slug(`api_${out.name}`, 'api');
  for (const out of steps) {
    out.joins = !out.records.length ? [] : Object.entries(flow.steps[out.step - 1].values).map(([k, v]) => {
      const m = /^\{\{\s*(\d+)\.([^}\s]+)\s*\}\}$/.exec(v.trim());
      return m && steps[+m[1] - 1]?.records.length ? `${quoteId(tableOf(out))}.${quoteId(linkColumn(v, k))} = ${quoteId(tableOf(steps[+m[1] - 1]))}.${quoteId(m[2])}` : null;
    }).filter(Boolean);
    // How many records each call returned, labelled with the earlier record ("Leanne Graham (id 1): 10").
    // This answers "how many … each" without any SQL.
    const step = flow.steps[out.step - 1];
    const parent = step.forEach ? steps[step.forEach - 1] : null;
    const ref = Object.entries(step.values).map(([k, v]) => [k, /^\{\{\s*(\d+)\.([^}\s]+)\s*\}\}$/.exec(v.trim())]).find(([, m]) => m && +m[1] === step.forEach);
    if (parent && ref) {
      const column = linkColumn(step.values[ref[0]], ref[0]), field = ref[1][2];
      const counts = new Map();
      for (const r of out.records) counts.set(String(r[column]), (counts.get(String(r[column])) || 0) + 1);
      const labelOf = (value) => { const rec = parent.records.find(p => String(fieldOf(p, field)) === value); const name = rec && ['name', 'title', 'label', 'username', 'email', 'description'].map(f => rec[f]).find(x => typeof x === 'string' && x); return name ? `${name} (${field} ${value})` : `${field} ${value}`; };
      const used = [...new Set(parent.records.slice(0, step.limit).map(p => String(fieldOf(p, field))))];
      out.perRecord = used.slice(0, 25).map(v => `${labelOf(v)}: ${counts.get(v) || 0}`);
    }
  }
  return { flow, calls, steps: steps.map(({ records, ...rest }) => ({ ...rest, rows: records.length })) };
}
// "{{2.id}}" -> "_step2_id": says which step and field the value came from. Mixed text keeps the value name.
function linkColumn(template, name) {
  const m = /^\{\{\s*(\d+)\.([^}\s]+)\s*\}\}$/.exec(String(template).trim());
  return m ? `_step${m[1]}_${m[2].replace(/[^\w]+/g, '_')}` : `_${name}`;
}
function flowSummary(result) {
  return result.steps.map(s => s.skipped ? `Step ${s.step} ${s.name}: skipped (${s.skipped})`
    : `Step ${s.step} ${s.name}: ${s.calls} call${s.calls === 1 ? '' : 's'}, ${s.rows} records${s.table ? ` in table "${s.table}"` : ''}${s.columns?.length ? ` (columns: ${s.columns.slice(0, 25).join(', ')})` : ''}${s.joins?.length ? `; join with ${s.joins.join(' AND ')}` : ''}${s.perRecord?.length ? `; records per call: ${s.perRecord.join(', ')}` : ''}${s.errors.length ? `; ${s.errors.length} problem${s.errors.length === 1 ? '' : 's'}: ${s.errors.slice(0, 3).join(' | ')}` : ''}`).join('\n');
}
// Suggests where a path value usually comes from: /users/{userId}/posts ← "List users".id
function suggestLinks(api) {
  const gets = (api.endpoints || []).filter(e => e.method === 'GET');
  const lists = gets.filter(e => !pathParams(e.path).length);
  const singular = (w) => w.replace(/ies$/, 'y').replace(/ses$/, 's').replace(/s$/, '');
  const out = [];
  for (const e of gets) {
    for (const p of pathParams(e.path)) {
      const segments = e.path.split('/').filter(Boolean);
      const at = segments.findIndex(s => s === `{${p}}` || s === `:${p}`);
      const before = at > 0 ? segments[at - 1].toLowerCase() : '';
      const base = /^id$/i.test(p) ? singular(before) : p.replace(/[_-]?id$/i, '').toLowerCase();
      if (!base) continue;
      const source = lists.find(l => { const last = (l.path.split('/').filter(Boolean).pop() || '').toLowerCase(); return last === `${base}s` || last === base || singular(last) === base; });
      if (source && source.id !== e.id) out.push({ endpoint: e.name, param: p, from: source.name, field: 'id' });
    }
  }
  return out;
}
async function runFlowUi({ input, flow, chatId, dataSourceIds }, onProgress) {
  const api = input?.id && !input.baseUrl ? byId(input.id) : input?.baseUrl ? { ...tempApi(input), endpoints: (input.endpoints || []).map(cleanEndpoint) } : byId(input?.id);
  const context = chatId ? { chatId, dataSourceIds: [...new Set([...(dataSourceIds || []), api.id].filter(Boolean))] } : null;
  return runFlow(api, flow, { onProgress, context });
}

// ---------- prompts and tools ----------
function sourcesFor(ids) { return [...new Set(ids || [])].map(id => sources.find(s => s.id === id)).filter(Boolean); }
function describeTables(tables, maxTables = 40) {
  const shown = tables.slice(0, maxTables).map(t => `  ${quoteId(t.name).replace(/^"(\w+)\.(.+)"$/, '$1."$2"')}${t.rows !== null && t.rows !== undefined ? ` (${t.rows.toLocaleString()} rows${t.truncated ? ', truncated' : ''}${t.from ? `, from ${t.from}` : ''})` : ''}: ${t.columns.slice(0, 60).map(c => `${quoteId(c.name)} ${c.type}`).join(', ')}`);
  if (tables.length > maxTables) shown.push(`  …and ${tables.length - maxTables} more tables: ${tables.slice(maxTables, maxTables + 200).map(t => t.name).join(', ')}. Use describe_table for their columns.`);
  return shown.join('\n');
}
async function promptFor(ids, chatId, onProgress) {
  const chosen = sourcesFor(ids);
  const locals = chosen.filter(isLocal);
  const lines = [];
  await loadChatTables(chatId);
  if (locals.length || extracted.get(chatId)?.length) {
    const engine = await localEngine(locals, chatId, onProgress);
    lines.push(`[local] SQLite engine with the user's files loaded as tables (SQLite SQL; quote names with spaces using "double quotes"; dates are TEXT like '2024-01-31'; use strftime() for months/years). Tables:\n${describeTables(engine.tables) || '  (no tables could be loaded)'}`);
    if (engine.problems.length) lines.push(`  Could not load: ${engine.problems.join('; ')}`);
  }
  for (const source of chosen.filter(s => SERVER_TYPES[s.type])) {
    try {
      onProgress(`Reading the structure of ${source.name}…`);
      const schema = await serverSchema(source);
      lines.push(`[${source.key}] ${SERVER_TYPES[source.type]} database “${source.database || source.name}” on ${source.host} (use ${source.type === 'mssql' ? 'T-SQL with [brackets] and TOP n' : source.type === 'mysql' ? 'MySQL SQL with `backticks` and LIMIT' : 'PostgreSQL SQL with "double quotes" and LIMIT'}). Tables:\n${describeTables(schema.tables)}`);
    } catch (error) { lines.push(`[${source.key}] ${SERVER_TYPES[source.type]} database “${source.name}” is unavailable: ${friendlyServerError(error, source)}`); }
  }
  for (const source of chosen.filter(s => s.type === 'images')) {
    const images = await listImages(source);
    lines.push(`[${source.key}] Image folder “${source.name}” with ${images.length} images${images.length ? `, e.g. ${images.slice(0, 8).map(i => i.file).join(', ')}` : ''}.`);
  }
  for (const source of chosen.filter(s => s.type === 'api')) {
    const all = source.endpoints || [];
    const access = 'Changes are allowed for this API: POST, PUT, PATCH and DELETE requests are shown to the user, who approves or declines the exact request each time. Only send a change the user asked for, one request at a time, and say what you are about to change first. Never change or delete several records unless the user asked for each of them.';
    const LIST = 70;
    const needs = (e) => (e.params || []).filter(p => p.required).map(p => p.name);
    const endpoints = all.slice(0, LIST).map(e => `  - "${e.name}": ${e.method} ${e.path}${e.query ? ` ?${e.query.replace(/\n/g, '&')}` : ''}${needs(e).length ? ` [needs values: ${needs(e).join(', ')}]` : ''}${e.rowsPath ? ` (rows at ${e.rowsPath})` : ''}${e.description ? ` — ${e.description.slice(0, 140)}` : ''}`).join('\n')
      + (all.length > LIST ? `\n  …and ${all.length - LIST} more saved requests: ${all.slice(LIST, LIST + 200).map(e => `"${e.name}"`).join(', ')}` : '');
    const docs = source.docs || '';
    const links = suggestLinks(source).slice(0, 40).map(l => `  - "${l.endpoint}" needs ${l.param} ← the "${l.field}" of records from "${l.from}"`).join('\n');
    const flows = (source.flows || []).slice(0, 30).map(f => `  - "${f.name}": ${f.steps.map((s, i) => `${i + 1}. ${s.endpoint}${s.forEach ? ` (for each record of step ${s.forEach})` : ''}`).join(' → ')}`).join('\n');
    lines.push(`[${source.key}] REST API “${source.name}” at ${source.baseUrl}. Authentication is added automatically; never ask for, print or guess keys. ${access}\n${endpoints ? `Saved requests (call one with api_request endpoint="name", several at once with endpoints=["name 1","name 2"]; fill path placeholders such as {id} with values={"id":"123"}):\n${endpoints}` : 'No saved requests yet.'}${links ? `\nLinked values (an ID one request needs usually comes from another request's records):\n${links}` : ''}${flows ? `\nSaved flows (run with api_flow flow="name"):\n${flows}` : ''}\nWhen a request needs IDs from another request's response, use api_flow, not separate guesses: step 1 lists the records, step 2 uses "{{1.id}}" with for_each: 1 to call once per record. Example: api_flow {"source":"${source.key}","steps":[{"endpoint":"List customers"},{"endpoint":"Orders by customer id","values":{"customerId":"{{1.id}}"},"for_each":1,"limit":20}]}\nExample call: api_request {"source":"${source.key}","path":"/some/path","query":{"param":"value"},"title":"short name"}\n${docs ? `API documentation${docs.length > 12000 ? ' (excerpt; use search_docs for the rest)' : ''}:\n"""\n${docs.slice(0, 12000)}\n"""` : 'No documentation was provided. If you don\'t know the endpoints, ask the user to paste the API documentation into this connection.'}`);
  }
  const knowledge = await knowledgePrompt(chosen.filter(s => s.type === 'note' || s.type === 'doc'));
  if (!lines.length) return knowledge;
  const hasApi = chosen.some(s => s.type === 'api');
  return `${knowledge ? `${knowledge}\n\n` : ''}You are a careful data analyst. The user connected these data sources to this chat:\n\n${lines.join('\n\n')}\n\nHow to work:\n- Answer questions about the data by running queries with run_sql. Never invent numbers; every figure must come from a query result.\n- Use the source key in brackets as the "source" argument (for example "local").\n- Use describe_table first when unsure about columns or values (for example to see how dates or categories are written).\n- Aggregate in SQL (SUM, AVG, COUNT, GROUP BY) instead of fetching many rows.\n- When the question says each, per, by or for every ("total for each month", "sales by colour"), GROUP BY that column so every group gets its own row.\n- Never add up, average or count numbers yourself: let SQL compute every figure you report, and include the label columns (such as Month) in the SELECT so each figure is named.\n-Use make_chart when a picture helps: line for trends over time, bar for comparisons, pie for shares of a whole.\n- Query results and charts are shown to the user automatically, so summarise the insight in words instead of repeating every row. Mention assumptions. Don't add a currency symbol unless the data or the user names the currency.\n- All queries are read-only.${chosen.some(s => s.type === 'images') ? '\n- For image folders: list_images, ask_about_images to look at specific images, and extract_image_data to turn images such as receipts, invoices or forms into a table (it becomes a table in source "local" that you can query).' : ''}\n- export_data saves a full query result as CSV or Excel when the user asks for a file.${hasApi ? '\n- For REST APIs: call api_request with a saved endpoint name, or with method, path and query built from the documentation. Records in the JSON response become a table in source "local" (named after the title) that you can query with run_sql and chart. If a call fails, read the error and the documentation, fix the request and try again. Never describe or invent API data you did not receive from a successful api_request. When a request works and is likely to be reused, save it with save_api_endpoint. Use filters and limits in the query to keep responses small.' : ''}`;
}
async function knowledgePrompt(docs) {
  if (!docs.length) return '';
  let budget = KNOWLEDGE_BUDGET;
  const parts = [];
  for (const source of docs) {
    let text = (await docText(source).catch(error => `(could not read: ${error.message})`)).trim();
    // Documents come from somewhere else (notes are the user's own): secrets masked, hidden instructions flagged.
    if (source.type !== 'note') {
      const checked = guard.untrusted(text, `the document “${source.name}”`);
      text = checked.text;
      if (checked.findings.length) deps.privacy?.record?.({ purpose: 'safety', destination: `the document “${source.name}”`, allowed: false, reason: `Possible hidden instructions, not followed: it ${checked.findings.map(f => f.what).join('; it ')}` });
    }
    const header = `### ${source.name}${source.scope === 'global' ? ' (applies to every chat)' : ''}`;
    // Context layers (2.2): a long document goes in as its abstract and overview; the model opens the full text by
    // part (read_doc) or searches it (search_docs) only when the question needs it. Short ones go in whole.
    if (deps.context && text.length > LAYER_MIN && source.type !== 'note') {
      const L = deps.context.ensure(`doc:${source.id}`, { kind: 'doc', title: source.name, text });
      const parts_ = Math.ceil(text.length / PART_SIZE);
      parts.push(`${header} (${text.length.toLocaleString('en-US')} characters, ${parts_} part${parts_ === 1 ? '' : 's'})\nAbstract: ${L.l0}\nOverview:\n${L.l1}\n(This is a summary. Before answering from this document, read the part you need with read_doc, or find passages with search_docs.)`);
      budget = Math.max(0, budget - 700);
      continue;
    }
    if (text.length <= budget) { parts.push(`${header}\n${text}`); budget -= text.length; }
    else { const take = Math.max(1500, Math.min(budget, 4000)); parts.push(`${header}\n${text.slice(0, take)}\n… (continues; ${text.length.toLocaleString()} characters in total — use search_docs to find the rest)`); budget = Math.max(0, budget - take); }
  }
  return `The user gave you this reference material and these standing instructions. Follow the rules, guidelines and preferences in them whenever they apply, and use them as the source of truth when relevant. Do not bring them up, quote them or mention them when the question has nothing to do with them; just answer normally.\n\n${parts.join('\n\n')}`;
}
// Tools are needed for data, and for a long document given as a summary (the model opens it with read_doc).
function layeredDocs(ids) {
  if (!deps.context) return [];
  return sourcesFor(ids).filter(s => s.type === 'doc' && (() => { try { return require('node:fs').statSync(s.path).size > LAYER_MIN; } catch { return false; } })()).map(s => s.name);
}
function needsTools(ids) {
  return layeredDocs(ids).length > 0 || sourcesFor(ids).some(s => !['note', 'doc'].includes(s.type));
}
async function longDocs(chosen) {
  // search_docs is only offered when some text is too long to give the model in full; small models misuse unneeded tools.
  const out = [];
  for (const s of chosen) {
    if (s.type === 'note' && (s.content || '').length > 4000) out.push(s);
    else if (s.type === 'api' && (s.docs || '').length > 12000) out.push(s);
    else if (s.type === 'doc') { const stat = await fs.stat(s.path).catch(() => null); if (stat && stat.size > (deps.context ? LAYER_MIN : 4000)) out.push(s); }
  }
  const total = chosen.filter(s => s.type === 'note' || s.type === 'doc').reduce((n, s) => n + (s.content || '').length, 0);
  return out.length || total > KNOWLEDGE_BUDGET ? out.length ? out : chosen.filter(s => s.type === 'note') : [];
}
async function toolsFor(ids) {
  const chosen = sourcesFor(ids);
  if (!chosen.length) return [];
  const keys = [...(chosen.some(isLocal) ? ['local'] : []), ...chosen.filter(s => SERVER_TYPES[s.type]).map(s => s.key)];
  const imageKeys = chosen.filter(s => s.type === 'images').map(s => s.key);
  const apiKeys = chosen.filter(s => s.type === 'api').map(s => s.key);
  const docSources = await longDocs(chosen);
  const sql = keys.length || imageKeys.length || apiKeys.length ? ['local', ...keys.filter(k => k !== 'local')] : [];
  const readTool = { type: 'function', function: { name: 'read_doc', description: 'Read the full text of an attached document, one part at a time (the overview says how many parts it has).', parameters: { type: 'object', properties: { document: { type: 'string', description: 'The document name' }, part: { type: 'number', description: 'Part number, from 1' } }, required: ['document'] } } };
  const searchTool = { type: 'function', function: { name: 'search_docs', description: 'Search the attached documents, notes and API documentation for passages about a topic.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'A few keywords, e.g. "invoice list pagination".' } }, required: ['query'] } } };
  const readFor = () => (deps.context && docSources.some(s => s.type === 'doc') ? [readTool] : []);
  if (!sql.length) return docSources.length ? [searchTool, ...readFor()] : [];
  const tools = [
    { type: 'function', function: { name: 'run_sql', description: 'Run one read-only SQL query against a data source and get the result rows. The result table is also shown to the user.', parameters: { type: 'object', properties: { source: { type: 'string', enum: sql }, sql: { type: 'string', description: 'A single SELECT (or WITH … SELECT) statement in the dialect of that source.' }, title: { type: 'string', description: 'Short title describing what the result shows, e.g. "Sales by month".' } }, required: ['source', 'sql'] } } },
    { type: 'function', function: { name: 'describe_table', description: 'Get the columns, types, row count, sample rows and simple statistics of a table.', parameters: { type: 'object', properties: { source: { type: 'string', enum: sql }, table: { type: 'string', description: 'Table name exactly as listed.' } }, required: ['source', 'table'] } } },
    { type: 'function', function: { name: 'make_chart', description: 'Run a query and show its result to the user as a chart. The first column is the label (x axis); the other numeric columns become series.', parameters: { type: 'object', properties: { source: { type: 'string', enum: sql }, sql: { type: 'string', description: 'SELECT returning a label column followed by one or more numeric columns, ordered as they should appear. At most 500 rows.' }, chart_type: { type: 'string', enum: ['bar', 'horizontal_bar', 'line', 'area', 'pie', 'doughnut', 'scatter'] }, title: { type: 'string' } }, required: ['source', 'sql', 'chart_type', 'title'] } } },
    { type: 'function', function: { name: 'export_data', description: 'Save the full result of a query to a CSV or Excel file. The user chooses where to save it.', parameters: { type: 'object', properties: { source: { type: 'string', enum: sql }, sql: { type: 'string' }, format: { type: 'string', enum: ['csv', 'xlsx'] }, file_name: { type: 'string' } }, required: ['source', 'sql', 'format'] } } }
  ];
  if (imageKeys.length) tools.push(
    { type: 'function', function: { name: 'list_images', description: 'List the images in an image folder with their file sizes and dates.', parameters: { type: 'object', properties: { source: { type: 'string', enum: imageKeys } }, required: ['source'] } } },
    { type: 'function', function: { name: 'ask_about_images', description: 'Look at up to 10 images and answer a question about each one (describe, read text, count items, check quality…).', parameters: { type: 'object', properties: { source: { type: 'string', enum: imageKeys }, files: { type: 'array', items: { type: 'string' }, description: 'Image file names from list_images.' }, question: { type: 'string' } }, required: ['source', 'files', 'question'] } } },
    { type: 'function', function: { name: 'extract_image_data', description: 'Read every image (or the listed ones, up to 100) and extract the same fields from each into a new table in source "local", one row per image, with a "file" column. Good for receipts, invoices, forms, labels or product photos.', parameters: { type: 'object', properties: { source: { type: 'string', enum: imageKeys }, fields: { type: 'array', items: { type: 'string' }, description: 'Column names to extract, e.g. ["date","supplier","total","vat"]. Use snake_case.' }, instructions: { type: 'string', description: 'Extra guidance, e.g. "total is the amount paid including VAT, as a number".' }, files: { type: 'array', items: { type: 'string' }, description: 'Optional: only these files.' }, table_name: { type: 'string' } }, required: ['source', 'fields'] } } }
  );
  if (apiKeys.length) {
    const paginate = { type: 'object', description: 'Optional paging: {"param":"page","start":1,"max_pages":5} or {"next_path":"links.next","max_pages":5}.', properties: { param: { type: 'string' }, start: { type: 'integer' }, max_pages: { type: 'integer' }, next_path: { type: 'string' } } };
    tools.push(
      { type: 'function', function: { name: 'api_request', description: 'Call a REST API. Authentication is added automatically. Records found in the JSON response are loaded as a table in source "local" and shown to the user.', parameters: { type: 'object', properties: { source: { type: 'string', enum: apiKeys }, endpoint: { type: 'string', description: 'Only the exact name of a request listed under "Saved requests". Leave out to call any path from the documentation.' }, endpoints: { type: 'array', items: { type: 'string' }, description: 'Several saved request names to call in one go; each result becomes its own table.' }, values: { type: 'object', description: 'Values for path placeholders and parameters, e.g. {"id":"123","status":"open"}.' }, method: { type: 'string', enum: API_METHODS }, path: { type: 'string', description: 'Path relative to the base URL, e.g. "/invoices".' }, query: { type: 'object', description: 'Query-string parameters, e.g. {"status":"open","limit":100}.' }, body: { type: 'object', description: 'JSON body for POST/PUT/PATCH.' }, rows_path: { type: 'string', description: 'Where the list of records is in the JSON, e.g. "data.items". Leave empty to detect it.' }, paginate, title: { type: 'string', description: 'Short name for the resulting table, e.g. "open invoices".' } }, required: ['source'] } } },
      { type: 'function', function: { name: 'save_api_endpoint', description: 'Save a working API request under a name so it can be reused (and run by the user from the data explorer).', parameters: { type: 'object', properties: { source: { type: 'string', enum: apiKeys }, name: { type: 'string' }, method: { type: 'string', enum: API_METHODS }, path: { type: 'string' }, query: { type: 'object' }, body: { type: 'object' }, rows_path: { type: 'string' }, paginate, description: { type: 'string' } }, required: ['source', 'name', 'path'] } } },
      { type: 'function', function: { name: 'api_flow', description: 'Run saved requests in order, where later requests use values from earlier responses (run A, then B for each record of A, then C…). Every step becomes a table in source "local"; a step that used values from step N gets "_stepN_<field>" columns, and the result gives the exact join.', parameters: { type: 'object', properties: { source: { type: 'string', enum: apiKeys }, flow: { type: 'string', description: 'Name of a saved flow. Leave out to give steps.' }, steps: { type: 'array', description: 'Steps in order.', items: { type: 'object', properties: { endpoint: { type: 'string', description: 'Exact saved request name.' }, values: { type: 'object', description: 'Values for its placeholders and parameters. Use "{{N.field}}" for a field of step N\'s records, e.g. {"customerId":"{{1.id}}"}.' }, for_each: { type: 'integer', description: 'Run once per record of this earlier step number. Leave out to run once (using the first record for any {{N.field}}).' }, limit: { type: 'integer', description: 'Most records of the for_each step to use (default 25).' }, title: { type: 'string' } }, required: ['endpoint'] } }, save_as: { type: 'string', description: 'Optional name to save these steps as a reusable flow.' } }, required: ['source'] } } }
    );
  }
  if (docSources.length) tools.push(searchTool, ...readFor());
  return tools;
}
const DATA_TOOL_NAMES = new Set(['read_doc', 'run_sql', 'describe_table', 'make_chart', 'export_data', 'list_images', 'ask_about_images', 'extract_image_data', 'api_request', 'save_api_endpoint', 'api_flow', 'search_docs']);
async function addChatTable(context, name, columns, rows, from) {
  await loadChatTables(context.chatId);
  const list = (extracted.get(context.chatId) || []).filter(t => t.name !== name);
  list.push({ name, columns, rows, from, savedAt: Date.now() });
  extracted.set(context.chatId, list);
  extractVersion.set(context.chatId, (extractVersion.get(context.chatId) || 0) + 1);
  saveChatTables(context.chatId);
  const engine = await localEngine(sourcesFor(context.dataSourceIds).filter(isLocal), context.chatId, context.activity);
  return engine.tables.find(t => t.from === from && t.name === name) || engine.tables.find(t => t.from === from) || engine.tables.find(t => t.name === name) || engine.tables[engine.tables.length - 1];
}

function resultText(result, maxRows = 60) {
  if (!result.columns.length) return 'The query returned no columns.';
  const cell = (v) => v === null ? 'NULL' : String(v).replace(/\s+/g, ' ').slice(0, 120);
  const rows = result.rows.slice(0, maxRows);
  const lines = [result.columns.join(' | '), ...rows.map(r => r.map(cell).join(' | '))];
  const more = result.rows.length > maxRows || result.truncated ? `\n(${result.truncated ? `more than ${result.rows.length}` : result.rows.length} rows in total; only the first ${rows.length} are shown here. Aggregate in SQL to see everything.)` : `\n(${result.rows.length} row${result.rows.length === 1 ? '' : 's'})`;
  return lines.join('\n') + more;
}
async function runQuery(sourceKey, sql, context, limit) {
  const chosen = sourcesFor(context.dataSourceIds);
  if (sourceKey === 'local') {
    const engine = await localEngine(chosen.filter(isLocal), context.chatId, context.activity);
    // Models often write local.table or <api key>.table; those tables live in the main schema.
    const prefixes = ['local', ...chosen.filter(s => s.type === 'api' || s.type === 'images').map(s => s.key)].map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const cleaned = String(sql).replace(new RegExp(`(^|[\\s,(])"?(?:${prefixes.join('|')})"?\\.(?=["\\w])`, 'gi'), '$1');
    try { return queryLocal(engine, cleaned, limit); }
    catch (error) {
      if (!/no such (table|column)/i.test(error.message)) throw error;
      // Name the real tables (and their columns when a column was wrong) so the next try is right.
      const tables = engine.tables.slice(0, 40);
      throw new Error(`${error.message}. ${/table/i.test(error.message) ? `Tables you can use: ${tables.map(t => t.name).join(', ')}.` : `Columns: ${tables.map(t => `${t.name}(${t.columns.slice(0, 20).map(c => c.name).join(', ')})`).join('; ')}.`}`);
    }
  }
  const source = chosen.find(s => s.key === sourceKey && SERVER_TYPES[s.type]);
  if (!source) throw new Error(`Unknown data source “${sourceKey}”. Use one of the bracketed keys from the source list.`);
  return queryServer(source, sql, limit);
}
function chartFrom(result, type, title) {
  if (result.columns.length < 2) throw new Error('A chart needs a label column and at least one numeric column.');
  const rows = result.rows.slice(0, 500);
  const numeric = (v) => typeof v === 'number' ? v : (v !== null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);
  const series = result.columns.slice(1).map((label, i) => ({ label, data: rows.map(r => numeric(r[i + 1])) })).filter(s => s.data.some(v => v !== null));
  if (!series.length) throw new Error('None of the columns after the first contain numbers to plot.');
  if (type === 'scatter') return { type, title, labels: [], datasets: [{ label: `${result.columns[1]} vs ${result.columns[0]}`, data: rows.map(r => ({ x: numeric(r[0]), y: numeric(r[1]) })).filter(p => p.x !== null && p.y !== null) }] };
  return { type, title, labels: rows.map(r => r[0] === null ? '(blank)' : String(r[0])), datasets: (type === 'pie' || type === 'doughnut') ? series.slice(0, 1) : series };
}
// Small models often answer "total for each month" with one grand total, or by listing every row. When the question
// asks for a total (sum, average, count, highest…) for each / per / by something and the query has no GROUP BY, the
// result says so, so the model can run it grouped. "List each order" asks for no total and gets no note.
const GROUP_WORDS = /\b(?:each|every|per|by)\s+(?:single\s+)?([\p{L}_]+)/iu;
const TOTAL_WORDS = /\b(total|totals|sum|average|avg|mean|count|how many|how much|highest|lowest|most|least|top|best|worst|max|maximum|min|minimum|revenue|sales)\b/i;
// Does the question ask for a figure for each month, colour… ("total sales per month")?
function asksPerGroup(question) {
  const q = String(question || ''), m = GROUP_WORDS.exec(q);
  return !!m && !/^(the|a|an|way|me|you|it|one|now|then|hand|far)$/i.test(m[1]) && TOTAL_WORDS.test(q);
}
// "Each month / week / quarter / year": a period that a daily group is too fine for.
function asksPerPeriod(question) {
  if (!asksPerGroup(question)) return false;
  return /^(month|week|quarter|year)s?$/i.test(GROUP_WORDS.exec(String(question))[1]);
}
// "Which colour sold the most?" Small models misread unsorted results, so the answer should be the first row.
const RANKING = /\b(highest|lowest|most|least|best|worst|largest|smallest|biggest|top|maximum|minimum)\b/i;
function rankingHint(question, sql, result) {
  if (!RANKING.test(String(question || '')) || /\bORDER\s+BY\b/i.test(String(sql)) || (result.rows?.length ?? 0) < 2) return '';
  return '\n\nNote: the user asked for a highest or lowest value, and these rows are not sorted. Run it again with ORDER BY that figure (DESC for highest, ASC for lowest) and LIMIT 1, then answer from that row.';
}
// "Total" asked, average given.
const TOTAL_ASKED = /\b(total|totals|sum|in total|altogether|combined)\b/i;
const asksTotal = (question) => TOTAL_ASKED.test(String(question || '')) && !/\b(average|mean|avg)\b/i.test(String(question || ''));
function groupingHint(question, sql, result) {
  if (asksTotal(question) && /\bAVG\s*\(/i.test(String(sql)) && !/\bSUM\s*\(/i.test(String(sql))) return '\n\nNote: the user asked for a total, but this query takes an average (AVG). Run it again with SUM, then answer from that.';
  const q = String(question || ''), m = GROUP_WORDS.exec(q);
  if (!m || /^(the|a|an|way|me|you|it|one|now|then|hand|far)$/i.test(m[1]) || !TOTAL_WORDS.test(q)) return '';
  const rows = result.rows?.length ?? 0;
  const word = m[1].toLowerCase(), text = String(sql);
  const grouped = /\bGROUP\s+BY\s+([\s\S]+?)(?:\bHAVING\b|\bORDER\b|\bLIMIT\b|$)/i.exec(text);
  if (grouped) {
    // GROUP BY a AND b does not group by both: it squashes the rows into one or two.
    if (/\bAND\b/i.test(grouped[1])) return `\n\nNote: "GROUP BY ${grouped[1].trim()}" is not grouping by those columns, so these totals are wrong. List the columns with commas, or group only by the ${word} column, and run it again.`;
    if (asksPerPeriod(question) && groupsByDay(text)) return `\n\nNote: the user asked for each ${word}, but this query also groups by day, so these rows are single days, not ${word}s. Run it again grouped only by the ${word} column, and do not add the rows up yourself.`;
    // Grouped by the wrong thing ("each month" but GROUP BY Date), or the grouped column is not in the result.
    const stem = word.replace(/s$/, '').replace(/our$/, 'or');
    const cols = grouped[1].split(',').map(c => c.trim().replace(/^["`[]|["`\]]$/g, '')).filter(Boolean);
    const selected = (/\bSELECT\s+([\s\S]+?)\bFROM\b/i.exec(text) || [])[1] || '';
    if (!text.toLowerCase().replace(/our/g, 'or').includes(stem)) return `\n\nNote: the user asked for each ${word}, but this query groups by ${cols.join(', ')}. Group by the ${word} column instead (or by the ${word} taken from a date), so each ${word} has one row. Do not add the rows up yourself.`;
    const missing = cols.filter(c => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(c) && !new RegExp(`\\b${c}\\b`, 'i').test(selected) && selected.trim() !== '*');
    return missing.length ? `\n\nNote: this query groups by ${missing.join(', ')} but does not show ${missing.length === 1 ? 'that column' : 'those columns'}, so the rows cannot be told apart. Run it again with ${missing.join(', ')} in the SELECT list, and do not guess the labels.` : '';
  }
  return `\n\nNote: the user asked for a figure for each ${m[1].toLowerCase()} ("${m[0]}"), but this query ${rows === 1 ? 'returned one row' : `returned ${rows} separate rows`} without GROUP BY. Run it again with GROUP BY the matching column and the total (for example SUM), so each ${m[1].toLowerCase()} has one row, then answer from that.`;
}
async function runTool(name, args, context) {
  const { activity, artifact, signal } = context;
  await loadChatTables(context.chatId);
  // Small models sometimes send lists and objects as JSON text ("steps": "[{...}]"); decode those first.
  args = Object.fromEntries(Object.entries(args && typeof args === 'object' ? args : {}).map(([k, v]) => {
    if (typeof v !== 'string' || !/^\s*[[{]/.test(v) || ['sql', 'path', 'title', 'question', 'prompt'].includes(k)) return [k, v];
    try { return [k, JSON.parse(v)]; } catch { return [k, v]; }
  }));
  if (name === 'run_sql') {
    const result = await runQuery(args.source, args.sql, context, RESULT_ROWS);
    artifact({ kind: 'table', title: args.title || 'Query result', source: args.source, sql: args.sql, columns: result.columns, rows: result.rows.slice(0, 200), rowCount: result.rows.length, truncated: result.truncated, ms: result.ms });
    return resultText(result) + (groupingHint(context.question, args.sql, result) || rankingHint(context.question, args.sql, result));
  }
  if (name === 'describe_table') {
    const table = String(args.table || '');
    const source = args.source;
    const local = source === 'local';
    const ident = local ? table.split('.').map(quoteId).join('.') : table;
    const sample = await runQuery(source, local ? `SELECT * FROM ${ident} LIMIT 5` : (sourcesFor(context.dataSourceIds).find(s => s.key === source)?.type === 'mssql' ? `SELECT TOP 5 * FROM ${ident}` : `SELECT * FROM ${ident} LIMIT 5`), context, 5);
    let stats = '';
    if (local) {
      const count = await runQuery('local', `SELECT COUNT(*) FROM ${ident}`, context, 1);
      const parts = sample.columns.slice(0, 40).map(c => `COUNT(DISTINCT ${quoteId(c)}), MIN(${quoteId(c)}), MAX(${quoteId(c)}), SUM(${quoteId(c)} IS NULL)`);
      const summary = await runQuery('local', `SELECT ${parts.join(', ')} FROM ${ident}`, context, 1).catch(() => null);
      stats = `Rows: ${count.rows[0][0]}\n` + (summary ? sample.columns.slice(0, 40).map((c, i) => { const r = summary.rows[0].slice(i * 4, i * 4 + 4); return `${c}: ${r[0]} distinct, min ${r[1]}, max ${r[2]}, ${r[3]} empty`; }).join('\n') : '');
    }
    return `${stats}\nSample rows:\n${resultText(sample, 5)}`;
  }
  if (name === 'make_chart') {
    const result = await runQuery(args.source, args.sql, context, 500);
    const chart = chartFrom(result, args.chart_type || 'bar', args.title || 'Chart');
    artifact({ kind: 'chart', ...chart, source: args.source, sql: args.sql });
    return `The chart “${chart.title}” is shown to the user (${chart.labels.length || chart.datasets[0].data.length} points; series: ${chart.datasets.map(d => d.label).join(', ')}). Data used:\n${resultText(result, 25)}`;
  }
  if (name === 'export_data') {
    const result = await runQuery(args.source, args.sql, context, 1_000_000);
    const file = await deps.saveExport(result, args.format === 'xlsx' ? 'xlsx' : 'csv', args.file_name || 'export');
    if (!file) return 'The user cancelled saving the file.';
    activity(`Saved ${path.basename(file)}`);
    return `Saved ${result.rows.length} rows to ${file}.`;
  }
  if (name === 'read_doc') {
    const docs = sourcesFor(context.dataSourceIds).filter(s => s.type === 'doc' || s.type === 'note');
    const want = String(args.document || '').toLowerCase().trim();
    const doc = docs.find(s => s.name.toLowerCase() === want) || docs.find(s => s.name.toLowerCase().includes(want) || want.includes(s.name.toLowerCase())) || (docs.length === 1 ? docs[0] : null);
    if (!doc) throw new Error(`No attached document called "${args.document}". Attached: ${docs.map(s => `"${s.name}"`).join(', ')}.`);
    const text = await docText(doc);
    const total = Math.max(1, Math.ceil(text.length / PART_SIZE));
    const part = Math.min(total, Math.max(1, Math.round(Number(args.part) || 1)));
    activity(`Reading ${doc.name}, part ${part} of ${total}…`);
    return `--- ${doc.name}, part ${part} of ${total} ---\n${text.slice((part - 1) * PART_SIZE, part * PART_SIZE)}${part < total ? `\n(Part ${part + 1} continues.)` : ''}`;
  }
  if (name === 'search_docs') {
    const docsSources = sourcesFor(context.dataSourceIds).filter(s => ['note', 'doc'].includes(s.type) || (s.type === 'api' && s.docs));
    const hits = await searchDocs(docsSources, args.query, 6, activity);
    return hits.length ? hits.map(h => `--- ${h.source} (part ${h.part}) ---\n${h.chunk}`).join('\n\n') : 'Nothing matched. Try other keywords.';
  }
  if (name === 'api_flow') {
    const apis = sourcesFor(context.dataSourceIds).filter(s => s.type === 'api');
    // With one API attached, a missing or wrong source can only mean that one.
    const api = apis.find(s => s.key === args.source) || (apis.length === 1 ? apis[0] : null);
    if (!api) throw new Error(`Unknown API “${args.source}”. Use one of: ${apis.map(s => s.key).join(', ')}.`);
    const saved = args.flow ? (api.flows || []).find(f => f.name.toLowerCase() === String(args.flow).toLowerCase().trim()) : null;
    if (args.flow && !saved && !args.steps?.length) throw new Error(`There is no saved flow named “${args.flow}” (saved: ${(api.flows || []).map(f => `"${f.name}"`).join(', ') || 'none'}). Give the steps instead.`);
    const flow = saved || cleanFlow({ name: args.save_as || 'flow', steps: args.steps });
    activity(`Running API flow: ${flow.steps.map(s => s.endpoint).join(' → ')}`);
    const result = await runFlow(api, flow, { signal, context, onProgress: (p) => p.done === p.total && activity(`Step ${p.step} of ${p.of}: ${p.name} (${p.total} call${p.total === 1 ? '' : 's'})`) });
    const engine = await localEngine(sourcesFor(context.dataSourceIds).filter(isLocal), context.chatId);
    for (const s of result.steps.filter(s => s.table)) {
      const preview = queryLocal(engine, `SELECT * FROM ${quoteId(s.table)}`, 200);
      artifact({ kind: 'table', title: `${s.step}. ${s.name}`, source: api.key, sql: `flow step ${s.step}: ${s.endpoint}`, columns: preview.columns, rows: preview.rows, rowCount: s.rows, truncated: false, ms: s.ms });
    }
    if (args.save_as && !saved) {
      api.flows = [...(api.flows || []).filter(f => f.name.toLowerCase() !== args.save_as.toLowerCase()), cleanFlow({ ...flow, name: args.save_as })];
      await persist(sources);
      activity(`Saved API flow “${args.save_as}”`);
    }
    return `${flowSummary(result)}\n${result.calls} API call${result.calls === 1 ? '' : 's'} in total. Query the tables with run_sql (source "local") using the joins given above; "_stepN_field" columns hold the value taken from step N.`;
  }
  if (name === 'api_request' || name === 'save_api_endpoint') {
    const apis = sourcesFor(context.dataSourceIds).filter(s => s.type === 'api');
    const api = apis.find(s => s.key === args.source) || (apis.length === 1 ? apis[0] : null);
    if (!api) throw new Error(`Unknown API “${args.source}”. Use one of: ${apis.map(s => s.key).join(', ')}.`);
    if (name === 'save_api_endpoint') {
      const endpoint = cleanEndpoint({ ...args, rowsPath: args.rows_path });
      api.endpoints = [...(api.endpoints || []).filter(e => e.name.toLowerCase() !== endpoint.name.toLowerCase()), endpoint];
      await persist(sources);
      activity(`Saved API request “${endpoint.name}”`);
      return `Saved “${endpoint.name}” (${endpoint.method} ${endpoint.path}). It is now listed in the API connection and can be reused with api_request endpoint="${endpoint.name}".`;
    }
    const findSaved = (n) => (api.endpoints || []).find(e => e.name.toLowerCase() === String(n).toLowerCase().trim());
    // Models sometimes put a path such as "todos?userId=1" in "endpoint"; treat it as the path and query.
    if (args.endpoint && !findSaved(args.endpoint) && /[/?]/.test(String(args.endpoint))) {
      const [p, q] = String(args.endpoint).trim().split('?');
      if (!args.path || args.path.replace(/^\/+/, '') === p.replace(/^\/+/, '')) {
        args = { ...args, path: '/' + p.replace(/^\/+/, ''), query: { ...Object.fromEntries(new URLSearchParams(q || '')), ...(args.query && typeof args.query === 'object' ? args.query : {}) } };
      }
      args = { ...args, endpoint: undefined };
    }
    if (Array.isArray(args.endpoints) && args.endpoints.length) {
      const items = args.endpoints.slice(0, 12).map(item => typeof item === 'string' ? { endpoint: item } : item || {});
      const unknown = items.filter(item => !findSaved(item.endpoint || item.name));
      if (unknown.length) throw new Error(`No saved request named ${unknown.map(i => `“${i.endpoint || i.name}”`).join(', ')}. Saved: ${(api.endpoints || []).slice(0, 60).map(e => `"${e.name}"`).join(', ') || 'none'}.`);
      const results = await runEndpointsIntoChat(context, api, items.map(item => { const e = findSaved(item.endpoint || item.name); return { endpoint: e, request: e, values: { ...(args.values || {}), ...(item.values || {}) }, title: item.title }; }), signal);
      for (const r of results.filter(r => r.ok && r.table)) {
        const engine = await localEngine(sourcesFor(context.dataSourceIds).filter(isLocal), context.chatId);
        const preview = queryLocal(engine, `SELECT * FROM ${quoteId(r.table)}`, 200);
        artifact({ kind: 'table', title: r.name, source: api.key, sql: `GET ${api.name}: ${r.name}`, columns: preview.columns, rows: preview.rows, rowCount: r.rows, truncated: false, ms: r.ms });
      }
      return results.map(r => r.ok ? (r.table ? `✓ ${r.name}: ${r.rows} records in table "${r.table}" (columns: ${r.columns.slice(0, 25).join(', ')})` : `✓ ${r.name}: ${r.note}\n${r.preview}`) : `✗ ${r.name}: ${r.status ? `HTTP ${r.status} ` : ''}${r.error}`).join('\n') + '\nQuery the tables with run_sql (source "local"); join them on shared id columns when needed.';
    }
    const saved = args.endpoint ? findSaved(args.endpoint) : null;
    if (args.endpoint && !saved && !args.path) throw new Error(`There is no saved request named “${args.endpoint}” (saved: ${(api.endpoints || []).map(e => `"${e.name}"`).join(', ') || 'none'}). Do not invent names. Call api_request again without "endpoint", giving the path and query from the documentation, for example {"source":"${api.key}","path":"${(api.endpoints || [])[0]?.path || '/path-from-the-docs'}","query":{}}.`);
    const request = fillRequest({
      method: args.method || saved?.method || 'GET',
      path: args.path ?? saved?.path ?? '',
      query: { ...queryObject(saved?.query), ...queryObject(args.query) },
      body: args.body ?? (saved?.body || undefined),
      rowsPath: args.rows_path ?? saved?.rowsPath ?? '',
      paginate: args.paginate ?? saved?.paginate
    }, args.values);
    const method = String(request.method).toUpperCase();
    if (method !== 'GET') {
      const action = await approveWrite(api, request, signal);
      if (!action) return 'The user declined this request, so nothing was sent. Do not send it again unless they ask.';
      const result = await apiRequest(api, request, signal);
      deps.actions.done(action, `HTTP ${result.status}`);
      const text = apiPreview(result, api, 3000);
      artifact({ kind: 'table', title: args.title || saved?.name || `${method} ${request.path}`, source: api.key, sql: `${method} ${result.url}`, columns: ['status', 'response'], rows: [[result.status, text.slice(0, 2000)]], rowCount: 1, truncated: false, ms: result.ms });
      return result.ok ? `Sent (approved by the user): ${method} ${result.url} → HTTP ${result.status} in ${result.ms} ms. Response:\n${text}` : `The change failed: ${method} ${result.url} → HTTP ${result.status}.\n${text}\nTell the user what failed. Only retry if they ask.`;
    }
    const result = await apiRequest(api, request, signal);
    if (!result.ok) return `HTTP ${result.status} from ${result.url}\n${apiPreview(result, api, 3000)}\nRead the error, check the documentation (search_docs), and try a corrected request.`;
    if (!result.rows) return `HTTP ${result.status} (${result.ms} ms). No list of records was found, so no table was created. Response:\n${apiPreview(result, api, 6000)}\nIf the records are nested, call again with rows_path.`;
    const tableName = slug(`api_${args.title || saved?.name || request.path.split('/').filter(Boolean).pop() || api.name}`, 'api');
    const table = rowsTable(result.rows, tableName, `${api.name} ${method} ${request.path}`);
    const created = await addChatTable(context, tableName, table.columns, table.rows, `${api.name}: ${method} ${request.path}`);
    const engine = await localEngine(sourcesFor(context.dataSourceIds).filter(isLocal), context.chatId);
    const preview = queryLocal(engine, `SELECT * FROM ${quoteId(created.name)}`, 200);
    artifact({ kind: 'table', title: args.title || saved?.name || `${api.name} ${request.path}`, source: api.key, sql: `${method} ${result.url}`, columns: preview.columns, rows: preview.rows, rowCount: table.rows.length, truncated: false, ms: result.ms });
    return `HTTP ${result.status} in ${result.ms} ms. Loaded ${table.rows.length} records${result.rowsPath ? ` (from "${result.rowsPath}")` : ''} into table "${created.name}" in source "local" with columns: ${created.columns.map(c => `"${c.name}" ${c.type}`).join(', ')}. Query it with run_sql for totals, filters and charts. First rows:\n${resultText(preview, 12)}`;
  }
  const source = sourcesFor(context.dataSourceIds).find(s => s.key === args.source && s.type === 'images');
  if (!source) throw new Error(`Unknown image folder “${args.source}”.`);
  if (name === 'list_images') {
    const images = await listImages(source);
    return images.length ? `${images.length} images:\n` + images.slice(0, 300).map(i => `${i.file} (${Math.round(i.size / 1024)} KB, ${i.modified})`).join('\n') : 'No images found.';
  }
  if (name === 'ask_about_images') {
    const files = await pickImageFiles(source, args.files, 10);
    const visionModel = await deps.visionModel(context.model);
    const answers = [];
    for (const [i, file] of files.entries()) {
      activity(`Looking at ${path.basename(file)} (${i + 1} of ${files.length})…`);
      answers.push(`## ${path.relative(source.path, file).replace(/\\/g, '/')}\n${await askVision(visionModel, String(args.question || 'Describe this image.'), imageForModel(file), signal)}`);
    }
    return answers.join('\n\n');
  }
  if (name === 'extract_image_data') {
    const fields = (Array.isArray(args.fields) ? args.fields : String(args.fields || '').split(',')).map(f => slug(f, 'field')).filter(Boolean).slice(0, 30);
    if (!fields.length) throw new Error('List the fields to extract, for example ["date","total"].');
    const files = await pickImageFiles(source, args.files, 100);
    const visionModel = await deps.visionModel(context.model);
    const format = { type: 'object', properties: Object.fromEntries(fields.map(f => [f, { type: ['string', 'number', 'null'] }])), required: fields };
    const prompt = `Extract these fields from the image: ${fields.join(', ')}.${args.instructions ? ` ${args.instructions}` : ''}\nReturn JSON only. Use numbers (no currency symbols or thousands separators) for amounts, YYYY-MM-DD for dates, and null when a field is not visible.`;
    const rows = [];
    for (const [i, file] of files.entries()) {
      if (signal?.aborted) throw new Error('The request was stopped.');
      activity(`Reading ${path.basename(file)} (${i + 1} of ${files.length})…`);
      let values = {};
      try { values = JSON.parse(await askVision(visionModel, prompt, imageForModel(file), signal, format)); }
      catch (error) { if (signal?.aborted) throw error; values = { error: error.message.slice(0, 200) }; }
      rows.push([path.relative(source.path, file).replace(/\\/g, '/'), ...fields.map(f => values[f] ?? null), values.error || null]);
    }
    const list = extracted.get(context.chatId) || [];
    const tableName = slug(args.table_name || `${source.name}_data`, 'images');
    list.push({ name: tableName, columns: ['file', ...fields, 'error'], rows, from: `${files.length} images in ${source.name}`, savedAt: Date.now() });
    extracted.set(context.chatId, list);
    saveChatTables(context.chatId);
    const engine = await localEngine(sourcesFor(context.dataSourceIds).filter(isLocal), context.chatId, activity);
    const created = engine.tables[engine.tables.length - 1];
    const preview = queryLocal(engine, `SELECT * FROM ${quoteId(created.name)}`, 200);
    artifact({ kind: 'table', title: `Extracted from ${files.length} images`, source: 'local', sql: `SELECT * FROM ${quoteId(created.name)}`, columns: preview.columns, rows: preview.rows, rowCount: preview.rows.length, truncated: false });
    return `Created table "${created.name}" in source "local" with ${rows.length} rows (columns: ${created.columns.map(c => `${c.name} ${c.type}`).join(', ')}). Query it with run_sql. Preview:\n${resultText(preview, 20)}`;
  }
  throw new Error(`Unsupported data tool: ${name}`);
}

// ---------- explorer (for people, not the model) ----------
async function explorerSchema(id) {
  const source = byId(id);
  if (source.type === 'images') return { dialect: 'Images', images: await listImages(source), tables: [] };
  if (source.type === 'api') return { dialect: 'API', endpoints: source.endpoints || [], tables: [] };
  if (source.type === 'note' || source.type === 'doc') return { dialect: 'Document', text: await docText(source), tables: [] };
  if (SERVER_TYPES[source.type]) return serverSchema(source);
  const engine = await localEngine([source], `explorer:${id}`);
  return { dialect: 'SQLite', tables: engine.tables, problems: engine.problems };
}
async function explorerQuery(id, sql, limit = RESULT_ROWS) {
  const source = byId(id);
  if (SERVER_TYPES[source.type]) return queryServer(source, sql, limit);
  if (!isLocal(source)) throw new Error('This source has no SQL tables.');
  return queryLocal(await localEngine([source], `explorer:${id}`), sql, limit);
}
function imagePreview(id, relative) {
  const source = byId(id);
  const image = nativeImage.createFromPath(imagePath(source, relative));
  if (image.isEmpty()) throw new Error('Could not open that image.');
  return image.resize({ width: Math.min(900, image.getSize().width) }).toDataURL();
}
function writeExport(result, format) {
  if (format === 'xlsx') {
    const sheet = XLSX.utils.aoa_to_sheet([result.columns, ...result.rows]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Data');
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  }
  return '﻿' + Papa.unparse({ fields: result.columns, data: result.rows }, { escapeFormulae: /^[=@\t\r]|^[+-](?![\d.,\s]*$)/ });   // 5.0: text from outside never runs as a formula in Excel
}
function clearChat(chatId) { extracted.delete(chatId); tablesLoaded.delete(chatId); for (const [key] of engines) if (key.startsWith(`${chatId}|`)) dropEngine(key); return forgetSavedTables(chatId); }

module.exports = {
  addPhotoLibrary,
  groupingHint,
  asksPerGroup,
  asksPerPeriod,
  asksTotal,
  rankingHint,
  init, list, addPaths, addImageFolder, saveServer, testServer, remove, rename, sourcesFor,
  buildEndpoints, loadEndpoints, runFlowUi, suggestLinks, isSpreadsheet, spreadsheetPreview, forgetSavedTables, savedTablesUsage, saveChatTables, promptFor, toolsFor, runTool, searchDocs, DATA_TOOL_NAMES, needsTools, layeredDocs, globalIds, setScope, getFull, saveNote, addDocs, saveApi, apiForUi, runEndpoint, importDocs, DOC_EXTENSIONS, explorerSchema, explorerQuery, imagePreview, writeExport, clearChat,
  DATA_EXTENSIONS, SQLITE_EXTENSIONS, readOnlySql
};
