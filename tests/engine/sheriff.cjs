// The Sheriff: one decision per message (apps, this PC, memory, photos, vision, data), and its record of
// how each model did, which steers Auto. Run with: node tests/engine/sheriff.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sheriff = require('../../electron/sheriff.cjs');
const sysinfo = require('../../electron/sysinfo.cjs');
const memory = require('../../electron/memory.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-sheriff-'));
  const apps = { appRequested: async (t) => /\bopen (\w+)/i.test(t) ? (/notepad/i.test(t) ? { name: 'Notepad' } : { asked: t.match(/\bopen (\w+)/i)[1], notFound: true }) : null };
  sheriff.init({ dataDir: dir, apps, sysinfo, memory });

  let r = await sheriff.decide({ text: 'hello there' });
  check('plain chat is "chat" and needs no tools', r.intents.join() === 'chat' && !r.needsTools, JSON.stringify(r));
  r = await sheriff.decide({ text: 'please open notepad', screenActionsOn: true });
  check('opening an app is found, and needs tools when screen actions are on', r.intents.includes('open-app') && r.appAsk.name === 'Notepad' && r.needsTools);
  r = await sheriff.decide({ text: 'please open notepad', screenActionsOn: false });
  check('…but not tools when screen actions are off', !r.needsTools);
  r = await sheriff.decide({ text: 'open zzzapp', screenActionsOn: true });
  check('an app that is not installed needs no tools', r.intents.includes('open-app') && !r.needsTools && /not installed/.test(r.why.join()));
  r = await sheriff.decide({ text: "what's the weather in Kimberley tomorrow" });
  check('3.12: weather is no longer a job of its own', !r.intents.includes('weather') && !('weather' in r), JSON.stringify(r.intents));
  r = await sheriff.decide({ text: 'how much free disk space do I have' });
  check('a question about this PC', r.system && r.intents.includes('this-pc'));
  r = await sheriff.decide({ text: 'Remember that my daughter is called Mia', memoryOn: true });
  check('something to remember', !!r.memoryOffer && r.intents.includes('memory'), JSON.stringify(r.memoryOffer));
  r = await sheriff.decide({ text: 'Remember that my daughter is called Mia', memoryOn: false });
  check('…not when memory is off', !r.memoryOffer);
  r = await sheriff.decide({ text: 'find the duplicates', photoLibrary: true });
  check('a photo library attached means photo work with tools', r.photos && r.needsTools && r.intents.includes('photos'));
  r = await sheriff.decide({ text: 'sort the photos in D:\\Shoots by genre' });
  check('photo work on a named folder is found without a library', r.photos);
  r = await sheriff.decide({ text: 'what a nice photo' });
  check('just mentioning a photo is not photo work', !r.photos);
