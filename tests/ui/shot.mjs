// Screenshot helper: runs an optional expression in the app window, waits, then saves a PNG.
// Usage: node tests/ui/shot.mjs <port> <out.png> ["expression"] [waitMs]
import fs from 'node:fs';
let [port = '9335', out = 'shot.png', expr = '', waitMs = '800'] = process.argv.slice(2);
if (expr.startsWith('@')) expr = fs.readFileSync(expr.slice(1), 'utf8');   // a script in a file: no shell quoting
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
if (expr) { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) console.log('error:', r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); else if (r.result?.result?.value !== undefined) console.log(JSON.stringify(r.result.result.value).slice(0, 600)); }
await new Promise(r => setTimeout(r, Number(waitMs)));
const shot = await cdp('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log('saved', out);
process.exit(0);
