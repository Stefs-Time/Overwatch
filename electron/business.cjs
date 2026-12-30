// 4.0 (PLAN-4 phase 7b): the Business desk. Saved views over your data connectors (files, databases, APIs): a
// read-only query, shown as a table and a chart, with an optional limit ("Needs you" when it is crossed) and a trend
// (this period against the one before). Every number comes from the query; nothing is estimated. Overwatch can draft
// the query from your words and the tables it sees; you check it before saving.
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');

let file = '', deps = {};   // deps: { query(sourceId, sql), readOnly(sql), schema(sourceId), ask(system, user) }
function init({ dataDir, ...rest }) { file = path.join(dataDir, 'business-views.json'); deps = rest; }
const load = () => safe.readJson(file, [], Array.isArray);
const store = (l) => safe.writeJson(file, l);

const TEMPLATES = [
  { name: 'Invoice summary', ask: 'Total invoiced and total paid per month for the last 12 months.', chart: 'bar' },
  { name: 'Overdue customers', ask: 'Customers with unpaid invoices past their due date: customer, amount owed, days overdue, most owed first.', chart: 'table' },
  { name: 'Helpdesk per application', ask: 'Tickets opened and closed per application this week.', chart: 'bar' },
  { name: 'Resolution time', ask: 'Average hours to resolve a ticket, per application, per week, for the last 8 weeks.', chart: 'line' }
];
const OPS = { '>': (a, b) => a > b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '=': (a, b) => a === b };
const num = (v) => typeof v === 'number' ? v : v !== null && v !== '' && v !== undefined && !Number.isNaN(Number(v)) ? Number(v) : null;

function clean(v) {
  const name = String(v.name || '').trim().slice(0, 80);
  if (!name) throw new Error('Give the view a name.');
  if (!v.sourceId) throw new Error('Choose the data it reads.');
  const sql = deps.readOnly(v.sql);
  let limit = null;
  if (v.limit && v.limit.column) {
    if (!OPS[v.limit.op]) throw new Error('The limit needs one of > >= < <= =.');
    if (num(v.limit.value) === null) throw new Error('The limit needs a number.');
    limit = { column: String(v.limit.column), op: v.limit.op, value: num(v.limit.value) };
  }
  return { name, sourceId: String(v.sourceId), sql, chart: ['bar', 'line', 'table'].includes(v.chart) ? v.chart : 'table', limit };
}
function list() { return load(); }
function save(v) {
  const l = load();
  const i = v.id ? l.findIndex(x => x.id === v.id) : -1;
  const next = { ...(i >= 0 ? l[i] : { id: crypto.randomUUID(), created: new Date().toISOString() }), ...clean(v) };
  if (i >= 0 && (l[i].sql !== next.sql || l[i].sourceId !== next.sourceId)) next.last = null;
  if (i >= 0) l[i] = next; else l.push(next);
  store(l); return next;
}
function remove(id) { store(load().filter(x => x.id !== id)); return true; }