r = await sheriff.decide({ text: 'Analyze the images in this folder', workspace: true });
check('"analyze the images in this folder" is photo work, with tools', r.photos && r.needsTools);
r = await sheriff.decide({ text: 'describe this image', images: 1 });
check('describing an image sent in the chat is not photo-library work', !r.photos);
  r = await sheriff.decide({ text: 'what is this', images: 1 });
  check('an attached image is vision', r.intents.includes('vision'));
  r = await sheriff.decide({ text: 'how much disk space is free', prime: true });
  check('a warm-up message decides nothing', r.intents.length === 0 && !r.system);
  r = await sheriff.decide({ text: 'open notepad', scheduled: true, screenActionsOn: true });
  check('a scheduled task never opens apps', !r.appAsk);

  // The record steers Auto.
  check('no history, no bias', Object.keys(sheriff.bias(['photos'])).length === 0);
  for (let i = 0; i < 4; i++) sheriff.record({ intents: ['photos'], model: 'bad:1b', ms: 900, tps: 30, ok: false, error: 'tool error' });
  for (let i = 0; i < 4; i++) sheriff.record({ intents: ['photos'], model: 'good:8b', ms: 2000, tps: 20, ok: true });
  for (let i = 0; i < 2; i++) sheriff.record({ intents: ['photos'], model: 'new:4b', ms: 2000, tps: 50, ok: true });
  const b = sheriff.bias(['photos']);
  check('a model that keeps failing loses points', b['bad:1b'] < -5, JSON.stringify(b));
  check('a model that works gains a little', b['good:8b'] > 1 && b['good:8b'] <= 3, JSON.stringify(b));
  check('too little history changes nothing', !('new:4b' in b));
  check('history of one job does not move another', Object.keys(sheriff.bias(['email'])).length === 0);
  const s = sheriff.summary();
  check('summary per model', s.find(x => x.model === 'good:8b')?.okPercent === 100 && s.find(x => x.model === 'bad:1b')?.okPercent === 0, JSON.stringify(s));
  check('recent decisions, newest first', sheriff.recent(3)[0].model === 'new:4b');

  // Auto uses the bias.
  const models = require('../../electron/models.cjs');
  check('Auto adds the bias to its score', /analysis\.bias\?\.\[e\.name\]/.test(fs.readFileSync(path.join(__dirname, '../../electron/models.cjs'), 'utf8')) && typeof models.choose === 'function');

  // ---------- 1.23.0: the brief and spending fewer tokens ----------
  // The brief: kind of work, steps in order, tools, what is attached, the answer's shape.
  let b1 = sheriff.brief({ text: 'what is the capital of France', route: { intents: ['chat'], why: [] }, analysis: { complexity: 0 } });
  check('brief for a plain question: one line, answer directly and briefly (under 50 tokens)', /^Brief \(from the app; do not repeat it\): a plain question\. Answer directly/.test(b1) && /short and direct/.test(b1) && !b1.includes('\n') && sheriff.estTokens(b1) < 50, b1);
  b1 = sheriff.brief({ text: 'Analyze the images in this folder', route: { intents: ['photos', 'project-folder'], why: ['asks to work on a photo folder'], photos: true }, analysis: { complexity: 1 }, toolNames: ['photos_scan', 'photos_tag'], attached: { folder: 'Pictures', files: 5400, photoFolder: true } });
  const steps = b1.split('\n').filter(l => /^- Step \d/.test(l));
  check('brief for photo work on a folder: scan, tag, then answer from the results, in that order', steps.length === 3 && /catalogue/.test(steps[0]) && /photos_scan.*photos_tag/.test(steps[1]) && /Do not guess from file names/.test(steps[2]), steps.join(' | '));
  check('…names the folder, its size and the tools', /folder "Pictures" \(5400 files\)/.test(b1) && /Tools for this message: photos_scan, photos_tag/.test(b1), b1);
  check('…and gives no file-tool steps on a photo turn', !/file tools/.test(b1));
  b1 = sheriff.brief({ text: 'what does the login function do?', route: { intents: ['project-folder'], why: [] }, analysis: { complexity: 1 }, toolNames: ['list_files', 'read_file'], attached: { folder: 'app', files: 40 } });
  check('brief for a question about a folder: read, do not edit', /question about the attached folder, not a change/.test(b1) && /Do not edit/.test(b1), b1);
  b1 = sheriff.brief({ text: 'fix the bug in login.js', route: { intents: ['project-folder'], why: [] }, analysis: { complexity: 2, reasoning: true }, toolNames: ['read_file', 'edit_file'] });
  check('brief for a change: read first, then change, with approval; structured answer', /read the relevant files first, then make the change/.test(b1) && /approval/.test(b1) && /clear structure/.test(b1), b1);
  b1 = sheriff.brief({ text: 'and the D drive?', prevText: 'How much space is left on my C drive?', route: { intents: ['this-pc'], why: ['asks about this computer'] }, analysis: {} });
  check('brief for a follow-up names the question it follows', /follows on from the previous question: "How much space is left on my C drive\?"/.test(b1) && /figures about this computer/.test(b1), b1);
  b1 = sheriff.brief({ text: 'describe it', route: { intents: ['vision'] }, voice: true, attached: { images: 1 } });
  check('brief for an image, spoken: what is visible, brief spoken answer', /actually visible/.test(b1) && /spoken sentences/.test(b1) && /1 image/.test(b1));
  const pasted = 'Here is the log from last night:\n' + Array.from({ length: 60 }, (_, i) => `[12:${String(i).padStart(2, '0')}] worker ${i} finished batch ok`).join('\n') + '\nWhy did the run take twice as long as usual?';
  b1 = sheriff.brief({ text: pasted, route: { intents: ['chat'] } });
  check('brief for a long pasted message pulls out the actual question', /What is asked: "Why did the run take twice as long as usual\?"/.test(b1), b1.split('\n')[1]);
  check('the brief stays compact (under 250 tokens even for photo work)', sheriff.estTokens(sheriff.brief({ text: 'Analyze the images in this folder', route: { intents: ['photos', 'project-folder'], why: ['x'], photos: true }, toolNames: ['photos_overview', 'photos_scan', 'photos_duplicates', 'photos_tag', 'photos_search', 'photos_sort', 'photos_move_duplicates'], attached: { folder: 'P', files: 9, photoFolder: true } })) < 250);
  check('change words are recognised; questions are not changes', sheriff.wantsChanges('please fix the header') && sheriff.wantsChanges('Create a README') && !sheriff.wantsChanges('what does this file do?') && !sheriff.wantsChanges('explain the folder layout'));
  check('tidy removes invisible characters and blank-line runs, keeps the words', sheriff.tidy('  hello​ world \r\n\r\n\r\n\r\nbye  ') === 'hello world\n\nbye');

  b1 = sheriff.brief({ text: 'What were total sales per month?', route: { intents: ['data'], why: [] }, analysis: {}, toolNames: ['run_sql', 'make_chart'] });
  check('brief for a data question: one line, no tools named (the data instructions already cover it)', /a question about the attached data/.test(b1) && !b1.includes('\n') && !/make_chart|run_sql/.test(b1), b1);

  // The folder's file list: a summary with the relevant paths, not every path.
  const many = Array.from({ length: 5400 }, (_, i) => ({ path: `Unsorted/${2015 + (i % 4)}/${i % 3 ? 'portrait' : 'wedding'}/IMG_${String(i).padStart(4, '0')}.jpg` }));
  many.push({ path: 'Unsorted/2017/portrait/notes-portrait-session.txt' });
  const idx = sheriff.fileIndex(many, 'what is in the portrait session notes?');
  check('a big folder is summarised: counts per folder and type, at most 120 paths', /5,401 files/.test(idx.text) && /By folder: Unsorted\/2017\/ 1,351, Unsorted\/2015\/ 1,350/.test(idx.text) && /\.jpg 5,400/.test(idx.text) && idx.text.split('\n').length <= 122, idx.text.slice(0, 160));
  check('…the paths that match the request come first', idx.text.split('\n')[2] === 'Unsorted/2017/portrait/notes-portrait-session.txt', idx.text.split('\n')[2]);
  check(`…and it is far smaller (${sheriff.estTokens(idx.text).toLocaleString()} tokens instead of ${Math.round(idx.full / 4).toLocaleString()})`, idx.text.length < idx.full / 10);
  check('a small folder is still listed in full', sheriff.fileIndex([{ path: 'a.js' }, { path: 'b.js' }]).text === 'a.js\nb.js');

  // Earlier turns: the latest stay word for word; older long answers and files are shortened; overflow is left out.
  const longAnswer = 'Long answer. '.repeat(400);
  const file = '<file name="report.csv">\n' + 'row,1,2,3\n'.repeat(900) + '\n</file>';
  const hist = [];
  for (let i = 0; i < 8; i++) { hist.push({ role: 'user', content: `question ${i}${i === 1 ? '\n\n' + file : ''}` }); hist.push({ role: 'assistant', content: `answer ${i}: ${longAnswer}` }); }
  hist.push({ role: 'user', content: 'latest question' });
  const before = hist.reduce((n, m) => n + m.content.length, 0);
  const t1 = sheriff.trimHistory(hist, { numCtx: 32768 });
  const after = t1.messages.reduce((n, m) => n + m.content.length, 0);
  check('older long answers are shortened, with a note', /earlier answer shortened by the app/.test(t1.messages[1].content) && t1.messages[1].content.length < 1000);
  check('an older attached file is cut to its start, with a note', /file shortened by the app/.test(t1.messages[2].content) && t1.messages[2].content.length < 1600);
  check('the latest four turns stay word for word', t1.messages.slice(-7).every((m, i) => m.content === hist.slice(-7)[i].content));
  check(`history: ${Math.round(before / 4).toLocaleString()} → ${Math.round(after / 4).toLocaleString()} tokens`, after < before * 0.6 && t1.savedChars === before - after, t1.savedChars);
  const t2 = sheriff.trimHistory(hist, { numCtx: 8192 });
  check('when the window would overflow, the oldest messages are left out with a note, never the latest question', t2.dropped > 0 && /left out to fit the context window/.test(t2.messages[0].content) && t2.messages.at(-1).content === 'latest question' && t2.messages.reduce((n, m) => n + sheriff.estTokens(m.content), 0) <= 8192 * 0.55 + 50, `${t2.dropped} dropped`);
  check('a short chat is not touched', sheriff.trimHistory([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'how are you' }]).savedChars === 0);

  // 3.12: specialists are gone; follow-ons are still recognised.
  check('a follow-on is recognised; a new question is not', sheriff.followsOn('and what about edge cases?') && sheriff.followsOn('can you explain it again') && !sheriff.followsOn('What is the capital of France?'));

  // The record keeps tokens and savings.
  sheriff.record({ intents: ['chat'], model: 'tok:1b', ms: 500, tps: 40, ok: true, promptTokens: 1200, outTokens: 80, savedChars: 4000 });
  check('tokens read, written and saved are recorded', sheriff.recent(1)[0].promptTokens === 1200 && sheriff.recent(1)[0].outTokens === 80 && sheriff.summary().find(x => x.model === 'tok:1b')?.savedChars === 4000, JSON.stringify(sheriff.recent(1)[0]));
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
