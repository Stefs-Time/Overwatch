// Photo libraries end to end, against mock Ollama: add a library, scan, duplicates, tagging (local lane with
// scripted answers; a hosted lane blocked by Privacy Guard), search, sort with approval, the photo actions in chat,
// and the Sheriff's record. Photos are generated in the page; nothing outside the test folder is touched.
// Usage: node tests/ui/photos.mjs <devtools port> <scratch folder> [screenshot folder]
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (folder name containing "testdata-mock").
import fs from 'node:fs';
import path from 'node:path';
const [port = '9335', scratch = '', shots = ''] = process.argv.slice(2);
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
const shot = async (name) => { if (!shots) return; const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const tagReply = (genre) => ({ content: JSON.stringify({ kind: 'portfolio', genre, mood: ['warm'], lighting: ['window-light'], portfolio_score: 4, technical_quality: 4, keywords: ['test', genre], alt_text: `A ${genre} test photo` }) });

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 100 });
await page(async () => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await loadModels(); });

// 1. A library of generated photos: two different pictures, an exact copy in "backup", a half-size copy, a screenshot.
const lib = path.join(scratch, `testdata-photolib-${Date.now()}`);
fs.mkdirSync(path.join(lib, 'shoot'), { recursive: true }); fs.mkdirSync(path.join(lib, 'backup'), { recursive: true });
const jpeg = async (w, h, seed) => Buffer.from((await page((w, h, seed) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, w * (seed % 2 ? 1 : .3), h); gr.addColorStop(0, `hsl(${seed * 70},70%,40%)`); gr.addColorStop(1, `hsl(${seed * 70 + 120},60%,75%)`); g.fillStyle = gr; g.fillRect(0, 0, w, h); for (let i = 0; i < 6; i++) { g.fillStyle = `hsla(${seed * 40 + i * 50},80%,50%,.8)`; g.fillRect((i * 97 * seed) % w, (i * 53) % h, w / 5, h / 6); } return c.toDataURL('image/jpeg', .9); }, w, h, seed)).split(',')[1], 'base64');
const a = await jpeg(1200, 800, 1);
fs.writeFileSync(path.join(lib, 'shoot', 'IMG_001.jpg'), a);
fs.writeFileSync(path.join(lib, 'backup', 'IMG_001.jpg'), a);
fs.writeFileSync(path.join(lib, 'shoot', 'IMG_001_small.jpg'), await (async () => { const b64 = await page(async (src) => { const img = new Image(); img.src = src; await img.decode(); const c = document.createElement('canvas'); c.width = 600; c.height = 400; c.getContext('2d').drawImage(img, 0, 0, 600, 400); return c.toDataURL('image/jpeg', .85).split(',')[1]; }, 'data:image/jpeg;base64,' + a.toString('base64')); return Buffer.from(b64, 'base64'); })());
fs.writeFileSync(path.join(lib, 'shoot', 'IMG_002.jpg'), await jpeg(1200, 800, 4));
fs.writeFileSync(path.join(lib, 'Screenshot_20260101.jpg'), await jpeg(700, 1400, 6));

const libId = await page(async (folder) => { const s = await ollamaDesktop.photos.addLibrary(folder); await refreshSources(); return s.id; }, lib);
check('a photo library is added as a data source', !!libId && await page((id) => sourceById(id)?.typeLabel === 'Photo library', libId));
const again = await page(async (folder) => (await ollamaDesktop.photos.addLibrary(folder)).id, lib);
check('adding the same folder again does not duplicate it', again === libId);
const connector = await page(() => !!document.querySelector('[data-connector="photos"]'));
check('the Data panel offers "Photo library"', connector);

// 2. The window, and a scan.
await page((id) => openPhotos(id), libId);
check('clicking the library opens the Photos window', await until(() => !$('#photosModal').classList.contains('hidden') && $('#photosTitle').textContent.startsWith('testdata-photolib')));
check('before a scan it says so', await until(() => /Not scanned yet/.test($('#phOverview').textContent)));
await page(() => $('#phScan').click());
const scanned = await until(() => { const t = [...document.querySelectorAll('.ph-tile')].map(x => x.textContent); return t.length && t; }, 20000);
check('a scan fills in the counts (5 photos, 4 unique)', scanned && /^5photos/.test(scanned[0]) && /^4unique/.test(scanned[1]), JSON.stringify(scanned));
check('the scan job says it finished', await until(() => /Scanned 5 photos/.test($('#phJob').textContent)));
await shot('photos-1-library.png');

