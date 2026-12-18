// 4.0 (PLAN-4 phase 7): site and system tests. You write the steps (or Overwatch drafts them from your words and
// you check them); they run in the built-in browser and each step is reported as passed or failed, with a picture.
// Only the sites the steps open: a page that leads elsewhere stops the test. Steps, one per line:
//   open https://example.com/signup        go to a page (its site becomes allowed for this test)
//   click "Sign up"                        a button or link, by its words or label
//   type "ann@example.test" into "Email"   a field, by its label or placeholder
//   expect "Welcome"                       the page shows these words
//   expect no "Error"                      the page does not show them
//   wait 2                                 seconds (at most 30)
const fs = require('node:fs');
const path = require('node:path');

const STEP = [
  [/^open\s+(\S+)$/i, (m) => ({ op: 'open', url: m[1] })],
  [/^click\s+"([^"]+)"$/i, (m) => ({ op: 'click', label: m[1] })],
  [/^type\s+"([^"]*)"\s+into\s+"([^"]+)"$/i, (m) => ({ op: 'type', text: m[1], label: m[2] })],
  [/^expect\s+no\s+"([^"]+)"$/i, (m) => ({ op: 'expectNo', text: m[1] })],
  [/^expect\s+"([^"]+)"$/i, (m) => ({ op: 'expect', text: m[1] })],
  [/^wait\s+(\d+(?:\.\d+)?)$/i, (m) => ({ op: 'wait', seconds: Math.min(30, Number(m[1])) })]
];
function parse(text) {
  const steps = [], errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const hit = STEP.map(([re, f]) => { const m = line.match(re); return m && f(m); }).find(Boolean);
    if (!hit) { errors.push(`Line ${i + 1}: "${line.slice(0, 60)}" is not a step I know (open, click, type … into, expect, expect no, wait).`); return; }
    if (hit.op === 'open') { try { const u = new URL(/^https?:\/\//i.test(hit.url) ? hit.url : `https://${hit.url}`); if (!/^https?:$/.test(u.protocol)) throw 0; hit.url = u.href; } catch { errors.push(`Line ${i + 1}: "${hit.url}" is not a web address.`); return; } }
    steps.push({ ...hit, line: i + 1, source: line });
  });
  if (steps.length && steps[0].op !== 'open') errors.push('The first step must open a page.');
  if (steps.length > 60) errors.push('At most 60 steps in one test.');
  return { steps, errors };
}
const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };

// driver: { open(url), url(), text(), click(label), type(label, text), shot() }. Stops at the first failed step.
async function run(steps, driver, { wait = (ms) => new Promise(r => setTimeout(r, ms)), onStep } = {}) {
  const allowed = new Set(steps.filter(s => s.op === 'open').map(s => hostOf(s.url)));
  const results = [];
  const started = Date.now();
  for (const s of steps) {
    const t0 = Date.now();
    let ok = true, note = '';
    try {
      if (s.op === 'open') await driver.open(s.url);
      else if (s.op === 'click') await driver.click(s.label);
      else if (s.op === 'type') await driver.type(s.label, s.text);
      else if (s.op === 'wait') await wait(s.seconds * 1000);
      else if (s.op === 'expect' || s.op === 'expectNo') {
        let seen = false;
        for (let t = 0; t <= 5000; t += 500) { seen = String(await driver.text()).toLowerCase().includes(s.text.toLowerCase()); if (seen === (s.op === 'expect')) break; await wait(500); }
        if (s.op === 'expect' && !seen) { ok = false; note = `"${s.text}" is not on the page.`; }
        if (s.op === 'expectNo' && seen) { ok = false; note = `"${s.text}" is on the page.`; }
      }
      const at = await driver.url();
      if (ok && at && !/^(about|data):/.test(at) && !allowed.has(hostOf(at))) { ok = false; note = `The page went to ${hostOf(at)}, which this test does not open. Stopped.`; }
    } catch (e) { ok = false; note = String(e?.message || e).slice(0, 300); }
    const shot = await driver.shot().catch(() => null);
    const r = { line: s.line, step: s.source, ok, note, ms: Date.now() - t0, shot };
    results.push(r); onStep?.(r);
    if (!ok) break;
  }
  const passed = results.length === steps.length && results.every(r => r.ok);
  return { passed, results, ms: Date.now() - started, at: new Date().toISOString(), skipped: steps.length - results.length };
}

