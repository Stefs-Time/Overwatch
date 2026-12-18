// Synthetic RAW files for tests (3.11.2): built the way cameras store them, around real JPEG previews.
//   tiffRaw: a TIFF-based RAW (CR2/NEF/ARW/DNG style): IFD0 with Make, Model and the small preview
//            (JPEGInterchangeFormat), an EXIF IFD with DateTimeOriginal and the full size, a sub-IFD with the large
//            preview as a JPEG strip, and a sub-IFD of "sensor data" in lossless JPEG (which must be skipped).
//   raf:     Fujifilm's header with the preview offset; the preview JPEG holds the EXIF.
//   cr3:     an ISO box file (ftyp) with CMT1/CMT2 camera boxes and the previews further in.
const fs = require('node:fs');
const path = require('node:path');
const asset = (n) => fs.readFileSync(path.join(__dirname, 'assets', n));

function tiff(entriesByIfd, blobs, le = true) {
  // entriesByIfd: [[{ tag, type, values|text|blob }]] ; first IFD is IFD0. Blobs are appended and offsets patched.
  const parts = [];
  let size = 8;
  const header = Buffer.alloc(8);
  if (le) { header.write('II', 0, 'latin1'); header.writeUInt16LE(42, 2); } else { header.write('MM', 0, 'latin1'); header.writeUInt16BE(42, 2); }
  const w16 = (b, v, o) => le ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o), w32 = (b, v, o) => le ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o);
  // Lay out: IFDs one after another, then data blobs.
  const ifdAt = [];
  for (const entries of entriesByIfd) { ifdAt.push(size); size += 2 + entries.length * 12 + 4; }
  const blobAt = new Map();
  const extra = [];
  const place = (key, buf) => { if (!blobAt.has(key)) { blobAt.set(key, size); extra.push(buf); size += buf.length; } return blobAt.get(key); };
  w32(header, ifdAt[0], 4);
  parts.push(header);
  entriesByIfd.forEach((entries, n) => {
    const b = Buffer.alloc(2 + entries.length * 12 + 4);
    w16(b, entries.length, 0);
    entries.forEach((e, i) => {
      const o = 2 + i * 12;
      w16(b, e.tag, o); w16(b, e.type, o + 2);
      if (e.text !== undefined) { const t = Buffer.from(e.text + '\0', 'latin1'); w32(b, t.length, o + 4); if (t.length <= 4) t.copy(b, o + 8); else w32(b, place(`t${n}_${i}`, t), o + 8); }
      else if (e.ifd !== undefined) { w32(b, 1, o + 4); w32(b, ifdAt[e.ifd], o + 8); }
      else if (e.blob !== undefined) { w32(b, 1, o + 4); w32(b, place(e.blob, blobs[e.blob]), o + 8); }
      else if (e.blobLen !== undefined) { w32(b, 1, o + 4); w32(b, blobs[e.blobLen].length, o + 8); }
      else { w32(b, 1, o + 4); if (e.type === 3) w16(b, e.value, o + 8); else w32(b, e.value, o + 8); }
    });
    w32(b, 0, 2 + entries.length * 12);
    parts.push(b);
  });
  return Buffer.concat([...parts, ...extra]);
}
// A lossless JPEG header (SOF3): what RAW sensor data looks like; it must never be taken for a preview.
const losslessSensor = () => Buffer.from([0xff, 0xd8, 0xff, 0xc3, 0x00, 0x0b, 0x0c, 0x0f, 0xa0, 0x17, 0x70, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x01, 0x00, 0x00, 0x12, 0x34, 0xff, 0xd9, ...Buffer.alloc(4000, 7)]);
function tiffRaw({ make = 'Canon', model = 'Canon EOS R5', taken = '2024:05:12 14:03:22', variant = 'a', le = true } = {}) {
  const blobs = { small: asset(`raw-small-${variant}.jpg`), large: asset(`raw-large-${variant}.jpg`), sensor: losslessSensor() };
  return tiff([
    [{ tag: 0x010f, type: 2, text: make }, { tag: 0x0110, type: 2, text: model }, { tag: 0x0201, type: 4, blob: 'small' }, { tag: 0x0202, type: 4, blobLen: 'small' }, { tag: 0x8769, type: 4, ifd: 1 }, { tag: 0x014a, type: 4, ifd: 2 }],
    [{ tag: 0x9003, type: 2, text: taken }, { tag: 0xa002, type: 4, value: 6000 }, { tag: 0xa003, type: 4, value: 4000 }],
    [{ tag: 0x0103, type: 3, value: 6 }, { tag: 0x0111, type: 4, blob: 'large' }, { tag: 0x0117, type: 4, blobLen: 'large' }, { tag: 0x014a, type: 4, ifd: 3 }],
    [{ tag: 0x0103, type: 3, value: 7 }, { tag: 0x0106, type: 3, value: 32803 }, { tag: 0x0111, type: 4, blob: 'sensor' }, { tag: 0x0117, type: 4, blobLen: 'sensor' }]
  ], blobs, le);
}
function raf({ variant = 'a' } = {}) {
  // The preview JPEG with an EXIF block (Make, Model, DateTimeOriginal) spliced in after its start.
  const exifTiff = tiff([[{ tag: 0x010f, type: 2, text: 'FUJIFILM' }, { tag: 0x0110, type: 2, text: 'X-T5' }, { tag: 0x8769, type: 4, ifd: 1 }], [{ tag: 0x9003, type: 2, text: '2023:11:02 09:15:00' }]], {});
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.alloc(2), Buffer.from('Exif\0\0', 'latin1'), exifTiff]);
  app1.writeUInt16BE(app1.length - 2, 2);
  const jpg = asset(`raw-large-${variant}.jpg`);
  const preview = Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]);
  const head = Buffer.alloc(100);
  head.write('FUJIFILMCCD-RAW 0201FF383501', 0, 'latin1');
  head.writeUInt32BE(100, 84); head.writeUInt32BE(preview.length, 88);
  return Buffer.concat([head, preview, Buffer.alloc(5000, 3)]);
}
function cr3({ variant = 'a' } = {}) {
  const box = (name, body) => { const b = Buffer.alloc(8); b.writeUInt32BE(8 + body.length, 0); b.write(name, 4, 'latin1'); return Buffer.concat([b, body]); };
  const cmt1 = tiff([[{ tag: 0x010f, type: 2, text: 'Canon' }, { tag: 0x0110, type: 2, text: 'Canon EOS R6m2' }]], {});
  const cmt2 = tiff([[{ tag: 0x9003, type: 2, text: '2025:01:20 18:45:10' }]], {});
  return Buffer.concat([box('ftyp', Buffer.from('crx \0\0\0\1crx isom', 'latin1')), box('moov', Buffer.concat([box('CMT1', cmt1), box('CMT2', cmt2), box('THMB', asset(`raw-small-${variant}.jpg`))])), box('mdat', Buffer.concat([asset(`raw-large-${variant}.jpg`), Buffer.alloc(8000, 9)]))]);
}

module.exports = { tiffRaw, raf, cr3, losslessSensor };
