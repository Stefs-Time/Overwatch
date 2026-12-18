// Folders, the @ picker and the Sheriff's ranking (3.2), in the real window against mock Ollama:
//   the Folders page (add read only and read-and-change, the short name, access, take off the list), the @ picker in
//   the message box (opens on @, filters, arrows and Enter pick, Escape closes, the Name button), a message naming
//   @folder (its tools and index are sent, a file in it is read), a read-only folder refusing an edit, a path outside
//   every folder refused, an API attached by @ alone, and Settings → Functions (the Folders switch, the ranking switch).
// Usage: node tests/ui/folders.mjs <devtools port> <scratch folder>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratch = ''] = process.argv.slice(2);
if (!scratch) { console.log('Give a scratch folder'); process.exit(1); }
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies = [{ content: 'OK.' }]) => { await mock('/mock/script', { replies }); await page((t) => { sendMessage(t); }, text); await until(() => state.busy, 5000); await until(() => !state.busy, 30000); await wait(400); return last(); };
const key = async (k) => { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Tab: 9 }[k] }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k }); await wait(150); };
const type = async (text) => { for (const ch of text) await cdp('Input.insertText', { text: ch }); await wait(250); };

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { folders: true, data: true }, toolOffer: 'rank' }); for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); await loadModels(); return true; });

// Test folders (copies, in the scratch folder)
const base = path.join(scratch, 'folders-ui'); fs.rmSync(base, { recursive: true, force: true });
const notes = path.join(base, 'Team Notes'), site = path.join(base, 'site');
fs.mkdirSync(path.join(notes, 'minutes'), { recursive: true }); fs.mkdirSync(site, { recursive: true });
fs.writeFileSync(path.join(notes, 'minutes', 'march.txt'), 'Decision: the launch moves to 14 April. Owner: Thandi.');
fs.writeFileSync(path.join(site, 'index.html'), '<h1>Hello</h1>');
fs.writeFileSync(path.join(base, 'outside.txt'), 'not listed');

// 1. The Folders page
await page(() => { showPage('folders'); return true; });
check('the Folders page is in the menu and opens', await until(() => !$('#foldersPage').classList.contains('hidden') && $('#appNav [data-desk="code"]')?.classList.contains('active') && $('#foldersPage .desk-tabs [data-desk-tab="folders"].active')));
check('with no folders it says what to do', await until(() => /No folders yet/.test($('#folderList').textContent)));
await page(async (a, b) => { await ollamaDesktop.folders.addPath(a, 'read'); await ollamaDesktop.folders.addPath(b, 'change'); await loadFolderList(); return true; }, notes, site);
const rows = await until(() => $$('#folderList .folder-row').length === 2 && $$('#folderList .folder-row').map(r => ({ name: r.querySelector('strong').textContent, key: r.querySelector('[data-folder-key]').value, access: r.querySelector('[data-folder-access]').value })));
check('both folders are listed with a short name and their access', rows && rows[0].key === 'team-notes' && rows[0].access === 'read' && rows[1].key === 'site' && rows[1].access === 'change', JSON.stringify(rows));
await page(() => { const i = $('[data-folder-key]'); i.value = 'notes'; i.dispatchEvent(new Event('change')); return true; });
check('the short name can be changed on the page', await until(async () => (await ollamaDesktop.folders.list()).some(f => f.key === 'notes')));
check('the row shows the new name', await until(() => $('[data-folder-key]')?.value === 'notes'));

// 2. The @ picker
await page(() => { showPage('chat'); newChat(); selectModel('auto'); $('#prompt').value = ''; $('#prompt').focus(); return true; });
await type('Look at @');
check('typing @ opens the picker', await until(() => !$('#mentionMenu').classList.contains('hidden') && $$('#mentionMenu [data-mention]').length >= 2), await page(async () => JSON.stringify({ hidden: $('#mentionMenu').classList.contains('hidden'), items: $$('#mentionMenu [data-mention] strong').map(s => s.textContent), prompt: $('#prompt').value, targets: (await ollamaDesktop.mentions()).map(t => t.key) })));
const listed = await page(() => $$('#mentionMenu [data-mention] strong').map(s => s.textContent));
check('the picker lists the folders by short name', listed.includes('@notes') && listed.includes('@site'), listed.join());
await type('no');
check('typing filters the list', await until(() => { const l = $$('#mentionMenu [data-mention] strong').map(s => s.textContent); return l.length >= 1 && l.every(x => /no/i.test(x)) && l; }));
await key('Enter');
check('Enter picks it: the message reads "@notes " and nothing is sent', await until(() => $('#prompt').value === 'Look at @notes ' && $('#mentionMenu').classList.contains('hidden') && !state.busy), await page(() => $('#prompt').value));
await type('and @');
await key('Escape');
check('Escape closes the picker and keeps the text', await until(() => $('#mentionMenu').classList.contains('hidden') && $('#prompt').value.endsWith('and @')));
await page(() => { $('#prompt').value = ''; return true; });
await page(() => { $('#mentionBtn').click(); return true; });
check('the Name button puts @ in the message and opens the picker', await until(() => $('#prompt').value === '@' && !$('#mentionMenu').classList.contains('hidden')));
await key('ArrowDown');
const active = await page(() => $('#mentionMenu .active strong')?.textContent);
check('the arrow keys move through the list', active && active !== (await page(() => $$('#mentionMenu [data-mention] strong')[0].textContent)), active);
await key('Escape');
await page(() => { $('#prompt').value = ''; return true; });