// What crossed the limit: the rows where column op value.
function crossed(view, result) {
  if (!view.limit) return [];
  const c = result.columns.findIndex(x => String(x).toLowerCase() === view.limit.column.toLowerCase());
  if (c < 0) return [];
  return result.rows.filter(r => { const v = num(r[c]); return v !== null && OPS[view.limit.op](v, view.limit.value); });
}
// 5.0: "Nov 2026" sorts by its month, not by its letters (Apr, Aug, Dec, Feb…), and 2026-9 before 2026-10.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function periodKey(v) {
  if (v instanceof Date) return v.toISOString();
  const s = String(v ?? '').trim(), m = /^([a-z]{3})\w*\s+(\d{4})$/i.exec(s);
  return m ? `${m[2]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}` : s.replace(/\d+/g, (d) => d.padStart(2, '0'));
}
// A trend when the first column is a period (date, 2026-11, 2026-W46, "Nov 2026"…) and another is a number:
// the last period against the one before it.
function trend(result) {
  if (!result.rows.length || result.columns.length < 2) return null;
  const periodLike = (v) => /^\d{4}([-/]\d{1,2}([-/]\d{1,2})?|-?W\d{1,2})?$|^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d{4}$/i.test(String(v ?? '').trim()) || v instanceof Date;
  if (!result.rows.every(r => periodLike(r[0]))) return null;
  const rows = [...result.rows].sort((a, b) => periodKey(a[0]).localeCompare(periodKey(b[0])));
  if (rows.length < 2) return null;
  const last = rows.at(-1), prev = rows.at(-2);
  const out = [];
  for (let i = 1; i < result.columns.length; i++) {
    const a = num(last[i]), b = num(prev[i]);
    if (a === null || b === null) continue;
    out.push({ column: result.columns[i], period: String(last[0]), before: String(prev[0]), value: a, previous: b, change: a - b, pct: b ? Math.round((a - b) / Math.abs(b) * 1000) / 10 : null });
  }
  return out.length ? out : null;
}
// Thousands with a space (12 000), the same in Node and in the app (their locale data differ).
const fmt = (n) => { const [i, d] = String(Math.round(n * 100) / 100).split('.'); return i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (d ? '.' + d : ''); };
// A short summary in words, from the numbers only.
function summary(view, result) {
  const L = [`${view.name}: ${result.rows.length} row${result.rows.length === 1 ? '' : 's'}${result.truncated ? ' (first ones shown)' : ''}.`];
  const t = trend(result);
  if (t) for (const x of t.slice(0, 3)) L.push(`${x.column}: ${fmt(x.value)} in ${x.period}, ${x.change === 0 ? 'the same as' : `${x.change > 0 ? 'up' : 'down'} ${fmt(Math.abs(x.change))}${x.pct !== null ? ` (${Math.abs(x.pct)}%)` : ''} on`} ${x.before} (${fmt(x.previous)}).`);
  else if (result.rows.length > 1) {
    for (let i = 0; i < result.columns.length && L.length < 4; i++) {
      const vals = result.rows.map(r => num(r[i])); if (vals.some(v => v === null) || /id$|^id|year|month|week|day/i.test(result.columns[i])) continue;
      L.push(`Total ${result.columns[i]}: ${fmt(vals.reduce((a, b) => a + b, 0))}.`);
    }
  } else if (result.rows.length === 1) L.push(result.columns.map((c, i) => `${c}: ${result.rows[0][i]}`).join(', ') + '.');
  const over = crossed(view, result);
  if (view.limit) L.push(over.length ? `${over.length} row${over.length === 1 ? '' : 's'} with ${view.limit.column} ${view.limit.op} ${fmt(view.limit.value)}.` : `Nothing with ${view.limit.column} ${view.limit.op} ${fmt(view.limit.value)}.`);
  return L.join(' ');
}

async function run(id) {
  const v = load().find(x => x.id === id);
  if (!v) throw new Error('That view is no longer saved.');
  const result = await deps.query(v.sourceId, v.sql);
  const over = crossed(v, result);
  v.last = { at: new Date().toISOString(), rows: result.rows.length, crossed: over.length, summary: summary(v, result) };
  // 5.0: into the list as it is now: a view you removed or changed while its query ran came back as it was.
  const cur = load(), i = cur.findIndex(x => x.id === id);
  if (i >= 0 && cur[i].sql === v.sql) { cur[i].last = v.last; store(cur); }
  return { view: v, result, crossed: over.length, trend: trend(result), summary: v.last.summary };
}
// The views with a limit, run in the background (one at a time); errors are kept on the view.
async function checkAll() {
  for (const v of load().filter(x => x.limit)) {
    try { await run(v.id); } catch (e) { const l = load(); const x = l.find(y => y.id === v.id); if (x) { x.last = { ...(x.last || {}), at: new Date().toISOString(), error: String(e.message || e).slice(0, 200) }; store(l); } }
  }
}
// "Needs you": views whose last run crossed their limit.
const alerts = () => load().filter(v => v.limit && v.last?.crossed > 0).map(v => ({ id: v.id, name: v.name, crossed: v.last.crossed, text: v.last.summary }));

// Overwatch drafts the query from your words and the tables it can see. It is checked as read-only.
async function draft(sourceId, words) {
  const schema = await deps.schema(sourceId);
  const tables = (schema?.tables || []).slice(0, 40).map(t => `${t.name}(${(t.columns || []).slice(0, 40).map(c => c.name + (c.type ? ' ' + c.type : '')).join(', ')})`).join('\n');
  if (!tables) throw new Error('That source has no tables to query.');
  const sqlKind = schema.dialect || 'SQLite';
  const raw = await deps.ask(`Write one read-only ${sqlKind} SELECT query for the request, using only these tables and columns:\n${tables}\nUse clear column names (AS). For "per month" use the period as the first column (YYYY-MM). Return only the SQL, no explanation.`, String(words || '').slice(0, 2000));
  const sql = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*?```(?:sql)?\s*/i, (m) => m.includes('```') ? '' : m).replace(/```[\s\S]*$/, '').trim();
  return deps.readOnly(sql);
}

module.exports = { init, list, save, remove, run, checkAll, alerts, crossed, trend, summary, draft, TEMPLATES };
