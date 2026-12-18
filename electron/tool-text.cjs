// Recovering tool calls that a model wrote as text instead of calling the tool (small models do this often).
// Kept on its own so it can be tested without the app.

// Small models sometimes write a tool call as JSON text instead of calling it. Recover those calls.
function textToolCalls(content, toolset) {
  const names = new Set(toolset.map(t => t.function.name));
  const text = String(content || '');
  let start = text.search(/[[{]\s*"(name|function)"\s*:/);
  let candidate;
  if (start < 0) {
    // Also "api_flow {...}" or "run_sql({...})" written as text (models copy the examples in their instructions).
    const inline = new RegExp(`(^|[\\s\`'"(])(${[...names].map(n => n.replace(/\W/g, '')).join('|')})\\s*\\(?\\s*(?=\\{)`).exec(text);
    if (!inline) return null;
    start = inline.index + inline[1].length;
    const from = inline.index + inline[0].length;
    let depth = 0, inString = false, end = text.length;
    for (let i = from; i < text.length; i++) {
      const ch = text[i];
      if (inString) { if (ch === '\\') i++; else if (ch === '"') inString = false; continue; }
      if (ch === '"') inString = true; else if (ch === '{') depth++; else if (ch === '}' && --depth === 0) { end = i + 1; break; }
    }
    candidate = `{"name":"${inline[2]}","parameters":${text.slice(from, end)}}`;
  } else candidate = text.slice(start).replace(/```\s*$/, '').trim();
  // Small models write Windows paths with single backslashes ("C:\Users\…"), which is not valid JSON; double any
  // backslash that does not start a valid escape. Valid JSON is left as it is.
  candidate = fixEscapes(candidate);
  // Small models often drop the final closing braces; add the missing ones.
  const missing = (candidate.match(/\{/g) || []).length - (candidate.match(/\}/g) || []).length;
  if (missing > 0 && missing < 5) candidate += '}'.repeat(missing);
  let parsed = null;
  // Take the longest prefix that parses: the model may add prose after the JSON.
  for (let end = candidate.length; end > 0 && !parsed; end = Math.max(candidate.lastIndexOf('}', end - 2), candidate.lastIndexOf(']', end - 2)) + 1) {
    try { parsed = JSON.parse(candidate.slice(0, end)); } catch {}
  }
  if (!parsed) { try { parsed = candidate.split(/\n(?=\s*\{)/).map(line => JSON.parse(line)); } catch {} }
  // Last resort for broken JSON: keep the tool name and the simple text fields that are clearly readable
  // (source, flow, endpoint, path…). The tool itself validates them, so a wrong guess just returns an error.
  if (!parsed) {
    const name = /"name"\s*:\s*"([\w-]+)"/.exec(candidate)?.[1];
    if (!name || !names.has(name)) return null;
    const args = {};
    for (const key of ['source', 'flow', 'endpoint', 'path', 'method', 'sql', 'title', 'table', 'query_text']) {
      const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(candidate);
      if (!m || !m[1].trim()) continue;
      try { args[key] = JSON.parse(`"${m[1]}"`); } catch { args[key] = m[1]; }   // never let a rescue end the reply
    }
    if (!Object.keys(args).length) return null;
    parsed = { name, parameters: args };
  }
  const list = (Array.isArray(parsed) ? parsed : [parsed]).map(c => ({ name: c.name || c.function?.name || c.function, args: c.parameters || c.arguments || c.function?.arguments || {} }));
  if (!list.length || !list.every(c => typeof c.name === 'string' && names.has(c.name))) return null;
  const parseArgs = (a) => { if (typeof a !== 'string') return a; try { return JSON.parse(a); } catch { return {}; } };
  return { calls: list.map(c => ({ function: { name: c.name, arguments: parseArgs(c.args) } })), text: text.slice(0, start).replace(/`{1,3}(json)?\s*$/i, '').trim() };
}

// Valid escapes (\" \\ \/ \b \f \n \r \t \uXXXX) are kept; any other backslash becomes a literal one.
function fixEscapes(text) {
  return text.replace(/\\(["\\/bfnrt]|u[0-9a-fA-F]{4})|\\/g, (whole, valid) => valid ? whole : '\\\\');
}

// A reply that is (or contains) one plain read-only query instead of a run_sql call: { source, sql, title } to run it,
// or null. Only one statement; the source is the only one offered, or "local" (files and API tables).
function printedQuery(content, sources) {
  const text = String(content || '');
  const blocks = [...text.matchAll(/```(?:sql)?\s*([\s\S]*?)```/gi)].map(m => m[1].trim()).filter(b => /^(SELECT|WITH)\b/i.test(b));
  let sql = blocks.length === 1 ? blocks[0] : blocks.length ? null : (/(?:^|\n)\s*((?:SELECT|WITH)\b[\s\S]*?\bFROM\b[\s\S]*?)(?:;|\n\s*\n|$)/i.exec(text) || [])[1];
  if (!sql) return null;
  // More than one statement in the reply: not a single query to run for the model.
  if (!blocks.length && /;\s*(SELECT|WITH|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|EXEC)\b/i.test(text)) return null;
  sql = sql.trim().replace(/;\s*$/, '');
  if (sql.includes(';') || !/\bFROM\b/i.test(sql) || sql.length > 4000) return null;
  const source = sources.length === 1 ? sources[0] : sources.includes('local') ? 'local' : null;
  return source ? { source, sql, title: 'Query result' } : null;
}

// Figures in an answer that appear in none of this turn's query results (small models sometimes add numbers up in
// their head, or copy them wrongly). Ignored: small numbers (under 100), years, and numbers the user wrote.
// tables: [{ rows: [[...]], sql }]. Returns the unsupported figures as written in the answer.
// perGroup (the question asks for a figure for each month, colour…): only grouped results count, so a grand total
// reported as one month's figure is caught too.
// perPeriod (each month, week, quarter or year): rows grouped by a single date or day do not count either, so one day's
// figure reported as a month's is caught.
function groupsByDay(sql) {
  const m = /\bGROUP\s+BY\s+([\s\S]+?)(?:\bHAVING\b|\bORDER\b|\bLIMIT\b|$)/i.exec(String(sql || ''));
  return !!m && m[1].split(',').some(c => /^["`[]?(date|day|datetime|timestamp)["`\]]?$/i.test(c.trim()));
}
// wantsTotal ("total sales"): an average is not a total, so results that average without summing do not count.
const averagesOnly = (sql) => /\bAVG\s*\(/i.test(String(sql || '')) && !/\bSUM\s*\(/i.test(String(sql || ''));
function unsupportedFigures(answer, tables, question = '', { perGroup = false, perPeriod = false, wantsTotal = false } = {}) {
  const values = [];
  const usable = (tables || []).filter(t => (!perGroup || !t.sql || /\bGROUP\s+BY\b/i.test(t.sql) || (t.rows || []).length > 1) && !(perPeriod && groupsByDay(t.sql)) && !(wantsTotal && averagesOnly(t.sql)));
  let anyFigures = false;   // with no figures in any result (a list of names), there is nothing to check against
  for (const t of tables || []) for (const row of t.rows || []) for (const cell of row || []) {
    const n = typeof cell === 'number' ? cell : /^-?\d[\d,]*(\.\d+)?$/.test(String(cell ?? '').trim()) ? Number(String(cell).replace(/,/g, '')) : NaN;
    if (!Number.isFinite(n)) continue;
    anyFigures = true;
    if (usable.includes(t)) values.push(n);
  }
  if (!anyFigures) return [];
  // A number: 1,234,567.89 (thousands groups) or 1234567.89; a comma after it is punctuation, not part of it.
  const NUMBER = /-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g;
  const asked = new Set((String(question).match(NUMBER) || []).map(s => Number(s.replace(/,/g, ''))));
  const out = [];
  // Not figures: IP addresses and version numbers (1.2.3), dates (2026-09-01, 01/09/2026), times (10:30) and
  // identifiers glued to letters (INV-20231, v2).
  const prose = String(answer || '')
    .replace(/\b\d+(?:\.\d+){2,}\b/g, ' ')
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/[\p{L}_-]+\d[\d\p{L}_-]*|\d+[\p{L}_]+[\p{L}\d_-]*/gu, m => /^\d[\d,.]*(?:k|m|bn)?$/i.test(m) ? m : ' ');
  for (const raw of prose.match(NUMBER) || []) {
    const n = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(n) || Math.abs(n) < 100 || asked.has(n) || (Number.isInteger(n) && n >= 1900 && n <= 2100 && !raw.includes(','))) continue;
    // Exact, or the same value rounded the usual ways (to cents, to one decimal, or to a whole number).
    const found = values.some(v => Math.abs(v - n) < 0.006 || Math.round(v) === n || Math.abs(Math.round(v * 10) / 10 - n) < 0.001 || (Number.isInteger(n) && Math.trunc(v) === n));
    if (!found && !out.includes(raw)) out.push(raw);
  }
  return out;
}

module.exports = { textToolCalls, fixEscapes, printedQuery, unsupportedFigures, groupsByDay };
