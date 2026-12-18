// Idle unloading: the app's own idle model is unloaded, but a copy loaded later by something else is left alone.
// Run with: node tests/engine/idle-unload.cjs
const models = require('../../electron/models.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) failed++; };

(async () => {
  let inMemory = [];
  const unloads = [];
  const json = (body) => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) });
  const ollamaFetch = async (route, options = {}) => {
    if (route === '/api/ps') return json({ models: inMemory.map(name => ({ name, size: 1, size_vram: 1 })) });
    if (route === '/api/generate') { const body = JSON.parse(options.body); if (body.keep_alive === 0) { unloads.push(body.model); inMemory = inMemory.filter(n => n !== body.model); } return json({}); }
    return json({ models: [] });
  };
  models.init({ ollamaFetch, privacy: { isCloudModel: () => false, assertLocalModel: () => {} }, prefs: { autoUnload: true, specialistIdleSeconds: 15 }, savePrefs: async () => {} });

  // Time is moved by hand, so the test does not have to wait for the idle limit.
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;

  inMemory = ['ours:1b'];
  models.acquire('ours:1b'); models.release('ours:1b');
  await models.sweepIdle();
  check('just used: stays loaded', unloads.length === 0);
  models.acquire('ours:1b');
  offset += 3600000;
  await models.sweepIdle();
  check('answering, however long: never unloaded', unloads.length === 0);
  models.release('ours:1b');
  offset += 3600000;
  await models.sweepIdle();
  check('our own idle model is unloaded', unloads.join() === 'ours:1b', unloads.join());

  unloads.length = 0;
  await models.sweepIdle();                       // it has left memory: forgotten here
  inMemory = ['ours:1b'];                         // the same model, now loaded by `ollama run` or another app
  offset += 3600000;
  await models.sweepIdle();
  check('a copy loaded later by something else is left alone', unloads.length === 0, unloads.join());

  inMemory = ['theirs:1b'];
  await models.sweepIdle();
  check('a model the app never used is left alone', unloads.length === 0);

  Date.now = realNow;
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
