// 4.0 (PLAN-4 phase 7): the text of a Word (.docx), Excel (.xlsx/.xls/.csv) or PowerPoint (.pptx) file, read on this
// computer. Word and PowerPoint files are zip archives of XML; a small reader takes out only the parts with text.
const fs = require('node:fs');
const zlib = require('node:zlib');

const MAX_FILE = 40 * 1024 * 1024, MAX_TEXT = 400000;

// The entries of a zip archive (central directory), with a reader for each.
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a Word, Excel or PowerPoint document (or it is damaged).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), full = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.set(name, () => {
      if (full > 50 * 1024 * 1024) throw new Error('A part of this document is too large to read.');
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return (method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: 60 * 1024 * 1024 })).toString('utf8');
    });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}
const codePoint = (n) => n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : '\uFFFD';   // 5.0: a code that does not exist stopped the whole document
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => codePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
// Word XML → text: paragraphs on their own lines, tabs and line breaks kept.
function wordXml(xml) {
  return decode(xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, '\t').replace(/<[^>]+>/g, '')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function docx(buf) {
  const z = unzip(buf);
  const main = z.get('word/document.xml');
  if (!main) throw new Error('This Word file has no text part.');
  const parts = [wordXml(main())];
  for (const [name, read] of z) if (/^word\/(footnotes|endnotes)\.xml$/.test(name)) { const t = wordXml(read()); if (t) parts.push(t); }
  return parts.join('\n\n');
}
function pptx(buf) {
  const z = unzip(buf);
  const slides = [...z.keys()].filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  return slides.map((n, i) => `Slide ${i + 1}\n${decode(z.get(n)().replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, '')).trim()}`).join('\n\n');
}
function sheet(file) {
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(file, { cellDates: true, sheetRows: 2000 });
  return wb.SheetNames.slice(0, 10).map(n => `Sheet: ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })}`).join('\n\n');
}

function read(file) {
  const st = fs.statSync(file);
  if (!st.isFile()) throw new Error('That is not a file.');
  if (st.size > MAX_FILE) throw new Error('That file is over 40 MB.');
  const ext = (file.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  let text;
  if (ext === 'docx' || ext === 'docm') text = docx(fs.readFileSync(file));
  else if (ext === 'pptx') text = pptx(fs.readFileSync(file));
  else if (['xlsx', 'xlsm', 'xls', 'ods', 'csv'].includes(ext)) text = sheet(file);
  else if (ext === 'doc' || ext === 'ppt') throw new Error('Old .doc and .ppt files cannot be read. Save it as .docx (or PDF) and try again.');
  else throw new Error('Only Word, Excel and PowerPoint files are read here.');
  const short = text.length > MAX_TEXT;
  return { text: short ? `${text.slice(0, MAX_TEXT)}\n\n(Shortened: the rest was left out.)` : text, kind: ext, chars: text.length, short };
}

module.exports = { read, unzip, docx, pptx, wordXml };
