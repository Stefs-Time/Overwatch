// 3.11.2: RAW photos. Every camera RAW file carries JPEG previews of the shot (a small one and usually a large one);
// this reads them, and the camera and date, from the file itself: no codec, no conversion, nothing written.
//   - TIFF-based RAW (CR2, NEF, NRW, ARW, SRF, SR2, DNG, ORF, RW2, PEF, SRW, 3FR, IIQ, ERF): the IFD chain, sub-IFDs and
//     the EXIF IFD; previews from JPEGInterchangeFormat, JPEG strips and RW2's JpgFromRaw.
//   - RAF (Fujifilm): the preview offset in the header.
//   - CR3 (Canon) and anything else: the camera boxes (CMT1/CMT2) and a search for JPEG previews near the start.
// preview(file, 'small') is the smallest preview at least 160 px (for fingerprints); 'large' the largest up to 2600 px
// (for tagging and thumbnails). meta(file) gives { camera, taken, width, height }.
const fs = require('node:fs/promises');

const MAX_SCAN = 16 * 1024 * 1024;
async function readAt(fh, pos, len) { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, pos); return b.subarray(0, bytesRead); }

// ---------- TIFF ----------
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 13: 4 };
async function tiffDir(fh, base, le, at, size) {
  const u16 = (b, o) => le ? b.readUInt16LE(o) : b.readUInt16BE(o), u32 = (b, o) => le ? b.readUInt32LE(o) : b.readUInt32BE(o);
  const head = await readAt(fh, base + at, 2);
  if (head.length < 2) return null;
  const n = u16(head, 0);
  if (n === 0 || n > 1000) return null;
  const b = await readAt(fh, base + at + 2, n * 12 + 4);
  if (b.length < n * 12) return null;
  const entries = new Map();
  for (let i = 0; i < n; i++) {
    const o = i * 12, tag = u16(b, o), type = u16(b, o + 2), count = u32(b, o + 4);
    const bytes = (TYPE_SIZE[type] || 1) * count;
    entries.set(tag, { type, count, inline: bytes <= 4, valueAt: bytes <= 4 ? base + at + 2 + o + 8 : base + u32(b, o + 8), raw: b.subarray(o + 8, o + 12) });
  }
  const next = b.length >= n * 12 + 4 ? u32(b, n * 12) : 0;
  return { entries, next: next && next < size ? next : 0 };
}
async function tiffValues(fh, le, e, max = 64) {
  const n = Math.min(e.count, max), size = TYPE_SIZE[e.type] || 1;
  const b = e.inline ? e.raw : await readAt(fh, e.valueAt, n * size);
  const out = [];
  for (let i = 0; i < n && (i + 1) * size <= b.length; i++) out.push(size === 2 ? (le ? b.readUInt16LE(i * 2) : b.readUInt16BE(i * 2)) : size === 4 ? (le ? b.readUInt32LE(i * 4) : b.readUInt32BE(i * 4)) : b[i]);
  return out;
}
async function tiffText(fh, e) { const b = e.inline ? e.raw.subarray(0, e.count) : await readAt(fh, e.valueAt, Math.min(e.count, 200)); return b.toString('latin1').replace(/\0.*$/s, '').trim(); }
// Walks a TIFF structure that starts at base; collects preview candidates and camera data.
async function walkTiff(fh, base, size, out) {
  const h = await readAt(fh, base, 8);
  if (h.length < 8) return;
  const le = h[0] === 0x49 && h[1] === 0x49, be = h[0] === 0x4d && h[1] === 0x4d;
  if (!le && !be) return;
  const u32 = (b, o) => le ? b.readUInt32LE(o) : b.readUInt32BE(o);
  const seen = new Set(), queue = [u32(h, 4)];
  while (queue.length && seen.size < 40) {
    const at = queue.shift();
    if (!at || seen.has(at) || base + at >= size) continue;
    seen.add(at);
    const d = await tiffDir(fh, base, le, at, size);
    if (!d) continue;
    const E = d.entries, one = async (tag) => E.has(tag) ? (await tiffValues(fh, le, E.get(tag), 1))[0] : undefined;
    if (E.has(0x010f) && !out.make) out.make = await tiffText(fh, E.get(0x010f));
    if (E.has(0x0110) && !out.model) out.model = await tiffText(fh, E.get(0x0110));
    if (E.has(0x9003) && !out.taken) out.taken = await tiffText(fh, E.get(0x9003));
    if (E.has(0x0132) && !out.modified) out.modified = await tiffText(fh, E.get(0x0132));
    if (E.has(0x0112) && !out.orientation) out.orientation = await one(0x0112);   // how the camera was held (1 upright, 6 and 8 turned)
    if (E.has(0x0201) && E.has(0x0202)) { const off = await one(0x0201), len = await one(0x0202); if (off && len) out.jpegs.push({ at: base + off, len }); }
    // A strip stored as baseline JPEG (compression 6, or 7 when it is not the raw sensor data).
    const comp = await one(0x0103), photo = await one(0x0106);
    if ((comp === 6 || (comp === 7 && photo !== 32803 && photo !== 34892)) && E.has(0x0111) && E.has(0x0117)) {
      const offs = await tiffValues(fh, le, E.get(0x0111), 2), lens = await tiffValues(fh, le, E.get(0x0117), 2);
      if (offs.length === 1 && lens[0]) out.jpegs.push({ at: base + offs[0], len: lens[0] });
    }
    if (E.has(0x002e)) { const e = E.get(0x002e); if (e.count > 1000) out.jpegs.push({ at: e.valueAt, len: e.count }); }   // RW2 JpgFromRaw
    const w = await one(0xa002) || await one(0x0100), hgt = await one(0xa003) || await one(0x0101);
    if (w && hgt && w * hgt > (out.width || 0) * (out.height || 0) && !(comp === 6)) { out.width = w; out.height = hgt; }
    if (E.has(0x014a)) queue.push(...await tiffValues(fh, le, E.get(0x014a), 8));
    if (E.has(0x8769)) queue.push(await one(0x8769));
    if (d.next) queue.push(d.next);
  }
}
// ---------- JPEG previews ----------
// Reads the markers of a JPEG at `at`: its size, and whether it is baseline/progressive (lossless "JPEG" in RAW files
// is sensor data, not a picture).
async function jpegInfo(fh, at, size) {
  const b = await readAt(fh, at, Math.min(256 * 1024, size - at));
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (m === 0xc3 || m === 0xc7 || m === 0xcb || m === 0xcf) return null;   // lossless: sensor data
      return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    }
    if (m === 0xda) return null;
    i += 2 + len;
  }
  return null;
}
// For a JPEG found by searching: where it ends. Its header segments are skipped by their lengths, then the image
// data is read until the end marker (inside the data, a real 0xFF byte is always followed by 0x00 or a restart marker).
async function jpegEnd(fh, at, size) {
  let pos = at + 2;
  for (let n = 0; n < 200; n++) {
    const h = await readAt(fh, pos, 4);
    if (h.length < 4 || h[0] !== 0xff) return 0;
    if (h[1] === 0xd9) return pos + 2;
    pos += 2 + h.readUInt16BE(2);
    if (h[1] === 0xda) break;
    if (pos >= size) return 0;
  }
  const chunk = 1024 * 1024;
  for (let start = pos; start < size && start - at < 60 * 1024 * 1024; start += chunk - 1) {
    const b = await readAt(fh, start, chunk);
    if (b.length < 2) break;
    for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0xff && b[i + 1] === 0xd9) return start + i + 2;
  }
  return 0;
}
async function searchJpegs(fh, size, out) {
  const b = await readAt(fh, 0, Math.min(MAX_SCAN, size));
  for (let i = 0; i + 3 < b.length && out.jpegs.length < 12; i++) {
    if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff && (b[i + 3] === 0xdb || b[i + 3] === 0xe0 || b[i + 3] === 0xe1 || b[i + 3] === 0xc4 || b[i + 3] === 0xc0)) {
      const end = await jpegEnd(fh, i, size);
      if (end > i) { out.jpegs.push({ at: i, len: end - i }); i = end - 1; }
    }
  }
}
// CR3: the camera boxes hold TIFF structures (CMT1: the camera, CMT2: the date).
async function cr3Boxes(fh, size, out) {
  const b = await readAt(fh, 0, Math.min(2 * 1024 * 1024, size));
  for (const name of ['CMT1', 'CMT2']) {
    const i = b.indexOf(Buffer.from(name, 'latin1'));
    if (i > 4) await walkTiff(fh, i + 4, size, out);
  }
}
async function inspect(file) {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const out = { jpegs: [] };
    const head = await readAt(fh, 0, 100);
    const magic = head.length >= 4 ? (head[0] === 0x49 ? head.readUInt16LE(2) : head.readUInt16BE(2)) : 0;
    if (head.subarray(0, 15).toString('latin1') === 'FUJIFILMCCD-RAW') {
      const off = head.readUInt32BE(84), len = head.readUInt32BE(88);
      // The sensor's cropped size is in the RAF's own header (tag 0x111: height, then width).
      try { const hAt = head.readUInt32BE(92); const hb = await readAt(fh, hAt, 4096); let n = hb.readUInt32BE(0), o = 4; for (let k = 0; k < n && o + 4 <= hb.length; k++) { const tag = hb.readUInt16BE(o), sz = hb.readUInt16BE(o + 2); if (tag === 0x111 && sz === 4) { out.rafHeight = hb.readUInt16BE(o + 4); out.rafWidth = hb.readUInt16BE(o + 6); } o += 4 + sz; } } catch {}
      if (off && len && off + len <= size) out.jpegs.push({ at: off, len });
      // The RAF's own JPEG holds its EXIF (camera and date).
      if (off) { const j = await readAt(fh, off, 64 * 1024); const t = j.indexOf(Buffer.from('Exif\0\0', 'latin1')); if (t > 0) await walkTiff(fh, off + t + 6, size, out); }
    } else if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) {
      if ([42, 0x4f52, 0x5352, 0x55].includes(magic)) await walkTiff(fh, 0, size, out);
    } else if (head.subarray(4, 8).toString('latin1') === 'ftyp') await cr3Boxes(fh, size, out);
    if (!out.jpegs.length) await searchJpegs(fh, size, out);
    const previews = [];
    for (const j of out.jpegs) { if (j.at + j.len > size) continue; const info = await jpegInfo(fh, j.at, size); if (info && info.width >= 64) previews.push({ ...j, ...info }); }
    return { size, make: out.make || '', model: out.model || '', taken: out.taken || out.modified || '', width: out.rafWidth || out.width || 0, height: out.rafHeight || out.height || 0, orientation: out.orientation || 1, previews };
  } finally { await fh.close(); }
}
async function preview(file, want = 'large') {
  const info = await inspect(file);
  const list = info.previews.slice().sort((a, b) => a.width * a.height - b.width * b.height);
  if (!list.length) return null;
  const pick = want === 'small' ? (list.find(p => Math.max(p.width, p.height) >= 160) || list[list.length - 1]) : (list.filter(p => Math.max(p.width, p.height) <= 2600 && Math.max(p.width, p.height) >= 800).pop() || list[list.length - 1])   // a mid-size preview, else the largest (a Canon 5D Mark II keeps only 160 px and full size);
  const fh = await fs.open(file, 'r');
  try { return { jpeg: await readAt(fh, pick.at, pick.len), width: pick.width, height: pick.height, orientation: info.orientation || 1 }; } finally { await fh.close(); }
}
// "2024:05:12 14:03:22" → ISO
const exifDate = (s) => { const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(String(s || '')); return m ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`).toISOString() : ''; };
// "NIKON CORPORATION" + "NIKON Z 8" → "NIKON Z 8"; "Canon" + "Canon EOS R5" → "Canon EOS R5"; "SONY" + "ILCE-7M4" →
// "SONY ILCE-7M4"; "OLYMPUS IMAGING CORP." + "E-M1MarkII" → "OLYMPUS E-M1MarkII".
function cameraName(make, model) {
  const mk = String(make || '').trim(), md = String(model || '').trim();
  const first = mk.split(/\s+/)[0] || '';
  const name = !md ? mk : first && md.toLowerCase().startsWith(first.toLowerCase()) ? md : [mk.replace(/\s+(corporation|corp\.?|co\.?,? ?ltd\.?|imaging|optical|camera|digital solutions)\b.*$/i, ''), md].filter(Boolean).join(' ');
  return name.replace(/\s+/g, ' ').trim();
}
async function meta(file) {
  const i = await inspect(file);
  const camera = cameraName(i.make, i.model);
  const big = i.previews.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const w = i.width || big?.width || null, h = i.height || big?.height || null, turned = i.orientation >= 5 && i.orientation <= 8;
  return { camera, taken: exifDate(i.taken), width: turned ? h : w, height: turned ? w : h, orientation: i.orientation || 1, previews: i.previews.length };
}

module.exports = { inspect, preview, meta, exifDate, jpegInfo, cameraName };
