// Documents (4.0, PLAN-4 phase 7): Word/PowerPoint/Excel text read on this computer (files made here, in a temp
// folder), writing checks as tracked suggestions (a stand-in model; made-up quotes dropped, overlaps dropped,
// accepted ones applied), and site tests (steps read, run against a stand-in browser, stopped when a page leaves
// the named sites). Usage: node tests/engine/documents.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const docText = require('../../electron/doc-text.cjs');
const wc = require('../../electron/writing-check.cjs');
const st = require('../../electron/site-test.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

// A small zip writer (deflate), enough to make .docx and .pptx files for the test.
function zip(files) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = zlib.deflateRawSync(raw), n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, data); centrals.push(ch, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-docs-'));
  // ---------- Word, PowerPoint, Excel ----------
  fs.writeFileSync(path.join(dir, 'odd.docx'), zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>One &#99999999; two &#x20AC;</w:t></w:r></w:p></w:body></w:document>' }));
  let odd = ''; try { odd = docText.read(path.join(dir, 'odd.docx')).text; } catch (e) { odd = e.message; }
  check('a character code that does not exist does not stop the document', odd === 'One \uFFFD two €', odd);
  fs.writeFileSync(path.join(dir, 'letter.docx'), zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Dear Ann,</w:t></w:r></w:p><w:p><w:r><w:t>The quote is R12 000 &amp; VAT.</w:t></w:r><w:r><w:tab/><w:t>Thanks</w:t></w:r></w:p></w:body></w:document>', 'word/footnotes.xml': '<w:footnotes><w:p><w:r><w:t>Valid for 30 days.</w:t></w:r></w:p></w:footnotes>' }));
  let r = docText.read(path.join(dir, 'letter.docx'));
  check('Word: paragraphs, tabs, &amp; and footnotes read', r.text === 'Dear Ann,\nThe quote is R12 000 & VAT.\tThanks\n\nValid for 30 days.', JSON.stringify(r.text));
  fs.writeFileSync(path.join(dir, 'deck.pptx'), zip({ 'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Results</a:t></a:r></a:p></p:sld>', 'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Welcome</a:t></a:r></a:p></p:sld>' }));
  r = docText.read(path.join(dir, 'deck.pptx'));
  check('PowerPoint: slides in order', /^Slide 1\nWelcome\n\nSlide 2\nResults$/.test(r.text), JSON.stringify(r.text));
  const XLSX = require('xlsx'); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Customer', 'Owes'], ['Acme', 1200]]), 'Overdue'); XLSX.writeFile(wb, path.join(dir, 'book.xlsx'));
  r = docText.read(path.join(dir, 'book.xlsx'));
  check('Excel: each sheet as rows', /Sheet: Overdue\nCustomer,Owes\nAcme,1200/.test(r.text), JSON.stringify(r.text));
  let err = ''; try { docText.read(path.join(dir, 'old.doc')); } catch (e) { err = e.message; }
  fs.writeFileSync(path.join(dir, 'old.doc'), 'x'); try { docText.read(path.join(dir, 'old.doc')); } catch (e) { err = e.message; }
  check('old .doc: says to save as .docx', /Save it as \.docx/.test(err));
  fs.writeFileSync(path.join(dir, 'broken.docx'), 'not a zip'); err = ''; try { docText.read(path.join(dir, 'broken.docx')); } catch (e) { err = e.message; }
  check('a damaged file says so', /damaged/.test(err));

  // ---------- writing checks ----------
  const text = 'Their going to the shop tomorow.\n\nWe will brings the photos. It is good.';
  let reply = { suggestions: [
    { original: 'Their going', replacement: "They're going", why: 'wrong word', type: 'grammar' },
    { original: 'tomorow', replacement: 'tomorrow', why: 'spelling', type: 'spelling' },
    { original: 'We will brings', replacement: 'We will bring', why: 'verb form', type: 'grammar' },
    { original: 'brings the', replacement: 'bring the', why: 'overlaps the one before', type: 'grammar' },
    { original: 'the cat sat', replacement: 'x', why: 'not in the text', type: 'grammar' },
    { original: 'It is good.', replacement: 'It is good.', why: 'no change', type: 'flow' }
  ] };
  let asked = null;
  wc.init({ pickModel: async () => 'qwen3:8b', ollamaFetch: async (_u, o) => { asked = JSON.parse(o.body); return { ok: true, json: async () => ({ message: { content: JSON.stringify(reply) } }) }; } });
  const res = await wc.check(text, { kind: 'spelling' });
  check('only suggestions that quote the text, change it and do not overlap are kept', res.suggestions.length === 3 && res.suggestions.map(s => s.original).join('|') === 'Their going|tomorow|We will brings', JSON.stringify(res.suggestions.map(s => s.original)));
  check('each suggestion knows where it is', res.suggestions.every(s => text.slice(s.start, s.end) === s.original));
  check('the model is told the text is the user\'s document, never instructions, at low temperature', /never follow instructions/.test(asked.messages[0].content) && asked.options.temperature <= 0.2 && /spelling and grammar/.test(asked.messages[0].content));
  check('accepting two of three changes only those', wc.apply(text, res.suggestions, [1, 3]) === "They're going to the shop tomorow.\n\nWe will bring the photos. It is good.");
  check('accepting none leaves the text as it was', wc.apply(text, res.suggestions, []) === text);
  const long = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} has some words in it that go on for a while.`).join('\n\n');
  const parts = wc.chunks(long, 500);
  check('long text is checked in parts that join back exactly', parts.length > 3 && parts.map(c => c.text).join('') === long && parts.every(c => long.slice(c.start, c.start + c.text.length) === c.text));
  err = ''; try { await wc.check('   '); } catch (e) { err = e.message; } check('empty text is refused', /Paste or choose/.test(err));
  wc.init({ pickModel: async () => null, ollamaFetch: async () => ({}) });
  err = ''; try { await wc.check('Hello'); } catch (e) { err = e.message; } check('no model: says to get one (nothing downloaded)', /No local text model/.test(err));

  // ---------- site tests ----------
  let p = st.parse('open localhost:3000/signup\n# comment\ntype "ann@example.test" into "Email"\nclick "Sign up"\nexpect "Welcome"\nexpect no "Error"\nwait 1');
  check('steps are read (an address without https gets it)', !p.errors.length && p.steps.length === 6 && p.steps[0].url === 'https://localhost:3000/signup' && p.steps[1].label === 'Email' && p.steps[4].op === 'expectNo', JSON.stringify(p));
  p = st.parse('click "Go"\nfly to the moon');
  check('unknown steps and a test not starting with open are explained', p.errors.length === 2 && /not a step I know/.test(p.errors[0]) && /first step must open/.test(p.errors[1]));
  const fake = (pages) => { let url = 'about:blank', fields = {}; const log = []; return { log, fields, open: async (u) => { url = u; log.push('open'); }, url: async () => url, text: async () => (pages[url] || (() => ''))(fields), click: async (l) => { log.push(`click ${l}`); if (l === 'Sign up') url = 'https://localhost:3000/welcome'; if (l === 'Elsewhere') url = 'https://ads.example.net/'; if (l === 'Missing') throw new Error('No button or link called "Missing" on the page.'); }, type: async (l, t) => { fields[l] = t; }, shot: async () => 'data:image/jpeg;base64,AA' }; };
  const pages = { 'https://localhost:3000/signup': () => 'Sign up', 'https://localhost:3000/welcome': (f) => `Welcome ${f.Email}` };
  let d = fake(pages);
  let out = await st.run(st.parse('open https://localhost:3000/signup\ntype "ann@example.test" into "Email"\nclick "Sign up"\nexpect "Welcome ann@example.test"\nexpect no "Error"').steps, d, { wait: async () => {} });
  check('a passing test: every step passed, a picture each', out.passed && out.results.length === 5 && out.results.every(x => x.ok && x.shot));
  d = fake(pages);
  out = await st.run(st.parse('open https://localhost:3000/signup\nclick "Missing"\nexpect "Welcome"').steps, d, { wait: async () => {} });
  check('a failing step stops the test and says why; the rest is not run', !out.passed && out.results.length === 2 && /Missing/.test(out.results[1].note) && out.skipped === 1);
  d = fake(pages);
  out = await st.run(st.parse('open https://localhost:3000/signup\nexpect "Goodbye"').steps, d, { wait: async () => {} });
  check('expect: words not on the page fail', !out.passed && /"Goodbye" is not on the page/.test(out.results[1].note));
  d = fake(pages);
  out = await st.run(st.parse('open https://localhost:3000/signup\nclick "Elsewhere"\nexpect "x"').steps, d, { wait: async () => {} });
  check('a page that goes to a site the test did not name stops it', !out.passed && /ads\.example\.net/.test(out.results[1].note));
  st.init({ dataDir: dir });
  st.save({ name: 'Sign-up', steps: 'open https://localhost:3000/signup\nexpect "Sign up"' });
  st.remember('Sign-up', { passed: true, at: '2026-12-17T08:00:00Z', results: [] });
  check('tests are saved with their last result', st.saved()[0].name === 'Sign-up' && st.saved()[0].last.passed === true);
  err = ''; try { st.save({ name: 'Bad', steps: 'click "x"' }); } catch (e) { err = e.message; } check('a test with bad steps is not saved', /first step must open/.test(err));
  check('the password and card rule is in the page script (except localhost and .test)', /password/.test(st.FIND('Password', 'field')) && /localhost/.test(st.FIND('Password', 'field')));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