// 3. A message naming @notes: the folder is attached for this message, and a file in it is read
let req = await ask('What was decided in @notes about the launch?', [toolCall('read_file', { path: 'minutes/march.txt' }), { content: 'The launch moves to 14 April.' }]);
const sys = (req.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
check('the folders and their access are told to the model', /@notes: .*read only/.test(sys) && /@site: .*read and change/.test(sys), sys.slice(0, 200));
check('the named folder\'s file index is sent', /The user names @notes/.test(sys) && /minutes\/march\.txt|minutes\\march\.txt/.test(sys));
const toolMsg = (req.messages || []).find(m => m.role === 'tool');
check('read_file with a plain path reads the file in the named folder', toolMsg && /14 April/.test(toolMsg.content), toolMsg?.content?.slice(0, 120));
check('the answer is shown', await until(() => /14 April/.test($$('.message.assistant').at(-1)?.textContent || '')));
const brief = (req.messages || []).filter(m => m.role === 'system' && /^Brief/.test(m.content)).at(-1)?.content || '';
check('the brief says @notes is attached', /@notes/.test(brief), brief.slice(0, 300));

// 3b. 3.5: a search phrase that is not in any file falls back to its words.
req = await ask('When is the launch in @notes?', [toolCall('search_files', { query: 'launch date Thandi', path: '@notes' }), { content: 'Found it.' }]);
const found = (req.messages || []).filter(m => m.role === 'tool').pop()?.content || '';
check('a phrase that is not in any file is searched word by word, best lines first', /No exact match for "launch date Thandi"/.test(found) && /march\.txt:1: Decision: the launch moves/.test(found), found.slice(0, 200));

// 4. Read only means read only
req = await ask('Fix the typo in @notes', [toolCall('edit_file', { path: '@notes/minutes/march.txt', old_text: 'Owner', new_text: 'Lead' }), { content: 'I could not.' }]);
const refused = (req.messages || []).find(m => m.role === 'tool');
check('an edit in a read-only folder is refused before any dialog, saying how to allow it', refused && /read only/.test(refused.content) && /Folders page/.test(refused.content), refused?.content?.slice(0, 160));
check('the file is unchanged', fs.readFileSync(path.join(notes, 'minutes', 'march.txt'), 'utf8').includes('Owner: Thandi'));

// 5. Outside every folder
req = await ask('Read the file outside', [toolCall('read_file', { path: path.join(base, 'outside.txt') }), { content: 'Not allowed.' }]);
const outsideMsg = (req.messages || []).find(m => m.role === 'tool');
check('a path outside every listed folder is refused, naming the folders', outsideMsg && /not inside a folder/.test(outsideMsg.content) && /@notes/.test(outsideMsg.content), outsideMsg?.content?.slice(0, 160));

// 6. Rank, not gate: a plain question still gets the folder tools (short), after nothing matched
req = await ask('Hello, how are you today?');
const names = (req.tools || []).map(t => t.function.name);
check('a plain message still has the folder tools on offer (ranked, short)', names.includes('read_file') && names.includes('edit_file') && (req.tools || []).every(t => t.function.description.length <= 160), names.join());
check('run_command is only offered where a command can run (not for listed folders alone)', !names.includes('run_command'), names.join());

// 7. An API attached by @ alone
const apiKey = await page(async () => { const s = await ollamaDesktop.data.saveApi({ name: 'Rates Desk', baseUrl: 'http://127.0.0.1:9/', auth: 'none', docs: 'GET /rates returns today\'s rates.' }); await refreshSources(); return s.key; });
check('a saved API has a short name', !!apiKey, apiKey);
await page(() => { openDataModal(); return true; });
check('the Data & APIs list shows it as @name', await until((k) => $$('#dataModal .library-row small').some(s => s.textContent.includes('@' + k)), 8000, apiKey));
await page(() => { showPage('chat'); return true; });
req = await ask(`What does @${apiKey} offer?`);
const sys2 = (req.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
check('naming the API with @ attaches it to that message (not attached to the chat)', /Rates Desk/.test(sys2) && /rates/i.test(sys2), sys2.slice(0, 160));
check('the API itself stays out of the chat list of attached data', await page(() => !state.dataSelection.length));

// 8. Settings → Functions
await page(() => { showPage('settings'); showSettingsTab('functions'); return true; });
check('the ranking switch is shown and on', await until(() => $('#fnToolOffer') && $('#fnToolOffer').checked));
await page(() => { const c = $('#fnList [data-fn="folders"]'); c.checked = false; c.dispatchEvent(new Event('change')); return true; });
check('switching Folders off takes it out of the menu', await until(() => !$('#appNav [data-page="folders"]')));
req = await ask('What is in @notes?');
check('…and out of the chat: @notes no longer attaches anything', !(req.messages || []).some(m => m.role === 'system' && /@notes/.test(m.content)) && !(req.tools || []).some(t => t.function.name === 'read_file'));
await page(async () => { await ollamaDesktop.setShell({ functions: { folders: true } }); shell.functions.folders = true; renderNav(); for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); const api = (await ollamaDesktop.data.list()).find(s => s.name === 'Rates Desk'); if (api) await ollamaDesktop.data.remove(api.id); await refreshSources(); showPage('home'); return true; });
check('clean-up: folders taken off the list, the test API removed', await page(async () => !(await ollamaDesktop.folders.list()).length));
fs.rmSync(base, { recursive: true, force: true });
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
