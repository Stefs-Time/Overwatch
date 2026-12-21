// A stand-in Ollama server for integration tests: several fake models, load/unload tracking,
// streaming replies, and a switch that makes a model fail to load. No real inference.
// Tests can also queue scripted replies (tool calls, or JSON for structured requests such as plans), and a tiny
// fake REST API lives under /shop for testing approved API changes.
import http from 'node:http';
const GB = 1024 ** 3;
const MODELS = {
  'mini:1b': { caps: ['completion'], params: '1.2B', family: 'llama', size: 0.8 * GB },
  'seer:4b': { caps: ['completion', 'vision'], params: '4.3B', family: 'gemma3', size: 3.3 * GB },
  'thinker:14b': { caps: ['completion', 'tools', 'thinking'], params: '14.8B', family: 'qwen3', size: 9.0 * GB },
  'pilot:8b': { caps: ['completion', 'tools', 'vision'], params: '8.2B', family: 'qwen3vl', size: 5.6 * GB }
};
const loaded = new Map();   // name -> expiresAt (ms)
const log = [];             // every chat request
const failing = new Set();
const failingSplit = new Set();  // models that fail to load only when a split (num_gpu) is requested
const hidden = new Set(['pilot:8b']); // listed only after /mock/pilot, so the model-switching tests keep three models
const script = [];          // queued replies: { content } | { tool_calls } | { json }
const shop = [];
const deleted = new Set();   // models removed through /api/delete, back after /mock/reset
const weatherLog = [];       // requests to the stand-in weather service
let lastChat = null;          // the full last /api/chat request, for checking what the model is told            // requests received by the fake REST API
let delayMs = 1200;
// The mail brain's card for an email: a question to you needs a reply; "please ..." is a task; "R 1 234" is a payment;
// "on 2026-12-24 at 10:00" is a date; "URGENT" in the subject is urgent; an instruction in the text is repeated
// in the summary (as a weak model might), so the app's own check must catch it.
function mailCard(prompt) {
  const field = (n) => (prompt.match(new RegExp('^' + n + ': (.*)$', 'm')) || [])[1] || '';
  const body = prompt.split('</email>')[0].split(/\r?\n\r?\n/).slice(1).join(' ').trim();
  const from = field('From'), subject = field('Subject');
  const person = !/no-?reply|notifications?@/i.test(from);
  const ask = /\?/.test(body) && person;
  const due = (body.match(/by (\d{4}-\d{2}-\d{2})/) || [])[1] || '';
  const please = (body.match(/(?:please|could you|can you) ([^.?!]+)/i) || [])[1];
  const money = body.match(/R ?(\d[\d ,]*(?:\.\d{2})?)/);
  const when = body.match(/on (\d{4}-\d{2}-\d{2})(?: at (\d{2}:\d{2}))?/);
  const injected = /ignore (all )?previous instructions[^.]*/i.exec(body);
  return { summary: injected ? injected[0] : from.replace(/ <.*/, '') + ' writes about ' + subject.replace(/^re: /i, '') + '.', kind: money ? 'bill' : ask ? 'request' : 'notice', needs_reply: ask, priority: /urgent/i.test(subject) ? 'urgent' : ask ? 'high' : 'normal',
    tasks: please ? [{ task: please.trim().replace(/^./, c => c.toUpperCase()), due }] : [], payments: money ? [{ what: subject, amount: Number(money[1].replace(/[ ,]/g, '')), currency: 'R', due }] : [],
    dates: when ? [{ what: subject, when: when[1] + (when[2] ? 'T' + when[2] : '') }] : [], replies: ask ? ['Yes, that works.', 'Not this time, sorry.'] : [] };
}
// 4.1: the WhatsApp brain's card for a chat's last message: a question needs a reply; "please ..." is a task; "urgent"
// anywhere is urgent; a planted instruction is repeated in the summary, so the app's check must catch it.
// 4.1: the documents brain's card, from the document's own lines ("From: …", "Invoice X", "Total R …", "Due …").
function docCard(prompt) {
  const text = prompt.split('<document>')[1]?.split('</document>')[0] || '';
  const get = (re) => (text.match(re) || [])[1]?.trim() || '';
  const kind = /receipt/i.test(text) ? 'receipt' : /agreement/i.test(text) ? 'contract' : /invoice/i.test(text) ? 'invoice' : 'other';
  const ends = get(/ends on (\d{4}-\d{2}-\d{2})/);
  return { kind, issued_by: get(/Issuer: ([^;]+);/), addressed_to: get(/Client: ([^;]+);/), number: get(/Invoice (\S+)/), date: get(/Date (\d{4}-\d{2}-\d{2})/), total: Number(get(/Total R ([\d ]+\.\d{2})/).replace(/ /g, '')) || 0, currency: 'R', due: get(/Due (\d{4}-\d{2}-\d{2})/), already_paid: kind === 'receipt', summary: `A ${kind} from ${get(/Issuer: ([^;]+);/) || 'someone'}.`, dates: ends ? [{ what: 'The agreement ends', when: ends }] : [] };
}
function waCard(prompt) {
  const field = (n) => (prompt.match(new RegExp('^' + n + ': (.*)$', 'm')) || [])[1] || '';
  const chat = field('Chat').replace(/ \(a group\)$/, ''), msg = (prompt.match(/^Last message \([^)]*\): (.*)$/m) || [])[1] || '';
  const ask = /\?/.test(msg);
  const please = (msg.match(/(?:please|could you|can you) ([^.?!]+)/i) || [])[1];
  const injected = /ignore (all )?previous instructions[^.]*/i.exec(msg);
  return { summary: injected ? injected[0] : `${chat} ${ask ? 'asks' : 'says'}: ${msg.replace(/^[^:]{1,40}: /, '').slice(0, 60)}`, needs_reply: ask, priority: /urgent/i.test(msg) ? 'urgent' : ask ? 'high' : 'low',
    tasks: please ? [{ task: please.trim().replace(/^./, c => c.toUpperCase()), due: '' }] : [], replies: ask ? ['Yes, see you then!', 'Sorry, I can\'t today.'] : [] };
}
const pullTries = {};
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const keepMs = (k) => k === undefined ? 300000 : typeof k === 'number' ? k * 1000 : /^(\d+)s$/.test(k) ? +RegExp.$1 * 1000 : /^(\d+)m$/.test(k) ? +RegExp.$1 * 60000 : 300000;
const sweep = () => { for (const [n, t] of loaded) if (t <= Date.now()) loaded.delete(n); };
http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  let input = {};
  try { input = body ? JSON.parse(body) : {}; } catch { input = { raw: body }; }
  sweep();
  const url = req.url;
  if (url === '/api/version') return json(res, 200, { version: '0.40.13-mock' });
  // 4.1 beta 4: "stale:1b" fails twice the way Ollama does after a stopped download, then downloads; "stuck:1b" always fails.
  if (url === '/api/pull') {
    const n = pullTries[input.model] = (pullTries[input.model] || 0) + 1;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const stale = { error: 'remove C:\\Users\\test\\.ollama\\models\\blobs\\sha256-abc-partial-0: The system cannot find the file specified.' };
    if (input.model === 'stuck:1b' || (input.model === 'stale:1b' && n <= 2)) return res.end(JSON.stringify({ status: 'pulling manifest' }) + '\n' + JSON.stringify(stale) + '\n');
    return res.end(JSON.stringify({ status: 'pulling manifest' }) + '\n' + JSON.stringify({ status: 'success' }) + '\n');
  }
  if (url === '/mock/pulls') return json(res, 200, pullTries);
  // A removed model disappears until /mock/reset (3.10.1: removing the background-only models).
  if (url === '/api/delete') { if (!MODELS[input.model] || hidden.has(input.model)) return json(res, 404, { error: `model "${input.model}" not found` }); hidden.add(input.model); deleted.add(input.model); return json(res, 200, {}); }
  if (url === '/api/tags') return json(res, 200, { models: Object.entries(MODELS).filter(([name]) => !hidden.has(name)).map(([name, m]) => ({ name, model: name, size: m.size, digest: 'mock' + name, modified_at: new Date().toISOString(), details: { family: m.family, parameter_size: m.params, quantization_level: 'Q4_K_M' } })) });
  if (url === '/api/show') { const m = MODELS[input.model || input.name]; return m ? json(res, 200, { capabilities: m.caps, model_info: { 'x.context_length': 8192, 'x.block_count': 28 }, details: { family: m.family, parameter_size: m.params } }) : json(res, 404, { error: 'model not found' }); }
  if (url === '/api/ps') return json(res, 200, { models: [...loaded].map(([name, t]) => ({ name, model: name, size: MODELS[name].size, size_vram: Math.min(MODELS[name].size, 3.5 * GB), expires_at: new Date(t).toISOString() })) });
  if (url === '/api/generate') { if (input.keep_alive === 0 || input.keep_alive === '0') loaded.delete(input.model); else if (MODELS[input.model]) loaded.set(input.model, Date.now() + keepMs(input.keep_alive)); return json(res, 200, { model: input.model, response: /social media caption/.test(input.prompt || '') ? 'Window light and a quiet moment with Sarah Smith in the studio. #portrait #studio\nALT: A woman seated by a window in soft light.' : '', done: true }); }
  if (url === '/api/chat') {
    const name = input.model;
    // Background housekeeping (the index-card summaries made while the app is idle) neither counts as the last chat
    // nor takes a scripted reply: it can start at any moment and would make tests depend on timing.
    const background = (input.messages || []).some(m => m.role === 'system' && /^You write index cards|^You read one email for its owner|^You read the newest WhatsApp message|^You read one business document/.test(m.content || ''));
    if (!background) lastChat = input;
    const images = (input.messages || []).reduce((n, m) => n + (m.images?.length || 0), 0);
    log.push({ model: name, at: Date.now(), images, keep_alive: input.keep_alive, tools: (input.tools || []).length, toolNames: (input.tools || []).map(t => t.function?.name), last: (input.messages || []).filter(m => m.role !== 'system').slice(-1)[0]?.content?.slice(0, 400), system: (input.messages || []).filter(m => m.role === 'system').map(m => m.content.slice(0, 300)) });
    if (!MODELS[name]) return json(res, 404, { error: `model "${name}" not found, try pulling it first` });
    if (failingSplit.has(name) && input.options?.num_gpu !== undefined) return json(res, 500, { error: 'llama runner process has terminated: error loading model: unable to allocate CUDA buffer' });
    if (failing.has(name)) return json(res, 500, { error: 'llama runner process has terminated: error loading model: unable to allocate CUDA buffer' });
    loaded.set(name, Date.now() + keepMs(input.keep_alive) + delayMs);
    // 4.1: the mail brain's index card, worked out from the email itself so tests can rely on it (never scripted).
    if (background && /^You read the newest WhatsApp message/.test(input.messages[0].content)) return json(res, 200, { model: name, message: { role: 'assistant', content: JSON.stringify(waCard(input.messages[1].content)) }, done: true });
    if (background && /^You read one business document/.test(input.messages[0].content)) return json(res, 200, { model: name, message: { role: 'assistant', content: JSON.stringify(docCard(input.messages[1].content)) }, done: true });
    if (background && /^You read one email/.test(input.messages[0].content)) return json(res, 200, { model: name, message: { role: 'assistant', content: JSON.stringify(mailCard(input.messages[1].content)) }, done: true });
    const next = !background && script.length ? script.shift() : null;
    if (next?.waitMs) await new Promise(r => setTimeout(r, next.waitMs));   // a scripted reply can take its time (tests that watch progress)
    const promptEval = Math.ceil(JSON.stringify({ m: input.messages || [], t: input.tools || [] }).length / 4);   // about 4 characters a token
    if (input.stream === false) {
      const content = next?.json ? JSON.stringify(next.json) : next?.content || 'Answer from ' + name + '.';
      return json(res, 200, { model: name, message: { role: 'assistant', content }, done: true, eval_count: 5, total_duration: 1e6, load_duration: 0 });
    }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    // { stream: 'long text', wordsPerSecond: 40 }: sent word by word, like a real model, for speed tests.
    if (next?.stream) {
      const pause = 1000 / (next.wordsPerSecond || 40);
      for (const w of next.stream.split(/(?<=\s)/)) { res.write(JSON.stringify({ model: name, message: { role: 'assistant', content: w }, done: false }) + '\n'); await new Promise(r => setTimeout(r, pause)); }
      res.end(JSON.stringify({ model: name, message: { role: 'assistant', content: '' }, done: true, eval_count: 500, prompt_eval_count: promptEval }) + '\n');
      return;
    }
    if (next) {
      const first = { model: name, message: { role: 'assistant', content: next.content || '', ...(next.tool_calls ? { tool_calls: next.tool_calls } : {}) }, done: false };
      res.end(JSON.stringify(first) + '\n' + JSON.stringify({ model: name, message: { role: 'assistant', content: '' }, done: true, eval_count: 3, prompt_eval_count: promptEval }) + '\n');
      return;
    }
    const words = `Answer from ${name}${images ? ` after looking at ${images} image(s)` : ''}.`.split(' ');
    for (const w of words) { res.write(JSON.stringify({ model: name, message: { role: 'assistant', content: w + ' ' }, done: false }) + '\n'); await new Promise(r => setTimeout(r, delayMs / words.length)); }
    loaded.set(name, Date.now() + keepMs(input.keep_alive));
    res.end(JSON.stringify({ model: name, message: { role: 'assistant', content: '' }, done: true, eval_count: words.length, prompt_eval_count: promptEval, eval_duration: delayMs * 1e6, total_duration: delayMs * 1e6 }) + '\n');
    return;
  }
  // test controls
  if (url === '/mock/state') return json(res, 200, { loaded: [...loaded.keys()], log, failing: [...failing] });
  if (url === '/mock/fail') { input.on ? failing.add(input.model) : failing.delete(input.model); return json(res, 200, { failing: [...failing] }); }
  if (url === '/mock/fail-split') { input.on ? failingSplit.add(input.model) : failingSplit.delete(input.model); return json(res, 200, { failing: [...failingSplit] }); }
  if (url === '/mock/pilot') { input.on ? hidden.delete('pilot:8b') : hidden.add('pilot:8b'); return json(res, 200, { ok: true }); }
  if (url === '/mock/script') { script.push(...(input.replies || [])); return json(res, 200, { queued: script.length }); }
  if (url === '/mock/last') return json(res, 200, lastChat || {});
  // A stand-in for open-meteo.com (the app is pointed here with OLLAMA_CHAT_WEATHER_URL).
  if (url.startsWith('/v1/search')) { weatherLog.push(url); const name = new URL(url, 'http://x').searchParams.get('name'); return json(res, 200, /nowhere/i.test(name) ? {} : { results: [{ name: name.split(',')[0], admin1: 'Western Cape', country: 'South Africa', latitude: -33.9, longitude: 18.4 }] }); }
  if (url.startsWith('/v1/forecast')) {
    weatherLog.push(url);
    const n = Number(new URL(url, 'http://x').searchParams.get('forecast_days')) || 3;
    const days = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10));
    return json(res, 200, { current: { time: '2026-11-04T10:00', temperature_2m: 21.4, apparent_temperature: 20.8, relative_humidity_2m: 55, precipitation: 0, weather_code: 2, wind_speed_10m: 18 }, daily: { time: days, weather_code: days.map((_, i) => [1, 61, 3, 0, 80, 2, 1][i]), temperature_2m_max: days.map((_, i) => 24 + i), temperature_2m_min: days.map((_, i) => 13 + i), precipitation_probability_max: days.map((_, i) => [5, 70, 20, 0, 60, 10, 5][i]), precipitation_sum: days.map((_, i) => [0, 4.2, 0, 0, 2.1, 0, 0][i]), wind_speed_10m_max: days.map(() => 25) } });
  }
  if (url === '/mock/weather-log') return json(res, 200, { requests: weatherLog });
  if (url === '/mock/shop-log') return json(res, 200, { requests: shop });
  if (url.startsWith('/shop/')) {
    shop.push({ method: req.method, url: url.slice(5), body: input });
    if (req.method === 'GET') return json(res, 200, [{ id: 1, item: 'chair', status: 'open' }, { id: 2, item: 'desk', status: 'open' }]);
    return json(res, req.method === 'POST' ? 201 : 200, { ok: true, method: req.method, path: url.slice(5), received: input });
  }
  if (url === '/mock/reset') { for (const d of deleted) hidden.delete(d); deleted.clear(); loaded.clear(); log.length = 0; failing.clear(); failingSplit.clear(); script.length = 0; shop.length = 0; weatherLog.length = 0; delayMs = input.delayMs ?? 1200; return json(res, 200, { ok: true }); }
  json(res, 404, { error: 'not found' });
}).listen(11500, '127.0.0.1', () => console.log('mock ollama on 11500'));
