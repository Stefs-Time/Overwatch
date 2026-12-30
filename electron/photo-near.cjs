// 3.11.2: finding near copies among hundreds of thousands of photos without freezing the app.
// The old way compared every photo with every other one (n² comparisons: 45 billion for 300,000 photos) on the app's
// main thread, so Windows marked the app "Not responding". Now:
//   - a fingerprint (64-bit difference hash) is split into 8 bytes, and only photos that share at least one byte in
//     the same place are compared (multi-index hashing). Every pair that differs in 7 bits or fewer is always found,
//     and almost every pair up to the limit of 10.
//   - it runs in a worker thread (photo-near-worker.cjs); photos.cjs stores the groups in the catalogue.
// A RAW file and the JPEG of the same shot (same folder, same name) are one shot, never near copies of each other.
// Pure functions only (no Electron): the worker loads this file.
function popcount(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }
function hamming(a, b) { return popcount((parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)) >>> 0) + popcount((parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16)) >>> 0); }
function bits(hex) { let n = 0; for (let i = 0; i < hex.length; i += 8) n += popcount(parseInt(hex.slice(i, i + 8), 16) >>> 0); return n; }
const flat = (hex) => { const b = bits(hex); return b < 8 || b > 56; };
function sameShape(a, b) { if (!a.width || !a.height || !b.width || !b.height) return true; return Math.abs(a.width / a.height - b.width / b.height) / (a.width / a.height) <= 0.03; }
// The copy to keep: highest resolution, then largest file, then not in a "backup/old" folder, then a name that is not
// a copy, then the shallowest path, then the oldest.
function compareKeeper(a, b) {
  const mp = (b.megapixels ?? 0) - (a.megapixels ?? 0); if (mp) return mp;
  const bytes = (b.bytes ?? 0) - (a.bytes ?? 0); if (bytes) return bytes;
  const parked = /(^|[\\/])(backup|backups|old|archive[sd]?|copies|dup(licate)?s?|temp|tmp|recovered|_duplicates)([\\/]|$)|\b(backups?|copies|duplicates)\b/i;   // 5.0: also "Old backup"; before, which of two equal files stayed was chance
  const ap = parked.test(a.folder || '') ? 1 : 0, bp = parked.test(b.folder || '') ? 1 : 0; if (ap !== bp) return ap - bp;
  const copyish = /\(\d+\)|\bcopy\b|\bcopie\b|duplicate|- ?kopie/i;
  const ac = copyish.test(a.stem || '') ? 1 : 0, bc = copyish.test(b.stem || '') ? 1 : 0; if (ac !== bc) return ac - bc;
  const depth = a.rel.split(/[\\/]/).length - b.rel.split(/[\\/]/).length; if (depth) return depth;
  return (a.mtime || '').localeCompare(b.mtime || '');
}
// An edit is part of its original shot: DSCF0078-Edit.tif and DSCF0078-Enhanced-NR.dng belong with DSCF0078.RAF.
const EDIT_SUFFIX = /(?:[-_ ](?:edit|edited|enhanced|nr|denoise[d]?|dxo|hdr|pano|sharpened|retouch(?:ed)?|final|export(?:ed)?)(?:[-_ ]?\d+)?)+$/i;
const baseStem = (stem) => String(stem || '').replace(EDIT_SUFFIX, '');
const shotKey = (r) => r.stem ? `${String(r.folder || '').toLowerCase()}|${baseStem(r.stem).toLowerCase()}` : `rel:${r.rel}`;
// items: [{ rel, phash, width, height, megapixels, bytes, folder, stem, mtime }] (one per unique file).
// Returns groups of items, the keeper first; progress(done, total) now and then.
function nearGroups(items, threshold = 10, progress) {
  const byHash = new Map();
  for (const it of items) { if (!it.phash || it.phash.length !== 16) continue; if (!byHash.has(it.phash)) byHash.set(it.phash, []); byHash.get(it.phash).push(it); }
  const reps = [...byHash.keys()];
  for (const copies of byHash.values()) copies.sort(compareKeeper);
  // Fingerprints as two 32-bit numbers (comparing numbers is much faster than comparing text).
  const hi = new Uint32Array(reps.length), lo = new Uint32Array(reps.length), isFlat = new Uint8Array(reps.length);
  reps.forEach((h, i) => { hi[i] = parseInt(h.slice(0, 8), 16) >>> 0; lo[i] = parseInt(h.slice(8), 16) >>> 0; isFlat[i] = flat(h) ? 1 : 0; });
  const byteAt = (i, k) => k < 4 ? (hi[i] >>> (24 - k * 8)) & 0xff : (lo[i] >>> (56 - k * 8)) & 0xff;
  // The index: for each of the 8 byte positions, which fingerprints have which byte there.
  const index = Array.from({ length: 8 }, () => Array.from({ length: 256 }, () => []));
  for (let i = 0; i < reps.length; i++) if (!isFlat[i]) for (let k = 0; k < 8; k++) index[k][byteAt(i, k)].push(i);
  const order = reps.map((_, i) => i).sort((a, b) => compareKeeper(byHash.get(reps[a])[0], byHash.get(reps[b])[0]));
  const taken = new Uint8Array(reps.length), mark = new Int32Array(reps.length).fill(-1), out = [];
  let done = 0;
  for (const i of order) {
    if (++done % 5000 === 0) progress?.(done, order.length);
    if (taken[i]) continue;
    taken[i] = 1;
    const members = [i];
    const lead = byHash.get(reps[i])[0];
    if (!isFlat[i]) {
      for (let k = 0; k < 8; k++) for (const j of index[k][byteAt(i, k)]) {
        if (taken[j] || mark[j] === i) continue;
        mark[j] = i;
        if (popcount((hi[i] ^ hi[j]) >>> 0) + popcount((lo[i] ^ lo[j]) >>> 0) > threshold) continue;
        const other = byHash.get(reps[j])[0];
        if (sameShape(lead, other) && shotKey(lead) !== shotKey(other)) { taken[j] = 1; members.push(j); }
      }
    }
    const files = members.flatMap(m => byHash.get(reps[m]));
    // Identical fingerprints of one shot (RAW + JPEG) are not copies either.
    const shots = new Set(files.map(shotKey));
    if (files.length > 1 && shots.size > 1) out.push(files);
  }
  progress?.(order.length, order.length);
  return out;
}

module.exports = { popcount, hamming, bits, flat, sameShape, compareKeeper, nearGroups, shotKey, baseStem };
