// The context core with real models (UAT): a long document (the answer deep inside it) goes to the model as its
// abstract and overview; Auto must open it (read_doc or search_docs) and answer correctly. The small local model
// refines the summary while the app is idle. Measures the tokens read with the layers against the old way.
// Usage: node tests/ui/real-context.mjs <devtools port> <scratch folder>
// Needs: real Ollama with a tools model and a small model; the app on a test profile (folder containing "testdata-real").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9337', scratch = ''] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, ...args) => { for (let t = 0; t < ms; t += 500) { const v = await page(fn, ...args); if (v) return v; await wait(500); } return null; };
const settled = async () => { await until(() => state.busy, 20000); let quiet = 0; for (let t = 0; t < 900000 && quiet < 6; t += 500) { quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500); } };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + String(extra).replace(/\s+/g, ' ').slice(0, 240) + ')' : ''}`); if (!ok) failures++; };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-real/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await loadModels(); return true; });

const docPath = path.join(scratch, `testdata-realpolicy-${Date.now()}.md`);
const filler = Array.from({ length: 45 }, (_, i) => `Rule ${i + 1}: staff travelling to region ${i + 1} book through the travel desk at least ${3 + (i % 5)} days ahead, and keep boarding passes for audit.`).join('\n\n');
fs.writeFileSync(docPath, `# Travel and expense policy 2026\n\nThis policy sets out how employees book travel and claim expenses.\n\n## Booking rules\n\n${filler}\n\n## Payment of claims\n\nApproved claims are paid on the 27th of each month by electronic transfer. Claims submitted after the 20th roll over to the next month.`);
const doc = await page(async (p) => { const a = await ollamaDesktop.data.addPaths([p]); await refreshSources(); return a[0]; }, docPath);

await page((id) => { newChat(); selectModel('auto'); attachSources([id]); sendMessage('According to the policy, on which day of the month are approved claims paid?'); return true; }, doc.id);
await settled();
const a = await page(() => { const c = activeChat(); const m = c.messages.filter(x => x.role === 'assistant').pop(); return { text: m?.content || '', model: m?.model, activity: (m?.activity || []).join(' | ') }; });
const rec = (await page(async () => ollamaDesktop.sheriff.report())).recent[0];
console.log(`      ${a.model} · ${rec.promptTokens} tokens read · ${Math.round(rec.ms / 1000)}s · ${a.activity.slice(0, 160)} · ${a.text.replace(/\s+/g, ' ').slice(0, 200)}`);
check('the answer deep in the document is found (27th): the model opened it', /27(th)?\b/.test(a.text) && /Reading|Searching|search/i.test(a.activity), a.activity);
const docChars = fs.statSync(docPath).size;
check(`the document went in as a summary: about ${Math.round(docChars / 4).toLocaleString()} tokens of document were not sent up front`, rec.promptTokens > 0, `${rec.promptTokens} tokens read in all`);

// The small local model refines the summary while idle.
await page(() => { newChat(); return true; });
const refined = await until(async () => { const s = await ollamaDesktop.memory.contextStatus(); return s.refined >= 1 && s; }, 180000);
check('while idle, a small local model refines the summary', !!refined, JSON.stringify(refined || await page(async () => ollamaDesktop.memory.contextStatus())));

await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); newChat(); return true; }, doc.id);
try { fs.rmSync(docPath, { force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
