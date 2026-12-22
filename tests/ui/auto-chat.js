// A chat kept on Auto: every question gets its own model, follow-ups keep the stronger one, the chat stays on Auto
// when you leave and come back, and each reply says why. Run against mock Ollama (tests/README.md, port 9335).
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!(await ollamaDesktop.appInfo()).dataFolder.includes('testdata-mock')) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  const idle = async () => { for (let i = 0; i < 300 && state.busy; i++) await wait(100); };
  const ask = async (text) => { await sendMessage(text); await idle(); return activeChat().messages.at(-1); };
  await loadModels();
  newChat(); await wait(100);
  check('a new chat starts on Auto', state.model === 'auto', state.model);
  const a1 = await ask('Hi there, how are you?');
  // 3.0: the smallest model of 3B or more; very small ones (mini:1b) are left out of chats when a larger one fits.
  check('simple question → a model that can use tools, now that every function is on offer (4.1 beta 5; not the 1B one)', a1.model === 'thinker:14b' && a1.auto, a1.model);
  const a2 = await ask('Compare these two pricing strategies, analyse the trade-offs step by step and recommend one.');
  check('reasoning question → stronger model', a2.model === 'thinker:14b', a2.model);
  const a3 = await ask('and what about the risks?');
  check('short follow-up keeps the stronger model', a3.model === 'thinker:14b', `${a3.model} (${a3.autoWhy || ''})`);
  check('the reply says why', /follow-up/.test(a3.autoWhy || '') && /Auto → thinker:14b \(.*follow-up/.test(document.querySelector('#messages .message:last-child .message-stats')?.textContent || ''), document.querySelector('#messages .message:last-child .message-stats')?.textContent);
  const a4 = await ask('Thanks, that is all.');
  check('a new simple question is judged on its own (an everyday question)', a4.model === 'thinker:14b' && /everyday/.test(a4.autoWhy || ''), `${a4.model} (${a4.autoWhy || ''})`);
  check('the chat is still on Auto after four questions', activeChat().model === 'auto', activeChat().model);
  const autoChat = state.active;
  // Another chat on a fixed model, then back.
  newChat(); await wait(100); selectModel('mini:1b');
  await ask('Hello');
  const fixedChat = state.active;
  check('a chat with a picked model keeps it', activeChat().model === 'mini:1b' && !activeChat().messages.at(-1).auto);
  openChat(autoChat); await wait(200);
  check('back in the Auto chat, the picker is on Auto again', state.model === 'auto', state.model);
  openChat(fixedChat); await wait(200);
  check('…and the other chat is back on its own model', state.model === 'mini:1b', state.model);
  // The switch: off means new chats use the last model you picked.
  const s = await ollamaDesktop.getSettings();
  await ollamaDesktop.saveSettings({ ...s, newChatsAuto: false }); applyFeatures({ ...s, newChatsAuto: false });
  newChat(); await wait(100);
  check('switch off: a new chat uses the last picked model', state.model === 'mini:1b', state.model);
  await ollamaDesktop.saveSettings({ ...s, newChatsAuto: true }); applyFeatures({ ...s, newChatsAuto: true });
  newChat(); await wait(100);
  check('switch on again: new chats start on Auto', state.model === 'auto', state.model);
  return JSON.stringify(results, null, 1);
})()