// 2b. 3.3: the Photos page shows every library as a card, with its short name, counts and the last job.
await page(() => { showPage('photos'); return true; });
const card = await until(() => { const c = document.querySelector('#phCards .ph-card'); return c && /5\s*photos/.test(c.textContent) && c.textContent; }, 10000);
check('the Photos page lists the library as a card with its counts', !!card, card);
check('the card shows the @name to use in chats and what last ran', /@testdata_photolib/i.test(card || '') && /Last: Scanned 5 photos/.test(card || ''), card);
check('the chosen library is marked and opens below the cards', await page(() => document.querySelector('#phCards .ph-card.picked') && !$('#photosModal').classList.contains('hidden')));

// 3. Duplicates.
await page(() => switchPhotoTab('duplicates'));
const dupes = await until(() => /exact/.test($('#phDupeSummary').textContent) && ({ summary: $('#phDupeSummary').textContent, groups: document.querySelectorAll('.ph-group').length }));
check('one exact and one near duplicate group', dupes && /1 exact and 1 near/.test(dupes.summary) && dupes.groups === 2, JSON.stringify(dupes));
check('thumbnails load', await until(() => [...document.querySelectorAll('#phDupes img')].filter(i => i.src.startsWith('data:image/jpeg')).length >= 3));
check('the near copy waits for your decision, with Leave untagged / Tag anyway / Not a duplicate', await until(() => /1 waiting for you/.test($('#phDupeSummary').textContent) && /Waiting for you: not tagged/.test($('#phDupes').textContent) && ['skip', 'tag', 'distinct'].every(d => document.querySelector(`#phDupes [data-decide="${d}"]`))));
check('exact copies are shown as the same file, with no choice to make', await page(() => /Exact copies.*share the kept one/.test($('#phDupes').textContent) && !document.querySelector('#phDupes .ph-group:last-child [data-decide]')));
await shot('photos-2-duplicates.png');
const refused = await page(async (id) => ollamaDesktop.photos.moveDuplicates(id, false), libId);
check('moving copies with the switch off changes nothing', /switched off/.test(refused) && fs.existsSync(path.join(lib, 'backup', 'IMG_001.jpg')), refused);

