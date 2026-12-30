// 3.2: the Folders page (the folders the assistant may use in any chat) and the @ picker in the message box.
//   - Folders: add (read only, or read and change), rename the short name, change access, open, remove from the list.
//     Removing only takes the folder off the list; nothing on disk is touched.
//   - @ picker: type @ in the message box to name an email account, a saved API or data source, a folder or a photo
//     library. What you pick is written into the message as @name, and the main process attaches it to that message
//     for sure (electron/main.cjs, mentionsIn), whatever the Sheriff made of the wording.
// Loaded before shell.js, which turns the Folders section into a page.

const folderState = { list: [] };
async function loadFolderList() {
  try { folderState.list = (await desktop?.folders?.list()) || []; } catch (e) { toast(cleanError(e)); }
  if (typeof mention !== 'undefined') mention.loaded = 0;   // the @ picker reads the list afresh
  renderFolderList();
}
function renderFolderList() {
  const host = $('#folderList');
  if (!host) return;
  if (!folderState.list.length) {
    host.innerHTML = `<div class="page-empty"><h2>No folders yet</h2><p>Add a folder the assistant may use. You choose for each one whether it may only read, or also change files (each change asks you first).</p></div>`;
    return;
  }
  host.innerHTML = folderState.list.map(f => `<div class="folder-row" data-folder="${esc(f.id)}">
      <span class="folder-icon">${icon('folder')}</span>
      <span class="folder-main"><strong>${esc(f.name)}</strong><small title="${esc(f.path)}">${esc(f.path)}</small></span>
      <label class="folder-key" title="The short name to use in chats">@<input type="text" value="${esc(f.key)}" data-folder-key="${esc(f.id)}" aria-label="Short name for ${esc(f.name)}" spellcheck="false" maxlength="40"></label>
      <select data-folder-access="${esc(f.id)}" aria-label="What the assistant may do in ${esc(f.name)}"><option value="read"${f.access === 'read' ? ' selected' : ''}>Read only</option><option value="change"${f.access === 'change' ? ' selected' : ''}>Read and change (asks first)</option></select>
      <button type="button" class="icon-btn" data-folder-open="${esc(f.id)}" title="Open in File Explorer">${icon('external')}</button>
      <button type="button" class="icon-btn" data-folder-remove="${esc(f.id)}" title="Take off the list (nothing on disk changes)">${icon('x')}</button>
    </div>`).join('');
  host.querySelectorAll('[data-folder-access]').forEach(s => s.onchange = () => updateFolder(s.dataset.folderAccess, { access: s.value }, s.value === 'change' ? 'It may now change files there; every change asks you first.' : 'Now read only.'));
  host.querySelectorAll('[data-folder-key]').forEach(i => {
    const commit = () => { const f = folderState.list.find(x => x.id === i.dataset.folderKey); if (f && i.value.trim() && i.value.trim() !== f.key) updateFolder(f.id, { key: i.value.trim() }, ''); else if (f) i.value = f.key; };
    i.onchange = commit;
    i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } if (e.key === 'Escape') { const f = folderState.list.find(x => x.id === i.dataset.folderKey); if (f) i.value = f.key; i.blur(); } };
  });
  host.querySelectorAll('[data-folder-open]').forEach(b => b.onclick = () => desktop.folders.open(b.dataset.folderOpen).catch(e => toast(cleanError(e))));
  host.querySelectorAll('[data-folder-remove]').forEach(b => b.onclick = async () => {
    const f = folderState.list.find(x => x.id === b.dataset.folderRemove);
    if (!f || !window.confirm(`Take “${f.name}” off the list?\n\nThe assistant can no longer use it. The folder and its files are not changed.`)) return;
    try { await desktop.folders.remove(f.id); toast(`${f.name} is no longer listed`); await loadFolderList(); } catch (e) { toast(cleanError(e)); }
  });
}
async function updateFolder(id, fields, note) {
  try {
    const f = await desktop.folders.update(id, fields);
    toast(fields.key ? `Now @${f.key} in chats` : `${f.name}: ${note}`);
  } catch (e) { toast(cleanError(e)); }
  await loadFolderList();
}
async function addFolder(access) {
  try {
    const f = await desktop.folders.add(access);
    if (f) toast(`Added ${f.name}. Use it in a chat as @${f.key}.`);
  } catch (e) { toast(cleanError(e)); }
  await loadFolderList();
}
$('#folderAddRead')?.addEventListener('click', () => addFolder('read'));
$('#folderAddChange')?.addEventListener('click', () => addFolder('change'));

