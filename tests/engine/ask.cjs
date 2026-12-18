// Run with: node tests/engine/ask.cjs   (see tests/README.md)
// The Ask engine (4.0, PLAN-4 phase 2): one index across desks, incremental refresh, keyword + meaning search fused,
// citations numbered once per turn, tools per desk, and "nothing found" said plainly. Test data only, on a temp folder.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ask = require(path.join(__dirname, '..', '..', 'electron', 'ask.cjs'));

(async () => {
  let failures = 0;
  const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); if (!ok) failures++; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-testdata-'));
  let now = 1_000_000, calls = { photos: 0, mail: 0 }, photoRows, embedOn = false, embedCalls = 0;
  photoRows = [
    { key: 'p:1', title: 'IMG_0001.jpg', text: 'Folder Sarah 2023 beach. People: Sarah. Tags: beach, sunset, sea. Camera Fujifilm X-T4. 2023-05-04', date: '2023-05-04', link: { type: 'photo', library: 'L1', rel: 'Sarah 2023/IMG_0001.jpg' } },
    { key: 'p:2', title: 'IMG_0002.jpg', text: 'Folder Sarah 2023 studio. People: Sarah. Tags: portrait, studio. 2023-06-01', date: '2023-06-01', link: { type: 'photo', library: 'L1', rel: 'Sarah 2023/IMG_0002.jpg' } },
    { key: 'p:3', title: 'DSC_0100.jpg', text: 'Folder Wedding Jones. People: Mark Jones. Tags: wedding, church. 2021-11-20', date: '2021-11-20', link: { type: 'photo', library: 'L1', rel: 'Wedding/DSC_0100.jpg' } }
  ];
  // A toy embedding: sea words share one number, other words are hashed into the rest, so meaning search can find
  // a photo by a word it does not contain.
  const SEA = new Set(['ocean', 'sea', 'beach', 'sunset']);
  const toy = (s) => { const v = new Array(32).fill(0); for (const w of String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) { if (SEA.has(w)) { v[0] += 1; continue; } let h = 0; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 31; v[1 + h] += 1; } return v; };
  ask.init({
    dataDir: dir, now: () => now,
    providers: {
      photos: async () => { calls.photos++; return photoRows; },
      mail: async () => { calls.mail++; return [{ key: 'm:1', title: 'Invoice 4411 overdue', text: 'From: Accounts <accounts@example.test>. Folder INBOX.', date: '2026-12-01', link: { type: 'mail', account: 'a1', folder: 'INBOX', uid: 7 } }]; },
      pc: async () => { throw new Error('readings not available in the test'); }
    },
    documents: async (q) => /geyser/i.test(q) ? [{ id: 'd1', title: 'House manual.pdf', text: 'The geyser timer is set for 05:00 to 07:00.', part: 2, link: { type: 'doc', id: 'd1' } }] : [],
    embed: { min: 0.5, model: () => embedOn ? 'toy-embed' : '', run: async (list) => { embedCalls++; return list.map(toy); } }
  });

  const r1 = await ask.refresh();
  check('first refresh indexes each desk', r1.photos?.added === 3 && r1.mail?.added === 1, JSON.stringify(r1));
  check('a desk that fails is recorded, the others still index', /not available/.test(ask.status().errors.pc || ''), JSON.stringify(ask.status().errors));
  await ask.refresh();
  check('a fresh desk is not read again', calls.photos === 1 && calls.mail === 1);
  now += ask.MAX_AGE.photos + 1;
  photoRows = [photoRows[0], { ...photoRows[1], text: photoRows[1].text + ' Rating 5 stars.' }];
  const r2 = await ask.refresh({ desks: ['photos'] });
  check('a stale desk is read again: one changed, one removed, one unchanged', r2.photos?.changed === 1 && r2.photos?.removed === 1 && r2.photos?.added === 0, JSON.stringify(r2));
  check('status counts per desk', ask.status().counts.photos === 2 && ask.status().counts.mail === 1, JSON.stringify(ask.status().counts));

  let hits = await ask.query('photos of Sarah from 2023');
  check('keyword search finds Sarah\'s photos first', hits[0]?.desk === 'photos' && /Sarah/.test(hits[0].link.rel || ''), JSON.stringify(hits.map(h => h.title)));
  check('stop words alone find nothing', (await ask.query('what is the')).length === 0);
  ask.upsert('pc', [{ key: 'pc:app:vs', title: 'Visual Studio Installer', text: 'Installed app Visual Studio Installer' }, { key: 'pc:app:ps', title: 'Adobe Photoshop 2026', text: 'Installed app Adobe Photoshop 2026' }]);
  hits = await ask.query('photos of Sarah in the studio');
  check('a weak match is cut: "studio" alone does not bring in Visual Studio, "photo" does not find Photoshop', hits.length && hits.every(h => h.desk === 'photos'), JSON.stringify(hits.map(h => h.title)));
  check('a desk word alone is not a match: no "Paris 2019" photo is offered', (await ask.query('photos from the Paris trip in 2019')).length === 0);
  ask.upsert('code', [{ key: 'c:1', title: 'code/src/invoice-parser.js', text: 'src invoice parser js // Reads supplier invoices' }, { key: 'c:2', title: 'code/files.md', text: 'files list files' }, ...[3, 4, 5, 6, 7, 8].map(i => ({ key: `c:${i}`, title: `code/util${i}.js`, text: `helpers for files and folders ${i}` }))]);
  ask.upsert('pc', [{ key: 'pc:app:vs', title: 'Visual Studio Installer', text: 'Installed app Visual Studio Installer' }, { key: 'pc:app:ps', title: 'Adobe Photoshop 2026', text: 'Installed app Adobe Photoshop 2026' }, { key: 'pc:app:fe', title: 'File Explorer', text: 'Installed app File Explorer files' }]);
  hits = await ask.query('which of my files reads invoices');
  check('a rare word outranks a common one: the invoice parser, not File Explorer', hits[0]?.key === 'c:1' && !hits.some(h => h.key === 'pc:app:fe' || /^c:[2-8]$/.test(h.key)), JSON.stringify(hits.map(h => h.key)));
  check('a question of only desk words still finds the desk', (await ask.query('what is installed on my pc')).some(h => h.desk === 'pc'));
  ask.forgetDesk('code');
  check('the PC app is still found when asked for', (await ask.query('is Visual Studio installed'))[0]?.key === 'pc:app:vs');
  check('a question that names a desk is read from that desk', JSON.stringify(ask.namedDesks('any emails from Sarah, or photos?')) === '["photos","mail"]' && ask.namedDesks('hello').length === 0);
  hits = await ask.query('overdue invoice', { desks: ['mail'] });
  check('a desk filter keeps to that desk', hits.length === 1 && hits[0].desk === 'mail' && hits[0].link.uid === 7);
  hits = await ask.query('when does the geyser run');
  check('documents are searched through the document index', hits.some(h => h.desk === 'documents' && /05:00/.test(h.snippet)));
  hits = await ask.query('ocean');
  check('without an embedding model, a word not in the text is not found', hits.length === 0);

  embedOn = true;
  const e = await ask.embedPending();
  check('rows are embedded with the installed model', e.done === 6 && e.left === 0, JSON.stringify(e));
  hits = await ask.query('ocean');
  check('meaning search finds the sea photo by "ocean"', hits[0]?.key === 'p:1', JSON.stringify(hits.map(h => h.key)));
  const before = embedCalls; await ask.embedPending();
  check('embedded rows are not embedded again', embedCalls === before);

  const context = {};
  const a = ask.cite(context, await ask.query('Sarah'));
  const b = ask.cite(context, await ask.query('Sarah studio'));
  check('citations are numbered once per turn', a[0].n === 1 && b.find(h => h.key === a[0].key)?.n === a[0].n && context.cites.length === new Set(context.cites.map(c => c.key)).size, JSON.stringify(context.cites.map(c => c.key)));
  const text = await ask.runTool('ask_mail', { query: 'invoice' }, context);
  check('a desk tool returns numbered items', /^\[\d+\] Mail · Invoice 4411 overdue/m.test(text), text);
  { const z = await ask.runTool('ask_mail', { query: 'zebra' }, context); check('nothing found is said plainly', /Nothing found in Mail/.test(z), z); }
  let threw = ''; try { await ask.runTool('ask_mail', { query: ' ' }, context); } catch (x) { threw = x.message; }
  check('an empty query is refused', /few words/.test(threw));
  const t = ask.tools(['photos', 'mail', 'nope']);
  check('one tool per desk that exists', t.length === 2 && t[0].function.name === 'ask_photos');
  check('the brief keeps answers to what was found', /Answer only from items the app found/.test(ask.brief([], ['Photos'])) && /nothing/.test(ask.brief([], ['Photos'])));

  const found = [{ desk: 'photos', title: 'IMG_0001.jpg', snippet: 'Folder Sarah 2023 beach', link: { rel: 'Sarah 2023/IMG_0001.jpg' } }, { desk: 'documents', title: 'House manual', snippet: 'geyser', link: {} }];
  check('a faithful answer passes the check', ask.check('Sarah at the beach is IMG_0001.jpg [1]; the geyser is in [2].', found).ok);
  check('a citation number that was not found is caught', !ask.check('See [3].', found).ok);
  check('a made-up item in the item format is caught', !ask.check('[1] Photos · Paris trip 2019 · Eiffel Tower', [found[1]]).ok && ask.check('[1] Photos · IMG_0001.jpg', found).ok);
  check('a file name no item has is caught', !ask.check('Your Paris photo is paris_001.jpg [1].', found).ok);
  check('the fallback says nothing was found, with the closest items', /found nothing about that in Photos/.test(ask.fallback([], ['Photos'])) && /\[1\] IMG_0001\.jpg/.test(ask.fallback(found, ['Photos'])));
  ask.forgetDesk('mail');
  check('a desk can be forgotten', ask.status().counts.mail === 0 && !(await ask.query('invoice')).some(h => h.desk === 'mail'));
  ask.close();
  ask.init({ dataDir: dir, providers: {}, now: () => now });
  check('the index survives a restart', ask.status().counts.photos === 2 && ask.status().fresh.photos > 0);
  ask.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
