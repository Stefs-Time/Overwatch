// The learning agent (3.9), in the real window against mock Ollama (test profile only): a correction in a chat becomes
// a rule (a card with Undo, the model told, kept for the next chat), a tool that failed and then worked becomes a fix
// (given back when the same tools are offered), a task done well saved as a skill (waits for approval, the badge, not
// used while waiting), the approved skill used with the self-check and its record, editing a skill, rules added,
// changed and deleted on the page, and the Learning function switched off.
// Usage: node tests/ui/learning.mjs <devtools port> <scratch folder> [shots folder]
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
const wait = ms => new Promise(r => setTimeout(r, ms));
const untilNode = async (fn, ms = 5000) => { for (let t = 0; t < ms; t += 200) { const v = fn(); if (v) return v; await wait(200); } return null; };
const until = async (fn, ms = 20000, ...args) => { for (let t = 0; t < ms; t += 200) { const v = await page(fn, ...args); if (v) return v; await wait(200); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 220) : ''}`); if (!ok) failures++; };
const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(s.result.data, 'base64')); };
const toolCall = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] });
const last = async () => (await fetch(MOCK + '/mock/last', { method: 'POST' })).json();
const ask = async (text, replies, fresh = false) => { await mock('/mock/script', { replies }); await page((t, f) => { if (f) newChat(); sendMessage(t); }, text, fresh); await until(() => state.busy, 5000); await until(() => !state.busy, 30000); await wait(500); return last(); };
const system = (req) => (req.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n---\n');
const cards = () => page(() => [...document.querySelectorAll('.message:last-of-type .learn-card, .learn-card')].map(c => c.textContent.replace(/\s+/g, ' ').trim()));

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
await mock('/mock/reset', { delayMs: 30 });
const lessonsFile = path.join(info.dataFolder, 'memory', 'LESSONS.md');
const notes = path.join(scratch, 'learning-notes'); fs.rmSync(notes, { recursive: true, force: true }); fs.mkdirSync(notes, { recursive: true });
fs.writeFileSync(path.join(notes, 'prices.txt'), 'Anchor lamp R 1 450\nStarboard lamp R 1 890\n');
await page(async (n) => {
  window.confirm = () => true; await ollamaDesktop.actions.allOff();
  await ollamaDesktop.setShell({ functions: { learning: true, folders: true }, toolOffer: 'rank' }); shell.functions.learning = true; renderNav();
  for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id);
  await ollamaDesktop.folders.addPath(n, 'read');
  for (const l of await ollamaDesktop.learning.lessons()) await ollamaDesktop.learning.removeLesson(l.id);
  for (const s of await ollamaDesktop.learning.skills()) await ollamaDesktop.learning.removeSkill(s.id);
  return true;
}, notes);
const key = await page(async () => (await ollamaDesktop.folders.list())[0].key);

// 1. The page
check('3.12: Learning has no menu entry while nothing waits, and is on Settings → Functions', await page(async () => { showPage('home'); const none = !$('#appNav [data-page="learning"]'); return none; }));
await page(() => { showPage('learning'); return true; });
check('the page shows the roles, no skills and no lessons yet', /Support agent/.test(await until(() => $('#learningBody')?.textContent, 5000) || '') && await page(() => /No skills yet/.test($('#learningBody').textContent)));

// 2. A correction becomes a rule
let req = await ask('No, always answer in British English.', [{ content: 'Understood: British English from now on.' }], true);
const card = await until(() => [...document.querySelectorAll('.learn-card')].map(c => c.textContent).find(t => /Learned/.test(t)), 5000);
check('the chat shows what was learned, with Undo and Edit', /Learned\s*Always answer in British English/.test(card || '') && await page(() => !!document.querySelector('.learn-card [data-learn-undo]')), card);
check('the model is told the rule was saved and to follow it now', /just gave you a rule for how to work: "Always answer in British English"/.test(system(req)));
check('it is in LESSONS.md under “Rules you gave”', /## Rules you gave\n- Always answer in British English <!--/.test(fs.readFileSync(lessonsFile, 'utf8')));
await shot('learning-1-rule.png');
req = await ask('What is the capital of Kenya?', [{ content: 'Nairobi.' }], true);
check('in a new chat, the rule comes along', /Rules the user gave you earlier[\s\S]*Always answer in British English/.test(system(req)));
await ask('From now on, put the total at the top.', [{ content: 'Will do.' }]);
const undone = await page(async () => { const c = [...document.querySelectorAll('.learn-card')].find(c => /total at the top/i.test(c.textContent)); c.querySelector('[data-learn-undo]').click(); await new Promise(r => setTimeout(r, 400)); return c.textContent; });
check('Undo removes that rule', /Not kept/.test(undone) && !/total at the top/i.test(fs.readFileSync(lessonsFile, 'utf8')));

// 3. A tool that failed and then worked becomes a fix
req = await ask(`What does the anchor lamp cost? Look in @${key}`, [toolCall('list_files', { path: '' }), toolCall('read_file', { path: 'price-list.txt' }), toolCall('read_file', { path: 'prices.txt' }), { content: 'The anchor lamp costs R 1 450.' }], true);
const fixCard = await until(() => [...document.querySelectorAll('.learn-card')].map(c => c.textContent).find(t => /Learned from this task/.test(t)), 5000);
check('a failed read, then one that worked, is written down as a fix', /When read_file \(path “price-list\.txt”\) failed with .*read_file with path “prices\.txt” worked/.test(fixCard || ''), fixCard);
check('…without the full path of your files in it', !/Users|AppData/.test(fixCard || ''));
check('…under “Fixes it found”', /## Fixes it found\n- When read_file/.test(fs.readFileSync(lessonsFile, 'utf8')));
check('after a task that went well: “Save this as a skill?”', !!(await until(() => [...document.querySelectorAll('.learn-card')].some(c => /Save this as a skill/.test(c.textContent)), 3000)));
// 4. Saving the task as a skill: written by the model, waiting for approval
await mock('/mock/script', { replies: [{ json: { name: 'Look up a lamp price', description: 'Find the price of a lamp in the price list folder.', steps: ['List the folder with list_files.', 'Read prices.txt with read_file.', 'Give the price in rand.'], check: ['The price comes from the file.'] } }] });
const saved = await page(async () => { const b = [...document.querySelectorAll('[data-learn-save]')].pop(); if (!b) return 'no button'; const card = b.closest('.learn-card'); b.click(); for (let i = 0; i < 50; i++) { await new Promise(r => setTimeout(r, 200)); if (/Saved:/.test(card.textContent)) return card.textContent; } return card.textContent; });
check('Save as a skill: the model writes the steps, and it waits for approval', /Saved: “Look up a lamp price”[\s\S]*waits for your approval/.test(saved || ''), saved);
check('a skill waiting puts Learning back in the menu, with a badge of one', (await until(() => document.querySelector('#appNav [data-page="learning"] .nav-badge')?.textContent, 5000)) === '1');
check('the skill is a SKILL.md in the memory folder', /status: waiting\nmay: list_files, read_file/.test(fs.readFileSync(path.join(info.dataFolder, 'memory', 'skills', 'look-up-a-lamp-price', 'SKILL.md'), 'utf8')));
req = await ask(`And the starboard lamp? Look in @${key}`, [{ content: 'R 1 890.' }], true);
check('next time the same tools are offered, the fix comes along', /Lessons from earlier tasks with these tools[\s\S]*read_file with path “prices\.txt” worked/.test(system(req)), system(req).slice(-400));

req = await ask(`Look up a lamp price: the starboard lamp, in @${key}`, [{ content: 'R 1 890.' }], true);
check('a skill waiting for approval is not used', !/A skill the user approved/.test(system(req)));

// 5. Approved: used, checked, recorded
await page(() => { showPage('learning'); return true; });
await until(() => document.querySelector('[data-skill="look-up-a-lamp-price"] [data-skill-status="approved"]'), 5000);
await shot('learning-2-waiting.png');
await page(() => { document.querySelector('[data-skill="look-up-a-lamp-price"] [data-skill-status="approved"]').click(); return true; });
check('Approve: the skill is in use', /In use/.test(await until(() => /In use/.test(document.querySelector('[data-skill="look-up-a-lamp-price"]')?.textContent || '') && document.querySelector('[data-skill="look-up-a-lamp-price"]').textContent, 5000) || ''));
check('…and the badge goes', !!(await until(() => !document.querySelector('#appNav [data-page="learning"] .nav-badge'), 3000)));
req = await ask(`Look up a lamp price: the starboard lamp, in @${key}`, [toolCall('read_file', { path: 'prices.txt' }), { content: 'The starboard lamp costs R 1 890.' }], true);
check('an approved skill that fits is given to the model, with its steps', /A skill the user approved fits this task: “Look up a lamp price”[\s\S]*1\. List the folder with list_files/.test(system(req)));
const answer = await page(() => activeChat().messages.filter(m => m.role === 'assistant').pop()?.content || '');
check('afterwards the app checks the steps: one was skipped (list_files)', /Skill check \(“Look up a lamp price”\):\*\* step 1 \(list_files\) was not done/.test(answer), answer.slice(-200));
check('…and keeps the record (0 of 1 worked)', await page(async () => { await renderLearning(); return /0 of 1 worked/.test(document.querySelector('[data-skill="look-up-a-lamp-price"]').textContent); }));
await ask(`Look up a lamp price: the anchor lamp, in @${key}`, [toolCall('list_files', { path: '' }), toolCall('read_file', { path: 'prices.txt' }), { content: 'R 1 450.' }], true);
check('done in full: no note, and the record says 1 of 2 worked', !/Skill check/.test(await page(() => activeChat().messages.filter(m => m.role === 'assistant').pop()?.content || '')) && await page(async () => { await renderLearning(); return /1 of 2 worked/.test(document.querySelector('[data-skill="look-up-a-lamp-price"]').textContent); }));

// 6. Editing on the page
await page(async () => { document.querySelector('[data-skill="look-up-a-lamp-price"] [data-skill-edit]').click(); for (let i = 0; i < 20 && !document.querySelector('[data-skill="look-up-a-lamp-price"] textarea').value; i++) await new Promise(r => setTimeout(r, 100)); const t = document.querySelector('[data-skill="look-up-a-lamp-price"] textarea'); t.value = t.value.replace('3. Give the price in rand.', '3. Give the price in rand.\n4. Say which file it came from.'); document.querySelector('[data-skill="look-up-a-lamp-price"] [data-skill-save]').click(); return true; });
check('the whole SKILL.md can be edited on the page', !!(await until(() => /Say which file it came from/.test(document.querySelector('[data-skill="look-up-a-lamp-price"]')?.textContent || ''), 5000)));
await page(async () => { $('#learnAddText').value = 'Give amounts in rand'; $('#learnAdd').requestSubmit(); return true; });
check('a rule can be added on the page', !!(await until(() => [...document.querySelectorAll('[data-lesson-text]')].some(i => i.value === 'Give amounts in rand'), 5000)));
await page(async () => { const i = [...document.querySelectorAll('[data-lesson-text]')].find(i => /British/.test(i.value)); i.value = 'Always answer in British English, briefly'; i.dispatchEvent(new Event('change')); return true; });
check('a rule can be changed in place (the file follows)', !!(await untilNode(() => /Always answer in British English, briefly/.test(fs.readFileSync(lessonsFile, 'utf8')))));
await page(async () => { const row = [...document.querySelectorAll('.learn-row')].find(r => /in rand/.test(r.querySelector('input').value)); row.querySelector('[data-lesson-del]').click(); return true; });
check('a rule can be deleted', !!(await untilNode(() => !/Give amounts in rand/.test(fs.readFileSync(lessonsFile, 'utf8')))));
await page(() => { showPage('learning'); return true; }); await wait(600); await shot('learning-3-page.png');
check('the switch-off button stops a skill being used', await page(async () => { document.querySelector('[data-skill="look-up-a-lamp-price"] [data-skill-status="off"]').click(); for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 150)); if (/Off/.test(document.querySelector('[data-skill="look-up-a-lamp-price"] .learn-tag')?.textContent || '')) return true; } return false; }));

// 7. Learning switched off
await page(async () => { await ollamaDesktop.setShell({ functions: { learning: false } }); shell.functions.learning = false; renderNav(); return true; });
check('switched off in Functions: gone from the menu', await page(() => !$('#appNav [data-page="learning"]')));
req = await ask('Never use exclamation marks.', [{ content: 'Okay.' }], true);
check('…no rules go to the model, and nothing new is learned', !/Rules the user gave you/.test(system(req)) && !/exclamation/.test(fs.readFileSync(lessonsFile, 'utf8')));
await page(async () => { await ollamaDesktop.setShell({ functions: { learning: true } }); shell.functions.learning = true; renderNav(); for (const f of await ollamaDesktop.folders.list()) await ollamaDesktop.folders.remove(f.id); for (const l of await ollamaDesktop.learning.lessons()) await ollamaDesktop.learning.removeLesson(l.id); for (const s of await ollamaDesktop.learning.skills()) await ollamaDesktop.learning.removeSkill(s.id); showPage('home'); return true; });

console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
