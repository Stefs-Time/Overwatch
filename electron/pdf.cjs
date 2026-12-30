// Text from PDF files, read on this computer with Mozilla's PDF.js (nothing is sent anywhere). Used for knowledge
// documents, PDFs attached to a message, and PDFs in a project folder. Scanned PDFs (pictures of pages) have no text;
// they are reported as such instead of being guessed at.
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 300;
let lib = null;
const cache = new Map();   // path -> { mtimeMs, result }

async function pdfjs() {
  if (!lib) {
    lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    lib.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
  }
  return lib;
}
// Lines of one page, in reading order as PDF.js gives them (a new line where the text moves down).
function pageText(items) {
  let out = '', lastY = null;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const y = item.transform?.[5];
    if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) { if (!out.endsWith('\n')) out += '\n'; }
    else if (out && !out.endsWith(' ') && item.str && !item.str.startsWith(' ')) out += ' ';
    out += item.str;
    if (item.hasEOL) out += '\n';
    if (y !== undefined) lastY = y;
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// { text, pages, pagesRead, scanned } — text has a "--- Page n ---" line before each page.
async function pdfText(file) {
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error('That is not a file.');
  if (stat.size > MAX_BYTES) throw new Error(`${path.basename(file)} is larger than 30 MB.`);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.result;
  const { getDocument } = await pdfjs();
  const data = new Uint8Array(await fs.readFile(file));
  let doc, task;
  // Character maps and standard fonts come with PDF.js (needed for some Asian-language and older PDFs).
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
  // 4.1 beta 7 (PDF.js 6): the folders must end in "/"; a Windows "\" is refused ("must include trailing slash").
  const dirUrl = (name) => path.join(root, name).replace(/\\/g, '/') + '/';
  try { task = getDocument({ data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, cMapUrl: dirUrl('cmaps'), cMapPacked: true, standardFontDataUrl: dirUrl('standard_fonts') }); doc = await task.promise; }
  catch (error) { throw new Error(/password/i.test(error.message) ? `${path.basename(file)} is password-protected. Open it, save an unprotected copy, and use that.` : `${path.basename(file)} could not be read as a PDF (${error.message}).`); }
  const parts = [];
  const pagesRead = Math.min(doc.numPages, MAX_PAGES);
  let chars = 0;
  try { for (let n = 1; n <= pagesRead; n++) {
    const page = await doc.getPage(n);
    const text = pageText((await page.getTextContent()).items);
    chars += text.length;
    parts.push(`--- Page ${n} ---\n${text || '(no text on this page)'}`);
    page.cleanup();
  } }
  finally { await task.destroy(); }   // PDF.js 6: the document no longer has destroy(); the loading task closes it
  const result = { text: parts.join('\n\n'), pages: doc.numPages, pagesRead, scanned: chars < 20 };
  cache.set(file, { mtimeMs: stat.mtimeMs, result });
  if (cache.size > 30) cache.delete(cache.keys().next().value);
  return result;
}
// The text for the model, or a clear note when the PDF is only pictures of pages.
async function pdfForModel(file) {
  const r = await pdfText(file);
  if (r.scanned) return `${path.basename(file)} has no text layer (it looks like scanned pages). Its contents cannot be read without a vision model; tell the user that.`;
  return `${r.text}${r.pagesRead < r.pages ? `\n\n(Only the first ${r.pagesRead} of ${r.pages} pages were read.)` : ''}`;
}

module.exports = { pdfText, pdfForModel };
