// Finds what makes the window scroll sideways at a given width, on the chat with a message.
// Usage: node tests/run/wide-check.mjs [port] [width]
const [port = '9335', width = '420'] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Emulation.setDeviceMetricsOverride', { width: Number(width), height: 820, deviceScaleFactor: 1, mobile: false });
await new Promise(r => setTimeout(r, 600));
const ev = async (x) => (await cdp('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: x })).result.result?.value;
await ev(`(async () => { $$('.help-modal:not(.hidden)').forEach(m => m.classList.add('hidden')); newChat(); await new Promise(r => setTimeout(r, 1500)); state.chats.unshift({ id: 'vc', title: 'V', model: 'x', messages: [{ role: 'user', content: 'hi' }] }); openChat('vc'); await new Promise(r => setTimeout(r, 600)); return 1; })()`);
console.log(JSON.stringify(await ev(`[document.documentElement.scrollWidth, shell.page, ...[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && e.getBoundingClientRect().width > 0).slice(0, 14).map(e => (e.id || e.className.baseVal || e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().left) + '-' + Math.round(e.getBoundingClientRect().right))]`)));
await cdp('Emulation.clearDeviceMetricsOverride');
process.exit(0);
