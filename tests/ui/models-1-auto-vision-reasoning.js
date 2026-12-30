(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!(await ollamaDesktop.appInfo()).dataFolder.includes('testdata-mock')) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  // Loaded models are read from the app registry (the renderer cannot reach the network).
  const chosen = [];
  const off = ollamaDesktop.onModelChosen(m => chosen.push(m));
  const ask = async (text, extra = {}) => {
    chosen.length = 0;
    const r = await ollamaDesktop.chat('auto', [{ role: 'user', content: text }], extra.chatId || crypto.randomUUID(), null, extra.images || [], [], {});
    return { answer: r.answer, model: r.model, summary: chosen.map(c => c.summary).join(' | ') };
  };
  const loadedNow = async () => (await ollamaDesktop.registry.list()).models.filter(m => m.loaded).map(m => m.name);
  const reg = (await ollamaDesktop.registry.list()).models;
  check('registry sees 3 mock models with capabilities', reg.length === 3 && reg.find(m => m.name === 'seer:4b')?.capabilities.includes('vision'), reg.map(m => `${m.name}[${m.capabilities}]`).join(' '));
  await ollamaDesktop.registry.setPrefs({ specialistIdleSeconds: 15, idleMinutes: 10, autoUnload: true, keepDefaultLoaded: true, defaultModel: '', fallbackModel: '' });

  // 1-3: an everyday question goes to a model that can use tools, never to one under 3B (Auto's rule since 3.0 and 3.2)
  const simple = await ask('Hi there, how are you?');
  check('1-3 simple query → the tools model, not the 1B one', simple.model === 'thinker:14b', `${simple.model}: ${simple.answer.trim()}`);

  // 4-6: image → vision model, then unloaded when idle
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const vis = await ask('What is in this picture?', { images: [png] });
  check('4 image → vision model seer:4b', vis.model === 'seer:4b', `${vis.model}: ${vis.answer.trim()} (${vis.summary})`);
  check('5 the image reached the vision model', /after looking at 1 image/.test(vis.answer));
  const afterVision = await loadedNow();
  check('5b vision model loaded while in use', afterVision.includes('seer:4b'), afterVision.join(','));
  let unloaded = false, waited = 0;
  for (; waited < 75 && !unloaded; waited += 5) { await wait(5000); unloaded = !(await loadedNow()).includes('seer:4b'); }
  check('6 vision model unloaded after idle (specialist 15 s)', unloaded, `after ~${waited} s; loaded: ${(await loadedNow()).join(',') || 'none'}`);

  // 7-8: reasoning → stronger model
  const hard = await ask('Compare these two pricing strategies, analyse the trade-offs step by step and recommend one, then estimate the break-even point.');
  check('7-8 complex reasoning → thinker:14b', hard.model === 'thinker:14b', `${hard.model} (${hard.summary})`);

  return JSON.stringify(results, null, 1);
})()
