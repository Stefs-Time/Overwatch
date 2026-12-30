(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!(await ollamaDesktop.appInfo()).dataFolder.includes('testdata-mock')) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  const ask = (text, model = 'auto') => ollamaDesktop.chat(model, [{ role: 'user', content: text }], crypto.randomUUID(), null, [], [], {});
  const HARD = 'Compare these two pricing strategies, analyse the trade-offs step by step and recommend one, then estimate the break-even point.';
  // 13: two requests at once on different models; a busy model may not be unloaded
  const t0 = Date.now();
  const a = ask('Hi, quick hello please', 'mini:1b');   // chosen by name: Auto never picks a model under 3B
  const b = ask(HARD);
  await wait(500);
  const busy = (await ollamaDesktop.registry.list()).models.filter(m => m.busy).map(m => m.name);
  let unloadErr = '';
  try { await ollamaDesktop.registry.unload('thinker:14b'); } catch (e) { unloadErr = e.message; }
  const [ra, rb] = await Promise.all([a, b]);
  const ms = Date.now() - t0;
  check('13 two requests at once both answer, each on its own model', ra.model === 'mini:1b' && rb.model === 'thinker:14b' && /Answer from mini/.test(ra.answer) && /Answer from thinker/.test(rb.answer), `${ra.model} + ${rb.model} in ${ms} ms`);
  check('13b they ran in parallel (not one after the other)', ms < 2300, `${ms} ms for two 1.2 s replies`);
  check('13c both models marked busy while answering', busy.includes('mini:1b') && busy.includes('thinker:14b'), busy.join(','));
  check('13d a busy model is never unloaded', /answering right now/.test(unloadErr), unloadErr);
  await wait(800);
  const after = (await ollamaDesktop.registry.list()).models.filter(m => m.busy).map(m => m.name);
  check('13e nothing left marked busy afterwards', after.length === 0, after.join(','));
  return JSON.stringify(results, null, 1);
})()