// ---------- the @ picker ----------
const MENTION_KIND = { email: { label: 'Email', icon: 'mail' }, api: { label: 'API', icon: 'plug' }, data: { label: 'Data', icon: 'database' }, folder: { label: 'Folder', icon: 'folder' }, photos: { label: 'Photos', icon: 'image' } };
const mention = { open: false, items: [], index: 0, start: -1, all: [], loaded: 0 };
async function mentionTargets(fresh = false) {
  if (!fresh && Date.now() - mention.loaded < 4000) return mention.all;
  try { mention.all = (await desktop?.mentions?.()) || []; mention.loaded = Date.now(); } catch { mention.all = []; }
  return mention.all;
}
// The @word being typed just before the caret, if any.
function mentionQuery(input) {
  const upto = input.value.slice(0, input.selectionStart);
  const m = upto.match(/(?:^|[\s(,;:"'])@([\w.-]{0,40})$/);
  return m ? { start: upto.length - m[1].length - 1, text: m[1].toLowerCase() } : null;
}
async function updateMentionMenu() {
  const input = $('#prompt');
  if (!mentionQuery(input)) return closeMention();
  const all = await mentionTargets(!mention.open);
  const q = mentionQuery(input);                                 // 4.1: as it is now: the message may be sent, or typed on, meanwhile
  if (!q) return closeMention();
  const norm = (s) => String(s).toLowerCase().replace(/[-_.]+/g, '');
  const t = norm(q.text);
  mention.items = all.filter(x => !t || norm(x.key).includes(t) || norm(x.name).includes(t)).slice(0, 12);
  mention.start = q.start;
  mention.index = Math.min(mention.index, Math.max(0, mention.items.length - 1));
  const menu = $('#mentionMenu');
  menu.innerHTML = mention.items.length
    ? mention.items.map((x, i) => `<button type="button" role="option" data-mention="${i}" class="${i === mention.index ? 'active' : ''}" aria-selected="${i === mention.index}"><span class="mention-icon">${icon(MENTION_KIND[x.kind]?.icon || 'plug')}</span><span class="mention-text"><strong>@${esc(x.key)}</strong><small>${esc(MENTION_KIND[x.kind]?.label || x.kind)} · ${esc(x.name)}${x.detail && x.detail !== x.name ? ` · ${esc(x.detail)}` : ''}</small></span></button>`).join('')
    : `<div class="mention-empty">${all.length ? 'Nothing by that name.' : 'Nothing to name yet. Add an email account, an API or data source, or a folder, and it shows here.'}</div>`;
  menu.querySelectorAll('[data-mention]').forEach(b => b.onmousedown = (e) => { e.preventDefault(); pickMention(Number(b.dataset.mention)); });
  menu.classList.remove('hidden');
  input.setAttribute('aria-expanded', 'true');
  mention.open = true;
}
function closeMention() {
  if (!mention.open) return;
  mention.open = false; mention.index = 0;
  $('#mentionMenu')?.classList.add('hidden');
  $('#prompt')?.setAttribute('aria-expanded', 'false');
}
function pickMention(i) {
  const x = mention.items[i];
  if (!x) return closeMention();
  const input = $('#prompt');
  const before = input.value.slice(0, mention.start), after = input.value.slice(input.selectionStart);
  const insert = `@${x.key}${/^\s/.test(after) ? '' : ' '}`;
  input.value = before + insert + after;
  const caret = before.length + insert.length;
  input.setSelectionRange(caret, caret);
  closeMention();
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}
function insertAt() {
  const input = $('#prompt');
  const pos = input.selectionStart ?? input.value.length;
  const pad = pos > 0 && !/\s$/.test(input.value.slice(0, pos)) ? ' ' : '';
  input.value = input.value.slice(0, pos) + pad + '@' + input.value.slice(pos);
  input.setSelectionRange(pos + pad.length + 1, pos + pad.length + 1);
  input.focus();
  updateMentionMenu();
}
(function wireMentions() {
  const input = $('#prompt'), composer = $('#composer');
  if (!input || !composer) return;
  input.setAttribute('aria-haspopup', 'listbox');
  input.setAttribute('aria-controls', 'mentionMenu');
  input.addEventListener('input', () => updateMentionMenu());
  input.addEventListener('click', () => { if (mention.open) updateMentionMenu(); });
  // Closes when focus really moves elsewhere in the app, not when the window loses focus (another window in front):
  // then the message box keeps focus and the picker stays.
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) closeMention(); }, 120));
  // Capture phase: the picker gets Enter, Tab, the arrows and Escape before the message box sends or moves on.
  composer.addEventListener('keydown', (e) => {
    if (!mention.open || e.target !== input) return;
    const n = mention.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!n) return; e.preventDefault(); e.stopImmediatePropagation(); mention.index = (mention.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; updateMentionMenu(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && n && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); pickMention(mention.index); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeMention(); }
  }, true);
  $('#mentionBtn')?.addEventListener('click', insertAt);
})();
