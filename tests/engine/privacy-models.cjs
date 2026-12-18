// Run with: npx electron tests/engine/privacy-models.cjs   (see tests/README.md)
const ROOT = require('node:path').join(__dirname, '..', '..').split(require('node:path').sep).join('/');
const { app } = require('electron');
const os = require('node:os');
const P = ROOT + '/electron/';
const privacy = require(P + 'privacy.cjs');
const models = require(P + 'models.cjs');
const data = require(P + 'data.cjs');
app.whenReady().then(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 150) : ''}`); if (!ok) failures++; };
  const blocked = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
  try {
    privacy.init({ mode: 'lan', dataDir: os.tmpdir(), save: async () => {} });
    // host classification
    const kinds = {};
    for (const h of ['localhost', '127.0.0.1', '192.168.1.20', '10.0.0.5', 'OFFICE-PC', 'OFFICE-PC\\SQLEXPRESS', 'nas.local', 'jsonplaceholder.typicode.com', '8.8.8.8', '::1']) kinds[h] = await privacy.hostKind(h);
    check('host classification', kinds.localhost === 'loopback' && kinds['192.168.1.20'] === 'private' && kinds['OFFICE-PC\\SQLEXPRESS'] === 'private' && kinds['nas.local'] === 'private' && kinds['jsonplaceholder.typicode.com'] === 'public' && kinds['8.8.8.8'] === 'public' && kinds['::1'] === 'loopback', JSON.stringify(kinds));
    // Ollama host rules
    check('Ollama on this PC allowed', !(await blocked(() => privacy.check('http://127.0.0.1:11434', 'ollama'))));
    check('Ollama on LAN allowed in Local network mode', !(await blocked(() => privacy.check('http://192.168.1.20:11434', 'ollama'))));
    check('Ollama on an internet host always blocked', /never used for AI/.test(await blocked(() => privacy.check('https://8.8.8.8:11434', 'ollama'))));
    // connectors per mode
    check('internet connector blocked in Local network mode', /Connectors allowed/.test(await blocked(() => privacy.check('https://jsonplaceholder.typicode.com/users', 'connector'))));
    await privacy.setMode('connectors');
    check('internet connector allowed in Connectors mode', !(await blocked(() => privacy.check('https://jsonplaceholder.typicode.com/users', 'connector'))));
    await privacy.setMode('strict');
    check('LAN database blocked in Strict offline', /Strict offline/.test(await blocked(() => privacy.check('192.168.1.20', 'connector'))));
    check('LAN Ollama blocked in Strict offline', !!(await blocked(() => privacy.check('http://192.168.1.20:11434', 'ollama'))));
    check('browser links blocked in Strict offline', !!(await blocked(() => privacy.check('https://ollama.com', 'browser'))));
    check('local Ollama still allowed in Strict offline', !(await blocked(() => privacy.check('http://127.0.0.1:11434', 'ollama'))));
    // cloud models + capabilities
    check('cloud models detected', privacy.isCloudModel('gpt-oss:120b-cloud') && privacy.isCloudModel({ name: 'x', remote_host: 'https://ollama.com' }) && !privacy.isCloudModel('llama3.2:latest') && !privacy.isCloudModel('cloudy-model:7b'));
    check('cloud model refused', /cloud model/.test(await blocked(() => privacy.assertLocalModel('qwen3-coder:480b-cloud'))));
    check('screen actions disabled by policy', !!(await blocked(() => privacy.assertCapability('screen.actions'))));
    check('API writes disabled by policy', !!(await blocked(() => privacy.assertCapability('api.write'))));
    const report = privacy.report();
    check('audit log records decisions', report.counters.blocked >= 6 && report.recent.some(r => !r.allowed && /jsonplaceholder/.test(r.destination)), JSON.stringify(report.counters));
    check('audit log never stores query strings', report.recent.every(r => !String(r.destination).includes('?')));

    // connectors through the guard
    await privacy.setMode('lan');
    data.init({ saved: [], save: async () => {}, ollamaFetch: fetch, visionModel: async () => '', saveExport: async () => null, confirm: async () => true, privacy });
    const api = await data.saveApi({ name: 'jp', baseUrl: 'https://jsonplaceholder.typicode.com' });
    const ctx = { dataSourceIds: [api.id], chatId: 'p', model: 'x', activity: () => {}, artifact: () => {} };
    check('API to internet blocked in Local network mode', /Privacy Guard/.test(await blocked(() => data.runTool('api_request', { source: api.key, path: '/users' }, ctx))));
    await privacy.setMode('connectors');
    const ok = await data.runTool('api_request', { source: api.key, path: '/users' }, ctx);
    check('API allowed in Connectors mode', /Loaded 10 records/.test(ok));
    check('API POST refused by policy even with approval', /switched off/.test(await blocked(() => data.runTool('api_request', { source: api.key, method: 'POST', path: '/posts', body: { a: 1 } }, ctx))));
    await privacy.setMode('lan');

    // model registry + controller against the real Ollama (skipped, and said so, when Ollama is not running here)
    const ollamaFetch = (route, options) => fetch(`http://127.0.0.1:11434${route}`, options);
    const ollamaUp = await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(2000) }).then(r => r.ok, () => false);
    if (!ollamaUp) console.log('SKIP the model registry and monitor checks: Ollama is not running on this computer');
    if (ollamaUp) {
    models.init({ ollamaFetch, privacy, prefs: {}, savePrefs: async () => {} });
    const list = await models.refresh(true);
    check('registry lists installed models with capabilities and size', list.length >= 1 && list.every(m => Array.isArray(m.capabilities) && m.size > 0 && 'loaded' in m), list.map(m => `${m.name} ${m.parameterSize} caps=${m.capabilities} ram≈${m.estimatedRamGB}GB loaded=${m.loaded}`).join('; '));
    const simple = models.analyse({ text: 'hi, how are you?' });
    const hard = models.analyse({ text: 'Analyse the trade-offs between these three pricing strategies and calculate the break-even point step by step.' });
    check('query analysis: simple vs complex', simple.complexity === 0 && hard.complexity >= 2 && hard.reasoning, `simple=${simple.complexity} hard=${hard.complexity}`);
    const pick = models.choose(simple);
    check('Auto picks an installed local model', list.some(m => m.name === pick.model), pick.summary);
    // With a vision model installed Auto must pick it; with none it must say so and never download one.
    const hasVision = list.some(m => (m.capabilities || []).includes('vision'));
    if (hasVision) { const img = models.choose(models.analyse({ text: 'what is this', images: 1 })); check('image query: Auto picks an installed vision model', (list.find(m => m.name === img.model)?.capabilities || []).includes('vision'), img.summary); }
    else { const vision = await blocked(async () => models.choose(models.analyse({ text: 'what is this', images: 1 }))); check('image query with no vision model: clear message, no download', /needs a vision model/.test(vision) && /never downloads/.test(vision), vision); }
    const toolsPick = models.choose(models.analyse({ text: 'sum the sales', needsTools: true }));
    check('tools query picks a tools-capable model', list.find(m => m.name === toolsPick.model).capabilities.includes('tools'), toolsPick.summary);
    // load, then unload (spec test 16)
    await ollamaFetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: pick.model, prompt: 'Say OK', stream: false, keep_alive: '5m' }) });
    let snap = await models.snapshot();
    check('monitor sees the loaded model', snap.loaded.some(m => m.name === pick.model), JSON.stringify(snap.loaded));
    check('monitor reports RAM/CPU/GPU', snap.ram.totalGB > 0 && snap.cpu.cores > 0, `ram ${snap.ram.usedGB}/${snap.ram.totalGB} GB, gpu=${snap.gpu ? snap.gpu.name + ' ' + snap.gpu.memoryUsed + '/' + snap.gpu.memoryTotal + ' MB' : 'none (no nvidia-smi)'}`);
    models.acquire(pick.model);
    check('never unloads a model that is answering', /answering right now/.test(await blocked(() => models.unload(pick.model))));
    models.release(pick.model, { loadMs: 100, totalMs: 900 });
    await models.unload(pick.model, 'test');
    snap = await models.snapshot();
    check('unload frees the model (nothing left loaded)', !snap.loaded.some(m => m.name === pick.model), JSON.stringify(snap.loaded));
    check('keep-alive: default model kept longer than specialists', /m$/.test(models.keepAliveFor(models.lightweight().name)), models.keepAliveFor(models.lightweight().name));
    }
    // 4.0.0: Chromium keeps only the last disable-features value, so the app sets it once, with every feature in it.
    const sw = []; privacy.hardenChromium({ commandLine: { appendSwitch: (k, v) => sw.push([k, v]) } });
    const df = sw.filter(([k]) => k === 'disable-features');
    check('disable-features is set once, with the privacy list and the covered-window drawing switch', df.length === 1 && /AutofillServerCommunication/.test(df[0][1]) && /OptimizationHints/.test(df[0][1]) && /CalculateNativeWinOcclusion/.test(df[0][1]), JSON.stringify(df));
    const main = require('node:fs').readFileSync(P + 'main.cjs', 'utf8');
    check('nothing else in the app sets disable-features (it would undo the privacy list)', !/appendSwitch\(\s*'disable-features'/.test(main));
    check('the face models do not download through the window\'s session (its filter blocks the interface)', !/net\.fetch/.test(main) && /faces\.init\(\{[\s\S]{0,600}guardedFetch/.test(main));
  } catch (e) { console.log('CRASH', e.stack); failures++; }
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  app.exit(failures ? 1 : 0);
});
