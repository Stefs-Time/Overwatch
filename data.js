// Data analysis UI: data sources in the sidebar and composer, connectors, the data explorer,
// and the result tables and charts the assistant produces. Loaded after app.js.
const dataState = { sources: [], explorer: null, explorerSchema: null };
const DATA_FILE_PATTERN = /\.(csv|tsv|tab|xlsx|xlsm|xls|ods|jsonl|ndjson|db|sqlite|sqlite3|db3)$/i;
// Validated categorical palette (dataviz reference): fixed order, separate steps per theme.
const SERIES = {
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767']
};
const liveCharts = new Set();
const cleanError = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '').replace(/^(\w*Error: )?fetch failed$/, 'No connection to the internet or to that address. Check it and try again.');   // 4.1: offline showed "TypeError: fetch failed"

function sourceIcon(type) { return icon({ photos: 'image', file: 'table', folder: 'folder', sqlite: 'database', images: 'image', postgres: 'server', mysql: 'server', mssql: 'server', api: 'plug', note: 'edit', doc: 'file' }[type] || 'table'); }
function sourceById(id) { return dataState.sources.find(s => s.id === id); }
function sourceDetail(s) { if (s.type === 'api') return s.baseUrl; if (s.type === 'note') return `${(s.chars || 0).toLocaleString()} characters`; return s.path || `${s.user ? s.user + '@' : ''}${s.host}${s.database ? ' / ' + s.database : ''}`; }

// ---------- sources: per chat, plus ones used in all chats ----------
const EDITABLE = { postgres: 'server', mysql: 'server', mssql: 'server', api: 'api', note: 'note' };
function globalSources() { return dataState.sources.filter(s => s.scope === 'global'); }
function chatSources() { return state.dataSelection.map(sourceById).filter(s => s && s.scope !== 'global'); }
function effectiveSources() { return [...globalSources(), ...chatSources()]; }
async function refreshSources() {
  if (!desktop) return;
  // 4.1: a list that could not be read leaves what is attached as it was (it used to detach everything from the chat).
  try { dataState.sources = await desktop.data.list(); } catch (e) { toast(`Your data list could not be read: ${cleanError(e)}`); return; }
  if (typeof mention !== 'undefined') mention.loaded = 0;   // the @ picker reads its list afresh
  state.dataSelection = state.dataSelection.filter(id => sourceById(id));
  renderSources(); renderDataChips(); updateContextBadge();
}
function setSelection(ids) {
  if (ids.length > state.dataSelection.length) setContextOpen(true, false);
  state.dataSelection = [...new Set(ids)].filter(id => sourceById(id));
  const chat = activeChat();
  if (chat) { chat.dataSources = [...state.dataSelection]; persist(); }
  renderSources(); renderDataChips(); updateComposerHint();
}
function attachSources(ids) { setSelection([...state.dataSelection, ...ids]); }
function detachSource(id) { setSelection(state.dataSelection.filter(x => x !== id)); }
async function setScope(id, scope) {
  const at = state.chatSwitch;
  await desktop.data.setScope(id, scope);
  if (scope === 'chat' && at === state.chatSwitch && !state.dataSelection.includes(id)) state.dataSelection.push(id); // keep it in the chat it was moved from
  await refreshSources(); setSelection(state.dataSelection);
  toast(scope === 'global' ? 'Now used in every chat' : 'Now only used in chats you add it to');
}
function sourceRow(s) {
  const global = s.scope === 'global';
  const editable = EDITABLE[s.type];
  return `<div class="data-row on ${global ? 'global' : ''}"><button class="data-name" data-explore="${esc(s.id)}" title="${esc(sourceDetail(s))}"><span class="data-icon">${sourceIcon(s.type)}</span><span>${esc(s.name)}<small>${global ? `${icon('globe')} All chats · ` : ''}${esc(s.typeLabel)}${s.key ? ` · @${esc(s.key)}` : ''}</small></span></button>${global ? '' : `<button class="row-x" data-detach="${esc(s.id)}" title="Remove from this chat">${icon('x')}</button>`}<button class="chat-overflow" data-source-menu="${esc(s.id)}" title="Options">${icon('more')}</button><div class="chat-popup hidden" data-source-popup="${esc(s.id)}"><button data-explore="${esc(s.id)}">Open</button>${editable ? `<button data-edit-source="${esc(s.id)}">Edit</button>` : ''}<button data-scope="${esc(s.id)}">${global ? 'Only use in this chat' : 'Use in all chats'}</button><button data-rename-source="${esc(s.id)}">Rename</button><button class="danger" data-remove-source="${esc(s.id)}">Delete from library</button></div></div>`;
}
function renderSources() {
  const host = $('#dataSourceList');
  const items = effectiveSources();
  const libraryCount = dataState.sources.length - items.length;
  host.innerHTML = items.length ? items.map(sourceRow).join('')
    : `<p class="workspace-hint">Nothing attached to this chat. Add data, documents, notes or an API${libraryCount ? `, or pick from your library (${libraryCount})` : ''}.</p>`;
  host.querySelectorAll('[data-detach]').forEach(b => b.onclick = () => detachSource(b.dataset.detach));
  host.querySelectorAll('[data-explore]').forEach(b => b.onclick = () => { closePopups(); openExplorer(b.dataset.explore); });
  host.querySelectorAll('[data-source-menu]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const popup = host.querySelector(`[data-source-popup="${CSS.escape(b.dataset.sourceMenu)}"]`);
    const wasHidden = popup.classList.contains('hidden'); closePopups(); popup.classList.toggle('hidden', !wasHidden); placePopup(popup, b);
  });
  host.querySelectorAll('[data-edit-source]').forEach(b => b.onclick = () => { closePopups(); editSource(b.dataset.editSource); });
  host.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { closePopups(); const s = sourceById(b.dataset.scope); setScope(s.id, s.scope === 'global' ? 'chat' : 'global').catch(e => toast(cleanError(e))); });
  host.querySelectorAll('[data-rename-source]').forEach(b => b.onclick = async () => {
    closePopups(); const s = sourceById(b.dataset.renameSource);
    const name = await askText('Rename', s.name, { placeholder: 'Name in this app', max: 80 });
    if (name?.trim()) { await desktop.data.rename(s.id, name.trim()); refreshSources(); }
  });
  host.querySelectorAll('[data-remove-source]').forEach(b => b.onclick = async () => {
    closePopups(); const s = sourceById(b.dataset.removeSource);
    if (!window.confirm(`Delete “${s.name}” from your library?\n\nIt is removed from every chat. The original file, database or API is not changed.`)) return;
    await desktop.data.remove(s.id);
    state.chats.forEach(c => { if (c.dataSources?.includes(s.id)) c.dataSources = c.dataSources.filter(x => x !== s.id); });
    persist(); refreshSources();
  });
}
function closePopups() { $$('.chat-popup').forEach(p => p.classList.add('hidden')); }
function renderDataChips() {
  const host = $('#dataChips');
  const chosen = effectiveSources();
  host.classList.toggle('hidden', !chosen.length);
  if (!chosen.length) return;
  const chat = activeChat();
  const fresh = !chat || !chat.messages.length;
  const analysable = chosen.filter(s => !['note', 'doc'].includes(s.type));
  host.innerHTML = `<span class="chips-label">Using</span>${chosen.map(s => `<span class="data-chip ${s.scope === 'global' ? 'global' : ''}" title="${esc(s.scope === 'global' ? 'Used in every chat' : sourceDetail(s))}"><span class="data-icon">${s.scope === 'global' ? icon('globe') : sourceIcon(s.type)}</span>${esc(s.name)}${s.scope === 'global' ? '' : `<button type="button" data-unchip="${esc(s.id)}" title="Remove from this chat">×</button>`}</span>`).join('')}`
    + (fresh && analysable.length ? `<span class="quick-prompts">${quickPrompts(analysable).map(p => `<button type="button" class="quick-prompt" data-quick="${esc(p)}">${esc(p)}</button>`).join('')}</span>` : '');
  host.querySelectorAll('[data-unchip]').forEach(b => b.onclick = () => detachSource(b.dataset.unchip));
  host.querySelectorAll('[data-quick]').forEach(b => b.onclick = () => sendMessage(b.dataset.quick));
}
function quickPrompts(chosen) {
  if (chosen.every(s => s.type === 'images')) return ['Describe what these images contain', 'Extract date, supplier and total from every image into a table'];
  if (chosen.every(s => s.type === 'api')) return ['What can this API do? List the useful endpoints', 'Fetch the latest records and summarise them'];
  return ['Give me an overview of this data', 'Show the main trends over time as a chart', 'Find anything unusual or worth checking'];
}

// ---------- adding sources ----------
function isDataFile(file) { return DATA_FILE_PATTERN.test(file.name || ''); }
async function addDataFiles(files) {
  const paths = files.map(f => desktop.pathForFile(f)).filter(Boolean);
  if (!paths.length) { toast('Could not read the file location. Use Data → Spreadsheet or file instead.'); return; }
  const at = state.chatSwitch;
  try { await afterAdd(await desktop.data.addPaths(paths), at); }
  catch (e) { toast(cleanError(e)); }
}
// at: the chat you were in when you chose it. 4.1: a slow import never lands in another chat you opened meanwhile.
async function afterAdd(added, at = state.chatSwitch) {
  if (!added?.length) return;
  await refreshSources();
  if (at !== state.chatSwitch) { toast(`${added.length === 1 ? added[0].name : `${added.length} sources`} added to your library. You opened another chat meanwhile, so add it there yourself if you want it.`); return; }
  attachSources(added.filter(s => s.scope !== 'global').map(s => s.id));
  dataFormSaved(); closeModal($('#dataModal'));
  toast(added.length === 1 ? `Added ${added[0].name} to ${added[0].scope === 'global' ? 'every chat' : 'this chat'}.` : `Added ${added.length} sources to this chat.`);
  $('#prompt').focus();
}
function showPanel(id) {
  ['#connectorPicker', '#serverForm', '#noteForm', '#apiForm'].forEach(p => $(p).classList.toggle('hidden', p !== id));
  $('#dataModal .help-content').scrollTop = 0;
  $('#dataFooterNote').textContent = { '#serverForm': 'Use a read-only database login. The setup guide has the scripts.', '#apiForm': 'Keys are encrypted with Windows and never shown to the model. A request that changes something asks you first.', '#noteForm': 'Notes stay on this computer. Mark them “all chats” for standing instructions.' }[id] || 'Everything you connect stays on this computer.';
}
// 4.1: a form with something typed in it asks before it closes.
const dataForm = { start: null };
const dataFormText = () => { const form = ['#serverForm', '#noteForm', '#apiForm'].map(id => $(id)).find(x => !x.classList.contains('hidden')); return form ? form.id + JSON.stringify([...form.querySelectorAll('input:not([type="hidden"]), textarea, select')].filter(x => x.id !== 'epFilter' && !x.closest('#endpointList, .ep-toolbar')).map(x => x.type === 'checkbox' ? x.checked : x.value)) + (form.id === 'apiForm' ? JSON.stringify([apiDraft.endpoints, apiDraft.flows]) : '') : null; };
function dataFormOpened() { dataForm.start = dataFormText(); }
function dataFormSaved() { dataForm.start = null; }
function mayLeaveDataForm() {
  if (dataForm.start === null || $('#dataModal').classList.contains('hidden')) return true;
  const now = dataFormText();
  if (now !== null && now !== dataForm.start && !window.confirm('Close this without saving what you typed?')) return false;
  dataForm.start = null; return true;
}
function openDataModal() {
  showPanel('#connectorPicker');
  renderLibrary();
  openModal('#dataModal');
}
function renderLibrary() {
  const inChat = new Set(effectiveSources().map(s => s.id));
  const rest = dataState.sources.filter(s => !inChat.has(s.id));
  $('#libraryBox').classList.toggle('hidden', !rest.length);
  $('#libraryList').innerHTML = rest.map(s => `<div class="library-row"><span class="data-icon">${sourceIcon(s.type)}</span><span class="library-name">${esc(s.name)}<small>${esc(s.typeLabel)}${s.key ? ` · @${esc(s.key)}` : ''}</small></span><button type="button" data-library-add="${esc(s.id)}">${icon('plus')}Add to chat</button></div>`).join('');
  $('#libraryList').querySelectorAll('[data-library-add]').forEach(b => b.onclick = async () => {
    // The row can be stale (the source removed meanwhile, e.g. from another window): refresh instead of failing.
    const s = sourceById(b.dataset.libraryAdd);
    if (!s) { await refreshSources(); renderLibrary(); toast('That source is no longer connected'); return; }
    attachSources([s.id]); renderLibrary(); toast(`Added ${s.name} to this chat`);
  });
}
async function editSource(id) {
  const kind = EDITABLE[sourceById(id)?.type];
  if (!kind) return;
  let full; try { full = await desktop.data.get(id); } catch (e) { toast(cleanError(e)); return; }
  showPanel(kind === 'server' ? '#serverForm' : kind === 'api' ? '#apiForm' : '#noteForm');
  openModal('#dataModal');
  if (kind === 'server') showServerForm(full.type, full);
  else if (kind === 'api') showApiForm(full);
  else showNoteForm(full);
}

