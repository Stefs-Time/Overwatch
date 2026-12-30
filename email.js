// The Email page (3.1): every inbox, folders, reading, sorting, writing, drafts, tidying and rules. Here you are in
// charge: everything happens when you press the button, and the page sees your whole mailbox. What the assistant may
// do is set in Settings → Actions (Read email, Send email, Sort and tidy email), and it asks you before every change.
// Nothing is deleted for good except by Empty Trash, which asks first.
const mail = { accounts: [], presets: {}, tab: 'inbox', view: null, list: [], total: 0, offset: 0, selected: new Set(), open: null, folders: {}, drafts: [], tidy: null, listRun: 0, formRun: 0, formStart: '', sending: false };
const mailErr = (e) => cleanError(e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const mailAccount = () => mail.accounts.find(a => a.id === $('#mailAccount').value) || mail.accounts[0];
const imapAccounts = () => mail.accounts.filter(a => a.imap.host);
const keyOf = (m) => `${m.accountId}|${m.folder}|${m.uid}`;
const mailDate = (d) => { const t = new Date(d); return isNaN(t) ? '' : (Date.now() - t < 86400000 && t.getDate() === new Date().getDate() ? t.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : t.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', ...(t.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })); };
const sizeText = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
function mailStatus(text, kind = '') { const el = $('#mailStatus'); el.textContent = text; el.dataset.kind = kind; }
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

async function openEmail(tab) {
  if (!desktop?.email) return;
  await mailLoad();
  // 3.11: accounts set to "Run my rules each time I open Email" (off by default).
  for (const a of mail.accounts.filter(x => x.autoRunRules && x.imap?.host)) desktop.email.runAllRules({ account: a.id }).then(r => { if (r.done) toast(`Your rules for ${a.address} changed ${plural(r.done, 'message')}`); }).catch(() => {});
  openModal('#emailModal');
  // 4.0: Triage is read in the background, so Home's "Needs you" knows who is waiting.
  if (!tab) for (const a of imapAccounts()) desktop.email.triage({ account: a.id, days: mtDays() }).then(r => { if (a.id === mailAccount()?.id) mtCount(r); }).catch(() => {});
  tab = tab || mail.nextTab; mail.nextTab = '';
  // 4.1: Today first, once there is a mailbox to read.
  switchMailTab(tab || (imapAccounts().length ? 'today' : mail.accounts.length ? 'inbox' : 'accounts'));
  if ((tab || 'inbox') === 'inbox' && mail.accounts.length && !mail.view) selectView(imapAccounts().length > 1 ? { kind: 'all' } : { kind: 'folder', accountId: imapAccounts()[0]?.id, folder: 'INBOX' });
}
async function mailLoad() {
  const r = await desktop.email.list();
  mail.accounts = r.accounts; mail.presets = r.presets;
  const keep = $('#mailAccount').value;
  $('#mailAccount').innerHTML = mail.accounts.length ? mail.accounts.map(a => `<option value="${esc(a.id)}">${esc(a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address)}</option>`).join('') : '<option value="">No account yet</option>';
  if (keep && mail.accounts.some(a => a.id === keep)) $('#mailAccount').value = keep;
  $('#mailPreset').innerHTML = Object.entries(mail.presets).map(([k, p]) => `<option value="${esc(k)}">${esc(p.label)}</option>`).join('');
  if (mail.view?.accountId && !mail.accounts.some(a => a.id === mail.view.accountId)) mail.view = null;
  mailAccountChanged();
  renderMailAccounts();
  renderFolders();
  loadDrafts();
}
function mailAccountChanged() {
  const a = mailAccount();
  $('#mailRulesNote').textContent = a ? `From ${a.address}. ${a.rules.allowTo.length ? `May send to: ${a.rules.allowTo.join(', ')}. ` : ''}${a.sentToday} of ${a.rules.dailyLimit} sent today.${a.rules.copyMe ? ' A copy goes to you.' : ''}` : 'Add an account under Accounts & rules first.';
  if (!a) mailStatus('Add an account to start.', 'warn');
  // 4.1: suggestions for the account you had chosen before leave the page (Apply still worked on that one).
  if (mail.tidy && mail.tidy.accountId !== a?.id) { mail.tidy = null; mail.tidyShown = []; $('#tidyGroups').innerHTML = ''; tidySummary(); }
  if (mail.tab === 'tidy') { renderTidyFolders(); renderRules(); }
  if (mail.tab === 'triage') renderTriage();
}
function switchMailTab(tab) {
  mail.tab = tab;
  $$('[data-mailtab]').forEach(b => { const on = b.dataset.mailtab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
  $$('[data-mailpanel]').forEach(p => p.classList.toggle('hidden', p.dataset.mailpanel !== tab));
  // The Mail tab chooses the account from its folder list; the others use the Account box.
  $('#mailAccount').closest('label').classList.toggle('hidden', tab === 'inbox' || tab === 'today');
  if (tab === 'sent') renderMailSent();
  if (tab === 'drafts') loadDrafts();
  if (tab === 'tidy') { renderTidyFolders(); renderRules(); }
  if (tab === 'triage') renderTriage();
  if (tab === 'today') renderToday();
  if (tab === 'write') loadSnippets();
  if (tab === 'accounts' && !$('#mailAccountForm [name="address"]').value) fillMailForm(mailAccount());
  if (tab === 'inbox' && !mail.view && imapAccounts().length) selectView(imapAccounts().length > 1 ? { kind: 'all' } : { kind: 'folder', accountId: imapAccounts()[0].id, folder: 'INBOX' });
}

// ---------- the folder list ----------
async function loadFolders(accountId) {
  try { mail.folders[accountId] = (await desktop.email.folders({ account: accountId })).folders; }
  catch (e) { mail.folders[accountId] = { error: mailErr(e) }; }
  renderFolders();
}
const FOLDER_LABEL = { inbox: 'Inbox', drafts: 'Drafts', sent: 'Sent', archive: 'Archive', junk: 'Junk', trash: 'Trash' };
function renderFolders() {
  const nav = $('#mailFolders');
  const accs = imapAccounts();
  if (!accs.length) { nav.innerHTML = `<div class="empty-note">${mail.accounts.length ? 'None of your accounts has an incoming (IMAP) server. Add one under Accounts & rules.' : 'Add an account under Accounts &amp; rules.'}</div>`; return; }
  const cur = mail.view;
  const item = (view, label, count, extra = '') => `<button type="button" class="mail-folder${cur && cur.kind === view.kind && cur.accountId === view.accountId && cur.folder === view.folder ? ' active' : ''}" data-view='${esc(JSON.stringify(view))}'${extra}><span>${esc(label)}</span>${count ? `<b>${count}</b>` : ''}</button>`;
  let html = accs.length > 1 ? item({ kind: 'all' }, 'All inboxes', accs.reduce((n, a) => n + ((Array.isArray(mail.folders[a.id]) && mail.folders[a.id].find(f => f.kind === 'inbox')?.unread) || 0), 0)) : '';
  for (const a of accs) {
    const list = mail.folders[a.id];
    html += `<div class="mail-acc-head" title="${esc(a.address)}">${esc(a.name && a.name !== a.address ? a.name : a.address)}</div>`;
    // undefined: not asked yet (ask now); null: on its way.
    if (!list) { html += item({ kind: 'folder', accountId: a.id, folder: 'INBOX' }, 'Inbox', 0) + '<small class="mail-loading">Loading folders…</small>'; if (list === undefined) { mail.folders[a.id] = null; loadFolders(a.id); } continue; }
    if (list.error) { html += `${item({ kind: 'folder', accountId: a.id, folder: 'INBOX' }, 'Inbox', 0)}<small class="mail-folder-error" title="${esc(list.error)}">Could not list folders</small>`; continue; }
    html += list.map(f => item({ kind: 'folder', accountId: a.id, folder: f.path, special: f.kind }, FOLDER_LABEL[f.kind] || f.name, f.kind === 'trash' || f.kind === 'sent' || f.kind === 'drafts' ? 0 : f.unread)).join('');
    html += `<button type="button" class="mail-folder new" data-new-folder="${esc(a.id)}">+ New folder</button>`;
  }
  nav.innerHTML = html;
  $$('#mailFolders [data-view]').forEach(b => b.onclick = () => selectView(JSON.parse(b.dataset.view)));
  $$('#mailFolders [data-new-folder]').forEach(b => b.onclick = async () => {
    const name = await askText('New folder', '', { hint: 'A folder in this mailbox, on the mail server.', placeholder: 'e.g. Receipts', ok: 'Create', max: 100 });
    if (!name) return;
    try { await desktop.email.createFolder({ account: b.dataset.newFolder, name }); toast(`Folder “${name}” created`); loadFolders(b.dataset.newFolder); } catch (e) { mailStatus(mailErr(e), 'err'); }
  });
}
function folderInfo(view = mail.view) { return view?.kind === 'folder' && Array.isArray(mail.folders[view.accountId]) ? mail.folders[view.accountId].find(f => f.path === view.folder) : null; }
function selectView(view) {
  mail.view = view; mail.offset = 0; mail.selected.clear(); mail.open = null;
  $('#mailView').innerHTML = '<div class="empty-note">Choose a message to read it.</div>';
  renderFolders();
  loadList();
}

// ---------- the message list ----------
async function loadList(append = false) {
  const v = mail.view; if (!v) return;
  const run = ++mail.listRun;   // 4.1: only the last list you asked for is shown (a slow one landed under another folder's name)
  const filter = $('#mailFilter').value, search = $('#mailSearch').value.trim();
  const opts = { unreadOnly: filter === 'unread', flaggedOnly: filter === 'flagged', search };
  const acc = mail.accounts.find(a => a.id === v.accountId);
  const fi = folderInfo();
  $('#mailWhere').textContent = v.kind === 'all' ? 'All inboxes' : `${FOLDER_LABEL[fi?.kind] || (v.folder.toUpperCase() === 'INBOX' ? 'Inbox' : fi?.name || v.folder)} · ${acc?.address || ''}`;
  $('#mailEmptyTrash').classList.toggle('hidden', !(v.kind === 'folder' && (fi?.kind === 'trash' || v.special === 'trash')));
  mailStatus('Checking mail…'); $('#mailRefresh').disabled = true;
  if (!append) $('#mailList').innerHTML = '<div class="empty-note">Loading…</div>';
  // "Show older" goes on after what is still there: what you archived, or read in the Unread view, has moved up.
  const seen = !append ? 0 : mail.list.filter(m => filter === 'unread' ? m.unread : filter === 'flagged' ? m.flagged : true).length;
  try {
    let msgs, errors = [];
    if (v.kind === 'all') { const r = await desktop.email.allInboxes({ limit: 100, ...opts }); msgs = r.messages; errors = r.errors; if (run === mail.listRun) mail.total = msgs.length; }
    else { const r = await desktop.email.inbox({ account: v.accountId, folder: v.folder, limit: 50, offset: seen, sort: $('#mailSort').value, ...opts }); msgs = r.messages.map(m => ({ ...m, account: r.account, accountId: r.accountId, folder: r.folder })); if (run === mail.listRun) mail.total = r.total; }
    if (run !== mail.listRun) return;
    if (v.kind === 'all' && $('#mailSort').value !== 'date') { const by = $('#mailSort').value; msgs.sort((x, y) => by === 'size' ? y.size - x.size : by === 'from' ? (x.fromName || x.from).localeCompare(y.fromName || y.from) : x.subject.localeCompare(y.subject)); }
    const have = new Set(append ? mail.list.map(keyOf) : []);
    mail.list = append ? [...mail.list, ...msgs.filter(m => !have.has(keyOf(m)))] : msgs;
    // What you ticked and can no longer see is not ticked any more: the buttons act on what is on screen.
    const now = new Set(mail.list.map(keyOf)); for (const k of [...mail.selected]) if (!now.has(k)) mail.selected.delete(k);
    mail.offset = mail.list.length;
    renderList();
    $('#mailMore').classList.toggle('hidden', v.kind === 'all' || mail.list.length >= mail.total);
    mailStatus(errors.length ? `Could not reach ${errors.map(e => e.account).join(', ')}: ${errors[0].error}` : '', errors.length ? 'warn' : 'ok');
  } catch (e) { if (run !== mail.listRun) return; if (append) mailStatus(mailErr(e), 'err'); else { mail.list = []; mail.selected.clear(); renderBulk(); $('#mailList').innerHTML = `<div class="error-box">${esc(mailErr(e))}</div>`; mailStatus(mailErr(e), 'err'); } }
  $('#mailRefresh').disabled = false;
}
function renderList() {
  const all = mail.view?.kind === 'all';
  $('#mailCount').textContent = mail.list.length ? `${mail.list.length}${mail.total > mail.list.length ? ` of ${mail.total}` : ''}` : '';
  $('#mailList').innerHTML = mail.list.length ? mail.list.map(m => {
    const k = keyOf(m);
    return `<div class="mail-row${m.unread ? ' unread' : ''}${mail.open && keyOf(mail.open) === k ? ' active' : ''}" role="listitem" data-key="${esc(k)}">
      <input type="checkbox" data-pick="${esc(k)}" aria-label="Select: ${esc(m.subject)}"${mail.selected.has(k) ? ' checked' : ''}>
      <button type="button" class="mail-open" data-open="${esc(k)}"><strong>${esc(m.fromName || m.from)}</strong><time>${esc(mailDate(m.date))}</time><span>${m.flagged ? '<i class="mail-flag" title="Flagged">⚑</i>' : ''}${esc(m.subject)}</span>${all ? `<small>${esc(m.account)}</small>` : m.size > 1048576 ? `<small>${sizeText(m.size)}</small>` : ''}</button>
    </div>`;
  }).join('') : `<div class="empty-note">${$('#mailSearch').value.trim() || $('#mailFilter').value !== 'all' ? 'No messages match.' : 'No messages here.'}</div>`;
  if (all && mail.list.length >= 100) $('#mailList').insertAdjacentHTML('beforeend', '<div class="empty-note">The newest 100 are shown. Open one inbox on the left to see older mail.</div>');
  $$('#mailList [data-open]').forEach(b => b.onclick = () => openMessage(b.dataset.open));
  $$('#mailList [data-pick]').forEach(c => c.onchange = () => { c.checked ? mail.selected.add(c.dataset.pick) : mail.selected.delete(c.dataset.pick); renderBulk(); });
  renderBulk();
}
function renderBulk() {
  const n = mail.selected.size;
  $('#mailBulk').classList.toggle('hidden', !n);
  $('#mailBulkCount').textContent = `${n} selected`;
  $('#mailSelectAll').checked = n > 0 && n === mail.list.length;
  // Moving to a folder: only within one account (the folder view).
  const sel = $('[data-bulk-move]');
  const v = mail.view, list = v?.kind === 'folder' && Array.isArray(mail.folders[v.accountId]) ? mail.folders[v.accountId].filter(f => f.path !== v.folder) : [];
  sel.classList.toggle('hidden', !list.length);
  sel.innerHTML = '<option value="">Move to…</option>' + list.map(f => `<option value="${esc(f.path)}">${esc(FOLDER_LABEL[f.kind] || f.name)}</option>`).join('');
}
// Picked messages, grouped by account and folder (All inboxes mixes accounts).
function picked(keys = [...mail.selected]) {
  const groups = new Map();
  for (const k of keys) { const [accountId, folder, uid] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1, k.lastIndexOf('|')), Number(k.slice(k.lastIndexOf('|') + 1))]; const g = `${accountId}|${folder}`; if (!groups.has(g)) groups.set(g, { account: accountId, folder, uids: [] }); groups.get(g).uids.push(uid); }
  return [...groups.values()];
}
const ACTION_WORDS = { junk: 'Moved to Junk',  read: 'Marked read', unread: 'Marked unread', flag: 'Flagged', unflag: 'Flag removed', archive: 'Archived', trash: 'Moved to Trash', move: 'Moved' };
async function mailAction(action, keys, to) {
  if (!keys.length) return;
  const n = keys.length;
  if (action === 'trash' && n > 1 && !window.confirm(`Move ${plural(n, 'message')} to Trash?\n\nThey stay in Trash until you empty it.`)) return;
  mailStatus('Working…');
  try {
    for (const g of picked(keys)) {
      if (action === 'read' || action === 'unread') await desktop.email.flags({ ...g, seen: action === 'read' });
      else if (action === 'flag' || action === 'unflag') await desktop.email.flags({ ...g, flagged: action === 'flag' });
      else if (action === 'archive') await desktop.email.archive(g);
      else if (action === 'trash') await desktop.email.trash(g);
      else if (action === 'move') await desktop.email.move({ ...g, to });
      else if (action === 'junk') await desktop.email.move({ ...g, to: 'junk' });
    }
    const gone = ['archive', 'trash', 'move', 'junk'].includes(action);
    toast(`${ACTION_WORDS[action]}: ${plural(n, 'message')}${action === 'move' ? ` to ${to}` : ''}`);
    if (gone) { mail.list = mail.list.filter(m => !keys.includes(keyOf(m))); mail.total = Math.max(0, mail.total - n); if (mail.open && keys.includes(keyOf(mail.open))) { mail.open = null; $('#mailView').innerHTML = '<div class="empty-note">Choose a message to read it.</div>'; } }
    else for (const m of mail.list) if (keys.includes(keyOf(m))) { if (action === 'read') m.unread = false; if (action === 'unread') m.unread = true; if (action === 'flag') m.flagged = true; if (action === 'unflag') m.flagged = false; }
    for (const k of keys) mail.selected.delete(k);
    renderList();
    if (mail.open && keys.includes(keyOf(mail.open))) { if (action === 'unread') mail.open.unread = true; if (action === 'read') mail.open.unread = false; if (action === 'flag' || action === 'unflag') mail.open.flagged = action === 'flag'; renderMessage(); }
    for (const id of new Set(picked(keys).map(g => g.account))) loadFolders(id);
    mailStatus(`${ACTION_WORDS[action]}: ${plural(n, 'message')}`, 'ok');
  } catch (e) { if (picked(keys).length > 1) await loadList(); mailStatus(mailErr(e), 'err'); }   // part of it may be done: show how it is now
}

// ---------- reading ----------
async function openMessage(key) {
  const m = mail.list.find(x => keyOf(x) === key); if (!m) return;
  mail.open = { ...m };
  $$('#mailList .mail-row').forEach(r => r.classList.toggle('active', r.dataset.key === key));
  $('#mailView').innerHTML = '<div class="empty-note">Opening…</div>';
  try {
    const full = await desktop.email.read({ account: m.accountId, folder: m.folder, uid: m.uid });
    if (!mail.open || keyOf(mail.open) !== key) return;
    mail.open = { ...m, ...full, accountId: m.accountId, folder: m.folder, unread: full.unread };
    if (m.unread && !full.unread) { m.unread = false; const row = $$('#mailList .mail-row').find(r => r.dataset.key === key); row?.classList.remove('unread'); }
    renderMessage();
  } catch (e) { if (mail.open && keyOf(mail.open) === key) $('#mailView').innerHTML = `<div class="error-box">${esc(mailErr(e))}</div>`; }
}
function renderMessage() {
  const m = mail.open; if (!m || m.text === undefined) return;
  const k = keyOf(m);
  const folders = Array.isArray(mail.folders[m.accountId]) ? mail.folders[m.accountId].filter(f => f.path !== m.folder) : [];
  $('#mailView').innerHTML = `<header><h3>${m.flagged ? '<i class="mail-flag" title="Flagged">⚑</i> ' : ''}${esc(m.subject || '(no subject)')}</h3>
      <small>From <strong>${esc(m.fromName ? `${m.fromName} <${m.from}>` : m.from)}</strong> · ${esc(m.date ? new Date(m.date).toLocaleString('en-ZA') : '')}</small>
      ${m.to.length ? `<small>To ${esc(m.to.join(', '))}${m.cc.length ? ` · cc ${esc(m.cc.join(', '))}` : ''}</small>` : ''}
      ${m.attachments.length ? `<small>Attachments (not opened): ${esc(m.attachments.map(x => `${x.name} (${sizeText(x.size)})`).join(', '))} <button type="button" class="link-btn" data-m="save-attach" title="Saves them in a folder you choose; files that can run programs are not saved">Save…</button></small>` : ''}
      ${m.list ? '<small class="mail-note">A newsletter or mailing list. Tidy up can archive these together.</small>' : ''}</header>
    <div id="mailBrainCard"></div>
    ${m.checks && m.checks.level !== 'clean' ? `<div class="mail-warn ${m.checks.level}" role="alert"><strong>${m.checks.level === 'likely' ? 'This looks like spam or phishing' : 'Be careful with this message'}</strong><ul>${m.checks.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul><small>Do not open its links or attachments, and do not unsubscribe (that confirms your address).</small><button type="button" class="secondary" data-m="junk">Move to Junk</button></div>` : ''}
    ${m.unsubscribe && (!m.checks || m.checks.level === 'clean') ? `<div class="mail-unsub"><small>${m.unsubscribe.https ? 'This sender offers an unsubscribe page.' : `To unsubscribe, the sender asks for an email to ${esc(m.unsubscribe.mailto.split('?')[0])}.`}</small>${m.unsubscribe.https ? `<button type="button" class="link-btn" data-unsub="${esc(m.unsubscribe.https)}">Unsubscribe…</button>` : ''}</div>` : ''}
    <div class="mail-actions" role="toolbar" aria-label="This message">
      <button type="button" class="primary" data-m="write" title="The email writer drafts a reply in your brand voice">Draft reply</button><button type="button" data-m="reply">Reply</button><button type="button" data-m="replyAll">Reply all</button><button type="button" data-m="forward">Forward</button>
      <button type="button" data-m="${m.unread ? 'read' : 'unread'}">${m.unread ? 'Mark read' : 'Mark unread'}</button><button type="button" data-m="${m.flagged ? 'unflag' : 'flag'}">${m.flagged ? 'Remove flag' : 'Flag'}</button>
      <button type="button" data-m="archive">Archive</button>
      ${folders.length ? `<select data-m-move aria-label="Move this message to"><option value="">Move to…</option>${folders.map(f => `<option value="${esc(f.path)}">${esc(FOLDER_LABEL[f.kind] || f.name)}</option>`).join('')}</select>` : ''}
      <button type="button" class="danger" data-m="trash">Delete</button><button type="button" data-m="ask">Ask the assistant</button>
    </div>
    <pre class="mail-text">${esc(m.text || '(no text)')}</pre>${m.truncated ? '<small class="help-note">Long message: the first 20,000 characters are shown.</small>' : ''}`;
  $$('#mailView [data-m]').forEach(b => b.onclick = () => {
    const a = b.dataset.m;
    if (a === 'write') return draftReply(m);
    if (a === 'reply' || a === 'replyAll' || a === 'forward') return composeFrom(m, a);
    if (a === 'ask') return askAboutMail(m);
    if (a === 'save-attach') return saveAttachmentsOf(m);
    mailAction(a, [k]);
  });
  const mv = $('#mailView [data-m-move]'); if (mv) mv.onchange = () => mv.value && mailAction('move', [k], mv.value);
  $$('#mailView [data-unsub]').forEach(b => b.onclick = () => unsubscribeOpen(b.dataset.unsub));
  showBrainCard(m);
}
// 4.1: attachments saved to a folder you pick. They are never opened here; Windows marks them as downloaded.
async function saveAttachmentsOf(m) {
  try {
    const r = await desktop.email.saveAttachments({ account: m.accountId, folder: m.folder, uid: m.uid });
    if (r.canceled) return;
    const left = r.skipped.length ? ` Not saved: ${r.skipped.map(x => `${x.name} (${x.why})`).join(', ')}.` : '';
    mailStatus(r.saved.length ? `Saved ${plural(r.saved.length, 'attachment')} in ${r.dir}.${left}` : `Nothing saved.${left}`, r.saved.length ? 'ok' : 'warn');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
}
// ---------- 4.1: snippets (texts you reuse), in Write ----------
async function loadSnippets() {
  let list = []; try { list = await desktop.email.snippets(); } catch {}
  mail.snippets = list;
  $('#mailSnippet').innerHTML = '<option value="">Insert a snippet…</option>' + list.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  $('#mailSnippetRemove').classList.add('hidden');
}
function insertSnippet() {
  const s = (mail.snippets || []).find(x => x.id === $('#mailSnippet').value); if (!s) return;
  const box = $('#mailForm').body, at = box.selectionStart ?? box.value.length;
  box.value = box.value.slice(0, at) + s.text + box.value.slice(box.selectionEnd ?? at);
  box.focus(); box.setSelectionRange(at + s.text.length, at + s.text.length);
  $('#mailSnippetRemove').classList.remove('hidden');
  mailStatus(`Inserted “${s.name}”`, 'ok');
}
async function saveSnippetFromForm() {
  const box = $('#mailForm').body;
  const text = (box.value.slice(box.selectionStart, box.selectionEnd) || box.value).trim();
  if (!text) { mailStatus('Type or select the text to keep first.', 'warn'); return; }
  const name = await askText('Save as snippet', '', { hint: `Keeps ${text.length > 60 ? 'this text' : `“${text}”`} to insert into any email.`, placeholder: 'e.g. Banking details', ok: 'Save', max: 60 });
  if (!name) return;
  try { await desktop.email.saveSnippet({ name, text }); await loadSnippets(); mailStatus(`Snippet “${name}” saved`, 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); }
}
async function removeSnippetChosen() {
  const s = (mail.snippets || []).find(x => x.id === $('#mailSnippet').value); if (!s) return;
  if (!window.confirm(`Remove the snippet “${s.name}”?`)) return;
  try { await desktop.email.removeSnippet(s.id); await loadSnippets(); mailStatus('Snippet removed', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); }
}
// 3.11: unsubscribing is your own click, in your own browser, after you see where it goes.
async function unsubscribeOpen(url) {
  let host = ''; try { host = new URL(url).host; } catch { return; }
  if (!window.confirm(`Open the sender's unsubscribe page in your own browser?\n\n${host}\n\nOnly do this for mail you signed up for. For spam, use Junk instead: unsubscribing confirms your address.`)) return;
  try { await desktop.email.unsubscribeOpen(url); toast(`Opened ${host} in your browser`); } catch (e) { mailStatus(mailErr(e), 'err'); }
}
function quote(m) { return `\n\n— On ${m.date ? new Date(m.date).toLocaleString('en-ZA') : ''}, ${m.fromName || m.from} wrote:\n${String(m.text || '').split('\n').slice(0, 60).map(l => `> ${l}`).join('\n')}`; }
// The email writer (3.1.1): the account's specialist writes in its brand voice on the strongest model that fits,
// and Brand Guardian checks it. Nothing is sent: the result goes into Write for you to check.
function writerNote(w) { return `Written by ${w.writer?.emoji ? w.writer.emoji + ' ' : ''}${w.writer?.name || 'the email writer'} on ${w.model}${w.reviewed ? `, checked by Brand Guardian${w.changes.length ? ` (${w.changes.slice(0, 3).join('; ')})` : ' (no changes needed)'}` : ''}. Check it before you send.`; }
// 4.1: points given (a quick reply from Today) skip the question.
async function draftReply(m, preset) {
  const points = preset !== undefined ? preset : await askText('Draft a reply', '', { hint: 'What should the reply say? Leave it empty and the writer answers what the email asks, and leaves decisions to you.', placeholder: 'e.g. Yes to Friday, 13:00 suits me', ok: 'Write it', max: 2000 });
  if (points === null) return;
  mailStatus('The email writer is drafting your reply…');
  $$('#mailView [data-m]').forEach(b => b.disabled = true);
  try {
    const w = await desktop.email.write({ account: m.accountId, folder: m.folder, uid: m.uid, points });
    if (!await composeFrom(m, 'reply')) return;
    const f = $('#mailForm');
    f.body.value = w.body + quote(m);
    $('#mailWriterNote').textContent = writerNote(w); $('#mailWriterNote').classList.remove('hidden');
    mailStatus('Draft ready in Write', 'ok');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
  finally { $$('#mailView [data-m]').forEach(b => b.disabled = false); }
}
// Write tab: what you typed becomes the points; the writer rewrites it in your voice (a reply keeps its quote).
async function writeInVoice() {
  const a = mailAccount(), f = $('#mailForm'); if (!a) return;
  const text = f.body.value, cut = text.search(/\n\n— On .* wrote:\n|\n\n---------- Forwarded message/);
  const points = (cut >= 0 ? text.slice(0, cut) : text).trim(), tail = cut >= 0 ? text.slice(cut) : '';
  if (!points && !mail.replyRef) { mailStatus('Write what the email should say first (a few points are enough).', 'warn'); return; }
  const run = mail.formRun;
  $('#mailVoiceWrite').disabled = true; mailStatus('The email writer is working…');
  try {
    const ref = mail.replyRef && mail.replyRef.accountId === a.id ? mail.replyRef : null;
    const w = await desktop.email.write({ account: a.id, to: f.to.value, subject: f.subject.value, points, ...(ref ? { folder: ref.folder, uid: ref.uid } : {}) });
    // 4.1: never over what you typed meanwhile, and never into another email.
    if (run !== mail.formRun) { mailStatus('The rewritten text was not used: you went on to another email.', 'warn'); $('#mailVoiceWrite').disabled = false; return; }
    if (f.body.value !== text) { mailStatus('You went on typing, so your own text is kept. Press it again to have it rewritten.', 'warn'); $('#mailVoiceWrite').disabled = false; return; }
    if (!f.subject.value) f.subject.value = w.subject;
    f.body.value = w.body + tail;
    $('#mailWriterNote').textContent = writerNote(w); $('#mailWriterNote').classList.remove('hidden');
    mailStatus('Rewritten in your brand voice', 'ok');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
  $('#mailVoiceWrite').disabled = false;
}
// 4.1: an email you were writing is never wiped by a reply, a draft or a follow-up: it is kept in Drafts first.
// False: it could not be kept and you chose to stay with it.
const mailFields = () => { const f = $('#mailForm'); return JSON.stringify([f.to.value, f.cc.value, f.subject.value, f.body.value]); };
const mailFormSet = () => { mail.formStart = mailFields(); };
async function keepWriting() {
  const f = $('#mailForm');
  if (!f.body.value.trim() && !f.subject.value.trim() && !f.to.value.trim() || mailFields() === mail.formStart) return true;
  try { await desktop.email.saveDraft(formMail()); toast('The email you were writing is kept in Drafts'); loadDrafts(); return true; }
  catch (e) { return window.confirm(`The email you were writing could not be kept in Drafts: ${mailErr(e)}\n\nGo on and lose it?`); }
}
async function composeFrom(m, how) {
  if (!await keepWriting()) { switchMailTab('write'); return false; }
  const f = $('#mailForm'); clearForm();
  $('#mailAccount').value = m.accountId; mailAccountChanged();
  const me = (mail.accounts.find(a => a.id === m.accountId)?.address || '').toLowerCase();
  const base = String(m.subject || '').replace(/^((re|fwd?|aw|sv):\s*)+/i, '');
  if (how === 'forward') {
    f.subject.value = `Fwd: ${base}`;
    f.body.value = `\n\n---------- Forwarded message ----------\nFrom: ${m.fromName ? `${m.fromName} <${m.from}>` : m.from}\nDate: ${m.date ? new Date(m.date).toLocaleString('en-ZA') : ''}\nSubject: ${m.subject}\nTo: ${m.to.join(', ')}\n\n${m.text}${m.attachments.length ? `\n\n(Attachments are not forwarded: ${m.attachments.map(x => x.name).join(', ')})` : ''}`;
  } else {
    f.to.value = (m.replyTo?.length ? m.replyTo : [m.from]).join(', ');
    if (how === 'replyAll') f.cc.value = [...m.to, ...m.cc].filter(x => x && x.toLowerCase() !== me && !f.to.value.toLowerCase().includes(x.toLowerCase())).join(', ');
    f.subject.value = `Re: ${base}`;
    f.body.value = quote(m);
    f.inReplyTo.value = m.messageId || '';
    f.references.value = JSON.stringify([...(m.references || []), m.messageId].filter(Boolean));
  }
  mail.replyRef = how === 'forward' ? null : { accountId: m.accountId, folder: m.folder, uid: m.uid };
  $('#mailReplying').textContent = how === 'forward' ? `Forwarding “${m.subject}”` : `Replying to ${m.fromName || m.from}: “${m.subject}”. Your reply keeps the conversation together in their mail program.`;
  $('#mailReplying').classList.remove('hidden');
  mailFormSet();
  switchMailTab('write');
  (how === 'forward' ? f.to : f.body).focus();
  if (how !== 'forward') f.body.setSelectionRange(0, 0);
  return true;
}
// The email goes in as an attachment, not as your own words, so the safety check reads it as outside content.
function askAboutMail(m) {
  newChat();
  const text = `From: ${m.fromName ? `${m.fromName} <${m.from}>` : m.from}\nDate: ${m.date}\nSubject: ${m.subject}\nMessage-ID: ${m.messageId || ''}\n\n${m.text}`;
  state.attachments.push({ kind: 'text', name: `email - ${(m.subject || 'no subject').replace(/[\\/:*?"<>|]/g, ' ').slice(0, 60)}.txt`, size: text.length, text });
  renderAttachments();
  prefillPrompt('Summarise this email and draft a reply (save it with email_draft so I can check it).');
}

// ---------- write, drafts and send ----------
function formMail() {
  const f = $('#mailForm'), a = mailAccount();
  let refs = []; try { refs = JSON.parse(f.references.value || '[]'); } catch {}
  return { account: a?.id, to: f.to.value.trim(), cc: f.cc.value, subject: f.subject.value.trim(), body: f.body.value, inReplyTo: f.inReplyTo.value, references: refs, id: f.draftId.value || undefined };
}
// reset() leaves hidden fields alone, so the reply and draft links are cleared by hand: a forward or a new email must
// never carry the last reply's In-Reply-To.
function clearForm() { const f = $('#mailForm'); f.reset(); f.draftId.value = ''; f.inReplyTo.value = ''; f.references.value = ''; mail.replyRef = null; $('#mailReplying').classList.add('hidden'); $('#mailWriterNote').classList.add('hidden'); mail.formRun++; mailFormSet(); }
async function mailSend(e) {
  e.preventDefault();
  const a = mailAccount(); if (!a) { switchMailTab('accounts'); return; }
  if (mail.sending) return;
  const m = formMail(), run = mail.formRun, sent = mailFields();
  mail.sending = true; $('#mailSend').disabled = true; mailStatus('Sending…');
  try {
    const done = await desktop.email.send(m);   // its note: an address the mail server refused (4.1)
    if (m.id) await desktop.email.removeDraft(m.id).catch(() => {});
    // Another email you started meanwhile stays; the same one, changed after Send, is a new email now.
    if (run === mail.formRun) { if (mailFields() === sent) clearForm(); else $('#mailForm').draftId.value = ''; }
    mailStatus(done?.note || `Sent to ${m.to}`, done?.note ? 'warn' : 'ok'); toast(done?.note || `Email sent to ${m.to}`);
    await mailLoad(); if (mail.tab === 'write' && mailFields() === mail.formStart) switchMailTab('sent');
  } catch (err) { const msg = mailErr(err); mailStatus(msg === 'Not sent.' ? 'Not sent.' : msg, msg === 'Not sent.' ? 'warn' : 'err'); }
  mail.sending = false; $('#mailSend').disabled = false;
}
async function saveDraftNow() {
  const run = mail.formRun, saved = mailFields();
  try { const d = await desktop.email.saveDraft(formMail()); if (run === mail.formRun) { $('#mailForm').draftId.value = d.id; mail.formStart = saved; } mailStatus('Draft saved on this computer', 'ok'); loadDrafts(); }
  catch (e) { mailStatus(mailErr(e), 'err'); }
}
async function loadDrafts() {
  mail.drafts = await desktop.email.drafts().catch(() => []);
  $('#mailDraftCount').textContent = mail.drafts.length; $('#mailDraftCount').classList.toggle('hidden', !mail.drafts.length);
  $('#mailDrafts').innerHTML = mail.drafts.length ? mail.drafts.map(d => `<div class="mail-draft"><div><strong>${esc(d.subject || '(no subject)')}</strong>${d.by === 'assistant' ? '<span class="cc-tag">by the assistant</span>' : ''}<small>To ${esc(d.to || '—')} · ${esc(new Date(d.updated).toLocaleString('en-ZA', { dateStyle: 'short', timeStyle: 'short' }))}${d.inReplyTo ? ' · a reply' : ''}</small><p>${esc(String(d.body).trim().slice(0, 160))}</p></div><div class="button-row"><button type="button" data-draft-open="${esc(d.id)}">Open</button><button type="button" class="danger" data-draft-del="${esc(d.id)}">Delete</button></div></div>`).join('') : '<div class="empty-note">No drafts.</div>';
  $$('[data-draft-open]').forEach(b => b.onclick = async () => {
    const id = b.dataset.draftOpen;
    if (!await keepWriting()) { switchMailTab('write'); return; }
    const d = mail.drafts.find(x => x.id === id) || (await desktop.email.drafts().catch(() => [])).find(x => x.id === id); if (!d) return;
    const f = $('#mailForm'); clearForm();
    const gone = d.account && !mail.accounts.some(a => a.id === d.account);
    if (d.account && !gone) { $('#mailAccount').value = d.account; mailAccountChanged(); }
    f.draftId.value = d.id; f.to.value = d.to; f.cc.value = d.cc; f.subject.value = d.subject; f.body.value = d.body; f.inReplyTo.value = d.inReplyTo || ''; f.references.value = JSON.stringify(d.references || []);
    if (d.inReplyTo) { $('#mailReplying').textContent = 'A reply: it keeps the conversation together.'; $('#mailReplying').classList.remove('hidden'); }
    mailFormSet();
    switchMailTab('write');
    if (gone) mailStatus(`The account this draft was written for is no longer here. It would now go from ${mailAccount()?.address || 'no account'}.`, 'warn');
  });
  $$('[data-draft-del]').forEach(b => b.onclick = async () => { if (!window.confirm('Delete this draft?')) return; await desktop.email.removeDraft(b.dataset.draftDel); loadDrafts(); });
}
async function renderMailSent() {
  const rows = await desktop.email.sent().catch(() => []);
  $('#mailSent').innerHTML = rows.length ? `<table class="mail-sent"><thead><tr><th>When</th><th>From</th><th>To</th><th>Subject</th><th>Result</th></tr></thead><tbody>${rows.map(r => `<tr class="${r.ok ? '' : 'bad'}"><td>${esc(new Date(r.at).toLocaleString('en-ZA', { dateStyle: 'short', timeStyle: 'short' }))}</td><td>${esc(r.from)}</td><td>${esc([...(r.to || []), ...(r.cc || [])].join(', '))}</td><td>${esc(r.subject)}</td><td>${r.ok ? 'Sent' : esc(`Failed: ${r.error || ''}`)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty-note">Nothing sent yet. Every email sent from here or by the assistant is listed, with the result.</div>';
}

// ---------- tidy up and rules ----------
async function renderTidyFolders() {
  const a = mailAccount(); if (!a) return;
  if (mail.folders[a.id] === undefined) await loadFolders(a.id);
  const list = Array.isArray(mail.folders[a.id]) ? mail.folders[a.id] : [{ path: 'INBOX', kind: 'inbox', name: 'INBOX' }];
  const keep = $('#tidyFolder').value;
  $('#tidyFolder').innerHTML = list.filter(f => !['trash', 'drafts'].includes(f.kind)).map(f => `<option value="${esc(f.path)}">${esc(FOLDER_LABEL[f.kind] || f.name)}</option>`).join('');
  if (keep && list.some(f => f.path === keep)) $('#tidyFolder').value = keep;
  ruleFolderOptions();
}
const TIDY_ACTIONS = [['junk', 'Move to Junk'], ['folder', 'Move to its own folder'], ['archive', 'Archive'], ['trash', 'Move to Trash'], ['read', 'Mark read'], ['move', 'Move to a folder…'], ['leave', 'Leave as is']];
// What each kind of group starts with (3.11): spam to Junk, a busy sender to its own folder, large mail left for you.
const tidyDefault = (g) => g.kind === 'spam' ? 'junk' : g.kind === 'sender' ? 'folder' : g.action === 'review' || g.action === 'move' ? 'leave' : g.action;
const tidyActionsFor = (g) => TIDY_ACTIONS.filter(([v]) => (v !== 'folder' || g.kind === 'sender') && (v !== 'junk' || g.kind !== 'sender'));
async function tidyScan() {
  const a = mailAccount(); if (!a) return;
  $('#tidyScan').disabled = true; mailStatus('Looking through your mail…');
  // Suggestions for another account or folder go while the new ones are found, so nothing old can be ticked.
  const folder = $('#tidyFolder').value || 'INBOX';
  if (mail.tidy && `${mail.tidy.accountId}|${mail.tidy.folder}` !== `${a.id}|${folder}`) { mail.tidy = null; mail.tidyShown = []; $('#tidyGroups').innerHTML = '<div class="empty-note">Looking through your mail…</div>'; tidySummary(); }
  try {
    const found = await desktop.email.tidy({ account: a.id, folder, olderThanDays: Number($('#tidyAge').value), senderMin: Number($('#tidySenderMin')?.value) || 5 });
    if (mailAccount()?.id !== a.id) { $('#tidyScan').disabled = false; mailStatus('You chose another account. Press Look for mail to tidy again for this one.'); return; }
    mail.tidy = found;
    renderTidy();
    mailStatus(`Looked at ${plural(mail.tidy.scanned, 'message')}: ${plural(mail.tidy.groups.length, 'suggestion')}`, 'ok');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
  $('#tidyScan').disabled = false;
}
function renderTidy() {
  // What you ticked and chose stays ticked when the list is drawn again (the same group: same kind and label).
  const keyOf = (g) => `${g.kind}|${g.label}`;
  const kept = new Map($$('[data-tidy-pick]').map(c => { const i = Number(c.dataset.tidyPick); const g = mail.tidyShown?.[i] || null; return [c, i, g]; }).filter(([, , g]) => g).map(([c, i, g]) => [keyOf(g), { on: c.checked, action: $(`[data-tidy-action="${i}"]`)?.value, to: $(`[data-tidy-to="${i}"]`)?.value }]));
  renderTidyList(mail.tidyShownFor === `${mail.tidy.accountId}|${mail.tidy.folder}` ? kept : null, keyOf);
}
function renderTidyList(kept, keyOf) {
  const t = mail.tidy, folders = Array.isArray(mail.folders[t.accountId]) ? mail.folders[t.accountId].filter(f => f.path !== t.folder && !['trash', 'drafts'].includes(f.kind)) : [];
  $('#tidyGroups').innerHTML = t.groups.length ? t.groups.map((g, i) => `<div class="tidy-group kind-${esc(g.kind)}" data-group="${i}">
      <label class="check"><input type="checkbox" data-tidy-pick="${i}"> <strong>${esc(g.label)}</strong></label>
      <small>${plural(g.count, 'message')}${g.sizeMB >= 0.1 ? ` · ${g.sizeMB} MB` : ''}${g.kind === 'spam' ? '' : ` · e.g. ${esc(g.samples.join(' · ').slice(0, 160))}`}</small>
      ${g.kind === 'spam' ? `<details class="tidy-spam"><summary>Why each one looks wrong</summary><ul>${(g.messages || []).map(m => `<li><strong>${esc(m.fromName || m.from)}</strong>: ${esc(m.subject)}<small>${esc(m.reasons.join('; '))}</small></li>`).join('')}</ul></details><small class="tidy-warn">Do not open their links or unsubscribe from them: that confirms your address. Junk keeps them in case one is real.</small>` : ''}
      ${g.unsubscribe ? `<small class="tidy-unsub">${g.unsubscribe.https ? `<button type="button" class="link-btn" data-tidy-unsub="${i}">Unsubscribe…</button> opens the sender's page in your own browser.` : `Unsubscribe by writing to ${esc(g.unsubscribe.mailto.split('?')[0])}.`}</small>` : ''}
      <div class="tidy-do"><select data-tidy-action="${i}" aria-label="What to do with: ${esc(g.label)}">${tidyActionsFor(g).map(([v, l]) => `<option value="${v}"${tidyDefault(g) === v ? ' selected' : ''}>${l}</option>`).join('')}</select><select data-tidy-to="${i}" class="hidden" aria-label="Folder">${folders.map(f => `<option value="${esc(f.path)}">${esc(FOLDER_LABEL[f.kind] || f.name)}</option>`).join('')}</select>${g.kind === 'sender' ? `<label class="tidy-folder" data-tidy-folderbox="${i}"><span>${g.folderExists ? 'Folder' : 'New folder'}</span><input data-tidy-name="${i}" value="${esc(g.folderName)}" maxlength="100" aria-label="Folder for ${esc(g.from)}"${g.folderExists ? ' readonly' : ''}></label>` : ''}${g.from ? `<button type="button" class="link-btn" data-tidy-rule="${i}">Make this a rule</button>` : ''}</div>
    </div>`).join('') : '<div class="empty-note">Nothing to tidy: no spam, marketing, busy senders, notifications, old read mail or large messages stand out.</div>';
  mail.tidyShown = t.groups.slice(); mail.tidyShownFor = `${t.accountId}|${t.folder}`;
  t.groups.forEach((g, i) => {
    const k = kept?.get(keyOf(g)); if (!k) return;
    const pick = $(`[data-tidy-pick="${i}"]`), act = $(`[data-tidy-action="${i}"]`), to = $(`[data-tidy-to="${i}"]`);
    if (pick) pick.checked = k.on;
    if (act && k.action && [...act.options].some(o => o.value === k.action)) act.value = k.action;
    if (to && k.to && [...to.options].some(o => o.value === k.to)) to.value = k.to;
    if (to) to.classList.toggle('hidden', act?.value !== 'move');
    $(`[data-tidy-folderbox="${i}"]`)?.classList.toggle('hidden', act?.value !== 'folder');
  });
  const showFolderBox = (i) => { const v = $(`[data-tidy-action="${i}"]`)?.value; $(`[data-tidy-to="${i}"]`)?.classList.toggle('hidden', v !== 'move'); $(`[data-tidy-folderbox="${i}"]`)?.classList.toggle('hidden', v !== 'folder'); };
  t.groups.forEach((_, i) => showFolderBox(i));
  $$('[data-tidy-action]').forEach(s => s.onchange = () => { showFolderBox(s.dataset.tidyAction); tidySummary(); });
  $$('[data-tidy-name]').forEach(x => x.oninput = tidySummary);
  $$('[data-tidy-unsub]').forEach(b => b.onclick = () => unsubscribeOpen(t.groups[Number(b.dataset.tidyUnsub)].unsubscribe.https));
  $$('[data-tidy-pick]').forEach(c => c.onchange = tidySummary);
  $$('[data-tidy-rule]').forEach(b => b.onclick = () => { const g = t.groups[Number(b.dataset.tidyRule)]; const f = $('#ruleForm'); f.reset(); f.from.value = g.from; f.newsletter.checked = g.kind === 'newsletter'; f.action.value = g.kind === 'sender' ? 'move' : 'archive'; if (g.kind === 'sender') { ruleFolderOptions(g.folderName, !g.folderExists); } f.from.focus(); f.scrollIntoView({ block: 'nearest' }); mailStatus('Check the rule below, then Save rule.', 'ok'); });
  tidySummary();
}
function tidyChoices() {
  return $$('[data-tidy-pick]:checked').map(c => { const i = Number(c.dataset.tidyPick); const g = mail.tidy.groups[i], action = $(`[data-tidy-action="${i}"]`).value; return { g, action, to: action === 'folder' ? ($(`[data-tidy-name="${i}"]`)?.value || g.folderName || '').trim() : $(`[data-tidy-to="${i}"]`).value, makes: action === 'folder' && !g.folderExists }; }).filter(x => x.action !== 'leave');
}
function tidySummary() {
  const c = tidyChoices(), n = c.reduce((s, x) => s + x.g.count, 0);
  $('#tidyApplyRow').classList.toggle('hidden', !c.length);
  $('#tidySummary').textContent = c.length ? `${plural(c.length, 'group')}, ${plural(n, 'message')}` : '';
}
async function tidyApply() {
  const c = tidyChoices(); if (!c.length) return;
  const words = { archive: 'archive', trash: 'move to Trash', read: 'mark read', move: 'move', junk: 'move to Junk', folder: 'move' };
  if (c.some(x => x.action === 'folder' && !x.to)) { mailStatus('Give each new folder a name.', 'err'); return; }
  const text = c.map(x => `• ${x.g.label.replace(/ → .*$/, '')}: ${words[x.action]}${x.action === 'move' || x.action === 'folder' ? ` to “${x.to}”${x.makes ? ' (a new folder, made first)' : ''}` : ''} (${plural(x.g.count, 'message')})`).join('\n');
  if (!window.confirm(`Apply these?\n\n${text}\n\nNothing is deleted for good: Trash and Junk keep them until you empty them.`)) return;
  const t = mail.tidy;
  mailStatus('Tidying…');
  try {
    const done = new Set();   // a message is changed once, even if two ticked groups hold it
    for (const x of c) {
      const uids = x.g.uids.filter(u => !done.has(u)); uids.forEach(u => done.add(u));
      if (!uids.length) continue;
      const g = { account: t.accountId, folder: t.folder, uids };
      if (x.action === 'archive') await desktop.email.archive(g);
      else if (x.action === 'trash') await desktop.email.trash(g);
      else if (x.action === 'read') await desktop.email.flags({ ...g, seen: true });
      else if (x.action === 'move') await desktop.email.move({ ...g, to: x.to });
      else if (x.action === 'junk') await desktop.email.move({ ...g, to: 'junk' });
      else if (x.action === 'folder') await desktop.email.move({ ...g, to: x.to, create: true });
    }
    toast(`Tidied ${plural(c.reduce((s, x) => s + x.g.count, 0), 'message')}`);
    loadFolders(t.accountId);
    mail.tidyShown = [];   // done: the new suggestions start unticked
    await tidyScan();
  } catch (e) { mailStatus(mailErr(e), 'err'); }
}
async function renderRules() {
  const a = mailAccount(); if (!a) { $('#mailRules').innerHTML = ''; return; }
  const list = await desktop.email.rules({ account: a.id }).catch(() => []);
  if (mailAccount()?.id !== a.id) return;                        // another account was chosen meanwhile
  const words = { archive: 'archive', trash: 'move to Trash', read: 'mark read', flag: 'flag', move: 'move to', junk: 'move to Junk' };
  const acc = mail.accounts.find(x => x.id === a.id);
  $('#ruleAutoRun').checked = !!acc?.autoRunRules;
  $('#ruleRunAll').classList.toggle('hidden', list.length < 2);
  $('#mailRules').innerHTML = list.length ? list.map(r => `<div class="mail-rule"><span><strong>${esc(r.name)}</strong><small>In ${esc(r.folder)}: ${words[r.action]}${r.action === 'move' ? ` ${esc(r.to)}${r.createFolder ? ' (made if missing)' : ''}` : ''}</small></span><span class="button-row"><button type="button" data-rule-check="${esc(r.id)}">How many?</button><button type="button" class="primary" data-rule-run="${esc(r.id)}">Run</button><button type="button" class="danger" data-rule-del="${esc(r.id)}">Remove</button></span></div>`).join('') : '<div class="empty-note">No rules yet for this account.</div>';
  $$('[data-rule-check]').forEach(b => b.onclick = async () => { try { const m = await desktop.email.ruleMatches({ account: a.id, id: b.dataset.ruleCheck }); mailStatus(`That rule matches ${plural(m.count, 'message')} now.`, 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); } });
  $$('[data-rule-run]').forEach(b => b.onclick = async () => {
    try {
      const m = await desktop.email.ruleMatches({ account: a.id, id: b.dataset.ruleRun });
      if (!m.count) { mailStatus('That rule matches nothing right now.', 'ok'); return; }
      if (!window.confirm(`Run “${m.rule.name}”?\n\nIt will ${words[m.rule.action]}${m.rule.action === 'move' ? ` ${m.rule.to}` : ''} ${plural(m.count, 'message')} in ${m.rule.folder}.`)) return;
      const r = await desktop.email.runRule({ account: a.id, id: b.dataset.ruleRun });
      toast(`Rule applied to ${plural(r.done, 'message')}`); mailStatus(`Rule applied to ${plural(r.done, 'message')}`, 'ok'); loadFolders(a.id);
    } catch (e) { mailStatus(mailErr(e), 'err'); }
  });
  $$('[data-rule-del]').forEach(b => b.onclick = async () => { if (!window.confirm('Remove this rule?')) return; await desktop.email.removeRule({ account: a.id, id: b.dataset.ruleDel }); renderRules(); });
}
async function saveRuleForm(e) {
  e.preventDefault();
  const a = mailAccount(), f = e.target; if (!a || f.dataset.busy) return;
  f.dataset.busy = '1';                                          // a double click saves one rule
  try {
    const isNew = f.to.value === '__new';
    const to = isNew ? f.newFolder.value.trim() : f.to.value;
    if (f.action.value === 'move' && !to) { mailStatus('Name the new folder.', 'err'); delete f.dataset.busy; return; }
    await desktop.email.saveRule({ account: a.id, rule: { folder: $('#tidyFolder').value || 'INBOX', match: { from: f.from.value, subject: f.subject.value, newsletter: f.newsletter.checked, olderThanDays: Number(f.olderThanDays.value) || 0 }, action: f.action.value, to, createFolder: isNew } });
    f.reset(); ruleFolderOptions(); toast('Rule saved'); renderRules();
  } catch (err) { mailStatus(mailErr(err), 'err'); }
  delete f.dataset.busy;
}

// The rule form's folder list: your folders, plus "a new folder" (made when the rule first runs).
function ruleFolderOptions(name = '', isNew = false) {
  const f = $('#ruleForm'), a = mailAccount(); if (!f || !a) return;
  const list = Array.isArray(mail.folders[a.id]) ? mail.folders[a.id].filter(x => !['inbox', 'trash', 'drafts', 'sent'].includes(x.kind)) : [];
  f.to.innerHTML = list.map(x => `<option value="${esc(x.path)}">${esc(FOLDER_LABEL[x.kind] || x.name)}</option>`).join('') + '<option value="__new">A new folder…</option>';
  if (name && !isNew && list.some(x => x.path === name)) f.to.value = name;
  if (isNew) { f.to.value = '__new'; f.newFolder.value = name; }
  f.newFolder.closest('label').classList.toggle('hidden', f.to.value !== '__new');
}
async function runAllRules(auto = false) {
  const a = mailAccount(); if (!a) return;
  const list = await desktop.email.rules({ account: a.id }).catch(() => []);
  if (!list.length) return;
  if (!auto && !window.confirm(`Run all ${list.length} rules for ${a.address} now?`)) return;
  try {
    const r = await desktop.email.runAllRules({ account: a.id });
    const msg = r.done ? `Your rules changed ${plural(r.done, 'message')}: ${r.results.filter(x => x.done).map(x => `${x.name} ${x.done}`).join(', ')}` : 'Your rules found nothing to do.';
    mailStatus(msg, 'ok'); if (r.done || !auto) toast(msg);
    if (r.done) loadFolders(a.id);
  } catch (e) { mailStatus(mailErr(e), 'err'); }
}
// ---------- accounts and rules ----------
function renderMailAccounts() {
  $('#mailAccounts').innerHTML = mail.accounts.length ? `<div class="mail-accounts">${mail.accounts.map(a => `<button type="button" class="mail-acc" data-mail-edit="${esc(a.id)}"><strong>${esc(a.address)}</strong><small>${esc([a.smtp.host && `out: ${a.smtp.host}`, a.imap.host && `in: ${a.imap.host}`].filter(Boolean).join(' · '))}</small><small>${a.rules.allowTo.length ? `sends only to ${esc(a.rules.allowTo.join(', '))}` : 'sends to anyone'} · ${a.rules.dailyLimit}/day${a.rules.onlyFrom.length ? ` · the assistant reads only from ${esc(a.rules.onlyFrom.join(', '))}` : ''}</small></button>`).join('')}</div>` : '';
  $$('[data-mail-edit]').forEach(b => b.onclick = () => fillMailForm(mail.accounts.find(a => a.id === b.dataset.mailEdit)));
}
function fillMailForm(a) {
  const f = $('#mailAccountForm');
  f.reset();
  const preset = a?.preset || 'gmail';
  f.id.value = a?.id || ''; f.address.value = a?.address || ''; f.name.value = a?.name && a.name !== a.address ? a.name : '';
  f.preset.value = preset;
  const p = mail.presets[preset] || {};
  const s = a?.smtp || p.smtp || {}, i = a?.imap || p.imap || {};
  f.smtpHost.value = s.host || ''; f.smtpPort.value = s.port || ''; f.smtpSecure.value = String(!!s.secure); f.smtpUser.value = a?.smtp.user || '';
  f.imapHost.value = i.host || ''; f.imapPort.value = i.port || ''; f.imapSecure.value = String(!!i.secure); f.imapUser.value = a?.imap.user || '';
  f.smtpPassword.placeholder = a?.smtp.hasPassword ? 'saved (leave empty to keep)' : 'password or app password';
  f.imapPassword.placeholder = a?.imap.hasPassword ? 'saved (leave empty to keep)' : 'password or app password';
  const r = a?.rules || {};
  f.allowTo.value = (r.allowTo || []).join(', '); f.dailyLimit.value = r.dailyLimit || 20; f.readFolders.value = (r.readFolders || ['INBOX']).join(', ');
  f.onlyFrom.value = (r.onlyFrom || []).join(', '); f.signature.value = r.signature || ''; f.copyMe.checked = r.copyMe !== false; f.markRead.checked = r.markRead === true;
  const v = a?.voice || {}; f.voiceText.value = v.text || ''; f.voiceWriter.value = v.writer || 'support-support-responder'; f.voiceModel.value = v.model && v.model !== 'auto' ? v.model : '';
  $('#mailPresetNote').textContent = p.note || '';
  $('#mailAccountRemove').classList.toggle('hidden', !a);
}
function mailPresetChanged() {
  const f = $('#mailAccountForm'), p = mail.presets[f.preset.value] || {};
  if (p.smtp?.host !== undefined && f.preset.value !== 'custom') { f.smtpHost.value = p.smtp.host; f.smtpPort.value = p.smtp.port; f.smtpSecure.value = String(p.smtp.secure); f.imapHost.value = p.imap.host; f.imapPort.value = p.imap.port; f.imapSecure.value = String(p.imap.secure); }
  $('#mailPresetNote').textContent = p.note || '';
}
async function mailSaveAccount(e) {
  e.preventDefault();
  const f = e.target;
  const input = {
    id: f.id.value || undefined, address: f.address.value.trim(), name: f.name.value.trim(), preset: f.preset.value,
    smtp: { host: f.smtpHost.value.trim(), port: Number(f.smtpPort.value) || undefined, secure: f.smtpSecure.value === 'true', user: f.smtpUser.value.trim(), ...(f.smtpPassword.value ? { password: f.smtpPassword.value } : {}) },
    imap: { host: f.imapHost.value.trim(), port: Number(f.imapPort.value) || undefined, secure: f.imapSecure.value === 'true', user: f.imapUser.value.trim(), ...(f.imapPassword.value ? { password: f.imapPassword.value } : {}) },
    rules: { allowTo: f.allowTo.value, dailyLimit: Number(f.dailyLimit.value) || 20, readFolders: f.readFolders.value || 'INBOX', onlyFrom: f.onlyFrom.value, signature: f.signature.value, copyMe: f.copyMe.checked, markRead: f.markRead.checked },
    voice: { text: f.voiceText.value, writer: f.voiceWriter.value, model: f.voiceModel.value.trim() || 'auto' }
  };
  try {
    const saved = await desktop.email.save(input);
    f.smtpPassword.value = ''; f.imapPassword.value = '';
    delete mail.folders[saved.id];
    await mailLoad(); $('#mailAccount').value = saved.id; mailAccountChanged(); fillMailForm(mail.accounts.find(a => a.id === saved.id));
    mailStatus(`Saved ${saved.address}`, 'ok'); toast(`Saved ${saved.address}`);
  } catch (err) { mailStatus(mailErr(err), 'err'); }
}
async function mailTest() {
  const id = $('#mailAccountForm').id.value; if (!id) { mailStatus('Save the account first, then test it.', 'warn'); return; }
  mailStatus('Testing: logging in to each server, nothing is sent or read…'); $('#mailAccountTest').disabled = true;
  try {
    const r = await desktop.email.test(id);
    const part = (n, x) => x ? `${n}: ${x.ok ? 'works' : `failed (${x.error})`}` : `${n}: not set up`;
    mailStatus(`${part('Outgoing', r.smtp)} · ${part('Incoming', r.imap)}`, (r.smtp?.ok !== false && r.imap?.ok !== false) ? 'ok' : 'err');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
  $('#mailAccountTest').disabled = false;
}
async function mailRemove() {
  const f = $('#mailAccountForm'); const a = mail.accounts.find(x => x.id === f.id.value); if (!a) return;
  if (!window.confirm(`Remove ${a.address} from this app?\n\nIts saved passwords and rules are deleted here. Nothing changes in the mailbox itself.`)) return;
  await desktop.email.remove(a.id); delete mail.folders[a.id]; if (mail.view?.accountId === a.id) mail.view = null;
  await mailLoad(); fillMailForm(null); mailStatus(`Removed ${a.address}`, 'ok');
}

if (desktop?.email) {
  $('#openEmail').onclick = () => openEmail();
  $$('[data-mailtab]').forEach(b => b.onclick = () => switchMailTab(b.dataset.mailtab));
  $('#mailAccount').onchange = () => mailAccountChanged();
  $('#mailRefresh').onclick = () => { if (mail.view?.accountId) loadFolders(mail.view.accountId); else imapAccounts().forEach(a => loadFolders(a.id)); loadList(); };
  $('#mailSearch').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); loadList(); } };
  $('#mailSearch').addEventListener('search', () => loadList());
  $('#mailFilter').onchange = () => loadList();
  $('#mailSort').onchange = () => loadList();
  $('#mailMore').onclick = () => loadList(true);
  $('#mailSelectAll').onchange = (e) => { mail.selected = new Set(e.target.checked ? mail.list.map(keyOf) : []); renderList(); };
  $$('[data-bulk]').forEach(b => b.onclick = () => mailAction(b.dataset.bulk, [...mail.selected]));
  $('[data-bulk-move]').onchange = (e) => { if (e.target.value) mailAction('move', [...mail.selected], e.target.value); };
  $('#mailEmptyTrash').onclick = async () => {
    const v = mail.view; if (!v?.accountId) return;
    if (!window.confirm(`Empty Trash for ${mail.accounts.find(a => a.id === v.accountId)?.address}?\n\nEverything in Trash is deleted for good. This cannot be undone.`)) return;
    try { const r = await desktop.email.emptyTrash({ account: v.accountId }); toast(`Trash emptied: ${plural(r.count, 'message')} deleted`); loadFolders(v.accountId); loadList(); } catch (e) { mailStatus(mailErr(e), 'err'); }
  };
  $('#mailForm').onsubmit = mailSend;
  $('#mailSaveDraft').onclick = saveDraftNow;
  $('#mailClear').onclick = clearForm;
  $('#mailVoiceWrite').onclick = writeInVoice;
  $('#mailAskDraft').onclick = () => { const f = $('#mailForm'); newChat(); prefillPrompt(`Draft an email${f.to.value ? ` to ${f.to.value}` : ''}${f.subject.value ? ` about "${f.subject.value}"` : ''}${f.body.value.trim() ? `, based on these notes:\n\n${f.body.value.trim()}` : ': '} — save it with email_draft so I can check it.`); };
  $('#tidyScan').onclick = tidyScan;
  $('#tidyApply').onclick = tidyApply;
  $('#ruleForm').onsubmit = saveRuleForm;
  $('#ruleForm').to.onchange = () => $('#ruleForm').newFolder.closest('label').classList.toggle('hidden', $('#ruleForm').to.value !== '__new');
  $('#ruleRunAll').onclick = () => runAllRules(false);
  $('#ruleAutoRun').onchange = async (e) => { const a = mailAccount(); if (!a) return; await desktop.email.setAutoRun({ account: a.id, on: e.target.checked }); const acc = mail.accounts.find(x => x.id === a.id); if (acc) acc.autoRunRules = e.target.checked; toast(e.target.checked ? 'Your rules run each time you open Email' : 'Your rules run only when you press Run'); };
  $('#mailAccountForm').onsubmit = mailSaveAccount;
  $('#mailPreset').onchange = mailPresetChanged;
  $('#mailAccountNew').onclick = () => fillMailForm(null);
  $('#mailAccountTest').onclick = mailTest;
  $('#mailAccountRemove').onclick = mailRemove;
  desktop.email.onDraftsChanged?.(() => { loadDrafts(); toast('The assistant saved a draft in Email → Drafts'); });
} else $('#openEmail')?.classList.add('hidden');


// ---------- 4.0 (PLAN-4 phase 4): Triage and follow-ups ----------
// Needs your reply, follow-ups due (mail you sent with no answer after the days you choose), waiting on them, FYI and
// clean-up. From headers only; nothing changes on the server. Draft reply / Draft follow-up put a draft in Write
// (written in your voice); it is sent only when you press Send there.
const mtDays = () => Number(localStorage.getItem('mailFollowDays')) || 3;
function mtCount(r) { const n = (r?.reply?.length || 0) + (r?.due?.length || 0); const el = $('#mailTriageCount'); if (el) { el.textContent = n; el.classList.toggle('hidden', !n); } }
const mtWho = (m) => esc(m.fromName || m.from || '');
const mtTo = (s) => esc((s.to || []).join(', '));
async function renderTriage(fresh = false) {
  const a = mailAccount(), host = $('#mtBody');
  if (!host) return;
  $('#mtDays').value = String(mtDays());
  if (!a?.imap?.host) { host.innerHTML = '<p class="empty-note">Add an account with an incoming (IMAP) server to see who is waiting on you.</p>'; return; }
  host.innerHTML = '<p class="empty-note">Reading the headers of your newest mail…</p>';
  let r;
  try { r = await desktop.email.triage({ account: a.id, days: mtDays(), fresh }); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(mailErr(e))}</p>`; return; }
  if (mailAccount()?.id !== a.id) return;
  mail.triage = r; mtCount(r);
  const when = (d) => mailDate(d);
  const sec = (id, title, note, list, row, open = true) => `<section class="mt-sec" data-mt="${id}"><details ${open ? 'open' : ''}><summary><b>${title}</b> <span class="mt-n">${list.length}</span>${note ? ` <small>${note}</small>` : ''}</summary>${list.length ? `<ul class="mt-list">${list.map(row).join('')}</ul>` : '<p class="mt-empty">Nothing here.</p>'}</details></section>`;
  const replyRow = (m, i) => `<li><div class="mt-main"><b>${mtWho(m)}</b> <span>${esc(m.subject)}</span><small>${esc(m.why)} · ${when(m.date)}</small></div><div class="mt-act"><button type="button" data-mt-open="${i}">Open</button><button type="button" class="primary" data-mt-draft="${i}">Draft reply</button></div></li>`;
  const dueRow = (s, i) => `<li><div class="mt-main"><b>To ${mtTo(s)}</b> <span>${esc(s.subject)}</span><small>No answer for ${plural(s.days, 'day')} · sent ${when(s.date)}</small></div><div class="mt-act"><button type="button" class="primary" data-mt-follow="${i}">Draft follow-up</button><button type="button" data-mt-snooze="${i}">Later (3 days)</button><button type="button" data-mt-done="${i}">Done</button></div></li>`;
  const waitRow = (s, i) => `<li><div class="mt-main"><b>To ${mtTo(s)}</b> <span>${esc(s.subject)}</span><small>${s.snoozedUntil ? `put off until ${when(s.snoozedUntil)}` : `sent ${when(s.date)}, ${plural(s.days, 'day')} ago`}</small></div><div class="mt-act">${s.snoozedUntil ? `<button type="button" data-mt-undo="${i}">Undo</button>` : ''}<button type="button" data-mt-wdone="${i}">Done</button></div></li>`;
  const fyiRow = (m) => `<li><div class="mt-main"><b>${mtWho(m)}</b> <span>${esc(m.subject)}</span><small>${esc(m.why)} · ${when(m.date)}</small></div></li>`;
  host.innerHTML = `<p class="mt-head">${r.reply.length ? `<b>${plural(r.reply.length, 'email')}</b> to reply to` : 'Nothing waiting on your reply'} · ${r.due.length ? `<b>${plural(r.due.length, 'follow-up')}</b> due` : 'no follow-ups due'} · looked at your newest ${r.scanned.inbox} received and ${r.scanned.sent} sent${r.sentFolder ? '' : ' (no Sent folder found: only mail sent from this app is tracked)'}.</p>`
    + sec('reply', 'Needs your reply', 'from people, to you, not answered yet', r.reply, replyRow)
    + sec('due', 'Follow up', `you sent these over ${plural(r.days, 'day')} ago and have no answer`, r.due, dueRow)
    + sec('waiting', 'Waiting on them', 'no answer yet, not due', r.waiting, waitRow, r.waiting.length <= 8)
    + sec('fyi', 'FYI', 'copied in, automatic, or already answered', r.fyi, fyiRow, false)
    + `<section class="mt-sec" data-mt="cleanup"><p><b>Clean up</b> <span class="mt-n">${r.cleanup.length}</span> <small>newsletters and possible spam</small>${r.cleanup.length ? ' <button type="button" class="link-btn" id="mtTidy">Tidy up…</button>' : ''}</p></section>`;
  const bind = (attr, fn) => host.querySelectorAll(`[${attr}]`).forEach(b => b.onclick = () => fn(Number(b.getAttribute(attr)), b));
  bind('data-mt-open', (i) => mtOpen(r.reply[i]));
  bind('data-mt-draft', (i, b) => mtDraft(r.reply[i], b));
  bind('data-mt-follow', (i, b) => mtFollowUp(r.due[i], b));
  bind('data-mt-snooze', (i) => mtFollow(r.due[i], 'snooze', 'Put off for 3 days'));
  bind('data-mt-done', (i) => mtFollow(r.due[i], 'done', 'Marked done'));
  bind('data-mt-wdone', (i) => mtFollow(r.waiting[i], 'done', 'Marked done'));
  bind('data-mt-undo', (i) => mtFollow(r.waiting[i], 'undo', 'Back in the list'));
  $('#mtTidy') && ($('#mtTidy').onclick = () => switchMailTab('tidy'));
}
async function mtFollow(s, action, said) {
  try { await desktop.email.follow({ messageId: s.messageId, action, days: 3 }); mailStatus(`${said}: ${s.subject}`, 'ok'); renderTriage(); } catch (e) { mailStatus(mailErr(e), 'err'); }
}
// Opens the message in Mail (its folder is shown, then the message).
async function mtOpen(m) {
  switchMailTab('inbox');
  selectView({ kind: 'folder', accountId: m.accountId, folder: m.folder });
  const key = keyOf(m);
  for (let t = 0; t < 40; t++) { if (mail.list.some(x => keyOf(x) === key)) { openMessage(key); return; } await new Promise(r => setTimeout(r, 150)); }
  mailStatus('It is no longer in that folder.', 'warn');
}
async function mtDraft(m, b) {
  if (b) b.disabled = true;
  try { const full = await desktop.email.read({ account: m.accountId, folder: m.folder, uid: m.uid }); await draftReply({ ...m, ...full, accountId: m.accountId, folder: m.folder, uid: m.uid }); }
  catch (e) { mailStatus(mailErr(e), 'err'); }
  if (b) b.disabled = false;
}
async function mtFollowUp(s, b) {
  const a = mailAccount(); if (!a) return;
  if (!await keepWriting()) { switchMailTab('write'); return; }
  if (b) b.disabled = true;
  switchMailTab('write'); clearForm();
  const run = mail.formRun;
  const f = $('#mailForm');
  f.to.value = (s.to || []).join(', ');
  f.subject.value = /^\s*re:/i.test(s.subject) ? s.subject : `Re: ${s.subject}`;
  f.inReplyTo.value = s.messageId; f.references.value = JSON.stringify([s.messageId]);
  mailFormSet();
  const start = formMail();
  mailStatus('The email writer is drafting a follow-up…');
  try {
    const w = await desktop.email.write({ account: a.id, to: f.to.value, subject: f.subject.value, points: `A short, friendly follow-up to my email of ${new Date(s.date).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long' })} about "${s.subject}", which has had no answer yet. Ask politely whether they have had a chance to look at it. Do not invent details.` });
    if (run !== mail.formRun || f.body.value.trim()) {           // you went on writing: the follow-up waits in Drafts
      await desktop.email.saveDraft({ ...start, body: w.body }); loadDrafts();
      mailStatus('The follow-up is ready in Drafts.', 'ok'); if (b) b.disabled = false; return;
    }
    f.body.value = w.body;
    $('#mailWriterNote').textContent = writerNote(w); $('#mailWriterNote').classList.remove('hidden');
    mailStatus('Follow-up ready. Check it, then Send.', 'ok');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
  if (b) b.disabled = false;
}
if (desktop?.email) {
  $('#mailSnippet').onchange = insertSnippet;
  $('#mailSnippetSave').onclick = saveSnippetFromForm;
  $('#mailSnippetRemove').onclick = removeSnippetChosen;
  $('#mtRefresh').onclick = () => renderTriage(true);
  $('#mtDays').onchange = () => { localStorage.setItem('mailFollowDays', $('#mtDays').value); renderTriage(); };
}
