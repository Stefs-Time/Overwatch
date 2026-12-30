// 4.1 (PLAN-5 phase 2): small helpers that save the owner clicks, all on this computer.
//   - ics: a calendar file for a date or a bill found in mail, opened with the owner's own calendar app.
//   - saveAttachments: attachments written to a folder the owner chose. They are downloaded content, so they are
//     never opened or run here: files that can run code are refused, and every saved file is marked as coming from
//     the internet (Windows' Mark of the Web), so Windows warns before anything in it runs.
//   - snippets: short texts the owner reuses in emails ("Our banking details are on the invoice…").
const fs = require('node:fs');
const path = require('node:path');
const safe = require('./safe-file.cjs');   // 5.0: written in one go; a damaged file is put aside, never replaced silently
const crypto = require('node:crypto');
const { RISKY_ATTACH } = require('./mail-checks.cjs');

// ---------- calendar ----------
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// RFC 5545 lines are folded at 75 octets.
const fold = (line) => { const out = []; let s = line; while (Buffer.byteLength(s) > 75) { let n = 75; while (Buffer.byteLength(s.slice(0, n)) > 75 || /[\uD800-\uDBFF]$/.test(s.slice(0, n))) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n); } out.push(s); return out.join('\r\n'); };
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// R 1 845.60: a space between thousands and a point before cents, whatever the PC's own number format.
const money = (amount, currency) => { const n = Number(amount) || 0; const [w, c] = n.toFixed(n % 1 ? 2 : 0).split('.'); const txt = w.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (c ? '.' + c : ''); return !currency || currency === 'ZAR' ? `R ${txt}` : /^[$€£]$/.test(currency) ? `${currency}${txt}` : `${currency} ${txt}`; };
// item: { type: 'date' | 'bill' | 'task', text, due ('YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM'), amount, currency, from, subject }.
// A time becomes a one-hour event in local time; a day becomes an all-day event. A bill or task gets a reminder
// the morning before.
function ics(item, { now = new Date() } = {}) {
  const due = String(item.due || '');
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(due)) throw new Error('This item has no date to put in a calendar.');
  const title = item.type === 'bill' ? `Pay ${money(item.amount, item.currency)}: ${item.text}` : item.type === 'task' ? `To do: ${item.text}` : item.text;
  const day = due.slice(0, 10).replace(/-/g, '');
  let when;
  if (due.length > 10) {
    const start = `${day}T${due.slice(11, 13)}${due.slice(14, 16)}00`;
    const end = new Date(`${due}:00`); end.setHours(end.getHours() + 1);
    const p = (n) => String(n).padStart(2, '0');
    when = [`DTSTART:${start}`, `DTEND:${end.getFullYear()}${p(end.getMonth() + 1)}${p(end.getDate())}T${p(end.getHours())}${p(end.getMinutes())}00`];
  } else {
    const next = new Date(`${due}T12:00:00`); next.setDate(next.getDate() + 1);
    when = [`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${`${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`}`];
  }
  const about = [item.subject ? `From the email "${item.subject}"` : '', item.from ? `from ${item.from}` : ''].filter(Boolean).join(' ');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Overwatch//Mail//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${crypto.createHash('sha1').update(`${item.type}|${item.text}|${due}|${item.subject || ''}`).digest('hex')}@overwatch.local`,
    `DTSTAMP:${stamp(now)}`, ...when, `SUMMARY:${icsText(title)}`, ...(about ? [`DESCRIPTION:${icsText(about + '. Added by Overwatch.')}`] : []),
    ...(item.type !== 'date' ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(title)}`, 'TRIGGER:-PT16H', 'END:VALARM'] : []),
    'END:VEVENT', 'END:VCALENDAR'];
  return lines.map(fold).join('\r\n') + '\r\n';
}
const fileSafe = (s, max = 80) => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, max) || 'item';
function writeIcs(item, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${fileSafe(`${String(item.due).slice(0, 10)} ${item.text}`, 70)}.ics`);
  fs.writeFileSync(file, ics(item));
  return file;
}

// ---------- attachments ----------
// A free name in the folder: "invoice.pdf", then "invoice (2).pdf", …
function freeName(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let n = 1, out = name;
  while (fs.existsSync(path.join(dir, out))) out = `${base} (${++n})${ext}`;
  return out;
}
// list: [{ name, content (Buffer) }]. Returns { saved: [full paths], skipped: [{ name, why }] }.
function saveAttachments(list, dir) {
  if (!dir || !path.isAbsolute(dir)) throw new Error('Choose a folder to save the attachments in.');
  fs.mkdirSync(dir, { recursive: true });
  const saved = [], skipped = [];
  for (const a of list || []) {
    const name = fileSafe(path.basename(String(a.name || 'attachment')), 150);
    if (RISKY_ATTACH.test(name)) { skipped.push({ name, why: 'a file that can run code: not saved' }); continue; }
    if (!Buffer.isBuffer(a.content) || !a.content.length) { skipped.push({ name, why: 'empty' }); continue; }
    const file = path.join(dir, freeName(dir, name));
    fs.writeFileSync(file, a.content);
    // Mark of the Web: Windows (and Office, and SmartScreen) treat the file as downloaded. NTFS only; elsewhere it is skipped.
    if (process.platform === 'win32') try { fs.writeFileSync(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n'); } catch {}
    saved.push(file);
  }
  return { saved, skipped };
}
// Bills and receipts saved by themselves go in a folder per month, so the folder stays easy to read.
const monthFolder = (root, date) => { const d = new Date(date); return path.join(root, isNaN(d) ? 'Undated' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
// Only documents and pictures are saved by themselves (a bill's PDF, a photo of a slip); anything else waits for the owner.
const AUTO_SAVE = /\.(pdf|png|jpe?g|heic|tiff?|csv|xlsx|docx|txt)$/i;

// ---------- snippets ----------
let snippetsFile = '';
function initSnippets(dataDir) { snippetsFile = path.join(dataDir, 'mail-snippets.json'); }
function snippets() { return safe.readJson(snippetsFile, [], Array.isArray); }
function saveSnippet({ id, name, text } = {}) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60), t = String(text || '').replace(/\r/g, '').trim().slice(0, 4000);
  if (!n) throw new Error('Give the snippet a short name.');
  if (!t) throw new Error('The snippet has no text.');
  const list = snippets();
  const at = list.findIndex(x => x.id === id || x.name.toLowerCase() === n.toLowerCase());
  const item = { id: at >= 0 ? list[at].id : crypto.randomUUID(), name: n, text: t, at: new Date().toISOString() };
  if (at >= 0) list[at] = item; else list.push(item);
  if (list.length > 200) throw new Error('You have 200 snippets. Remove some first.');
  list.sort((a, b) => a.name.localeCompare(b.name));
  safe.writeJson(snippetsFile, list);
  return item;
}
function removeSnippet(id) { safe.writeJson(snippetsFile, snippets().filter(x => x.id !== id)); return true; }

module.exports = { money, ics, writeIcs, saveAttachments, monthFolder, AUTO_SAVE, freeName, fileSafe, initSnippets, snippets, saveSnippet, removeSnippet };