const SERVER_GUIDES = {
  mssql: {
    title: 'SQL Server', port: 1433, hostHint: 'For a named instance use SERVER\\INSTANCE, e.g. OFFICE-PC\\SQLEXPRESS (the port is then found automatically).',
    steps: [
      ['Find the server name', 'On the SQL Server computer, this lists the installed instances. MSSQL$SQLEXPRESS means the server name is <code>COMPUTERNAME\\SQLEXPRESS</code>; MSSQLSERVER means just <code>COMPUTERNAME</code>.', 'PowerShell', 'Get-Service MSSQL* | Select-Object Name, Status\n$env:COMPUTERNAME'],
      ['Create a read-only login', 'In SQL Server Management Studio, open a New Query on the server and run this. Change the password and database name. If logins fail, turn on “SQL Server and Windows Authentication mode” (Server Properties → Security) and restart the service.', 'SQL', "CREATE LOGIN ollama_reader WITH PASSWORD = 'Choose-A-Strong-Passw0rd!';\nGO\nUSE [YourDatabase];\nCREATE USER ollama_reader FOR LOGIN ollama_reader;\nALTER ROLE db_datareader ADD MEMBER ollama_reader;\nGO"],
      ['Allow network connections (only if connecting from another PC)', 'Open SQL Server Configuration Manager → SQL Server Network Configuration → Protocols → enable TCP/IP, then restart the SQL Server service. For a named instance, also start SQL Server Browser. Run in an Administrator PowerShell on the server:', 'PowerShell (Administrator)', 'Set-Service SQLBrowser -StartupType Automatic\nStart-Service SQLBrowser\nNew-NetFirewallRule -DisplayName "SQL Server" -Direction Inbound -Protocol TCP -LocalPort 1433 -Action Allow\nNew-NetFirewallRule -DisplayName "SQL Browser" -Direction Inbound -Protocol UDP -LocalPort 1434 -Action Allow'],
      ['Check the port is reachable', 'From this computer, replace the name with your server. TcpTestSucceeded: True means the network side is fine.', 'PowerShell', 'Test-NetConnection OFFICE-PC -Port 1433']
    ],
    note: 'Sage Evolution and many accounting packages store each company in its own SQL Server database; use the company database name. Windows (integrated) login is not supported; use a SQL login.'
  },
  postgres: {
    title: 'PostgreSQL', port: 5432, hostHint: 'For hosted databases (Supabase, Neon, RDS) copy the host from the provider’s connection settings and tick Encrypt.',
    steps: [
      ['Create a read-only user', 'Run in psql or pgAdmin as an admin user, connected to your database. Change the password and database name.', 'SQL', "CREATE ROLE ollama_reader LOGIN PASSWORD 'choose-a-strong-password';\nGRANT CONNECT ON DATABASE yourdb TO ollama_reader;\nGRANT USAGE ON SCHEMA public TO ollama_reader;\nGRANT SELECT ON ALL TABLES IN SCHEMA public TO ollama_reader;\nALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ollama_reader;"],
      ['Allow network connections (only if connecting from another PC)', 'In postgresql.conf set <code>listen_addresses = \'*\'</code>. Add this line to pg_hba.conf (adjust the network range), then restart PostgreSQL:', 'pg_hba.conf', 'host  yourdb  ollama_reader  192.168.1.0/24  scram-sha-256'],
      ['Open the firewall on the server', 'Run in an Administrator PowerShell on the database server:', 'PowerShell (Administrator)', 'New-NetFirewallRule -DisplayName "PostgreSQL" -Direction Inbound -Protocol TCP -LocalPort 5432 -Action Allow'],
      ['Check the port is reachable', 'From this computer:', 'PowerShell', 'Test-NetConnection 192.168.1.20 -Port 5432']
    ],
    note: 'Tables outside the public schema appear as schema.table.'
  },
  mysql: {
    title: 'MySQL / MariaDB', port: 3306, hostHint: 'For WordPress, the database name, user and host are in wp-config.php (DB_NAME, DB_USER, DB_HOST).',
    steps: [
      ['Create a read-only user', 'Run in MySQL Workbench, phpMyAdmin (SQL tab) or the mysql command line as an admin. Change the password and database name.', 'SQL', "CREATE USER 'ollama_reader'@'%' IDENTIFIED BY 'choose-a-strong-password';\nGRANT SELECT, SHOW VIEW ON yourdb.* TO 'ollama_reader'@'%';\nFLUSH PRIVILEGES;"],
      ['Allow network connections (only if connecting from another PC)', 'In my.ini (Windows) or my.cnf set <code>bind-address = 0.0.0.0</code> and restart MySQL. Then open the firewall in an Administrator PowerShell on the server:', 'PowerShell (Administrator)', 'New-NetFirewallRule -DisplayName "MySQL" -Direction Inbound -Protocol TCP -LocalPort 3306 -Action Allow'],
      ['Check the port is reachable', 'From this computer:', 'PowerShell', 'Test-NetConnection 192.168.1.20 -Port 3306']
    ],
    note: 'Many web hosts only allow database access from the web server itself; ask the host to allow your IP address (Remote MySQL in cPanel).'
  }
};
function scriptHtml(label, code) { return `<div class="script"><div class="script-head"><span>${esc(label)}</span><button type="button" class="copy-btn">Copy</button></div><pre><code>${esc(code)}</code></pre></div>`; }
function showServerForm(type, existing = null) {
  const guide = SERVER_GUIDES[type];
  showPanel('#serverForm');
  $('#serverTitle').textContent = existing ? `Edit ${existing.name}` : `Connect ${guide.title}`;
  $('#srvType').value = type; $('#srvId').value = existing?.id || '';
  $('#srvHost').value = existing?.host || ''; $('#srvPort').value = existing?.port || ''; $('#srvPort').placeholder = guide.port;
  $('#srvDatabase').value = existing?.database || ''; $('#srvName').value = existing?.name || '';
  $('#srvUser').value = existing?.user || ''; $('#srvPassword').value = '';
  $('#srvPassword').placeholder = existing?.hasPassword ? 'Leave empty to keep the saved password' : '';
  $('#srvSsl').checked = existing ? !!existing.ssl : type === 'mssql';
  $('#srvTrust').checked = existing ? existing.trustCert !== false : true;
  $('#srvHostHint').textContent = guide.hostHint;
  $('#srvStatus').textContent = ''; $('#srvStatus').className = 'test-status';
  $('#serverGuide').open = !existing;
  $('#serverGuideBody').innerHTML = guide.steps.map(([title, text, label, code], i) => `<div class="guide-step"><h4>${i + 1}. ${esc(title)}</h4><p>${text}</p>${scriptHtml(label, code)}</div>`).join('') + `<p class="help-note">${esc(guide.note)}</p>`;
  $('#srvHost').focus(); dataFormOpened();
}
function serverInput() {
  return { id: $('#srvId').value || undefined, type: $('#srvType').value, host: $('#srvHost').value, port: $('#srvPort').value, database: $('#srvDatabase').value, name: $('#srvName').value, user: $('#srvUser').value, password: $('#srvPassword').value, ssl: $('#srvSsl').checked, trustCert: $('#srvTrust').checked };
}
function setServerStatus(text, kind = '') { $('#srvStatus').textContent = text; $('#srvStatus').className = `test-status ${kind}`; }

// ---------- notes ----------
function showNoteForm(existing = null) {
  showPanel('#noteForm');
  $('#noteTitle').textContent = existing ? `Edit ${existing.name}` : 'New note';
  $('#noteId').value = existing?.id || '';
  $('#noteName').value = existing?.name || '';
  $('#noteContent').value = existing?.content || '';
  $('#noteGlobal').checked = existing ? existing.scope === 'global' : false;
  updateNoteCount(); $('#noteName').focus(); dataFormOpened();
}
function updateNoteCount() { const n = $('#noteContent').value.length; $('#noteCount').textContent = n ? `${n.toLocaleString()} characters${n > 24000 ? ' · long notes are searched instead of read in full' : ''}` : ''; }