// 4. Tagging: the local lane with scripted answers. The screenshot is tagged from its file name with no model call.
await page(() => switchPhotoTab('tag'));
const lanesUi = await until(() => $('#phLocalModel').options.length > 1 && ({ models: [...$('#phLocalModel').options].map(o => o.value), local: $('#phLocalOn').checked }));
check('the tagging tab lists vision models only, local on', lanesUi && lanesUi.models.includes('seer:4b') && !lanesUi.models.includes('thinker:14b') && lanesUi.local, JSON.stringify(lanesUi));
check('the tagging tab says the near copy is left out', await until(() => /1 near copy is left out/.test($('#phTagHeld').textContent) && !$('#phTagHeld').classList.contains('hidden')));
await mock('/mock/script', { replies: [{ ...tagReply('portrait'), waitMs: 2500 }, { ...tagReply('wedding'), waitMs: 2500 }] });
await page(() => $('#phTagStart').click());
// 3.3: progress stays in view from any page: the Photos entry in the menu carries a badge while it runs.
await page(() => { showPage('home'); return true; });
const badge = await until(() => document.querySelector('#appNav [data-page="photos"] .nav-badge')?.textContent, 15000);
check('while tagging runs, Photos in the menu shows its progress (from another page)', /%|jobs/.test(badge || ''), badge);
await page(() => { showPage('photos'); return true; });
check('…and the library card shows the running job with a bar', !!(await until(() => /Tagging/.test(document.querySelector('#phCards .ph-card-job')?.textContent || '') && document.querySelector('#phCards .ph-card-job .ph-bar'), 8000)));
const tagged = await until(() => /Tagged 3 of 3; 1 near copy left for you to decide/.test($('#phJob').textContent) && $('#phJob').textContent, 30000);
check('tagging runs in the background and finishes', !!tagged, await page(() => $('#phJob').textContent));
check('the badge goes away when it is done', await until(() => !document.querySelector('#appNav [data-page="photos"] .nav-badge'), 8000));
const last = await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
// Any vision model the tab offered may be chosen (pilot:8b is listed once another test has switched it on).
check('the tagger got a picture and a JSON schema, through a local vision model', lanesUi.models.includes(last.model) && last.model !== 'thinker:14b' && (last.messages || []).some(m => m.images?.length === 1) && last.format?.type === 'object', JSON.stringify({ model: last.model, format: !!last.format }));
const st = await page(async (id) => (await ollamaDesktop.photos.stats(id)).stats, libId);
check('3 photos tagged; the near copy is left untagged, not counted as "not tagged"', st.tagged === 3 && st.untagged === 0 && st.heldBack === 1, JSON.stringify({ tagged: st.tagged, untagged: st.untagged, held: st.heldBack }));
// "Tag anyway", then re-check (the decision is kept), then tag again.
await page(() => switchPhotoTab('duplicates'));
await until(() => document.querySelector('#phDupes [data-decide="tag"]'));
await page(() => document.querySelector('#phDupes [data-decide="tag"]').click());
check('"Tag anyway" is shown on the copy', await until(() => /Will be tagged/.test($('#phDupes').textContent) && /0 waiting for you, 0 left untagged, 1 to tag/.test($('#phDupeSummary').textContent)));
await page(() => $('#phRecheck').click());
check('Re-check scans again and keeps your decision', await until(() => !$('#phJob').textContent.includes('Scanning…') && /1 to tag/.test($('#phDupeSummary').textContent) && /Will be tagged/.test($('#phDupes').textContent), 20000));
await mock('/mock/script', { replies: [tagReply('portrait')] });
await page(() => { switchPhotoTab('tag'); $('#phTagStart').click(); });
check('the next run tags the copy you chose', await until(() => /Tagged 1 of 1/.test($('#phJob').textContent), 30000) && (await page(async (id) => (await ollamaDesktop.photos.stats(id)).stats, libId)).tagged === 4);
// "Not a duplicate" takes it out of its group.
await page(() => switchPhotoTab('duplicates'));
await until(() => document.querySelector('#phDupes [data-decide="distinct"]'));
await page(() => document.querySelector('#phDupes [data-decide="distinct"]').click());
check('"Not a duplicate" removes the near group (the exact one stays)', await until(() => /1 exact and 0 near/.test($('#phDupeSummary').textContent) && document.querySelectorAll('.ph-group').length === 1));

// 5. A hosted lane: stored encrypted, and blocked by Privacy Guard outside "Connectors allowed".
await page(() => { $('#phProvider').value = 'groq'; $('#phKey').value = 'gsk_test_not_a_real_key'; $('#phAddLane').click(); });
const cloud = await until(() => document.querySelector('[data-lane-on]') && ({ text: $('#phCloudList').textContent, on: document.querySelector('[data-lane-on]').checked }));
check('a hosted service is added switched off, key stored', cloud && /Groq/.test(cloud.text) && /key stored/.test(cloud.text) && !cloud.on, JSON.stringify(cloud));
const settingsText = fs.readFileSync(path.join(info.dataFolder, 'settings.json'), 'utf8');
check('the key is not stored in plain text', !settingsText.includes('gsk_test_not_a_real_key') && /keyEnc/.test(settingsText));
const lanesPublic = await page(async () => JSON.stringify(await ollamaDesktop.photos.lanes()));
check('the key never comes back to the window', !lanesPublic.includes('gsk_test') && !lanesPublic.includes('keyEnc'));
// Only the hosted lane on, and a new photo: Privacy Guard must stop the upload.
await page(async () => { const l = await ollamaDesktop.photos.lanes(); l.local.on = false; l.cloud[0].on = true; await ollamaDesktop.photos.setLanes(l); });
fs.writeFileSync(path.join(lib, 'shoot', 'IMG_003.jpg'), await jpeg(900, 600, 9));
await page(async (id) => { await ollamaDesktop.photos.scan(id); }, libId);
await until(async (id) => !(await ollamaDesktop.photos.job(id))?.running, 15000, libId);
await page(async (id) => { await ollamaDesktop.photos.tagStart(id, 0); }, libId);
const blockedJob = await until(async (id) => { const j = await ollamaDesktop.photos.job(id); return j && !j.running && j; }, 15000, libId);
const report = await page(async () => (await ollamaDesktop.privacy.report()).recent.find(e => e.purpose === 'image-cloud') || null);
check('the hosted upload is blocked by Privacy Guard and logged', blockedJob && (blockedJob.failed >= 1 || /failed|Privacy|Connectors/i.test(blockedJob.message)) && report && report.allowed === false, JSON.stringify({ job: blockedJob?.message, failed: blockedJob?.failed, report }));
await page(async () => { const l = await ollamaDesktop.photos.lanes(); l.local.on = true; l.cloud = []; await ollamaDesktop.photos.setLanes(l); });

