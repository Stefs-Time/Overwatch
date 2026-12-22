// What the assistant remembers: spotting facts to offer (and not offering everything), storing, and the prompt.
// Run with: node tests/engine/memory.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mem = require('../../electron/memory.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 170)}` : ''}`); if (!ok) failed++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-memory-'));
  await mem.init(dir);
  for (const [text, expect] of [
    ['Please remember that I take my coffee black.', 'I take my coffee black'],
    ['Remember my car is a blue Polo', 'My car is a blue Polo'],
    ['Hi, my name is Jordan and I need help with a budget', 'My name is Jordan'],
    ['You can call me Jordan.', 'Call me Jordan'],
    ['I live in Cape Town, so use rand.', 'I live in Cape Town'],
    ['I work as a data analyst.', 'I work as a data analyst'],
    ['I am allergic to peanuts.', 'I am allergic to peanuts'],
    ['My dog is called Max and he is loud', 'My dog is Max'],
    ['I prefer short answers with bullet points.', 'I prefer short answers with bullet points']
  ]) { const p = mem.propose(text); check(`offers: "${text.slice(0, 40)}"`, p?.kind === 'remember' && p.text === expect, p?.text); }

  for (const text of [
    'What is the capital of France?',
    'Your name is Pixie.',
    'Do you remember what I said yesterday?',
    'Can you remember that for me?',
    'I live in hope that this works?',
    'Write a story where the hero says "my name is Bond".?',
    'Summarise this <file name="cv.txt">\nMy name is Jane Doe. I live in Kimberley.\n</file>'
  ]) check(`does not offer: "${text.slice(0, 45)}"`, mem.propose(text) === null, JSON.stringify(mem.propose(text)));

  let list = await mem.add('I live in Cape Town');
  check('saved after approval', list.length === 1 && list[0].text === 'I live in Cape Town');
  check('not offered again once saved', mem.propose('I live in Cape Town.') === null);
  list = await mem.add('i live in cape town');
  check('the same thing twice is kept once', list.length === 1);
  await mem.add('I prefer short answers');
  check('the prompt lists what was saved, newest first', /^What you know about the user/.test(mem.promptText()) && mem.promptText().indexOf('short answers') < mem.promptText().indexOf('Cape Town'), mem.promptText().split('\n').slice(1).join(' | '));
  const forget = mem.propose('Please forget where I live.');
  check('"forget where I live" offers to delete that fact', forget?.kind === 'forget' && /Cape Town/.test(forget.text), JSON.stringify(forget));
  list = await mem.update(list[0].id, 'I live in Stellenbosch');
  check('a fact can be changed', list[0].text === 'I live in Stellenbosch');
  await mem.init(dir);
  check('kept after a restart', mem.list().length === 2);
  list = await mem.remove(mem.list()[0].id);
  check('a fact can be deleted', list.length === 1);
  list = await mem.clear();
  check('forget everything', list.length === 0 && mem.promptText() === '');
  let refused = '';
  try { await mem.add(' '); } catch (e) { refused = e.message; }
  check('an empty fact is refused', /Write what/.test(refused));
  // 4.1 beta 6: the list asked for while a fact is being saved (the Settings page does this) must not lose it.
  // Twenty rounds, the list asked for again and again while each save is under way.
  let lost = 0;
  for (let round = 0; round < 20; round++) {
    await mem.clear();
    let done = false; const adding = mem.add(`I live in town number ${round}`).then(() => { done = true; });
    while (!done) { mem.list(); await new Promise(r => setImmediate(r)); }
    await adding;
    const both = await mem.add('I like rooibos tea');
    if (both.length !== 2 || !/town number/.test(fs.readFileSync(path.join(mem.folder(), 'MEMORY.md'), 'utf8'))) lost++;
  }
  check('a list asked for during a save loses nothing', lost === 0, `${lost} of 20 rounds lost a fact`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
