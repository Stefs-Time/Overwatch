// Usage: node cdp.mjs <port> <out.png|-> <js expression, or @file.js>   (.js suites only: an .mjs suite is run by itself)
// Exits with 1 when the script failed: an error, a FAIL line, or a profile that is not a test profile.
import fs from 'node:fs';
const [port, out, rawExpr] = process.argv.slice(2);
const expr = rawExpr?.startsWith('@') ? fs.readFileSync(rawExpr.slice(1), 'utf8') : rawExpr;
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const msg = JSON.parse(e.data); if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } };
await new Promise(r => ws.onopen = r);
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
if (expr) {
  const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  const said = JSON.stringify(res.result?.result?.value ?? res.result?.exceptionDetails ?? res, null, 1);
  console.log(said);
  if (res.result?.exceptionDetails || !res.result || /\bFAIL\b|WRONG PROFILE|"ERR /.test(said || '')) process.exitCode = 1;
}
if (out && out !== '-') {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('saved', out);
}
ws.close();