// 6. Find and sort.
await page(() => { switchPhotoTab('find'); $('#phfKind').value = 'portfolio'; $('#phSearch').click(); });
const found = await until(() => /photo/.test($('#phCount').textContent) && ({ count: $('#phCount').textContent, tiles: document.querySelectorAll('#phResults figure').length }));
check('search by kind finds the tagged photos', found && /^3 photos/.test(found.count) && found.tiles === 3, JSON.stringify(found));
await page(() => { $('#phSortBy').value = 'kind/genre'; $('#phPreview').click(); });
const plan = await until(() => /Copy 3 files/.test($('#phPlan').textContent) && $('#phPlan').textContent);
check('the sort plan shows files and folders before anything happens', plan && /portfolio/.test(plan) && /portrait/.test(plan) && !fs.existsSync(path.join(lib, '_sorted')), plan);
const tree = await page(() => { const t = document.querySelector('#phPlan .ph-tree'); if (!t) return null; const top = t.querySelector(':scope > ul > .ph-tree-node > details'); return { top: top?.querySelector('summary .ph-tree-name')?.textContent, count: top?.querySelector('summary b')?.textContent, child: top?.querySelector(':scope > ul > .ph-tree-node > details > summary .ph-tree-name')?.textContent, files: [...t.querySelectorAll('.ph-tree-files li')].map(li => li.textContent).length, thumbs: t.querySelectorAll('.ph-tree-files img[data-thumb]').length, root: t.querySelector('.ph-tree-root')?.textContent }; });
check('the preview is the new folder layout: portfolio (3) then portrait inside it', tree && tree.top === 'portfolio' && tree.count === '3' && tree.child === 'portrait', JSON.stringify(tree));
check('…with example files and where they come from, and says copies leave the originals', tree && tree.files >= 3 && tree.thumbs >= 3 && /originals stay/.test(tree.root || ''), JSON.stringify(tree));
await shot('photos-3-sort-plan.png');
await page(() => $('#phApply').click());
check('sorting with the switch off changes nothing', await until(() => /switched off/.test($('#phPlan').textContent)) && !fs.existsSync(path.join(lib, '_sorted')));
await page(async () => { await ollamaDesktop.actions.set({ organiseFiles: true }); });
await page(() => { $('#phPreview').click(); });
await until(() => !$('#phApply').disabled);
await page(() => $('#phApply').click());
const ask = await until(() => !$('#screenActionModal').classList.contains('hidden') && ({ title: $('#screenActionTitle').textContent, detail: $('#screenActionDetail').textContent, preview: $('#screenActionPreview').textContent }));
check('with the switch on, sorting asks first, showing the plan', ask && ask.title === 'Copy photos into folders' && /Copy 3 photos/.test(ask.detail) && /portfolio/.test(ask.preview), JSON.stringify(ask));
await shot('photos-4-approval.png');
await page(() => $('#approveScreenAction').click());
check('after approval the copies are made and the originals stay', await until(() => /Copied 3 photos/.test($('#phPlan').textContent), 15000) && fs.readdirSync(path.join(lib, '_sorted', 'portfolio'), { recursive: true }).filter(f => /.jpg$/.test(f)).length === 3 && fs.existsSync(path.join(lib, 'shoot', 'IMG_002.jpg')));
await page(() => closeModal($('#photosModal')));

