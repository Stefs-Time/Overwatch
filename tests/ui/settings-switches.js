// Settings → General → Features: each switch saves, applies, and does what it says. Run against a test profile.
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!/testdata/.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  window.confirm = () => true;
  const ids = ['#setBackupBeforeDelete', '#setBackupTimed', '#setListenButton', '#setKeepDrafts', '#setDebugLog', '#setKeepTables'];
  const setSwitches = async (values) => {
    await openSettings(); await wait(200);
    ids.forEach((id, i) => { if (typeof values[i] === "boolean") $(id).checked = values[i]; });
    $('#settingsForm').requestSubmit(); await wait(600);
  };

  await openSettings(); await wait(300);
  const defaults = ids.map(id => $(id).checked);
  check('defaults: backups, Listen, drafts and tables on; debug log off', defaults.join() === 'true,true,true,true,false,true', defaults.join());
  closeModal($('#settingsModal'));

  // Listen button
  newChat(); await wait(100);
  const chat = activeChat() || (state.active = crypto.randomUUID(), state.chats.unshift({ id: state.active, title: 'Switch test', messages: [], updated: Date.now() }), activeChat());
  chat.messages.push({ role: 'user', content: 'hello' }, { role: 'assistant', content: 'Hi there.' }); chat.title = 'Switch test'; persist();
  openChat(chat.id); await wait(300);
  const listenShown = () => { const b = document.querySelector('#messages .message-actions [data-act="listen"]'); return !!b && getComputedStyle(b).display !== 'none'; };
  check('Listen shown by default', listenShown());
  await setSwitches([null, null, false, null, null]);
  check('Listen off: button hidden, setting saved', !listenShown() && (await ollamaDesktop.getSettings()).listenButton === false);

  // Drafts
  $('#prompt').value = 'unsent words'; saveDraft();
  check('drafts on: unsent text kept', JSON.parse(localStorage.getItem('ollama-drafts') || '{}')[state.active] === 'unsent words');
  await setSwitches([null, null, null, false, null]);
  saveDraft();
  check('drafts off: saved drafts cleared and nothing new kept', !localStorage.getItem('ollama-drafts') || !Object.keys(JSON.parse(localStorage.getItem('ollama-drafts'))).length);
  $('#prompt').value = '';

  // Backups before deleting
  const count = async () => (await ollamaDesktop.chatBackups()).length;
  await setSwitches([false, false, null, null, null]);
  const extra = { id: crypto.randomUUID(), title: 'To delete', messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }], updated: Date.now() };
  state.chats.push(extra); await ollamaDesktop.saveChats(state.chats); await wait(200);
  const before = await count();
  state.chats = state.chats.filter(c => c.id !== extra.id); await ollamaDesktop.saveChats(state.chats); await wait(300);
  check('backup before delete off: no backup taken', (await count()) === before, `${before} → ${await count()}`);
  const summaryOff = (await openSettings(), await wait(300), $('#backupSummary').textContent);
  check('chat history says automatic backups are off', /Automatic backups are off/.test(summaryOff), summaryOff);
  closeModal($('#settingsModal'));
  await setSwitches([true, null, null, null, null]);
  state.chats.push(extra); await ollamaDesktop.saveChats(state.chats); await wait(200);
  const before2 = await count();
  state.chats = state.chats.filter(c => c.id !== extra.id); await ollamaDesktop.saveChats(state.chats); await wait(300);
  const list = await ollamaDesktop.chatBackups();
  check('backup before delete on: backup taken', list.length === before2 + 1 && list[0].reason === 'before-delete', `${before2} → ${list.length} (${list[0]?.reason})`);

  // Debug log switch persists (writing is checked with a tool call against mock Ollama)
  await setSwitches([null, null, null, null, true]);
  check('debug log switch saved', (await ollamaDesktop.getSettings()).debugLog === true);

  // Keep tables: switch saved both ways
  await setSwitches([null, null, null, null, null, false]);
  check('keep tables switch saved off', (await ollamaDesktop.getSettings()).keepTables === false);

  // Restore defaults
  await setSwitches([true, true, true, true, false, true]);
  const back = await ollamaDesktop.getSettings();
  check('back to defaults', back.backupBeforeDelete && back.backupTimed && back.listenButton && back.keepDrafts && back.keepTables && !back.debugLog && listenShown());
  closeModal($('#settingsModal'));
  return JSON.stringify(results, null, 1);
})()
