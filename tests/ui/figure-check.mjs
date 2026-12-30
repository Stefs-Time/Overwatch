// Safety nets for small models, with scripted replies from mock Ollama (repeatable, no real model):
//  A. an answer with a figure that is in no query result is sent back once, and the corrected answer is shown;
//  B. still wrong after that: the answer is shown with a "Check these figures" warning;
//  C. a query printed instead of run is run by the app (read-only) and its result handed back.
// Usage: node tests/ui/figure-check.mjs <devtools port>   (app on a testdata-mock profile, mock on 11500)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 200)})` : ''}`); if (!ok) failed++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-fig-'));
const csv = path.join(dir, 'sales_fig.csv');
fs.writeFileSync(csv, 'Month,Sales\nSeptember,100.25\nSeptember,200.50\nOctober,300.75\n');
const source = await page(async (p) => { const [s] = await ollamaDesktop.data.addPaths([p]); await refreshSources(); return s; }, csv);
const ask = (text) => page(async (t, id) => {
  newChat(); selectModel('thinker:14b'); attachSources([id]);
  $('#prompt').value = t; $('#composer').requestSubmit();
  await new Promise(r => setTimeout(r, 300));
  for (let i = 0; i < 100 && state.busy; i++) await new Promise(r => setTimeout(r, 200));
  const last = [...document.querySelectorAll('.message.assistant')].at(-1);
  return { text: last?.querySelector('.message-body')?.innerText || '', cards: last?.querySelectorAll('.artifacts strong').length || 0 };
}, text, source.id);
const grouped = { tool_calls: [{ function: { name: 'run_sql', arguments: { source: 'local', sql: 'SELECT Month, SUM(Sales) AS total FROM sales_fig GROUP BY Month', title: 'Sales by month' } } }] };

// A: wrong figure, then corrected.
await mock('/mock/reset', { delayMs: 30 });
await mock('/mock/script', { replies: [grouped, { content: 'September: 185,111.51 and October: 300.75' }, { content: 'September: 300.75 and October: 300.75' }] });
let r = await ask('What were the total sales for each month?');
let log = (await mock('/mock/state')).log;
check('A: the wrong figure was sent back once', log.length === 3 && /185,111\.51 is not in any query result/.test(log[2].last || ''), `${log.length} model calls · ${log[2]?.last}`);
check('A: the corrected answer is shown, without a warning', /September: 300\.75/.test(r.text) && !/Check these figures/.test(r.text), r.text);

// B: still wrong after the second try: shown with a warning.
await mock('/mock/reset', { delayMs: 30 });
await mock('/mock/script', { replies: [grouped, { content: 'September: 185,111.51' }, { content: 'September: 185,111.51 for sure' }] });
r = await ask('What were the total sales for each month?');
log = (await mock('/mock/state')).log;
check('B: asked only once more (no endless retries)', log.length === 3, `${log.length} model calls`);
check('B: warning names the unsupported figure', /Check these figures:\s*185,111\.51/.test(r.text), r.text);

// C: a query printed instead of run.
await mock('/mock/reset', { delayMs: 30 });
await mock('/mock/script', { replies: [{ content: 'SELECT Month, SUM(Sales) AS total FROM sales_fig GROUP BY Month' }, { content: 'October: 300.75, September: 300.75' }] });
r = await ask('Total sales per month?');
log = (await mock('/mock/state')).log;
check('C: the printed query was run by the app (result table shown)', r.cards > 0, `${r.cards} tables`);
check('C: one call to print it, one to answer from the result', log.length === 2 && /300\.75/.test(r.text), `${log.length} model calls · ${r.text}`);

// D: declining "open an app" is final for that message, even if the model asks again.
await mock('/mock/reset', { delayMs: 30 });
const openIt = { tool_calls: [{ function: { name: 'open_app', arguments: { application: 'Notepad' } } }] };
await mock('/mock/script', { replies: [openIt, openIt, { content: 'I did not open Notepad.' }] });
const declined = await page(async () => {
  await refreshActions();
  newChat(); selectModel('thinker:14b');
  $('#prompt').value = 'Open Notepad'; $('#composer').requestSubmit();
  let asked = 0;
  await new Promise(r => setTimeout(r, 300));
  for (let i = 0; i < 150 && state.busy; i++) { await new Promise(r => setTimeout(r, 100)); if (!$('#screenActionModal').classList.contains('hidden')) { asked++; $('#cancelScreenAction').click(); } }
  await refreshActions();
  return { asked, text: [...document.querySelectorAll('.message.assistant')].at(-1)?.querySelector('.message-body')?.innerText || '' };
});
log = (await mock('/mock/state')).log;
check('D: asked once; the second attempt is refused without asking', declined.asked === 1 && log.length === 3, `${declined.asked} approval(s), ${log.length} model calls · ${declined.text}`);

await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); return true; }, source.id).catch(() => {});
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