// 7. In chat: the Sheriff routes to photo work, the model uses the photo actions, moving copies is declined.
await page((id) => { newChat(); attachSources([id]); selectModel('auto'); }, libId);
await mock('/mock/script', { replies: [toolCall('photos_overview', {}), { content: 'Your library has 6 photos, 5 unique, with one exact copy.' }] });
await page(() => { sendMessage('How many photos are in my library, and are there duplicates?'); });
await until(() => !state.busy, 30000);
const told = await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const sys = (told.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
const toolNames = (told.tools || []).map(t => t.function.name);
check('Auto picks a tools model for photo work', told.model && told.model !== 'mini:1b' && toolNames.includes('photos_overview'), JSON.stringify({ model: told.model, tools: toolNames.length }));
check('the model is told which library is attached, with counts', /Photo libraries attached/.test(sys) && /6 photos/.test(sys), sys.slice(0, 200));
const toolResult = (told.messages || []).find(m => m.role === 'tool');
check('the overview action ran and returned real counts', toolResult && /"files":6/.test(toolResult.content) && /"exactDuplicateGroups":1/.test(toolResult.content), toolResult?.content?.slice(0, 160));
check('the answer is shown', await page(() => /6 photos/.test([...document.querySelectorAll('.message.assistant')].pop()?.textContent || '')));
await mock('/mock/script', { replies: [toolCall('photos_move_duplicates', {}), { content: 'OK, I left the copies where they are.' }] });
await page(() => { sendMessage('Move the duplicate copies out of the way'); });
const ask2 = await until(() => !$('#screenActionModal').classList.contains('hidden') && ({ title: $('#screenActionTitle').textContent, preview: $('#screenActionPreview').textContent }));
check('moving copies from chat asks first, naming what is kept and moved', ask2 && ask2.title === 'Move duplicate copies aside' && /keep .*IMG_001\.jpg → move .*IMG_001\.jpg/.test(ask2.preview), JSON.stringify(ask2));
await page(() => $('#cancelScreenAction').click());
await until(() => !state.busy, 20000);
check('declined: nothing moved', fs.existsSync(path.join(lib, 'backup', 'IMG_001.jpg')) && !fs.existsSync(path.join(lib, '_duplicates')));
await mock('/mock/script', { replies: [{ content: 'Add it under Data first.' }] });
await page(() => { newChat(); selectModel('auto'); sendMessage('Please sort the photos in D:\\Shoots folder by year'); });
await until(() => !state.busy, 20000);
const told3 = await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
check('photo work on a folder that is not added: the model is told how to add it', (told3.messages || []).some(m => m.role === 'system' && /no photo library is attached/.test(m.content)));

// 7b. "Analyze the images in this folder" with a folder attached to the chat (not a photo library): a path written
// as "/sub/folder" is read inside the folder, and the photo actions catalogue the folder after asking.
const wsRoot = path.join(scratch, `testdata-wsphotos-${Date.now()}`), wsSub = path.join(wsRoot, 'Unsorted', '2017', 'portrait');
fs.mkdirSync(wsSub, { recursive: true });
fs.writeFileSync(path.join(wsSub, 'IMG_0245.jpg'), a);
fs.writeFileSync(path.join(wsSub, 'IMG_0246.jpg'), await jpeg(1200, 800, 3));
await page(async (dir) => {
  newChat(); selectModel('auto');
  if (!state.active) { state.active = crypto.randomUUID(); state.chats.unshift({ id: state.active, title: 'New chat', messages: [], model: state.model, workspace: null, updated: Date.now() }); renderChatList(); }
  const d = await ollamaDesktop.chooseWorkspace(state.active, dir);
  state.chats.find(c => c.id === state.active).workspace = d.path; state.workspace = d.path; state.files = d.files || [];
  return true;
}, wsRoot);
await mock('/mock/script', { replies: [toolCall('list_files', { path: '/Unsorted/2017/portrait/' }), { content: 'Two files.' }] });
await page(() => { sendMessage('Which files are in /Unsorted/2017/portrait/ ?'); });
await until(() => !state.busy, 30000); await wait(300);
const listed = ((await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json()).messages || []).filter(m => m.role === 'tool').map(m => m.content)[0] || '';
check('a path written as "/Unsorted/2017/portrait/" is read inside the attached folder', /IMG_0245\.jpg/.test(listed) && !/outside/i.test(listed), listed);
await mock('/mock/script', { replies: [toolCall('photos_scan', {}), toolCall('photos_tag', {}), tagReply('portrait'), tagReply('portrait'), { content: 'The portrait folder has 2 portrait photos.' }] });
await page(() => { sendMessage('Analyze the images in this folder'); });
const ask3 = await until(() => !$('#screenActionModal').classList.contains('hidden') && $('#screenActionTitle').textContent);
check('analysing images in an attached folder asks before cataloguing it', ask3 === 'Catalogue this folder as a photo library', ask3);
await page(() => $('#approveScreenAction').click());
await until(() => !state.busy, 30000); await wait(500);
const told4 = await (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const results4 = (told4.messages || []).filter(m => m.role === 'tool').map(m => m.content);
const offered4 = (told4.tools || []).map(t => t.function.name);
check('photo work on the folder offers the photo actions only (no file tools to wander with)', offered4.includes('photos_scan') && !offered4.includes('list_files'), offered4.join(','));
check('the scan ran on the folder', /Scanned .*: 2 photos/.test(results4[0] || '') && !/error|no photo library/i.test(results4[0] || ''), results4[0]);
check('a small folder is tagged while the model waits, and it gets what the vision model saw', /What the vision model saw/.test(results4[1] || '') && /portrait/.test(results4[1] || ''), results4[1]);
check('the folder now shows as a photo library under Data', await until((dir) => dataState.sources.some(s => s.type === 'photos' && s.path.toLowerCase() === dir.toLowerCase()), 5000, wsRoot));
const wsLibId = await page((dir) => dataState.sources.find(s => s.type === 'photos' && s.path.toLowerCase() === dir.toLowerCase())?.id, wsRoot);
if (wsLibId) await page(async (id) => { await ollamaDesktop.data.remove(id); await refreshSources(); return true; }, wsLibId);
await page(async () => { await ollamaDesktop.removeWorkspace?.(state.active); state.workspace = null; newChat(); return true; });
await wait(300);
try { fs.rmSync(wsRoot, { recursive: true, force: true }); } catch {}

// 8. The Sheriff's record.
const sheriff = await page(async () => ollamaDesktop.sheriff.report());
check('the Sheriff recorded the photo answers with their tools', sheriff.recent.some(r => /photos/.test(r.intents) && /photos_overview/.test(r.tools) && r.ok), JSON.stringify(sheriff.recent.slice(0, 2)));
await page(async () => { openModal('#systemModal'); switchSysTab('models'); document.querySelector('[data-systab="models"]').click(); });
check('the Sheriff card shows models and decisions', await until(() => document.querySelectorAll('#sheriffCard .sheriff-table tbody tr').length > 0 && /decisions/.test($('#sheriffCard').textContent)));
await shot('photos-5-sheriff.png');
await page(() => closeModal($('#systemModal')));

// 9. 3.3: Ask in chat from the card names the library with @; taking it off the list keeps every photo.
await page(() => { showPage('photos'); return true; });
await until(() => document.querySelector('#phCards [data-lib-ask]'), 8000);
await page(() => { document.querySelector('#phCards [data-lib-ask]').click(); return true; });
check('Ask in chat opens a chat with the library named by @', await until(() => shell.page === 'chat' && /^@testdata_photolib\S* What is in this photo library/i.test($('#prompt').value), 5000), await page(() => $('#prompt').value));
await page(() => { $('#prompt').value = ''; showPage('photos'); return true; });
const before = fs.readdirSync(lib, { recursive: true }).length;
await until(() => document.querySelector('#phCards [data-lib-remove]'), 8000);
await page(() => { window.confirm = () => true; document.querySelector('#phCards [data-lib-remove]').click(); return true; });
check('taking the library off the list empties the page and changes no file', await until(() => !document.querySelector('#phCards') && /Add a photo folder/.test($('#photoLibBar').textContent), 8000) && fs.readdirSync(lib, { recursive: true }).length === before);

// Clean up: switch off, forget the library, delete the test folder.
await page(async (id) => { await ollamaDesktop.actions.allOff(); await ollamaDesktop.data.remove(id).catch(() => {}); await refreshSources(); newChat(); setContextOpen(false, false); showPage('home'); }, libId);
// Unload what this test loaded, so a warm vision model does not change which model Auto picks in the next test.
for (const name of (await mock('/mock/state')).loaded || []) await page(async (n) => { await ollamaDesktop.registry.unload(n); return true; }, name);
await wait(300);
try { fs.rmSync(lib, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
