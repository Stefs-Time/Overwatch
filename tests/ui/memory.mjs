// What the assistant remembers, in the real window against mock Ollama: the offer, Save, the facts reaching the model
// in every chat, Settings → Memory, forgetting, and the off switch.
// Usage: node tests/ui/memory.mjs <devtools port>
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value; };
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 190)})` : ''}`); if (!ok) failed++; };
const system = async () => ((await (await fetch(MOCK + '/mock/last')).json()).messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
const ask = (text) => page(async (t) => { newChat(); selectModel('thinker:14b'); $('#prompt').value = t; $('#composer').requestSubmit(); for (let i = 0; i < 40 && !state.busy; i++) await new Promise(r => setTimeout(r, 100)); for (let i = 0; i < 200 && state.busy; i++) await new Promise(r => setTimeout(r, 150)); await new Promise(r => setTimeout(r, 600)); return { offer: $('#memoryOffer').classList.contains('hidden') ? '' : $('#memoryOfferText')?.value || '' }; }, text);

await page(async () => { await ollamaDesktop.memory.clear(); const s = await ollamaDesktop.getSettings(); applyFeatures(await ollamaDesktop.saveSettings({ ...s, memoryOn: true })); return true; });
await mock('/mock/reset', { delayMs: 20 });
let r = await ask('Please remember that I take my coffee black.');
check('a fact in your message is offered, not saved', r.offer === 'I take my coffee black' && (await page(async () => (await ollamaDesktop.memory.list()).length)) === 0, r.offer);
check('the model is told it is not saved until you press Save', /will be remembered once they press Save/.test(await system()));
await page(async () => { $('#memoryOfferText').value = 'I take my coffee black, no sugar'; $('#memoryOfferYes').click(); await new Promise(r => setTimeout(r, 400)); return true; });
const saved = await page(async () => (await ollamaDesktop.memory.list()).map(f => f.text));
check('Save keeps your edited wording', saved.length === 1 && saved[0] === 'I take my coffee black, no sugar', saved.join());
await mock('/mock/reset', { delayMs: 20 });
r = await ask('What should I drink this morning?');
check('a new chat: the model knows what you saved', /What you know about the user[\s\S]*I take my coffee black, no sugar/.test(await system()));
check('a plain question offers nothing', r.offer === '');
r = await ask('My name is Jordan and I need a budget.');
await page(async () => { $('#memoryOfferNo').click(); return true; });
check('"No" saves nothing', (await page(async () => (await ollamaDesktop.memory.list()).length)) === 1);

// Settings → Memory.
const pane = await page(async () => {
  await openSettingsTab('memory');
  $('#memoryAddInput').value = 'I live in Cape Town'; $('#memoryAddForm').requestSubmit();
  // The row of the fact just added, by its id: an earlier suite (the visual tour) can leave an old "Cape Town" row on
  // the page, and picking that one changed a fact that no longer exists.
  let fresh = null; for (let i = 0; i < 40 && !fresh; i++) { const f = (await ollamaDesktop.memory.list()).find(x => x.text === 'I live in Cape Town'); fresh = f && $$('#memoryList [data-memory-id]').find(x => x.dataset.memoryId === f.id); if (!fresh) await new Promise(r => setTimeout(r, 100)); }
  const rows = $$('#memoryList [data-memory-id]').map(i => i.value);
  const input = fresh;
  const said = []; const toast0 = window.toast; window.toast = (m) => { said.push(m); return toast0(m); };
  input.value = 'I live in Stellenbosch'; input.onchange(); for (let i = 0; i < 30 && !(await ollamaDesktop.memory.list()).some(f => f.text === 'I live in Stellenbosch'); i++) await new Promise(r => setTimeout(r, 100));
  window.toast = toast0;
  return { rows, after: (await ollamaDesktop.memory.list()).map(f => f.text), said: said.join(' / '), row: input.dataset.memoryId, ids: (await ollamaDesktop.memory.list()).map(f => f.id).join() };
});
check('Settings → Memory: add', pane.rows.includes('I live in Cape Town'), pane.rows.join(' | '));
check('Settings → Memory: change', pane.after.includes('I live in Stellenbosch') && !pane.after.includes('I live in Cape Town'), `${pane.after.join(' | ')} · the page said: ${pane.said} · row ${pane.row} of ${pane.ids}`);
r = await ask('Please forget where I live.');
check('"forget where I live" offers that fact', /Stellenbosch/.test(r.offer), r.offer);
await page(async () => { $('#memoryOfferYes').click(); await new Promise(r => setTimeout(r, 400)); return true; });
check('…and Forget deletes it', !(await page(async () => (await ollamaDesktop.memory.list()).map(f => f.text))).some(t => /Stellenbosch/.test(t)));

// Off switch.
await page(async () => { const s = await ollamaDesktop.getSettings(); applyFeatures(await ollamaDesktop.saveSettings({ ...s, memoryOn: false })); return true; });
await mock('/mock/reset', { delayMs: 20 });
r = await ask('Remember that I like tea.');
check('switched off: nothing offered', r.offer === '');
check('switched off: saved facts are not used', !/What you know about the user/.test(await system()));
await page(async () => { const s = await ollamaDesktop.getSettings(); applyFeatures(await ollamaDesktop.saveSettings({ ...s, memoryOn: true })); await ollamaDesktop.memory.clear(); closeModal($('#settingsModal')); return true; });
console.log(failed ? `\n${failed} failed` : '\nAll passed');
ws.close();
process.exit(failed ? 1 : 0);
