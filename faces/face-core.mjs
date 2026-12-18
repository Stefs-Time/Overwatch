// Face finding and face fingerprints (3.16), pure maths shared by the window's face worker and the tests.
// YuNet (OpenCV, 2023mar, fixed 640×640 input, BGR 0-255) finds faces and five landmarks; each face is turned upright
// and scaled onto SFace's 112×112 template with a similarity transform, and SFace (2021dec, RGB 0-255) gives a
// 128-number fingerprint. Two fingerprints of one person have a cosine similarity above about 0.36 (OpenCV's value).
export const SIZE = 640;
export const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

// RGBA pixels → the detector's input: scaled to fit 640×640 (top-left, the rest black), BGR planes, 0-255.
export function detectorInput(rgba, width, height) {
  const scale = SIZE / Math.max(width, height);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  const out = new Float32Array(3 * SIZE * SIZE);
  const plane = SIZE * SIZE;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale)), i = (sy * width + sx) * 4, o = y * SIZE + x;
      out[o] = rgba[i + 2]; out[plane + o] = rgba[i + 1]; out[2 * plane + o] = rgba[i];
    }
  }
  return { data: out, scale };
}

// The detector's 12 outputs → faces in the original picture's pixels.
export function decode(outputs, scale, { threshold = 0.7, nmsIou = 0.3, minSize = 24 } = {}) {
  const faces = [];
  for (const s of [8, 16, 32]) {
    const cls = outputs[`cls_${s}`], obj = outputs[`obj_${s}`], bbox = outputs[`bbox_${s}`], kps = outputs[`kps_${s}`];
    const cols = SIZE / s;
    for (let idx = 0; idx < cls.length; idx++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[idx])) * Math.min(1, Math.max(0, obj[idx])));
      if (score < threshold) continue;
      const r = Math.floor(idx / cols), c = idx % cols;
      const cx = (c + bbox[idx * 4]) * s, cy = (r + bbox[idx * 4 + 1]) * s, w = Math.exp(bbox[idx * 4 + 2]) * s, h = Math.exp(bbox[idx * 4 + 3]) * s;
      const points = [];
      for (let n = 0; n < 5; n++) points.push([(kps[idx * 10 + 2 * n] + c) * s / scale, (kps[idx * 10 + 2 * n + 1] + r) * s / scale]);
      const face = { x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, w: w / scale, h: h / scale, score, points };
      if (face.w >= minSize && face.h >= minSize) faces.push(face);
    }
  }
  faces.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of faces) if (!kept.some(k => iou(k, f) > nmsIou)) kept.push(f);
  return kept;
}
export function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

// The similarity transform (scale, rotation, shift) that best maps the five landmarks onto the template (Umeyama).
export function similarity(src, dst = TEMPLATE) {
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1]; }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let a = 0, b = 0, varS = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx, py = src[i][1] - sy, qx = dst[i][0] - dx, qy = dst[i][1] - dy;
    a += px * qx + py * qy; b += px * qy - py * qx; varS += px * px + py * py;
  }
  const k = Math.hypot(a, b) / (varS || 1), angle = Math.atan2(b, a);
  const c = k * Math.cos(angle), s = k * Math.sin(angle);
  return { c, s, tx: dx - (c * sx - s * sy), ty: dy - (s * sx + c * sy) };   // dst = [c -s; s c]·src + t
}
// The face, upright on the 112×112 template, as SFace's input (RGB planes, 0-255), sampled bilinearly.
export function alignedInput(rgba, width, height, points) {
  const t = similarity(points), det = t.c * t.c + t.s * t.s;
  const out = new Float32Array(3 * 112 * 112), plane = 112 * 112;
  for (let v = 0; v < 112; v++) for (let u = 0; u < 112; u++) {
    const ux = u - t.tx, vy = v - t.ty;
    const x = (t.c * ux + t.s * vy) / det, y = (-t.s * ux + t.c * vy) / det;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, o = v * 112 + u;
    for (let ch = 0; ch < 3; ch++) {
      const px = (xx, yy) => (xx < 0 || yy < 0 || xx >= width || yy >= height) ? 0 : rgba[(yy * width + xx) * 4 + ch];
      out[ch * plane + o] = px(x0, y0) * (1 - fx) * (1 - fy) + px(x0 + 1, y0) * fx * (1 - fy) + px(x0, y0 + 1) * (1 - fx) * fy + px(x0 + 1, y0 + 1) * fx * fy;
    }
  }
  return out;
}
export function normalise(v) { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return Float32Array.from(v, x => x / n); }
export function cosine(a, b) { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; }

// Runs both models on one picture with any ONNX Runtime (onnxruntime-web in the window, onnxruntime-node in tests).
export async function facesIn(ort, detector, recogniser, rgba, width, height, options = {}) {
  const { data, scale } = detectorInput(rgba, width, height);
  const out = await detector.run({ input: new ort.Tensor('float32', data, [1, 3, SIZE, SIZE]) });
  const plain = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.data]));
  const faces = decode(plain, scale, options).slice(0, options.max || 20);
  for (const f of faces) {
    const r = await recogniser.run({ data: new ort.Tensor('float32', alignedInput(rgba, width, height, f.points), [1, 3, 112, 112]) });
    f.embedding = normalise(r.fc1.data);
  }
  return faces;
}
