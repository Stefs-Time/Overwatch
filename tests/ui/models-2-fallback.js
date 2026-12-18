(async () => {
  if (!(await ollamaDesktop.appInfo()).dataFolder.includes('testdata-mock')) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  const chosen = [];
  ollamaDesktop.onModelChosen(m => chosen.push(m.summary));
  const ask = (text, model = 'auto') => ollamaDesktop.chat(model, [{ role: 'user', content: text }], crypto.randomUUID(), null, [], [], {});
  const HARD = 'Compare these two pricing strategies, analyse the trade-offs step by step and recommend one, then estimate the break-even point.';

  // 14: thinker fails to load (the harness switched that on) → fallback
  chosen.length = 0;
  let r14, err14 = '';
  try { r14 = await ask(HARD); } catch (e) { err14 = e.message; }
  check('14 load failure → falls back to another model and still answers', r14 && r14.model !== 'thinker:14b' && /Answer from/.test(r14.answer), r14 ? `${r14.model}; choices: ${chosen.join(' | ')}` : err14);
  check('14b the switch is explained to the user', chosen.some(s => /fallback/i.test(s)), chosen.join(' | '));
  // Manual model choice that fails: clear error, no silent switch
  let errManual = '';
  try { await ask('hello', 'thinker:14b'); } catch (e) { errManual = e.message; }
  check('14c a model you picked yourself is not silently swapped', !!errManual, errManual.slice(0, 160));
  return JSON.stringify(results, null, 1);
})()
