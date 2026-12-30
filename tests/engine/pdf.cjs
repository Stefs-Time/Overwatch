// PDF text: a small PDF made here (two pages of text), one with no text (like a scan), and a file that is not a PDF.
// Run with: node tests/engine/pdf.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pdfText, pdfForModel } = require('../../electron/pdf.cjs');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 160)})` : ''}`); if (!ok) failed++; };

// A minimal valid PDF: one page per entry in `pages` (each a list of lines; empty list = a page with no text).
function makePdf(pages) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  const pagesId = objs.length + 1 + pages.length * 2;   // the Pages object comes after every page and its content
  for (const lines of pages) {
    const stream = lines.length ? `BT /F1 14 Tf 72 720 Td 18 TL ${lines.map(l => `(${l.replace(/[()\\]/g, '\\$&')}) '`).join(' ')} ET` : '0 0 1 rg 72 72 200 200 re f';
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  add(`<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.4\n';
  const offsets = objs.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-pdf-'));
  const two = path.join(dir, 'report.pdf');
  fs.writeFileSync(two, makePdf([['Quarterly report', 'Sales grew by 12 percent.'], ['Page two: costs fell.']]));
  const r = await pdfText(two);
  check('reads every page', r.pages === 2 && r.pagesRead === 2, `${r.pages} pages`);
  check('text in reading order, one line per line', /Quarterly report\nSales grew by 12 percent\./.test(r.text), r.text);
  check('page markers', /--- Page 1 ---[\s\S]*--- Page 2 ---\nPage two: costs fell\./.test(r.text));
  check('not marked as scanned', r.scanned === false);

  const scan = path.join(dir, 'scan.pdf');
  fs.writeFileSync(scan, makePdf([[]]));
  const s = await pdfText(scan);
  check('a PDF with no text is reported as scanned', s.scanned === true);
  check('…and the model is told it cannot be read, not given nothing', /no text layer/.test(await pdfForModel(scan)));

  const fake = path.join(dir, 'fake.pdf');
  fs.writeFileSync(fake, 'this is not a pdf');
  let error = '';
  try { await pdfText(fake); } catch (e) { error = e.message; }
  check('a file that is not a PDF gives a readable error', /could not be read as a PDF/.test(error), error);

  // Cached: a second read of an unchanged file gives the kept result (the same one, not a new reading of the file).
  const first = await pdfText(two);
  check('unchanged file is read from the cache', (await pdfText(two)) === first);
  fs.utimesSync(two, new Date(), new Date(Date.now() + 5000));
  check('…and read again once the file has changed', (await pdfText(two)) !== first);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
})();