// ---------- REST API form ----------
const apiDraft = { endpoints: [], editingEndpoint: null, selected: new Set(), results: {}, flows: [], flowEdit: null, flowColumns: {}, links: [], form: 0 };
// 4.1: an answer that comes back after another API was opened in the form is not put in that one.
function showApiForm(existing = null) {
  showPanel('#apiForm'); apiDraft.form++;
  $('#apiTitle').textContent = existing ? `Edit ${existing.name}` : 'Connect a REST API';
  $('#apiId').value = existing?.id || '';
  $('#apiBase').value = existing?.baseUrl || ''; $('#apiName').value = existing?.name || '';
  $('#apiAuth').value = existing?.authType || 'bearer';
  $('#apiAuthName').value = existing ? (existing.authType === 'query' ? existing.authParam : existing.authHeader) || '' : '';
  $('#apiUser').value = existing?.user || '';
  $('#apiSecret').value = ''; $('#apiSecret').placeholder = existing?.hasPassword ? 'Leave empty to keep the saved key' : '';
  $('#apiHeaders').value = existing?.headers || '';
  $('#apiDocs').value = existing?.docs || ''; $('#apiDocsUrl').value = existing?.docsUrl || '';
  $('#apiGlobal').checked = existing?.scope === 'global';
  apiDraft.endpoints = (existing?.endpoints || []).map(e => ({ ...e }));
  apiDraft.selected = new Set(); apiDraft.results = {}; apiDraft.editingEndpoint = null;
  apiDraft.flows = (existing?.flows || []).map(f => JSON.parse(JSON.stringify(f))); closeFlowEditor();
  $('#epFilter').value = ''; $('#epStatus').textContent = ''; $('#apiBuildStatus').textContent = ''; $('#apiBuilder').open = false;
  ['#reqPath', '#reqQuery', '#reqBody', '#reqRows', '#reqPagingValue', '#reqName', '#apiCurl'].forEach(s => $(s).value = '');
  $('#reqMethod').value = 'GET'; $('#reqPaging').value = '';
  $('#reqResult').classList.add('hidden'); $('#apiStatus').textContent = '';
  updateAuthFields(); updateDocsCount(); renderEndpoints(); $('#apiBase').focus(); dataFormOpened();
}
function updateAuthFields() {
  const auth = $('#apiAuth').value;
  $('#apiAuthNameField').classList.toggle('hidden', !['header', 'query'].includes(auth));
  $('#apiAuthNameLabel').textContent = auth === 'query' ? 'Query parameter name' : 'Header name';
  $('#apiAuthName').placeholder = auth === 'query' ? 'api_key' : 'X-API-Key';
  $('#apiSecretRow').classList.toggle('hidden', auth === 'none');
  $('#apiUserField').classList.toggle('hidden', auth !== 'basic');
  $('#apiSecretLabel').textContent = auth === 'basic' ? 'Password' : auth === 'bearer' ? 'Token' : 'API key';
}
function updateDocsCount() { const n = $('#apiDocs').value.length; $('#apiDocsCount').textContent = n ? `${n.toLocaleString()} characters of documentation${n > 12000 ? '. The assistant reads the start and searches the rest.' : ''}` : 'Optional, but it lets the assistant work out the right requests for you.'; }
function apiInput() {
  const auth = $('#apiAuth').value;
  return {
    id: $('#apiId').value || undefined, name: $('#apiName').value, baseUrl: $('#apiBase').value, authType: auth,
    authHeader: auth === 'header' ? $('#apiAuthName').value : undefined, authParam: auth === 'query' ? $('#apiAuthName').value : undefined,
    user: $('#apiUser').value, secret: $('#apiSecret').value, headers: $('#apiHeaders').value,
    docs: $('#apiDocs').value, docsUrl: $('#apiDocsUrl').value, endpoints: apiDraft.endpoints, flows: apiDraft.flows
  };
}
function currentRequest() {
  const paging = $('#reqPaging').value, value = $('#reqPagingValue').value.trim();
  return { method: $('#reqMethod').value, path: $('#reqPath').value.trim(), query: $('#reqQuery').value, body: $('#reqBody').value.trim(), rowsPath: $('#reqRows').value.trim(), paginate: paging === 'param' ? { param: value || 'page', start: 1, maxPages: 5 } : paging === 'next' ? { nextPath: value || 'next', maxPages: 5 } : null };
}
function loadRequest(e) {
  $('#reqMethod').value = e.method || 'GET'; $('#reqPath').value = e.path || ''; $('#reqQuery').value = e.query || ''; $('#reqBody').value = e.body || ''; $('#reqRows').value = e.rowsPath || '';
  $('#reqPaging').value = e.paginate?.nextPath ? 'next' : e.paginate?.param ? 'param' : ''; $('#reqPagingValue').value = e.paginate?.nextPath || e.paginate?.param || '';
  $('#reqName').value = e.name || ''; apiDraft.editingEndpoint = e.id || null;
  $('#apiBuilder').open = true; $('#apiBuilder').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// Values for {placeholders}: the documented example, or what the user typed last.
const needsOf = (e) => (e.params || []).filter(p => p.required && p.in === 'path');
function exampleValues(e) { return Object.fromEntries((e.params || []).filter(p => p.example).map(p => [p.name, p.example])); }
function missingValues(e, values = exampleValues(e)) { return needsOf(e).filter(p => !values[p.name]).map(p => p.name); }
function endpointMatches(e, text) { return !text || `${e.method} ${e.name} ${e.path} ${e.tag || ''} ${e.description || ''}`.toLowerCase().includes(text); }
function renderEndpoints() {
  const host = $('#endpointList');
  const all = apiDraft.endpoints;
  const text = ($('#epFilter').value || '').trim().toLowerCase();
  const shown = all.filter(e => endpointMatches(e, text));
  apiDraft.selected = new Set([...apiDraft.selected].filter(id => all.some(e => e.id === id)));
  $('#apiEpCount').textContent = all.length ? `${all.length} endpoint${all.length === 1 ? '' : 's'}${apiDraft.selected.size ? ` · ${apiDraft.selected.size} selected` : ''}` : 'none yet';
  $('#epAll').checked = shown.length > 0 && shown.every(e => apiDraft.selected.has(e.id));
  $('.ep-toolbar').classList.toggle('hidden', !all.length);
  const row = (e) => {
    const r = apiDraft.results[e.id];
    const needs = missingValues(e);
    const badge = r ? `<span class="ep-result ${r.state}" title="${esc(r.detail || '')}">${esc(r.label)}</span>` : needs.length ? `<span class="ep-needs" title="Needs a value when it runs">needs ${esc(needs.join(', '))}</span>` : '';
    return `<div class="endpoint-row${apiDraft.selected.has(e.id) ? ' picked' : ''}"${e.method !== 'GET' ? ' title="A change request: it asks you before it is sent."' : ''}><input type="checkbox" data-ep-pick="${esc(e.id)}" ${apiDraft.selected.has(e.id) ? 'checked' : ''} aria-label="Select ${esc(e.name)}"><span class="method m-${e.method.toLowerCase()}">${e.method}</span><span class="endpoint-name" title="${esc(e.description || '')}">${esc(e.name)}<small>${esc(e.path)}${e.query ? ' ?' + esc(e.query.replace(/\n/g, '&')) : ''}</small></span>${badge}<button type="button" data-ep-load="${esc(e.id)}">Edit</button><button type="button" data-ep-del="${esc(e.id)}" title="Remove">${icon('x')}</button></div>`;
  };
  const groups = new Map();
  for (const e of shown) { const g = e.tag || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(e); }
  const tagged = groups.size > 1 || (groups.size === 1 && !groups.has(''));
  host.innerHTML = !all.length ? '<div class="empty-note">Import or paste the documentation above and press <strong>Build all endpoints</strong>, or add one by hand in the request builder.</div>'
    : !shown.length ? '<div class="empty-note">No endpoint matches that filter.</div>'
    : [...groups].map(([tag, list]) => `${tagged ? `<div class="endpoint-head">${esc(tag || 'Other')} <small>${list.length}</small></div>` : ''}${list.map(row).join('')}`).join('');
  host.querySelectorAll('[data-ep-pick]').forEach(b => b.onchange = () => { b.checked ? apiDraft.selected.add(b.dataset.epPick) : apiDraft.selected.delete(b.dataset.epPick); renderEndpoints(); });
  host.querySelectorAll('[data-ep-load]').forEach(b => b.onclick = () => loadRequest(apiDraft.endpoints.find(e => e.id === b.dataset.epLoad)));
  host.querySelectorAll('[data-ep-del]').forEach(b => b.onclick = () => { apiDraft.endpoints = apiDraft.endpoints.filter(e => e.id !== b.dataset.epDel); renderEndpoints(); });
  scheduleFlowRefresh();
}
// ---------- flows: run A, then B with values from A's records ----------
// apiDraft.flowEdit is the flow open in the editor; flowColumns[i] holds the fields step i returned in the last test.
let flowTimer = 0;
function scheduleFlowRefresh() {
  clearTimeout(flowTimer);
  flowTimer = setTimeout(async () => {
    try { apiDraft.links = await desktop.data.suggestLinks(apiDraft.endpoints); } catch { apiDraft.links = []; }
    renderFlows();
  }, 150);
}
const getEndpoints = () => apiDraft.endpoints.filter(e => e.method === 'GET');
const endpointNamed = (name) => apiDraft.endpoints.find(e => e.name === name);
function flowLine(flow) { return flow.steps.map((s, i) => `${i + 1}. ${s.endpoint}${s.forEach ? ` (each of ${s.forEach})` : ''}`).join(' → '); }
function renderFlows() {
  const flows = apiDraft.flows || [];
  $('#apiFlowCount').textContent = flows.length ? `${flows.length} saved` : 'run A, then B with values from A’s response';
  $('#flowList').innerHTML = flows.map(f => `<div class="flow-row"><span class="flow-icon">${icon('layers')}</span><span class="endpoint-name">${esc(f.name)}<small>${esc(flowLine(f))}</small></span><button type="button" data-flow-edit="${esc(f.id)}">Edit</button><button type="button" data-flow-del="${esc(f.id)}" title="Remove">${icon('x')}</button></div>`).join('');
  $$('#flowList [data-flow-edit]').forEach(b => b.onclick = () => openFlowEditor(apiDraft.flows.find(f => f.id === b.dataset.flowEdit)));
  $$('#flowList [data-flow-del]').forEach(b => b.onclick = () => { apiDraft.flows = apiDraft.flows.filter(f => f.id !== b.dataset.flowDel); renderFlows(); toast('Flow removed. Press Save connection to keep the change.'); });
  // Suggestions from the endpoint paths: /users/{userId}/posts needs an id from /users.
  const editing = !$('#flowEditor').classList.contains('hidden');
  const links = (apiDraft.links || []).filter(l => !flows.some(f => f.steps[0]?.endpoint === l.from && f.steps[1]?.endpoint === l.endpoint)).slice(0, 6);
  $('#flowSuggest').innerHTML = !editing && links.length ? `<span class="help-note">Suggested:</span>${links.map((l, i) => `<button type="button" class="flow-chip" data-suggest="${i}" title="${esc(`${l.endpoint} needs ${l.param} from the ${l.field} of ${l.from}`)}">${esc(l.from)} → ${esc(l.endpoint)}</button>`).join('')}` : '';
  $$('#flowSuggest [data-suggest]').forEach(b => b.onclick = () => {
    const l = links[+b.dataset.suggest];
    openFlowEditor({ name: `${l.from} → ${l.endpoint}`, steps: [{ endpoint: l.from, values: {}, forEach: 0, limit: 25 }, { endpoint: l.endpoint, values: { [l.param]: `{{1.${l.field}}}` }, forEach: 1, limit: 25 }] });
  });
}
function openFlowEditor(flow) {
  apiDraft.flowEdit = JSON.parse(JSON.stringify(flow || { name: '', steps: [{ endpoint: getEndpoints()[0]?.name || '', values: {}, forEach: 0, limit: 25 }] }));
  apiDraft.flowEdit.id = apiDraft.flowEdit.id || crypto.randomUUID();
  apiDraft.flowColumns = {};
  $('#flowEditor').classList.remove('hidden'); $('#flowNew').classList.add('hidden');
  $('#flowName').value = apiDraft.flowEdit.name || '';
  $('#flowResult').innerHTML = ''; $('#flowStatus').textContent = '';
  $('#apiFlows').open = true;
  renderFlowSteps(); renderFlows();
  $('#flowEditor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function closeFlowEditor() {
  apiDraft.flowEdit = null;
  $('#flowEditor').classList.add('hidden'); $('#flowNew').classList.remove('hidden');
  scheduleFlowRefresh();
}
// The values a step can take: its documented parameters, its path placeholders, and any added by hand.
function stepParams(step) {
  const e = endpointNamed(step.endpoint);
  const out = [];
  for (const p of e?.params || []) out.push({ name: p.name, where: p.in, required: p.required, hint: p.description });
  for (const name of (e?.path.match(/\{([\w.-]+)\}|:([A-Za-z_]\w*)/g) || []).map(m => m.replace(/[{}:]/g, ''))) if (!out.some(p => p.name === name)) out.push({ name, where: 'path', required: true });
  for (const name of Object.keys(step.values || {})) if (!out.some(p => p.name === name)) out.push({ name, where: 'query', extra: true });
  return out;
}
// Fields of earlier steps for the "from" picker: what the last test returned, or the usual "id".
function fieldOptions(i) {
  let html = '<option value="">Use a field…</option>';
  for (let n = 1; n <= i; n++) {
    const step = apiDraft.flowEdit.steps[n - 1];
    const fields = apiDraft.flowColumns[n] || ['id'];
    html += `<optgroup label="Step ${n}: ${esc(step.endpoint)}">${fields.filter(f => !f.startsWith('_')).slice(0, 80).map(f => `<option value="{{${n}.${esc(f)}}}">${esc(f)}</option>`).join('')}</optgroup>`;
  }
  return html;
}
function autoLink(i) {
  const step = apiDraft.flowEdit.steps[i];
  for (const p of stepParams(step).filter(p => p.where === 'path')) {
    if (step.values[p.name]) continue;
    const link = (apiDraft.links || []).find(l => l.endpoint === step.endpoint && l.param === p.name);
    const from = link ? apiDraft.flowEdit.steps.findIndex((s, k) => k < i && s.endpoint === link.from) : -1;
    if (from >= 0) { step.values[p.name] = `{{${from + 1}.${link.field}}}`; if (!step.forEach) step.forEach = from + 1; }
  }
}
function renderFlowSteps() {
  const flow = apiDraft.flowEdit;
  const options = (sel) => getEndpoints().map(e => `<option ${e.name === sel ? 'selected' : ''}>${esc(e.name)}</option>`).join('');
  $('#flowSteps').innerHTML = flow.steps.map((step, i) => {
    const params = stepParams(step);
    return `<div class="flow-step" data-step="${i}">
      <div class="flow-step-head"><span class="step-no">${i + 1}</span><select data-f="endpoint" aria-label="Endpoint for step ${i + 1}">${options(step.endpoint)}</select>
        ${i ? `<select data-f="forEach" aria-label="How often step ${i + 1} runs"><option value="0">Run once</option>${Array.from({ length: i }, (_, k) => `<option value="${k + 1}" ${step.forEach === k + 1 ? 'selected' : ''}>For each record of step ${k + 1}</option>`).join('')}</select>
        <label class="mini-check limit ${step.forEach ? '' : 'hidden'}" title="Most records of that step to use">max <input type="number" data-f="limit" min="1" max="300" value="${step.limit || 25}"></label>` : ''}
        <button type="button" class="icon-x" data-step-del title="Remove step" ${flow.steps.length === 1 ? 'disabled' : ''}>${icon('x')}</button></div>
      <div class="flow-values">${params.length ? params.map(p => `<div class="flow-value"><span class="flow-param">${esc(p.name)}${p.required ? ' *' : ''}<small>${esc(p.where)}</small></span><input data-v="${esc(p.name)}" value="${esc(step.values?.[p.name] || '')}" placeholder="${esc(p.hint || (i ? 'a value, or pick a field →' : 'a value'))}" spellcheck="false">${i ? `<select data-pick="${esc(p.name)}" aria-label="Use a field from an earlier step">${fieldOptions(i)}</select>` : ''}</div>`).join('') : '<span class="help-note">No values needed.</span>'}
        <button type="button" class="link-btn" data-add-value>+ value</button></div>
    </div>`;
  }).join('');
  $$('#flowSteps .flow-step').forEach(card => {
    const i = +card.dataset.step, step = flow.steps[i];
    card.querySelector('[data-f="endpoint"]').onchange = (e) => { step.endpoint = e.target.value; step.values = {}; autoLink(i); delete apiDraft.flowColumns[i + 1]; renderFlowSteps(); };
    card.querySelector('[data-f="forEach"]')?.addEventListener('change', (e) => { step.forEach = +e.target.value; renderFlowSteps(); });
    card.querySelector('[data-f="limit"]')?.addEventListener('change', (e) => { step.limit = Math.min(300, Math.max(1, +e.target.value || 25)); });
    card.querySelector('[data-step-del]').onclick = () => {
      flow.steps.splice(i, 1);
      // Later references shift down by one; references to the removed step are cleared.
      flow.steps.forEach((s, k) => {
        if (k < i) return;
        if (s.forEach === i + 1) s.forEach = 0; else if (s.forEach > i + 1) s.forEach--;
        for (const [name, v] of Object.entries(s.values)) s.values[name] = v.replace(/\{\{\s*(\d+)\.([^}\s]+)\s*\}\}/g, (m, n, f) => +n === i + 1 ? '' : +n > i + 1 ? `{{${n - 1}.${f}}}` : m);
      });
      apiDraft.flowColumns = {}; renderFlowSteps();
    };
    card.querySelectorAll('[data-v]').forEach(input => input.oninput = () => { if (input.value) step.values[input.dataset.v] = input.value; else delete step.values[input.dataset.v]; });
    card.querySelectorAll('[data-pick]').forEach(sel => sel.onchange = () => {
      if (!sel.value) return;
      step.values[sel.dataset.pick] = sel.value;
      const n = +/\{\{(\d+)\./.exec(sel.value)[1];
      if (!step.forEach) step.forEach = n;    // an ID from another step usually means "for each of those records"
      renderFlowSteps();
    });
    card.querySelector('[data-add-value]').onclick = () => {
      const row = document.createElement('div'); row.className = 'flow-value';
      row.innerHTML = `<input class="flow-param-name" placeholder="name" spellcheck="false"><input placeholder="value or {{1.field}}" spellcheck="false">`;
      card.querySelector('.flow-values').insertBefore(row, card.querySelector('[data-add-value]'));
      const [nameInput, valueInput] = row.querySelectorAll('input');
      let named = '';   // the name while you type it ("a", "ap", "api") is not a value of its own
      const sync = () => { const name = nameInput.value.trim(); if (named && named !== name) delete step.values[named]; named = ''; if (name && valueInput.value) { step.values[name] = valueInput.value; named = name; } };
      nameInput.oninput = sync; valueInput.oninput = sync; nameInput.focus();
    };
  });
}
function flowFromEditor() {
  const flow = apiDraft.flowEdit;
  return { ...flow, name: $('#flowName').value.trim() || flow.steps.map(s => s.endpoint).join(' → '), steps: flow.steps.map(s => ({ ...s, values: { ...s.values } })) };
}
async function testFlow() {
  if (!apiDraft.flowEdit || apiDraft.flowTesting) return;
  const flow = flowFromEditor(), edit = apiDraft.flowEdit;
  apiDraft.flowTesting = true;
  const status = $('#flowStatus'), box = $('#flowResult');
  status.className = 'test-status'; status.textContent = 'Running…'; box.innerHTML = '';
  const off = desktop.data.onFlowProgress(p => { status.textContent = `Step ${p.step} of ${p.of}: ${p.name} — ${p.done} of ${p.total} call${p.total === 1 ? '' : 's'}`; });
  try {
    const r = await desktop.data.runFlow({ input: apiInput(), flow });
    if (apiDraft.flowEdit !== edit) return;                      // closed, or another flow is open now
    r.steps.forEach(s => { if (s.columns?.length) apiDraft.flowColumns[s.step] = s.columns; });
    const bad = r.steps.filter(s => s.errors.length || s.skipped).length;
    status.className = `test-status ${bad ? 'error' : 'ok'}`;
    status.textContent = `${r.calls} call${r.calls === 1 ? '' : 's'} · ${bad ? `${bad} step${bad === 1 ? '' : 's'} had problems` : 'every step worked'}. Field lists below are now available in the pickers.`;
    box.innerHTML = r.steps.map(s => `<div class="load-row ${s.rows && !s.errors.length ? 'ok' : 'error'}"><span class="load-icon">${icon(s.rows && !s.errors.length ? 'check' : 'x')}</span><span><strong>${s.step}. ${esc(s.name)}</strong><small>${s.skipped ? `Skipped: ${esc(s.skipped)}` : `${s.calls} call${s.calls === 1 ? '' : 's'} · ${s.rows.toLocaleString()} records`}${s.errors.length ? ` · ${esc(s.errors.slice(0, 2).join(' | '))}` : ''}</small>${s.columns?.length ? `<span class="field-chips">${s.columns.slice(0, 30).map(c => `<code title="Use as {{${s.step}.${esc(c)}}}">${esc(c)}</code>`).join('')}</span>` : ''}${s.preview?.rows.length ? `<details class="raw-json"><summary>First rows</summary>${resultTableHtml(s.preview.columns, s.preview.rows.slice(0, 8))}</details>` : ''}</span></div>`).join('');
    renderFlowSteps();
  } catch (e) { if (apiDraft.flowEdit === edit) { status.className = 'test-status error'; status.textContent = cleanError(e); } }
  finally { off(); apiDraft.flowTesting = false; }
}
function saveFlowDraft() {
  if (!apiDraft.flowEdit) return;
  const flow = flowFromEditor();
  if (!flow.steps.length || flow.steps.some(s => !s.endpoint)) { toast('Choose an endpoint for every step'); return; }
  apiDraft.flows = [...apiDraft.flows.filter(f => f.id !== flow.id), flow];
  closeFlowEditor(); renderFlows();
  toast(`Saved flow “${flow.name}”. Press Save connection to keep it.`);
}
function wireFlowEditor() {
  $('#flowNew').onclick = () => { if (!getEndpoints().length) { toast('Add or build endpoints first'); return; } openFlowEditor(null); };
  $('#flowAddStep').onclick = () => {
    const flow = apiDraft.flowEdit; if (!flow) return; if (flow.steps.length >= 8) { toast('A flow can have up to 8 steps'); return; }
    // Prefer an endpoint that needs a value from the last step.
    const last = flow.steps[flow.steps.length - 1]?.endpoint;
    const next = (apiDraft.links || []).find(l => l.from === last)?.endpoint || getEndpoints()[0]?.name || '';
    flow.steps.push({ endpoint: next, values: {}, forEach: 0, limit: 25 });
    autoLink(flow.steps.length - 1); renderFlowSteps();
  };
  $('#flowTest').onclick = testFlow;
  $('#flowSave').onclick = saveFlowDraft;
  $('#flowCancel').onclick = closeFlowEditor;
}
function mergeDraftEndpoints(list) {
  const key = (e) => `${e.method} ${e.path.replace(/\{[^}]+\}|:\w+/g, '{}')}`;
  const have = new Set(apiDraft.endpoints.map(key));
  const fresh = list.filter(e => !have.has(key(e)));
  apiDraft.endpoints = [...apiDraft.endpoints, ...fresh];
  renderEndpoints();
  return fresh.length;
}
async function buildAllEndpoints() {
  const docs = $('#apiDocs').value;
  if (!docs.trim()) { toast('Import or paste the API documentation first'); $('#apiDocsUrl').focus(); return; }
  const useAi = $('#apiBuildAi').checked;
  const button = $('#apiBuild'), status = $('#apiBuildStatus'), form = apiDraft.form;
  if (button.disabled) return;
  button.disabled = true; status.className = 'test-status'; status.textContent = useAi ? 'Reading the documentation with the local model…' : 'Reading the documentation…';
  const off = desktop.data.onBuildProgress(p => { status.textContent = `Reading part ${p.part} of ${p.of} with the local model…`; });
  try {
    const r = await desktop.data.buildEndpoints({ docs, baseUrl: $('#apiBase').value, useAi });
    if (form !== apiDraft.form) return;
    const added = mergeDraftEndpoints(r.endpoints);
    const from = [r.counts.spec && `${r.counts.spec} from the OpenAPI spec`, r.counts.text && `${r.counts.text} from “GET /path” lines`, r.counts.ai && `${r.counts.ai} read by the model`].filter(Boolean).join(', ');
    status.className = `test-status ${r.endpoints.length ? 'ok' : 'error'}`;
    status.textContent = r.endpoints.length ? `Found ${r.endpoints.length} endpoint${r.endpoints.length === 1 ? '' : 's'} (${from}); ${added} new.${r.truncated ? ' Only the first 500 were kept.' : ''} Press Save connection to keep them.`
      : useAi ? 'No endpoints found in this text.' : 'No “GET /path” lines found. Tick “Let the local model read prose docs” and try again.';
    if (added) $('#apiEndpoints').open = true;
  } catch (e) { if (form !== apiDraft.form) return; status.className = 'test-status error'; status.textContent = cleanError(e); }
  finally { off(); button.disabled = false; }
}
async function testSelectedEndpoints() {
  const chosen = apiDraft.endpoints.filter(e => apiDraft.selected.has(e.id));
  if (!chosen.length) { toast('Tick the endpoints to test first'); return; }
  if (apiDraft.testing) return;
  const input = apiInput(), form = apiDraft.form; apiDraft.testing = true;
  const status = $('#epStatus'); status.className = 'test-status';
  const tally = { ok: 0, failed: 0, skipped: 0 };
  for (const [i, e] of chosen.entries()) {
    if (form !== apiDraft.form) { apiDraft.testing = false; return; }   // another API is open: its key is not used on these
    status.textContent = `Testing ${i + 1} of ${chosen.length}: ${e.name}…`;
    const values = exampleValues(e), missing = missingValues(e, values);
    if (e.method !== 'GET') { apiDraft.results[e.id] = { state: 'skip', label: 'not run', detail: 'Tests only read data. Send a change on its own from the request builder or the data explorer (it asks you first).' }; tally.skipped++; }
    else if (missing.length) { apiDraft.results[e.id] = { state: 'skip', label: `needs ${missing.join(', ')}`, detail: 'Edit the request and put a real value in the path to test it.' }; tally.skipped++; }
    else {
      try {
        const r = await desktop.data.apiSend(input, { ...e, values });
        if (form !== apiDraft.form) continue;
        apiDraft.results[e.id] = r.ok ? { state: 'ok', label: r.rowCount ? `${r.rowCount.toLocaleString()} rows` : 'OK', detail: `HTTP ${r.status} in ${r.ms} ms` } : { state: 'error', label: `HTTP ${r.status}`, detail: r.preview.slice(0, 300) };
        r.ok ? tally.ok++ : tally.failed++;
      } catch (err) { apiDraft.results[e.id] = { state: 'error', label: 'failed', detail: cleanError(err) }; tally.failed++; }
    }
    renderEndpoints();
  }
  apiDraft.testing = false;
  status.className = `test-status ${tally.failed ? 'error' : 'ok'}`;
  status.textContent = [`${tally.ok} worked`, tally.failed && `${tally.failed} failed`, tally.skipped && `${tally.skipped} not run`].filter(Boolean).join(' · ') + '. Hover a result for details.';
}
async function sendTestRequest() {
  const box = $('#reqResult'), form = apiDraft.form, run = apiDraft.sendRun = (apiDraft.sendRun || 0) + 1;
  const here = () => form === apiDraft.form && run === apiDraft.sendRun;
  box.classList.remove('hidden'); box.innerHTML = '<span class="typing">Sending<span class="dots"></span></span>';
  try {
    const r = await desktop.data.apiSend(apiInput(), currentRequest());
    if (!here()) return;
    if (r.declined) { box.innerHTML = '<p class="help-note">Not sent: you declined the change.</p>'; return; }
    if (r.rowsPath && !$('#reqRows').value) $('#reqRows').placeholder = `auto: ${r.rowsPath}`;
    box.innerHTML = `<div class="api-status ${r.ok ? 'ok' : 'error'}"><strong>HTTP ${r.status}</strong><span>${r.ms} ms</span><span class="api-url">${esc(r.url)}</span></div>`
      + (r.rowCount ? `<p class="help-note">${r.rowCount.toLocaleString()} records found${r.rowsPath ? ` at <code>${esc(r.rowsPath)}</code>` : ''}. This is the table the assistant will get${r.rows.length > 50 ? '; the first 50 are shown here' : ''}.</p>${resultTableHtml(r.columns, r.rows.slice(0, 50))}` : `<p class="help-note">${r.ok ? 'No list of records found. Set “Records are at” if the list is nested.' : 'The API returned an error.'}</p>`)
      + `<details class="raw-json" ${r.rowCount ? '' : 'open'}><summary>Raw response</summary><pre>${esc(r.preview)}</pre></details>`;
  } catch (e) { if (here()) box.innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; }
}
function saveDraftRequest() {
  const request = currentRequest();
  if (!request.path) { toast('Enter a path for the request first'); return; }
  const name = $('#reqName').value.trim() || `${request.method} ${request.path}`;
  const id = apiDraft.editingEndpoint || crypto.randomUUID();
  const old = apiDraft.endpoints.find(e => e.id === id);
  const kept = old ? { description: old.description || '', tag: old.tag || '', params: old.path === request.path ? old.params : undefined } : { description: '' };
  apiDraft.endpoints = [...apiDraft.endpoints.filter(e => e.id !== id && e.name.toLowerCase() !== name.toLowerCase()), { ...kept, id, name, ...request }];
  delete apiDraft.results[id];
  apiDraft.editingEndpoint = id; renderEndpoints();
  toast(`Saved “${name}”. Press Save connection to keep it.`);
}
// Parses a cURL command copied from API docs (bash or Windows cmd style).
function parseCurl(text) {
  const src = String(text).replace(/\\\r?\n|\^\r?\n|`\r?\n/g, ' ').trim();
  const tokens = []; let current = '', quote = null, started = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) { if (ch === quote) quote = null; else if (ch === '\\' && quote === '"' && src[i + 1] === '"') { current += '"'; i++; } else current += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) { if (started || current) tokens.push(current); current = ''; started = false; continue; }
    current += ch; started = true;
  }
  if (started || current) tokens.push(current);
  const out = { method: '', url: '', headers: {}, body: '', user: '', get: false };
  const valueFlags = new Set(['-o', '--output', '-A', '--user-agent', '-e', '--referer', '--connect-timeout', '-m', '--max-time', '-w', '--write-out', '-b', '--cookie']);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (i === 0 && /^curl(\.exe)?$/i.test(t)) continue;
    if (t === '-X' || t === '--request') out.method = (tokens[++i] || '').toUpperCase();
    else if (t === '-H' || t === '--header') { const h = tokens[++i] || ''; const k = h.indexOf(':'); if (k > 0) out.headers[h.slice(0, k).trim()] = h.slice(k + 1).trim(); }
    else if (/^(-d|--data|--data-raw|--data-binary|--data-urlencode|--json)$/.test(t)) { out.body = out.body ? `${out.body}&${tokens[++i]}` : tokens[++i] || ''; if (t === '--json') out.headers['Content-Type'] = 'application/json'; }
    else if (t === '-u' || t === '--user') out.user = tokens[++i] || '';
    else if (t === '--url') out.url = tokens[++i] || '';
    else if (t === '-G' || t === '--get') out.get = true;
    else if (valueFlags.has(t)) i++;
    else if (/^https?:\/\//i.test(t)) out.url = t;
  }
  if (!out.url) throw new Error('No URL found in that cURL command.');
  if (!out.method) out.method = out.body && !out.get ? 'POST' : 'GET';
  return out;
}
const PLACEHOLDER = /^(\$\{?\w+\}?|\{\{?\s*\w+\s*\}?\}|<[^>]+>|your[_-]?\w*|x{3,}|\*+|token|api[_-]?key)$/i;
function applyCurl() {
  let c;
  try { c = parseCurl($('#apiCurl').value); } catch (e) { toast(e.message); return; }
  const url = new URL(c.url);
  let base = $('#apiBase').value.trim().replace(/\/+$/, '');
  if (!base || !c.url.startsWith(base)) { base = url.origin; $('#apiBase').value = base; }
  if (!$('#apiName').value) $('#apiName').value = url.hostname.replace(/^(api|www)\./, '').split('.')[0].replace(/^./, m => m.toUpperCase());
  const basePath = new URL(base + '/').pathname.replace(/\/$/, '');
  $('#reqPath').value = url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) || '/' : url.pathname;
  const keyParam = [...url.searchParams.keys()].find(k => /^(api_?key|apikey|key|token|access_token|auth)$/i.test(k));
  const params = [...url.searchParams.entries()].filter(([k]) => k !== keyParam);
  if (c.get && c.body) params.push(...new URLSearchParams(c.body).entries());
  $('#reqQuery').value = params.map(([k, v]) => `${k}=${v}`).join('\n');
  $('#reqMethod').value = c.get ? 'GET' : c.method;
  $('#reqBody').value = !c.get && c.body ? (() => { try { return JSON.stringify(JSON.parse(c.body), null, 2); } catch { return c.body; } })() : '';
  let secret = '', extra = [];
  for (const [k, v] of Object.entries(c.headers)) {
    if (/^authorization$/i.test(k) && /^bearer\s+/i.test(v)) { $('#apiAuth').value = 'bearer'; secret = v.replace(/^bearer\s+/i, ''); }
    else if (/^authorization$/i.test(k) && /^basic\s+/i.test(v)) { $('#apiAuth').value = 'basic'; try { const [u, ...p] = atob(v.replace(/^basic\s+/i, '')).split(':'); $('#apiUser').value = u; secret = p.join(':'); } catch {} }
    else if (/^(x-)?(api[-_]?key|auth[-_]?token|access[-_]?token|apikey)$/i.test(k) || /key|token/i.test(k) && !/content|accept/i.test(k)) { $('#apiAuth').value = 'header'; $('#apiAuthName').value = k; secret = v; }
    else if (!/^(content-type|accept|user-agent)$/i.test(k)) extra.push(`${k}: ${v}`);
  }
  if (c.user) { $('#apiAuth').value = 'basic'; const [u, ...p] = c.user.split(':'); $('#apiUser').value = u; secret = p.join(':'); }
  if (keyParam) { $('#apiAuth').value = 'query'; $('#apiAuthName').value = keyParam; secret = url.searchParams.get(keyParam); }
  if (extra.length) $('#apiHeaders').value = [$('#apiHeaders').value.trim(), ...extra].filter(Boolean).join('\n');
  updateAuthFields();
  if (secret && !PLACEHOLDER.test(secret)) { $('#apiSecret').value = secret; toast('Filled in from cURL, including the key. Press Send to test it.'); }
  else { $('#apiSecret').focus(); toast(secret || $('#apiAuth').value !== 'none' ? 'Filled in from cURL. Paste your real key into the key field.' : 'Filled in from cURL. Press Send to test it.'); }
}

// ---------- explorer ----------
function quoteFor(source, name) {
  if (source.type === 'mssql') return name.split('.').map(p => `[${p.replace(/]/g, ']]')}]`).join('.');
  if (source.type === 'mysql') return `\`${name.replace(/`/g, '``')}\``;
  if (source.type === 'sqlite' && name.includes('.')) { const [a, ...rest] = name.split('.'); return `"${a}"."${rest.join('.').replace(/"/g, '""')}"`; }
  return name.split('.').length === 2 && source.type === 'postgres' ? name.split('.').map(p => `"${p.replace(/"/g, '""')}"`).join('.') : `"${name.replace(/"/g, '""')}"`;
}
function previewSql(source, table) { return source.type === 'mssql' ? `SELECT TOP 100 * FROM ${quoteFor(source, table)}` : `SELECT * FROM ${quoteFor(source, table)} LIMIT 100`; }
// API explorer: run one endpoint (asking for any values it needs), or load several into the chat as tables.
const apiPicks = new Set();
const apiValues = {};
const apiBodies = {}; // the last body typed for each change request
function renderApiExplorer(source, eps) {
  apiPicks.clear();
  const list = $('#explorerTables');
  if (!eps.length) {
    list.innerHTML = '<div class="empty-note">No saved requests yet. Edit the connection and press <strong>Build all endpoints</strong>, or ask the assistant in a chat to set them up from the docs.</div>';
    $('#explorerResult').innerHTML = `<div class="empty-note">${esc(source.baseUrl)}</div>`;
    return;
  }
  const valuesFor = (e) => ({ ...exampleValues(e), ...(apiValues[e.id] || {}) });
  const intro = () => {
    $('#explorerResult').innerHTML = `<div class="api-intro"><h4>${eps.length} endpoint${eps.length === 1 ? '' : 's'} on ${esc(source.baseUrl)}</h4><p>Click one to run it and see the records. Tick several and press <strong>Load into chat</strong> to bring them all into this chat as tables, then ask questions across them.</p></div>`;
  };
  list.innerHTML = `<div class="ep-pickbar"><label class="mini-check"><input type="checkbox" id="xpAll"> All</label><input type="search" id="xpFilter" placeholder="Filter" spellcheck="false"><button class="primary" id="xpLoad" disabled>Load into chat</button></div><div id="xpList"></div>`;
  const draw = () => {
    const text = $('#xpFilter').value.trim().toLowerCase();
    const shown = eps.filter(e => endpointMatches(e, text));
    const flows = (source.flows || []).filter(f => !text || `${f.name} ${flowLine(f)}`.toLowerCase().includes(text));
    $('#xpList').innerHTML = (flows.length ? `<div class="xp-head">Flows</div>${flows.map(f => `<div class="ep-pick"><span class="flow-dot">${icon('layers')}</span><button data-flow="${esc(f.id)}" title="${esc(flowLine(f))}">${esc(f.name)}<small>${f.steps.length} steps · ${esc(f.steps.map(s => s.endpoint).join(' → '))}</small></button></div>`).join('')}<div class="xp-head">Endpoints</div>` : '') + shown.map(e => `<div class="ep-pick"><input type="checkbox" data-xpick="${esc(e.id)}" ${apiPicks.has(e.id) ? 'checked' : ''} aria-label="Select ${esc(e.name)}"><button data-endpoint="${esc(e.id)}" title="${esc(e.description || e.path)}"><span class="method m-${e.method.toLowerCase()}">${e.method}</span> ${esc(e.name)}<small>${esc(e.path)}${needsOf(e).length ? ` · needs ${esc(needsOf(e).map(p => p.name).join(', '))}` : ''}</small></button></div>`).join('') || '<div class="empty-note">No match.</div>';
    $('#xpAll').checked = shown.length > 0 && shown.every(e => apiPicks.has(e.id));
    $('#xpLoad').disabled = !apiPicks.size;
    $('#xpLoad').textContent = apiPicks.size ? `Load ${apiPicks.size} into chat` : 'Load into chat';
    $$('#xpList [data-xpick]').forEach(b => b.onchange = () => { b.checked ? apiPicks.add(b.dataset.xpick) : apiPicks.delete(b.dataset.xpick); draw(); });
    $$('#xpList [data-flow]').forEach(b => b.onclick = () => { $$('#xpList button').forEach(x => x.classList.toggle('active', x === b)); showFlow((source.flows || []).find(f => f.id === b.dataset.flow)); });
    $$('#xpList [data-endpoint]').forEach(b => b.onclick = () => {
      $$('#xpList button').forEach(x => x.classList.toggle('active', x === b));
      const e = eps.find(x => x.id === b.dataset.endpoint);
      if ((e.params || []).length || e.method !== 'GET') showValuesForm(e); else runOne(e, {});
    });
  };
  const showValuesForm = (e) => {
    const values = valuesFor(e);
    $('#explorerResult').innerHTML = `<form class="api-values" id="xpForm"><h4>${esc(e.name)}</h4><p class="help-note"><code>${e.method} ${esc(e.path)}</code>${e.description ? ` — ${esc(e.description)}` : ''}</p><div class="values-grid">${(e.params || []).map(p => `<label class="field"><span>${esc(p.name)}${p.required ? ' *' : ''} <small>${p.in}</small></span><input name="${esc(p.name)}" value="${esc(values[p.name] || '')}" ${p.required ? 'required' : ''} placeholder="${esc(p.description || (p.required ? 'required' : 'optional'))}" spellcheck="false"></label>`).join('')}</div>${e.method !== 'GET' ? `<label class="field"><span>Body (JSON) <small>sent exactly as shown here</small></span><textarea name="__body" rows="6" spellcheck="false" placeholder='{"status": "closed"}'>${esc(apiBodies[e.id] ?? e.body ?? '')}</textarea></label><p class="policy-note">${icon('shield')}<span>This is a change. You will see the exact request and approve it before anything is sent.</span></p>` : ''}<div class="button-row"><button class="primary" type="submit">${e.method === 'GET' ? 'Run ▸' : `Send ${e.method}…`}</button></div></form>`;
    $('#xpForm').onsubmit = (ev) => {
      ev.preventDefault();
      const form = new FormData(ev.target);
      const body = form.get('__body');
      form.delete('__body');
      const filled = Object.fromEntries([...form].filter(([, v]) => String(v).trim()).map(([k, v]) => [k, String(v).trim()]));
      apiValues[e.id] = filled;
      if (body !== null) apiBodies[e.id] = String(body);
      runOne(e, filled, body === null ? undefined : String(body).trim());
    };
    $('#xpForm input')?.focus();
  };
  const showFlow = (flow) => {
    const valueText = (v) => Object.entries(v || {}).map(([k, x]) => `${k} = ${x}`).join(', ');
    $('#explorerResult').innerHTML = `<div class="api-intro"><h4>${esc(flow.name)}</h4><ol class="flow-view">${flow.steps.map((s, i) => `<li><strong>${esc(s.endpoint)}</strong><small>${s.forEach ? `for each record of step ${s.forEach} (up to ${s.limit})` : 'once'}${Object.keys(s.values || {}).length ? ` · ${esc(valueText(s.values))}` : ''}</small></li>`).join('')}</ol><div class="button-row"><button class="primary" id="xpRunFlow">Run into chat</button><span class="test-status" id="xpFlowStatus"></span></div></div><div id="xpFlowResult"></div>`;
    $('#xpRunFlow').onclick = async () => {
      const chat = ensureActiveChat(), here = explorerTurn(), button = $('#xpRunFlow');
      button.disabled = true;
      const status = $('#xpFlowStatus');
      const off = desktop.data.onFlowProgress(p => { status.textContent = `Step ${p.step} of ${p.of}: ${p.name} — ${p.done} of ${p.total}`; });
      try {
        const r = await desktop.data.runFlow({ input: { id: source.id }, flow, chatId: chat.id, dataSourceIds: effectiveSources().map(s => s.id) });
        const tables = r.steps.filter(s => s.table).map(s => s.table);
        if (!here()) { toast(`${flow.name}: ${tables.length} table${tables.length === 1 ? '' : 's'} loaded into the chat you were in`); return; }
        status.textContent = `${r.calls} API call${r.calls === 1 ? '' : 's'}`;
        $('#xpFlowResult').innerHTML = `<div class="load-results">${r.steps.map(s => `<div class="load-row ${s.table && !s.errors.length ? 'ok' : 'error'}"><span class="load-icon">${icon(s.table && !s.errors.length ? 'check' : 'x')}</span><span><strong>${s.step}. ${esc(s.name)}</strong><small>${s.skipped ? `Skipped: ${esc(s.skipped)}` : `${s.calls} call${s.calls === 1 ? '' : 's'} · ${s.rows.toLocaleString()} rows${s.table ? ` → table <code>${esc(s.table)}</code>` : ''}`}${s.errors.length ? ` · ${esc(s.errors.slice(0, 2).join(' | '))}` : ''}</small></span></div>`).join('')}${tables.length ? `<div class="button-row"><button class="primary" id="xpFlowAsk">Ask about ${tables.length === 1 ? 'it' : 'them'} in chat</button></div>` : ''}</div>`;
        $('#xpFlowAsk')?.addEventListener('click', () => {
          closeModal($('#explorerModal'));
          prefillPrompt(`Using the tables from the “${flow.name}” flow (${tables.join(', ')}; the _ columns link each table back to the step before), `);
        });
      } catch (err) { if (!here()) { toast(cleanError(err)); return; } status.textContent = ''; $('#xpFlowResult').innerHTML = `<div class="error-box">${esc(cleanError(err))}</div>`; }
      finally { off(); button.disabled = false; }
    };
  };
  const runOne = async (e, values, body) => {
    const here = explorerTurn();
    $('#explorerResult').innerHTML = `<span class="typing">${e.method === 'GET' ? 'Calling the API' : 'Waiting for your approval'}<span class="dots"></span></span>`;
    try {
      const r = await desktop.data.runEndpoint(source.id, e.id, values, body);
      if (!here()) { if (r.change) toast(`${e.method} ${e.path}: ${r.ok ? 'done' : 'failed'} (HTTP ${r.status})`); return; }
      if (r.declined) { $('#explorerResult').innerHTML = '<div class="empty-note">Not sent: you declined the change.</div><div class="button-row"><button data-xedit>Back to the request</button></div>'; $('#explorerResult').querySelector('[data-xedit]').onclick = () => showValuesForm(e); return; }
      if (r.change) { $('#explorerResult').innerHTML = `<div class="api-status ${r.ok ? 'ok' : 'error'}"><strong>HTTP ${r.status}</strong><span>${r.ms} ms</span><span class="api-url">${esc(e.method)} ${esc(e.path)} · sent with your approval</span></div><details class="raw-json" open><summary>Response</summary><pre>${esc(String(r.rows[0]?.[1] ?? ''))}</pre></details><div class="button-row"><button data-xedit>Send another</button></div>`; $('#explorerResult').querySelector('[data-xedit]').onclick = () => showValuesForm(e); return; }
      dataState.explorerRows = { columns: r.columns, rows: r.rows, name: e.name };
      $('#explorerResult').innerHTML = `<div class="explorer-actions"><span class="test-status">${r.rows.length.toLocaleString()} record${r.rows.length === 1 ? '' : 's'} · ${r.ms} ms</span>${(e.params || []).length ? '<button data-xedit>Change values</button>' : ''}<button data-xexp="csv">Export CSV</button><button data-xexp="xlsx">Export Excel</button></div>${r.rows.length > 1000 ? '<p class="help-note">The first 1,000 are shown. An export has all of them.</p>' : ''}${resultTableHtml(r.columns, r.rows.slice(0, 1000))}`;
      $('#explorerResult').querySelector('[data-xedit]')?.addEventListener('click', () => showValuesForm(e));
      $('#explorerResult').querySelectorAll('[data-xexp]').forEach(x => x.onclick = () => desktop.data.exportRows(r.columns, r.rows, x.dataset.xexp, `${source.name} ${e.name}`).then(f => f && toast(`Saved ${f}`)).catch(err => toast(cleanError(err))));
    } catch (err) { if (!here()) { toast(cleanError(err)); return; } $('#explorerResult').innerHTML = `<div class="error-box">${esc(cleanError(err))}</div>${(e.params || []).length ? '<div class="button-row"><button data-xedit>Change values</button></div>' : ''}`; $('#explorerResult').querySelector('[data-xedit]')?.addEventListener('click', () => showValuesForm(e)); }
  };
  $('#xpFilter').addEventListener('input', draw);
  $('#xpAll').onchange = () => { const text = $('#xpFilter').value.trim().toLowerCase(); for (const e of eps.filter(x => endpointMatches(x, text))) $('#xpAll').checked ? apiPicks.add(e.id) : apiPicks.delete(e.id); draw(); };
  $('#xpLoad').onclick = async () => {
    const chat = ensureActiveChat();
    const chosen = eps.filter(e => apiPicks.has(e.id));
    const values = Object.fromEntries(chosen.map(e => [e.id, valuesFor(e)]));
    $('#xpLoad').disabled = true; const here = explorerTurn();
    $('#explorerResult').innerHTML = `<span class="typing">Loading ${chosen.length} endpoint${chosen.length === 1 ? '' : 's'}<span class="dots"></span></span>`;
    try {
      const results = await desktop.data.loadEndpoints({ chatId: chat.id, dataSourceIds: effectiveSources().map(s => s.id), sourceId: source.id, endpointIds: chosen.map(e => e.id), values });
      const tables = results.filter(r => r.table).map(r => r.table);
      if (!here()) { toast(`${tables.length} table${tables.length === 1 ? '' : 's'} from ${source.name} loaded into the chat you were in`); return; }
      $('#explorerResult').innerHTML = `<div class="load-results"><h4>Loaded into this chat</h4>${results.map(r => `<div class="load-row ${r.ok && r.table ? 'ok' : 'error'}"><span class="load-icon">${icon(r.ok && r.table ? 'check' : 'x')}</span><span><strong>${esc(r.name)}</strong><small>${r.table ? `${r.rows.toLocaleString()} rows → table <code>${esc(r.table)}</code>` : esc(r.error || r.note || '')}</small></span></div>`).join('')}${tables.length ? `<div class="button-row"><button class="primary" id="xpAsk">Ask about ${tables.length === 1 ? 'it' : 'them'} in chat</button></div>` : ''}</div>`;
      $('#xpAsk')?.addEventListener('click', () => {
        closeModal($('#explorerModal'));
        prefillPrompt(`Using the API tables I just loaded (${tables.join(', ')}), `);
      });
    } catch (err) { if (here()) $('#explorerResult').innerHTML = `<div class="error-box">${esc(cleanError(err))}</div>`; else toast(cleanError(err)); }
    finally { if (dataState.explorer === source.id) draw(); }
  };
  draw(); intro();
}
// Only the newest question in the explorer draws its answer (4.1): a slow one never shows under another source or table.
function explorerTurn() { const run = dataState.explorerRun = (dataState.explorerRun || 0) + 1; return () => run === dataState.explorerRun; }
async function openExplorer(id) {
  const source = sourceById(id); if (!source) return;
  if (source.type === 'photos') { openPhotos(id); return; }   // photo libraries have their own window (photos.js)
  dataState.explorer = id; dataState.explorerRows = null; explorerTurn();
  $('#explorerTitle').textContent = source.name;
  $('#explorerSubtitle').textContent = `${source.typeLabel}${source.scope === 'global' ? ' · used in all chats' : ''} · ${sourceDetail(source)}`;
  $('#explorerTables').innerHTML = '<div class="empty-note">Loading…</div>';
  $('#explorerResult').innerHTML = ''; $('#explorerSql').value = ''; $('#explorerStatus').textContent = '';
  const sqlLess = ['images', 'api', 'note', 'doc'].includes(source.type);
  $('.sql-box').classList.toggle('hidden', sqlLess);
  openModal('#explorerModal');
  try {
    const schema = await desktop.data.schema(id);
    if (dataState.explorer !== id) return;
    dataState.explorerSchema = schema;
    if (source.type === 'note' || source.type === 'doc') {
      $('#explorerTables').innerHTML = `<div class="empty-note">${(schema.text || '').length.toLocaleString()} characters.${source.type === 'note' ? ' Use Edit in the panel menu to change it.' : ''}</div>`;
      $('#explorerResult').innerHTML = `<div class="doc-view">${renderMarkdown(schema.text || '(empty)')}</div>`;
      return;
    }
    if (source.type === 'api') {
      renderApiExplorer(source, schema.endpoints || []);
      return;
    }
    if (source.type === 'images') {
      $('#explorerTables').innerHTML = schema.images.length ? schema.images.map(img => `<button data-image="${esc(img.file)}" title="${esc(img.file)}">${esc(img.file)}<small>${formatBytes(img.size)} · ${esc(img.modified)}</small></button>`).join('') : '<div class="empty-note">No images found.</div>';
      $('#explorerResult').innerHTML = `<div class="empty-note">${schema.images.length} images. Select one to preview it. In chat, ask for example “Extract the date, supplier and total from every receipt”.</div>`;
      $('#explorerTables').querySelectorAll('[data-image]').forEach(b => b.onclick = async () => {
        $$('#explorerTables button').forEach(x => x.classList.toggle('active', x === b));
        const here = explorerTurn();
        try { const src = await desktop.data.image(id, b.dataset.image); if (here()) $('#explorerResult').innerHTML = `<img class="image-preview" src="${src}" alt="${esc(b.dataset.image)}">`; }
        catch (e) { if (here()) $('#explorerResult').innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`; }
      });
      return;
    }
    const tables = schema.tables || [];
    $('#explorerTables').innerHTML = (schema.problems?.length ? `<div class="error-box small">${esc(schema.problems.join('\n'))}</div>` : '')
      + (tables.length ? tables.map(t => `<button data-table="${esc(t.name)}" title="${esc(t.columns.map(c => `${c.name} ${c.type}`).join('\n'))}">${esc(t.name)}<small>${t.rows !== null && t.rows !== undefined ? `${Number(t.rows).toLocaleString()} rows · ` : ''}${t.columns.length} columns</small></button>`).join('') : '<div class="empty-note">No tables found.</div>');
    $('#explorerTables').querySelectorAll('[data-table]').forEach(b => b.onclick = () => {
      $$('#explorerTables button').forEach(x => x.classList.toggle('active', x === b));
      $('#explorerSql').value = previewSql(source, b.dataset.table); runExplorer();
    });
    if (tables[0]) $('#explorerTables').querySelector('[data-table]').click();
  } catch (e) { if (dataState.explorer === id) $('#explorerTables').innerHTML = `<div class="error-box small">${esc(cleanError(e))}</div>`; }
}
async function runExplorer() {
  const id = dataState.explorer, sql = $('#explorerSql').value.trim();
  if (!id || !sql) return;
  const here = explorerTurn();
  $('#explorerStatus').textContent = 'Running…'; $('#explorerStatus').className = 'test-status';
  try {
    const result = await desktop.data.query(id, sql);
    if (!here()) return;
    $('#explorerStatus').textContent = `${result.rows.length.toLocaleString()}${result.truncated ? '+' : ''} rows · ${result.ms} ms`;
    $('#explorerResult').innerHTML = resultTableHtml(result.columns, result.rows);
  } catch (e) {
    if (!here()) return;
    $('#explorerStatus').textContent = ''; $('#explorerResult').innerHTML = `<div class="error-box">${esc(cleanError(e))}</div>`;
  }
}
async function exportExplorer(format) {
  const id = dataState.explorer, sql = $('#explorerSql').value.trim();
  if (!sql) return;
  try { const file = await desktop.data.exportQuery(id, sql, format, sourceById(id)?.name || 'export'); if (file) toast(`Saved ${file}`); }
  catch (e) { toast(cleanError(e)); }
}

// ---------- tables & charts in chat ----------
function cellHtml(v) {
  if (v === null || v === undefined) return '<td class="null">—</td>';
  if (typeof v === 'number') return `<td class="num">${esc(Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString(undefined, { maximumFractionDigits: 4 }))}</td>`;
  return `<td>${esc(String(v).length > 300 ? String(v).slice(0, 300) + '…' : v)}</td>`;
}
function resultTableHtml(columns, rows) {
  if (!columns.length) return '<div class="empty-note">No columns returned.</div>';
  return `<div class="result-scroll"><table class="result-table"><thead><tr>${columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(cellHtml).join('')}</tr>`).join('') || `<tr><td colspan="${columns.length}" class="null">No rows</td></tr>`}</tbody></table></div>`;
}
function toCsv(columns, rows) {
  const cell = (v) => v === null || v === undefined ? '' : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  return [columns, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
}
// For pasting into a spreadsheet: a tab between the cells. 4.1: every comma inside a cell became a tab too.
function toTsv(columns, rows) {
  const cell = (v) => v === null || v === undefined ? '' : /["\t\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  return [columns, ...rows].map(r => r.map(cell).join('\t')).join('\r\n');
}
function tableCard(a) {
  const card = document.createElement('details');
  card.className = 'artifact';
  card.open = true;
  const count = `${a.rowCount?.toLocaleString?.() ?? a.rows.length}${a.truncated ? '+' : ''} row${a.rowCount === 1 ? '' : 's'}`;
  card.innerHTML = `<summary><span class="artifact-kind">${icon('table')}</span><strong>${esc(a.title || 'Result')}</strong><small>${count} · ${esc(a.source || '')}</small></summary><div class="artifact-body">${resultTableHtml(a.columns, a.rows)}${a.rowCount > a.rows.length || a.truncated ? `<p class="help-note">Showing the first ${a.rows.length} rows. Ask the assistant to export the full result to Excel or CSV.</p>` : ''}<div class="artifact-actions"><button data-act="csv">Save CSV</button><button data-act="xlsx">Save Excel</button><button data-act="copy">Copy</button><button data-act="sql">SQL</button></div><pre class="artifact-sql hidden"><code>${esc(a.sql || '')}</code></pre></div>`;
  card.querySelector('[data-act="csv"]').onclick = () => desktop.data.exportRows(a.columns, a.rows, 'csv', a.title).then(f => f && toast(`Saved ${f}`)).catch(e => toast(cleanError(e)));
  card.querySelector('[data-act="xlsx"]').onclick = () => desktop.data.exportRows(a.columns, a.rows, 'xlsx', a.title).then(f => f && toast(`Saved ${f}`)).catch(e => toast(cleanError(e)));
  card.querySelector('[data-act="copy"]').onclick = (e) => copyText(toTsv(a.columns, a.rows), e.currentTarget);
  card.querySelector('[data-act="sql"]').onclick = () => card.querySelector('.artifact-sql').classList.toggle('hidden');
  return card;
}
function chartTheme() {
  return { palette: SERIES.dark, text: '#9ca3af', muted: '#8f97a5', grid: 'rgba(255,255,255,0.06)', surface: '#22252c' };
}
function chartConfig(a) {
  const t = chartTheme();
  const round = (v) => typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : v;
  let type = a.type, labels = [...(a.labels || [])], datasets = a.datasets.map(d => ({ ...d, data: [...d.data] }));
  const pie = type === 'pie' || type === 'doughnut';
  if (pie && labels.length > 8) { // fold the tail into "Other" rather than inventing colours
    const pairs = labels.map((l, i) => [l, datasets[0].data[i] || 0]).sort((x, y) => y[1] - x[1]);
    const head = pairs.slice(0, 7), other = pairs.slice(7).reduce((s, p) => s + p[1], 0);
    labels = [...head.map(p => p[0]), 'Other']; datasets = [{ ...datasets[0], data: [...head.map(p => p[1]), other] }];
  }
  const multi = datasets.length > 1;
  const styled = datasets.map((d, i) => {
    const color = t.palette[i % t.palette.length];
    if (pie) return { ...d, backgroundColor: labels.map((_, j) => t.palette[j % t.palette.length]), borderColor: t.surface, borderWidth: 2 };
    if (type === 'line' || type === 'area') return { ...d, borderColor: color, backgroundColor: color + '33', fill: type === 'area', borderWidth: 2, tension: 0.25, pointRadius: d.data.length > 40 ? 0 : 3, pointHoverRadius: 5, spanGaps: true };
    if (type === 'scatter') return { ...d, backgroundColor: color, borderColor: t.surface, borderWidth: 1, pointRadius: 4, pointHoverRadius: 6 };
    return { ...d, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 46, categoryPercentage: 0.8, barPercentage: 0.9 };
  });
  const chartType = type === 'horizontal_bar' ? 'bar' : type === 'area' ? 'line' : type;
  const axis = (extra = {}) => ({ grid: { color: t.grid, drawTicks: false }, border: { display: false }, ticks: { color: t.muted, padding: 6, callback: function (v) { const label = this.getLabelForValue ? this.getLabelForValue(v) : v; return typeof label === 'number' ? round(label) : String(label).length > 18 ? String(label).slice(0, 17) + '…' : label; } }, ...extra });
  return {
    type: chartType,
    data: { labels, datasets: styled },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      indexAxis: type === 'horizontal_bar' ? 'y' : 'x',
      interaction: chartType === 'line' ? { mode: 'index', intersect: false } : { mode: 'nearest', intersect: true },
      plugins: {
        legend: { display: multi || pie, position: 'bottom', labels: { color: t.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'rectRounded' } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label ? ctx.dataset.label + ': ' : ''}${type === 'scatter' ? `${round(ctx.parsed.x)}, ${round(ctx.parsed.y)}` : round(type === 'horizontal_bar' ? ctx.parsed.x : ctx.parsed?.y ?? ctx.parsed)}`.replace(/^: /, '') } }
      },
      scales: pie ? {} : {
        x: axis(type === 'horizontal_bar' ? { beginAtZero: true } : type === 'scatter' ? {} : { grid: { display: false } }),
        y: axis(type === 'horizontal_bar' ? { grid: { display: false } } : { beginAtZero: chartType === 'bar' })
      }
    }
  };
}
function chartCard(a) {
  const card = document.createElement('div');
  card.className = 'artifact chart-card';
  card.innerHTML = `<div class="artifact-head"><span class="artifact-kind">${icon('chart')}</span><strong>${esc(a.title || 'Chart')}</strong><span class="artifact-actions inline"><button data-act="png">Save PNG</button><button data-act="data">Copy data</button><button data-act="sql">SQL</button></span></div><div class="chart-wrap"><canvas role="img" aria-label="${esc(a.title || 'Chart')}"></canvas></div><pre class="artifact-sql hidden"><code>${esc(a.sql || '')}</code></pre>`;
  const canvas = card.querySelector('canvas');
  const draw = () => {
    if (typeof Chart === 'undefined') { card.querySelector('.chart-wrap').innerHTML = '<div class="empty-note">Charts are unavailable in this build.</div>'; return; }
    canvas._chart?.destroy();
    canvas._chart = new Chart(canvas, chartConfig(a));
  };
  card._draw = draw;
  liveCharts.add(card);
  requestAnimationFrame(draw);
  card.querySelector('[data-act="png"]').onclick = () => {
    // Paint onto the page surface so the PNG isn't transparent.
    const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height;
    const ctx = out.getContext('2d'); ctx.fillStyle = chartTheme().surface; ctx.fillRect(0, 0, out.width, out.height); ctx.drawImage(canvas, 0, 0);
    desktop.data.saveImage(out.toDataURL('image/png'), a.title).then(f => f && toast(`Saved ${f}`)).catch(e => toast(cleanError(e)));
  };
  card.querySelector('[data-act="data"]').onclick = (e) => {
    const columns = a.labels?.length ? ['label', ...a.datasets.map(d => d.label)] : ['x', 'y'];
    const rows = a.labels?.length ? a.labels.map((l, i) => [l, ...a.datasets.map(d => d.data[i])]) : a.datasets[0].data.map(p => [p.x, p.y]);
    copyText(toTsv(columns, rows), e.currentTarget);
  };
  card.querySelector('[data-act="sql"]').onclick = () => card.querySelector('.artifact-sql').classList.toggle('hidden');
  return card;
}
// Plan and recommendation cards from chats made before 3.12 (Plan and Recommend modes were removed): shown read only.
function oldPlanCard(a) {
  const el = document.createElement('section'); el.className = 'artifact old-plan-card';
  const plan = a.kind === 'plan';
  const title = plan ? `Plan: ${a.objective || a.instruction || ''}` : `Recommendation: ${a.title || ''}`;
  const items = plan ? (a.steps || []).map(s => s.title) : (a.actions || []).map(x => x.action);
  el.innerHTML = `<header><strong>${esc(title)}</strong><small>Made with an earlier version of the app; kept read only.</small></header>${!plan && a.summary ? `<p>${esc(a.summary)}</p>` : ''}${items.length ? `<ol>${items.map(t => `<li>${esc(t || '')}</li>`).join('')}</ol>` : ''}`;
  return el;
}
// A prepared payment: the details to copy and a button to the user's bank. Nothing here pays anything.
function paymentCard(p) {
  const el = document.createElement('section'); el.className = 'artifact pay-card';
  const money = (() => { try { return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: p.currency || 'ZAR' }).format(p.amount); } catch { return `${p.currency} ${Number(p.amount).toFixed(2)}`; } })();
  const rows = [['Pay', p.payee], ['Amount', money], ['Reference', p.reference], ['Due', p.dueDate], ['Account', p.account], ['Note', p.note]].filter(([, v]) => v);
  el.innerHTML = `<header><span class="pay-icon">${icon('card')}</span><div><strong>Payment prepared for you</strong><small>You complete it at your bank. Nothing has been paid.</small></div></header><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd><span>${esc(v)}</span><button type="button" class="link-btn" data-copy="${esc(v)}">Copy</button></dd>`).join('')}</dl><div class="button-row">${p.bankUrl ? '<button type="button" class="primary" data-open-bank>Open my bank</button>' : '<small class="help-note">Add your online banking address in Settings → General for a one-click button.</small>'}</div>`;
  el.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copyText(b.dataset.copy, b));
  el.querySelector('[data-open-bank]')?.addEventListener('click', async () => { try { await desktop.payments.openBank(); toast('Your bank is open in the browser. You log in and pay yourself.'); } catch (e) { toast(cleanError(e)); } });
  return el;
}
function renderArtifacts(container, artifacts) {
  if (!container) return;
  for (const a of artifacts.slice(container.children.length)) {
    // 4.0: only the newest Sources list shows (an earlier one stays as an empty placeholder, so the count still lines up)
    if (a.kind === 'sources' && typeof sourcesCard === 'function') { container.querySelectorAll('.ask-sources').forEach(o => { const ph = document.createElement('span'); ph.className = 'ask-sources-old'; ph.hidden = true; o.replaceWith(ph); }); container.append(sourcesCard(a)); continue; }
    // 4.1: one result that cannot be drawn (an old or damaged one) no longer stops the whole chat from opening.
    const draw = () => a.kind === 'learning' && typeof learningCard === 'function' ? learningCard(a) : a.kind === 'image' && typeof imageCard === 'function' ? imageCard(a) : a.kind === 'payment' ? paymentCard(a) : a.kind === 'chart' ? chartCard(a) : (a.kind === 'plan' || a.kind === 'recommendation') ? oldPlanCard(a) : tableCard(a);
    let card; try { card = draw(); } catch { card = document.createElement('p'); card.className = 'help-note'; card.textContent = 'A result of this answer could not be shown.'; }
    container.append(card);
  }
}
function redrawCharts() { for (const card of liveCharts) { if (!card.isConnected) { liveCharts.delete(card); continue; } card._draw(); } }

// ---------- wiring ----------
Object.assign(dataHooks, { renderArtifacts, isDataFile, addDataFiles, effectiveCount: () => effectiveSources().length, analysableCount: () => effectiveSources().filter(s => !['note', 'doc'].includes(s.type)).length, chatChanged: () => { renderSources(); renderDataChips(); updateContextBadge(); } });
if (!desktop) { $('#dataBox').classList.add('hidden'); $('#composerAddData').classList.add('hidden'); }
else {
  $('#addDataBtn').onclick = openDataModal;
  $('#composerAddData').onclick = openDataModal;
  $('#serverBack').onclick = () => { if (mayLeaveDataForm()) showPanel('#connectorPicker'); };
  // A double click, or Enter twice, saves once.
  const once = (fn) => { let busy = false; return async (e) => { e.preventDefault(); if (busy) return; busy = true; try { await fn(e); } finally { busy = false; } }; };
  $$('[data-back]').forEach(b => b.onclick = () => { if (!mayLeaveDataForm()) return; showPanel('#connectorPicker'); renderLibrary(); });
  $$('[data-connector]').forEach(b => b.onclick = async () => {
    const kind = b.dataset.connector, at = state.chatSwitch;
    try {
      if (kind === 'files') await afterAdd(await desktop.data.addFiles(), at);
      else if (kind === 'folder') await afterAdd(await desktop.data.addFolder('data'), at);
      else if (kind === 'images') await afterAdd(await desktop.data.addFolder('images'), at);
      else if (kind === 'photos') { const lib = await desktop.photos.addLibrary(); if (lib) { await afterAdd([lib], at); openPhotos(lib.id); } }
      else if (kind === 'docs') await afterAdd(await desktop.data.addDocs(), at);
      else if (kind === 'note') showNoteForm();
      else if (kind === 'api') showApiForm();
      else showServerForm(kind);
    } catch (e) { toast(cleanError(e)); }
  });
  $('#srvTest').onclick = async () => {
    setServerStatus('Connecting…');
    try {
      const result = await desktop.data.testServer(serverInput());
      setServerStatus(result.ok ? `✓ Connected · ${result.tables} tables visible` : result.error, result.ok ? 'ok' : 'error');
    } catch (e) { setServerStatus(cleanError(e), 'error'); }
  };
  $('#serverForm').addEventListener('submit', once(async () => {
    setServerStatus('Checking the connection…');
    try {
      const input = serverInput();
      const test = await desktop.data.testServer(input);
      if (!test.ok && !window.confirm(`The connection test failed:\n\n${test.error}\n\nSave it anyway?`)) { setServerStatus(test.error, 'error'); return; }
      const saved = await desktop.data.saveServer(input);
      if (input.id) { await refreshSources(); dataFormSaved(); closeModal($('#dataModal')); toast(`Updated ${saved.name}`); }
      else await afterAdd([saved]);
    } catch (err) { setServerStatus(cleanError(err), 'error'); }
  }));
  // notes
  $('#noteContent').addEventListener('input', updateNoteCount);
  $('#noteForm').addEventListener('submit', once(async () => {
    try {
      const id = $('#noteId').value || undefined;
      const saved = await desktop.data.saveNote({ id, name: $('#noteName').value, content: $('#noteContent').value, scope: $('#noteGlobal').checked ? 'global' : 'chat' });
      if (id) { await refreshSources(); dataFormSaved(); closeModal($('#dataModal')); toast(`Saved ${saved.name}`); }
      else await afterAdd([saved]);
    } catch (err) { toast(cleanError(err)); }
  }));
  // APIs
  $('#apiAuth').addEventListener('change', updateAuthFields);
  $('#apiDocs').addEventListener('input', updateDocsCount);
  $('#reqPaging').addEventListener('change', () => { const v = $('#reqPaging').value; $('#reqPagingLabel').textContent = v === 'next' ? 'Path to next link' : 'Page parameter'; $('#reqPagingValue').placeholder = v === 'next' ? 'links.next' : 'page'; });
  $('#apiCurlApply').onclick = applyCurl;
  $('#reqSend').onclick = sendTestRequest;
  $('#reqPath').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendTestRequest(); } });
  $('#reqSave').onclick = saveDraftRequest;
  $('#apiDocsImport').onclick = async () => {
    const button = $('#apiDocsImport'), form = apiDraft.form; button.disabled = true; button.textContent = 'Importing…';
    try {
      const r = await desktop.data.apiDocs($('#apiDocsUrl').value);
      if (form !== apiDraft.form) { toast('The documentation was not used: another connection is open now.'); return; }
      $('#apiDocs').value = r.text; updateDocsCount();
      if (r.baseUrl && !$('#apiBase').value.trim()) $('#apiBase').value = r.baseUrl;
      if (r.endpoints?.length) {
        const added = mergeDraftEndpoints(r.endpoints);
        $('#apiBuildStatus').className = 'test-status ok';
        $('#apiBuildStatus').textContent = `OpenAPI spec: built all ${r.endpoints.length} endpoints (${added} new). Press Save connection to keep them.`;
        $('#apiEndpoints').open = true;
      } else { toast(`Imported ${r.text.length.toLocaleString()} characters of documentation. Building endpoints…`); await buildAllEndpoints(); }
    }
    catch (e) { toast(cleanError(e)); }
    finally { button.disabled = false; button.textContent = 'Import'; }
  };
  $('#apiBuild').onclick = buildAllEndpoints;
  $('#epFilter').addEventListener('input', renderEndpoints);
  $('#epAll').onchange = () => {
    const text = $('#epFilter').value.trim().toLowerCase();
    for (const e of apiDraft.endpoints.filter(x => endpointMatches(x, text))) $('#epAll').checked ? apiDraft.selected.add(e.id) : apiDraft.selected.delete(e.id);
    renderEndpoints();
  };
  $('#epTest').onclick = testSelectedEndpoints;
  wireFlowEditor();
  $('#epRemove').onclick = () => {
    if (!apiDraft.selected.size) { toast('Tick the endpoints to remove first'); return; }
    const n = apiDraft.selected.size;
    apiDraft.endpoints = apiDraft.endpoints.filter(e => !apiDraft.selected.has(e.id)); apiDraft.selected.clear(); renderEndpoints();
    toast(`Removed ${n} endpoint${n === 1 ? '' : 's'}. Press Save connection to keep the change.`);
  };
  $('#apiForm').addEventListener('submit', once(async () => {
    $('#apiStatus').textContent = 'Saving…'; $('#apiStatus').className = 'test-status';
    try {
      const input = apiInput();
      const saved = await desktop.data.saveApi(input);
      const wantGlobal = $('#apiGlobal').checked;
      if ((saved.scope === 'global') !== wantGlobal) await desktop.data.setScope(saved.id, wantGlobal ? 'global' : 'chat');
      if (input.id) { await refreshSources(); dataFormSaved(); closeModal($('#dataModal')); toast(`Saved ${saved.name}`); }
      else await afterAdd([{ ...saved, scope: wantGlobal ? 'global' : 'chat' }]);
    } catch (err) { $('#apiStatus').textContent = cleanError(err); $('#apiStatus').className = 'test-status error'; }
  }));
  // explorer
  $('#explorerRun').onclick = runExplorer;
  $('#explorerSql').addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runExplorer(); } });
  $('#explorerCsv').onclick = () => exportExplorer('csv');
  $('#explorerXlsx').onclick = () => exportExplorer('xlsx');
  $('#explorerAsk').onclick = () => {
    const source = sourceById(dataState.explorer); if (!source) return;
    if (source.scope !== 'global') attachSources([source.id]);
    closeModal($('#explorerModal'));
    prefillPrompt(`Using ${source.name}, `);
  };
  new MutationObserver(redrawCharts).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('click', e => { if (!e.target.closest('.data-row')) $$('[data-source-popup]').forEach(p => p.classList.add('hidden')); });
  refreshSources();
}
// A chat opened before this script loaded rendered its messages without tables and charts; fill them in.
(function renderSavedArtifacts() {
  const chat = activeChat(); if (!chat) return;
  const elements = $$('#messages .message');
  chat.messages.forEach((m, i) => { const host = elements[i]?.querySelector('.artifacts'); if (m.artifacts?.length && host && !host.children.length) renderArtifacts(host, m.artifacts); });
})();

// ---------- 4.0 (PLAN-4 phase 7b): Business desk ----------
const biz = { views: [], sources: [], templates: [], editing: null, form: 0, run: 0, saving: false };
async function renderBusiness() {
  if (!desktop?.biz) return;
  try { Object.assign(biz, await desktop.biz.list()); } catch (e) { $('#bizViews').innerHTML = `<p class="empty-note">${esc(cleanError(e))}</p>`; return; }
  const srcName = (id) => biz.sources.find(s => s.id === id)?.name || 'a source no longer connected';
  $('#bizViews').innerHTML = biz.views.length ? biz.views.map(v => `<article class="biz-view${v.last?.crossed ? ' over' : ''}" data-biz="${esc(v.id)}"><header><b>${esc(v.name)}</b><small>${esc(srcName(v.sourceId))}${v.limit ? ` · Needs you when ${esc(v.limit.column)} ${esc(v.limit.op)} ${esc(String(v.limit.value))}` : ''}</small></header><p>${esc(v.last?.error ? `Last check failed: ${v.last.error}` : v.last?.summary || 'Not run yet.')}</p><div class="aq-act"><button type="button" class="primary" data-biz-run>Show</button><button type="button" class="secondary" data-biz-edit>Edit</button><button type="button" class="link-btn" data-biz-del>Delete</button>${v.last?.at ? `<small>${esc(new Date(v.last.at).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</small>` : ''}</div></article>`).join('')
    : `<p class="empty-note">${biz.sources.length ? 'No saved views yet. Press New view, or start from a template.' : 'Connect a spreadsheet or database first (Connect data), then make a view.'}</p>`;
  $$('#bizViews [data-biz]').forEach(el => {
    const id = el.dataset.biz;
    el.querySelector('[data-biz-run]').onclick = () => runBizView(id);
    el.querySelector('[data-biz-edit]').onclick = () => editBizView(biz.views.find(v => v.id === id));
    el.querySelector('[data-biz-del]').onclick = async () => { if (!confirm('Delete this view? Your data is not touched.')) return; try { await desktop.biz.remove(id); } catch (e) { toast(cleanError(e)); } renderBusiness(); };
  });
  const picked = $('#bizSource').value;   // what you chose while editing stays chosen when the list is drawn again (4.1)
  $('#bizSource').innerHTML = biz.sources.map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.type)})</option>`).join('');
  if (biz.sources.some(s => s.id === picked)) $('#bizSource').value = picked;
  $('#bizTemplate').innerHTML = '<option value="">Start from…</option>' + biz.templates.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join('');
}
function editBizView(v = null) {
  biz.editing = v?.id || null; biz.form++;
  $('#bizEdit').classList.remove('hidden');
  $('#bizEditTitle').textContent = v ? `Edit ${v.name}` : 'New view';
  $('#bizName').value = v?.name || ''; $('#bizSql').value = v?.sql || ''; $('#bizChart').value = v?.chart || 'table'; $('#bizWords').value = '';
  if (v?.sourceId) $('#bizSource').value = v.sourceId;
  $('#bizLimCol').value = v?.limit?.column || ''; $('#bizLimOp').value = v?.limit?.op || '>'; $('#bizLimVal').value = v?.limit ? String(v.limit.value) : '';
  $('#bizStatus').textContent = '';
}
function bizForm() { return { id: biz.editing || undefined, name: $('#bizName').value, sourceId: $('#bizSource').value, sql: $('#bizSql').value, chart: $('#bizChart').value, limit: $('#bizLimCol').value.trim() ? { column: $('#bizLimCol').value.trim(), op: $('#bizLimOp').value, value: $('#bizLimVal').value } : null }; }
function drawBizResult(name, chart, r) {
  const box = $('#bizResult'); box.classList.remove('hidden');
  const res = r.result, cols = res.columns, rows = res.rows.slice(0, 200);
  const cell = (v) => v === null || v === undefined ? '' : typeof v === 'number' ? v.toLocaleString('en-ZA', { maximumFractionDigits: 2 }) : String(v);
  box.innerHTML = `<h3>${esc(name)}</h3><p class="biz-sum">${esc(r.summary)}</p>${r.trend ? `<div class="biz-trend">${r.trend.map(t => `<span class="${t.change > 0 ? 'up' : t.change < 0 ? 'down' : ''}"><b>${esc(t.column)}</b> ${esc(cell(t.value))} <small>${t.change > 0 ? '▲' : t.change < 0 ? '▼' : '='} ${t.pct === null ? '' : `${Math.abs(t.pct)}%`} vs ${esc(t.before)}</small></span>`).join('')}</div>` : ''}<div class="biz-chart"></div><div class="biz-table"><table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(v => `<td>${esc(cell(v))}</td>`).join('')}</tr>`).join('')}</tbody></table>${res.rows.length > 200 ? `<p class="mt-empty">First 200 of ${res.rows.length} rows.</p>` : ''}</div>`;
  if (chart !== 'table' && cols.length >= 2 && rows.length) {
    const num = (v) => typeof v === 'number' ? v : v !== null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null;
    const datasets = cols.slice(1).map((label, i) => ({ label, data: rows.map(rw => num(rw[i + 1])) })).filter(d => d.data.some(x => x !== null));
    if (datasets.length) box.querySelector('.biz-chart').appendChild(chartCard({ type: chart, title: name, labels: rows.map(rw => String(rw[0] ?? '')), datasets }));
  }
}
async function runBizView(id) {
  const run = ++biz.run;
  const v = biz.views.find(x => x.id === id) || { name: 'View' };
  $('#bizResult').classList.remove('hidden'); $('#bizResult').innerHTML = `<p class="empty-note">Running ${esc(v.name)}…</p>`;
  try { const r = await desktop.biz.run(id); if (run === biz.run) drawBizResult(r.view.name, r.view.chart, r); renderBusinessList(); } catch (e) { if (run === biz.run) $('#bizResult').innerHTML = `<p class="empty-note">${esc(cleanError(e))}</p>`; }
}
async function renderBusinessList() { const keep = $('#bizEdit').classList.contains('hidden'); await renderBusiness(); if (!keep) $('#bizEdit').classList.remove('hidden'); }
if (desktop?.biz) {
  $('#bizConnect').onclick = () => openDataModal();
  $('#bizNew').onclick = () => editBizView();
  $('#bizCancel').onclick = () => $('#bizEdit').classList.add('hidden');
  $('#bizTemplate').onchange = () => { const t = $('#bizTemplate').value === '' ? null : biz.templates[Number($('#bizTemplate').value)]; if (!t) return; $('#bizWords').value = t.ask; if (!$('#bizName').value) $('#bizName').value = t.name; $('#bizChart').value = t.chart; };
  $('#bizDraft').onclick = async () => { if (!$('#bizWords').value.trim()) { toast('Say what it should show first.'); return; } const form = biz.form, before = $('#bizSql').value; $('#bizStatus').textContent = 'Writing the query…'; try { const sql = await desktop.biz.draft({ sourceId: $('#bizSource').value, words: $('#bizWords').value }); if (form !== biz.form) return; if ($('#bizSql').value !== before) { $('#bizStatus').textContent = 'You changed the query meanwhile, so yours is kept.'; return; } $('#bizSql').value = sql; $('#bizStatus').textContent = 'Check the query, then Try it.'; } catch (e) { if (form === biz.form) $('#bizStatus').textContent = cleanError(e); } };
  $('#bizTry').onclick = async () => { const form = biz.form, run = ++biz.run; $('#bizStatus').textContent = 'Running…'; try { const f = bizForm(); const r = await desktop.biz.try(f); if (form !== biz.form || run !== biz.run) return; drawBizResult(f.name || 'Try', f.chart, r); $('#bizStatus').textContent = `${r.result.rows.length} rows.`; } catch (e) { if (form === biz.form) $('#bizStatus').textContent = cleanError(e); } };
  $('#bizSave').onclick = async () => { if (biz.saving) return; biz.saving = true; try { const v = await desktop.biz.save(bizForm()); $('#bizEdit').classList.add('hidden'); await renderBusiness(); toast(`Saved ${v.name}`); runBizView(v.id); } catch (e) { $('#bizStatus').textContent = cleanError(e); } biz.saving = false; };
}
