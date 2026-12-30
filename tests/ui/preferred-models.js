// Preferred models per kind of question (Privacy & system → Models), and the light idle screen.
// Run against mock Ollama with the extra vision+tools model listed (POST /mock/pilot {"on":true}), port 9335.
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!(await ollamaDesktop.appInfo()).dataFolder.includes('testdata-mock')) return 'WRONG PROFILE';
  const results = [];
  try {
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAJJRU5ErkJggg==';
  const pick = async (input) => (await ollamaDesktop.registry.analyse(input)).choice;
  const reasoning = { text: 'Compare these two pricing strategies, analyse the trade-offs step by step and recommend one.' };
  const code = { text: 'Fix this Python function: def add(a, b): return a - b' };
  const image = { text: 'What is in this picture?', images: 1 };
  await ollamaDesktop.registry.setPrefs({ preferVision: '', preferReasoning: '', preferCode: '' });
  const before = { image: (await pick(image)).model, reasoning: (await pick(reasoning)).model };
  check('without a preference Auto picks by itself', before.image === 'seer:4b' && before.reasoning === 'thinker:14b', JSON.stringify(before));
  // Set them through the screen, the way a person does.
  openSystem('models'); await wait(900);
  const visionOptions = [...document.querySelectorAll('#prefVision option')].map(o => o.value).filter(Boolean);
  check('"For images" lists only models that can see', visionOptions.length === 2 && visionOptions.every(v => ['seer:4b', 'pilot:8b'].includes(v)), visionOptions.join(','));
  for (const [id, value] of [['#prefVision', 'pilot:8b'], ['#prefReasoning', 'pilot:8b'], ['#prefCode', 'pilot:8b']]) { const sel = document.querySelector(id); sel.value = value; sel.dispatchEvent(new Event('change')); await wait(500); }
  const prefs = (await ollamaDesktop.registry.list()).prefs;
  check('the choices are saved', prefs.preferVision === 'pilot:8b' && prefs.preferReasoning === 'pilot:8b' && prefs.preferCode === 'pilot:8b', JSON.stringify({ v: prefs.preferVision, r: prefs.preferReasoning, c: prefs.preferCode }));
  await wait(600);
  const tag = [...document.querySelectorAll('#registryList .reg-row')].find(r => r.textContent.includes('pilot'))?.querySelector('.tag-fit')?.textContent || '';
  check('the model list shows its roles', /images/.test(tag) && /reasoning/.test(tag) && /code/.test(tag), tag);
  const after = { image: await pick(image), reasoning: await pick(reasoning), code: await pick(code), simple: await pick({ text: 'Hi there' }) };
  check('an image question uses your model for images', after.image.model === 'pilot:8b' && /your choice for images/.test(after.image.summary), after.image.summary);
  check('a reasoning question uses your model for reasoning', after.reasoning.model === 'pilot:8b' && /your choice for reasoning/.test(after.reasoning.summary), after.reasoning.summary);
  check('a code question uses your model for code', after.code.model === 'pilot:8b' && /your choice for code/.test(after.code.summary), after.code.summary);
  check('a simple question still uses a small model, not under 3B', after.simple.model === 'seer:4b', after.simple.model);
  // A real image message goes to it too.
  newChat(); await wait(100); selectModel('auto');
  state.attachments = [{ kind: 'image', name: 'dot.png', data: png }];
  await sendMessage('What is in this picture?');
  for (let i = 0; i < 100 && state.busy; i++) await wait(100);
  const msg = activeChat().messages.at(-1);
  check('an image sent in a chat is answered by that model', msg.model === 'pilot:8b' && /your choice for images/.test(msg.autoWhy || ''), `${msg.model} (${msg.autoWhy})`);
  await ollamaDesktop.registry.setPrefs({ preferVision: '', preferReasoning: '', preferCode: '' });
  check('clearing them gives Auto the choice back', (await pick(image)).model === 'seer:4b');
  closeModal(document.querySelector('#systemModal'));
  // Light idle screen: no endless decorative animation; Reduce motion stops the rest.
  newChat(); await wait(9000);   // the dot breathes 3 × 3 s and the logo glow 2 × 6 s, then they stop
  const running = () => document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity).map(a => a.animationName);
  await wait(4000);
  check('the idle start screen has no endless animation', running().length === 0, running().join(','));
  const s = await ollamaDesktop.getSettings();
  await ollamaDesktop.saveSettings({ ...s, reduceMotion: true }); applyFeatures({ ...s, reduceMotion: true });
  check('Reduce motion switches decorative animation off', document.body.classList.contains('calm') && getComputedStyle(document.querySelector('.welcome-mark'), '::before').animationName === 'none');
  await ollamaDesktop.saveSettings({ ...s, reduceMotion: false }); applyFeatures({ ...s, reduceMotion: false });
  check('…and back on', !document.body.classList.contains('calm'));
  } catch (e) { results.push('FAIL crashed — ' + e.message); }
  return JSON.stringify(results, null, 1);
})()