// In the page: find a control by its words, label, placeholder or name (exact first, then containing).
const FIND = (label, want) => String.raw`(() => {
  const label = ${JSON.stringify(label)}.toLowerCase().trim(), want = ${JSON.stringify(want)};
  const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const sel = want === 'field' ? 'input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,select,[contenteditable=true],[contenteditable=""]' : 'button,a[href],input[type=submit],input[type=button],[role=button],[role=link],[role=tab],summary,label';
  const words = (el) => { const id = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); return [el.getAttribute('aria-label'), el.labels && el.labels[0] && el.labels[0].innerText, id && id.innerText, el.placeholder, el.name, el.value && want !== 'field' ? el.value : '', want !== 'field' ? el.innerText : '', el.title].filter(Boolean).map(x => String(x).replace(/\s+/g, ' ').trim().toLowerCase()); };
  const els = [...document.querySelectorAll(sel)].filter(seen);
  const el = els.find(e => words(e).some(w => w === label)) || els.find(e => words(e).some(w => w.includes(label)));
  if (!el) return { found: false };
  if (want === 'field' && (el.type === 'password' || /cc-|card|cvc|cvv/i.test(el.autocomplete || '')) && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$|\.(localhost|test)(:\d+)?$/i.test(location.host)) return { found: true, refused: 'Password and card fields are typed by you, except on a site on this computer (localhost or .test).' };
  window.__ocTarget = el; el.scrollIntoView({ block: 'center' });
  return { found: true };
})()`;
const CLICK = `(() => { const el = window.__ocTarget; if (!el) return false; el.click(); return true; })()`;
const TYPE = (text) => String.raw`(() => { const el = window.__ocTarget; if (!el) return false; el.focus(); const v = ${JSON.stringify(text)};
  if (el.isContentEditable) { el.innerText = v; } else { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); }
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;

// Saved tests (name, steps, last result without pictures).
let file = '';
function init({ dataDir }) { file = path.join(dataDir, 'site-tests.json'); }
const saved = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
function save(t) {
  const name = String(t.name || '').trim().slice(0, 80); if (!name) throw new Error('Give the test a name.');
  const { errors } = parse(t.steps); if (errors.length) throw new Error(errors[0]);
  const list = saved().filter(x => x.name.toLowerCase() !== name.toLowerCase());
  list.push({ name, steps: String(t.steps), last: t.last || null }); fs.writeFileSync(file, JSON.stringify(list, null, 1)); return list;
}
function remember(name, result) { const list = saved(); const x = list.find(t => t.name === name); if (x) { x.last = { passed: result.passed, at: result.at, failed: result.results.find(r => !r.ok)?.step || '' }; fs.writeFileSync(file, JSON.stringify(list, null, 1)); } }
function remove(name) { const list = saved().filter(x => x.name !== name); fs.writeFileSync(file, JSON.stringify(list, null, 1)); return list; }

// Overwatch drafts steps from your words; you check them before running.
const DRAFT_RULES = `Turn the user's description of a website test into steps, one per line, using only:\nopen <full address>\nclick "<button or link words>"\ntype "<text>" into "<field label or placeholder>"\nexpect "<words on the page>"\nexpect no "<words>"\nwait <seconds>\nStart with open. Use only addresses the user gave. Use made-up test values (like test@example.test), never real passwords. Reply with the steps only.`;

module.exports = { init, parse, run, FIND, CLICK, TYPE, saved, save, remember, remove, DRAFT_RULES, hostOf };
