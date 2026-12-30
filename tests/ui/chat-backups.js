// Chat backups: a delete or a clear keeps a backup, and restoring brings the chats back without losing any.
// Run against a test profile only (see tests/README.md).
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!/testdata/.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  // An empty test profile gets three chats of its own, so the run always checks something.
  while (state.chats.length < 3) state.chats.push({ id: crypto.randomUUID(), title: `Example chat ${state.chats.length + 1}`, model: 'auto', updatedAt: Date.now(), messages: [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Hello back' }] });
  persist(); await wait(1200);
  const start = state.chats.length;
  const backups = () => ollamaDesktop.chatBackups();
  // 1. deleting one chat keeps the version before it
  const victim = state.chats[state.chats.length - 1];
  state.chats = state.chats.filter(c => c.id !== victim.id); persist();
  await wait(1200);
  let list = await backups();
  check('deleting a chat keeps a backup first', list[0]?.reason === 'before-delete' && list[0].chats === start, list[0] ? `${list[0].reason}, ${list[0].chats} chats` : 'none');
  // 2. clear all
  await openSettings(); await wait(300);
  const realConfirm = window.confirm; window.confirm = () => true;
  $('#clearAllChats').click(); await wait(1200);
  window.confirm = realConfirm;
  list = await backups();
  const saved = await ollamaDesktop.loadChats();
  check('Clear all chats empties the list and the file', state.chats.length === 0 && Array.isArray(saved) && saved.length === 0, `${state.chats.length} in app, ${saved?.length} on disk`);
  check('clearing keeps a backup first', list[0]?.reason === 'before-clear' && list[0].chats === start - 1, list[0] ? `${list[0].reason}, ${list[0].chats} chats` : 'none');
  await wait(300);
  check('Settings lists the backups', document.querySelectorAll('#backupList .backup-row').length === list.length && /before clearing/.test($('#backupList').textContent));
  // 3. restore the clear, then the delete: everything is back, nothing duplicated
  document.querySelector(`#backupList [data-restore-backup="${list[0].file}"]`).click(); await wait(800);
  check('restoring the clear brings the chats back', state.chats.length === start - 1, `${state.chats.length} chats`);
  const beforeDelete = (await backups()).find(b => b.reason === 'before-delete');
  document.querySelector(`#backupList [data-restore-backup="${beforeDelete.file}"]`).click(); await wait(800);
  check('restoring the delete brings that chat back too, without duplicates', state.chats.length === start && state.chats.some(c => c.id === victim.id) && new Set(state.chats.map(c => c.id)).size === start, `${state.chats.length} chats`);
  await wait(800);
  const final = await ollamaDesktop.loadChats();
  check('the restored chats are saved to disk', final.length === start, `${final.length} on disk`);
  closeModal($('#settingsModal'));
  return JSON.stringify(results, null, 1);
})()
