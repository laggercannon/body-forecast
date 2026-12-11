// "Your photos": reshape a real photo of you to the forecast date.
// MediaPipe (Google, Apache-2.0, runs on the phone) finds your joints and body outline; the 3D model says how
// much each part (belly, chest, hips, arms, thighs, face) gets wider or narrower; then the photo is gently
// pushed in or out around those parts, like a "liquify" edit. Nothing is uploaded anywhere.

const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
let lmPromise = null;
function landmarker() {
  if (!lmPromise) lmPromise = (async () => {
    const { FilesetResolver, PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
    const fs = await FilesetResolver.forVisionTasks(BASE + 'wasm');
    const opts = d => ({ baseOptions: { modelAssetPath: BASE + 'pose_landmarker_full.task', delegate: d },
      runningMode: 'IMAGE', numPoses: 1, outputSegmentationMasks: true });
    try { return await PoseLandmarker.createFromOptions(fs, opts('GPU')); }
    catch { return await PoseLandmarker.createFromOptions(fs, opts('CPU')); }
  })().catch(e => { lmPromise = null; throw e; });
  return lmPromise;
}

const MAX_SIDE = 1280;
async function toCanvas(fileOrBlob) {
  const bmp = await createImageBitmap(fileOrBlob, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  return c;
}

// Find the body in a canvas: joints (in canvas pixels) + body outline mask (optionally made `shrink` times smaller).
export async function detect(cv, shrink = 1) {
  const lm = await landmarker();
  const res = lm.detect(cv);
  const pts = res.landmarks?.[0], mk = res.segmentationMasks?.[0];
  if (!pts || !mk) { mk?.close(); return null; }
  const f = mk.getAsFloat32Array(), W0 = mk.width, H0 = mk.height; mk.close();
  const mw = Math.floor(W0 / shrink), mh = Math.floor(H0 / shrink), mask = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) mask[y * mw + x] = f[(y * shrink) * W0 + x * shrink] * 255;
  return { pts, lm: pts.map(p => ({ x: p.x * cv.width, y: p.y * cv.height, v: p.visibility ?? 1 })), mask, mw, mh };
}

// Find the body in a photo. Returns everything needed to reshape it later (stored on the phone).
export async function analyzePhoto(file) {
  const cv = await toCanvas(file);
  const d = await detect(cv);
  if (!d) throw new Error('I couldn’t find a person in this photo. Use a photo with your whole body in it.');
  const { pts, mask, mw, mh } = d;
  const vis = i => (pts[i].visibility ?? 1) > 0.5;
  if (![11, 12, 23, 24].every(vis)) throw new Error('I need to see your shoulders and hips. Stand back so your whole body is in the picture.');
  const lmk = d.lm;
  const shMid = mid(lmk[11], lmk[12]), hipMid = mid(lmk[23], lmk[24]);
  const torsoLen = Math.hypot(shMid.x - hipMid.x, shMid.y - hipMid.y);
  const side = Math.abs(lmk[11].x - lmk[12].x) < 0.38 * torsoLen;
  const facing = Math.sign(lmk[0].x - shMid.x) || 1;   // side view: +1 = facing right
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
  return { blob, w: cv.width, h: cv.height, lm: lmk, mask, mw, mh, view: side ? 'side' : 'front', facing, legs: [25, 27].every(vis) || [26, 28].every(vis) };
}
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const lerp = (a, b, t) => a + (b - a) * t;
const fall = q => q >= 1 ? 0 : q <= 0 ? 1 : 1 - q * q * (3 - 2 * q);   // smooth 1 -> 0

// Build the reshaping parts (torso rows, limbs, face) from the stored analysis and the 3D ratios.
function buildParts(A, R) {
  const { w: W, h: H, lm, mask, mw, mh } = A;
  const inBody = (x, y) => { const mx = Math.round(x * mw / W), my = Math.round(y * mh / H); return mx >= 0 && my >= 0 && mx < mw && my < mh && mask[my * mw + mx] > 127; };
  const scan = (x, y, dx, dy, max) => { let d = 0; while (d < max && inBody(x + dx * d, y + dy * d)) d += 1; return d; };
  const gapScan = (x, y, dx, dy, max) => { let d = 1; while (d < max && !inBody(x + dx * d, y + dy * d)) d += 1; return d; };   // empty space before the next body part
  const shMid = mid(lm[11], lm[12]), hipMid = mid(lm[23], lm[24]);
  const torsoLen = Math.hypot(shMid.x - hipMid.x, shMid.y - hipMid.y);
  const bandAt = (t, key) => {
    const B = R.bands; if (t <= B[0].t) return B[0][key]; if (t >= B[B.length - 1].t) return B[B.length - 1][key];
    for (let i = 1; i < B.length; i++) if (t <= B[i].t) return lerp(B[i - 1][key], B[i][key], (t - B[i - 1].t) / (B[i].t - B[i - 1].t));
  };
  const sideW = A.sideness ?? (A.view === 'side' ? 1 : 0), side = sideW > 0.5;   // video frames turn smoothly front <-> side

  // limbs
  const limbs = [];
  const segs = [[11, 13, 'upperarm', 0.16], [13, 15, 'lowerarm', 0.12], [12, 14, 'upperarm', 0.16], [14, 16, 'lowerarm', 0.12],
    [23, 25, 'upperleg', 0.24], [25, 27, 'lowerleg', 0.16], [24, 26, 'upperleg', 0.24], [26, 28, 'lowerleg', 0.16]];
  for (const [a, b, part, cap] of segs) {
    if (lm[a].v < 0.5 || lm[b].v < 0.5) continue;
    const P = lm[a], Q = lm[b], L = Math.hypot(Q.x - P.x, Q.y - P.y); if (L < 4) continue;
    const ux = (Q.x - P.x) / L, uy = (Q.y - P.y) / L, nx = -uy, ny = ux;
    const max = cap * torsoLen * 1.6, ra = [], rb = [], ga = [], gb = [];
    for (const s of [0.3, 0.45, 0.6, 0.75]) {
      const x = P.x + ux * L * s, y = P.y + uy * L * s;
      const a1 = scan(x, y, nx, ny, max), b1 = scan(x, y, -nx, -ny, max);
      ra.push(a1); rb.push(b1);
      ga.push(gapScan(x + nx * a1, y + ny * a1, nx, ny, 0.5 * torsoLen)); gb.push(gapScan(x - nx * b1, y - ny * b1, -nx, -ny, 0.5 * torsoLen));
    }
    const med = v => v.sort((p, q) => p - q)[1];
    let r1 = med(ra), r2 = med(rb); const lim = cap * torsoLen;
    r1 = Math.min(r1, lim, 1.5 * Math.max(4, r2)); r2 = Math.min(r2, lim, 1.5 * Math.max(4, r1));
    if (r1 < 3 && r2 < 3) continue;
    limbs.push({ P, L, ux, uy, nx, ny, r1: Math.max(3, r1), r2: Math.max(3, r2), g1: Math.min(...ga), g2: Math.min(...gb), f: R.limb[part] ?? 1, end: part === 'lowerarm' || part === 'lowerleg' });
  }

  // torso: measure the width at a few heights (median of nearby rows, so a hand or a gap can't throw it off),
  // then draw a smooth outline through them, from just below the hips to the shoulders
  const rows = new Map();
  const yTop = Math.round(shMid.y - 0.05 * torsoLen), yBot = Math.round(hipMid.y + 0.12 * torsoLen);
  const tOf = y => (hipMid.y - y) / (hipMid.y - shMid.y), cOf = t => lerp(hipMid.x, shMid.x, t);
  const rowWidth = y => {
    const t = tOf(y), c = cOf(t);
    let a = scan(c, y, 1, 0, 1.2 * torsoLen), b = scan(c, y, -1, 0, 1.2 * torsoLen);
    if (!side && t < 0.85) {   // don't let the torso run into an arm that touches it
      for (const L of limbs) if (Math.abs(L.uy) > 0.5) {
        const s = (y - L.P.y) / (L.uy * L.L); if (s < 0 || s > 1) continue;
        const ax = L.P.x + L.ux * L.L * s - c, rr = Math.min(L.r1, L.r2);
        if (ax > 0) a = Math.min(a, Math.max(0, ax - 0.4 * rr)); else b = Math.min(b, Math.max(0, -ax - 0.4 * rr));
      }
    }
    return [a, b, gapScan(c + a, y, 1, 0, 0.8 * torsoLen), gapScan(c - b, y, -1, 0, 0.8 * torsoLen)];
  };
  const knots = [];
  for (let t = 0; t <= 1.0001; t += 0.1) {
    const y0 = Math.round(lerp(hipMid.y, shMid.y, t)), V = [[], [], [], []];
    for (let dy = -6; dy <= 6; dy += 2) rowWidth(y0 + dy).forEach((v, k) => V[k].push(v));
    V.forEach(v => v.sort((p, q) => p - q));
    knots.push({ t, a: Math.max(3, V[0][3]), b: Math.max(3, V[1][3]), ga: V[2][3], gb: V[3][3] });
  }
  const knotAt = (t, k) => { t = Math.max(0, Math.min(1, t)); const i = Math.min(knots.length - 2, Math.floor(t * 10)), f = t * 10 - i, s = f * f * (3 - 2 * f); return lerp(knots[i][k], knots[i + 1][k], s); };
  for (let y = yTop; y <= yBot; y++) {
    const t = tOf(y), tt = Math.max(0, Math.min(1, t));
    let fa, fb;   // side view: belly depth changes at least as much as waist width
    { const belly = Math.max(0, 1 - Math.abs(tt - 0.3) / 0.35), f0 = Math.min(bandAt(tt, 'zf'), bandAt(tt, 'x')), front = 1 - (1 + 1.3 * belly) * (1 - f0), back = bandAt(tt, 'zb'), fx = bandAt(tt, 'x');
      fa = lerp(fx, A.facing > 0 ? front : back, sideW); fb = lerp(fx, A.facing > 0 ? back : front, sideW); }
    const fade = Math.max(0, Math.min(1, (y - yTop) / (0.06 * torsoLen), (yBot - y) / (0.12 * torsoLen)));   // ease in/out at the ends
    rows.set(y, { c: cOf(t), a: knotAt(t, 'a'), b: knotAt(t, 'b'), ga: knotAt(t, 'ga'), gb: knotAt(t, 'gb'), fa: lerp(1, fa, fade), fb: lerp(1, fb, fade) });
  }

  // face (front only): cheeks and jaw follow the 3D face (R.face = cheek-width change; doubled because that
  // average includes the back of the head, which hardly changes)
  let face = null;
  if (!side && lm[0].v > 0.6 && lm[7].v > 0.5 && lm[8].v > 0.5) {
    const eyeY = (lm[2].y + lm[5].y) / 2, mouthY = (lm[9].y + lm[10].y) / 2;
    face = { c: lm[0].x, hw: Math.abs(lm[7].x - lm[8].x) / 2, y0: eyeY, y1: mouthY + 1.1 * (mouthY - eyeY), f: Math.max(0.85, Math.min(1.15, 1 + 2 * ((R.face ?? 1) - 1))) };
  }
  return { rows, limbs, face, torsoLen };
}

// Forward push at point (x, y): returns [dx, dy]. Each part pulls its own outline in (or out) and drags the
// empty space next to it along with a smooth tail that stops before the next body part (an arm, the other leg).
function push(parts, x, y) {
  let dx = 0, dy = 0;
  const along = (d, a, b, fa, fb, ga = 1e9, gb = 1e9) => {   // d = signed distance from the centre line
    const pos = d >= 0, w = pos ? a : b, f = pos ? fa : fb, ad = Math.abs(d), D = w * (f - 1);
    if (ad <= w) return d * (f - 1);
    const l = Math.max(2, Math.min(0.85 * (pos ? ga : gb), Math.max(0.12 * w, Math.min(0.8 * w, 3 * Math.abs(D)))));
    return Math.sign(d) * D * fall((ad - w) / l);
  };
  const row = parts.rows.get(Math.round(y));
  if (row) dx += along(x - row.c, row.a, row.b, row.fa, row.fb, row.ga, row.gb);
  for (const L of parts.limbs) {
    const rx = x - L.P.x, ry = y - L.P.y, s = (rx * L.ux + ry * L.uy) / L.L, d = rx * L.nx + ry * L.ny;
    let f = L.f;
    const out = s < 0 ? -s : s > 1 ? s - 1 : 0;   // past the ends of the bone: fade out
    if (out) f = lerp(1, f, fall(out * L.L / (0.5 * Math.max(L.r1, L.r2))));
    if (L.end && s > 0.85) f = lerp(f, 1, Math.min(1, (s - 0.85) / 0.25));   // hands and feet keep their size
    if (f === 1) continue;
    const u = along(d, L.r1, L.r2, f, f, L.g1, L.g2);
    dx += u * L.nx; dy += u * L.ny;
  }
  const F = parts.face;
  if (F && y > F.y0 - 0.3 * (F.y1 - F.y0) && y < F.y1 + 0.2 * (F.y1 - F.y0)) {
    const v = y < F.y0 ? 1 - (F.y0 - y) / (0.3 * (F.y1 - F.y0)) : y > F.y1 ? 1 - (y - F.y1) / (0.2 * (F.y1 - F.y0)) : 1;
    dx += along(x - F.c, F.hw, F.hw, lerp(1, F.f, v), lerp(1, F.f, v));
  }
  return [dx, dy];
}

// Draw the reshaped photo into `out` (a canvas). R = ratios from body3d.shapeRatios().
export function reshape(A, img, R, out) {
  const W = A.w, H = A.h;
  out.width = W; out.height = H;
  const parts = A._parts && A._partsR === R ? A._parts : (A._parts = buildParts(A, R), A._partsR = R, A._parts);
  const g = 4, gw = Math.ceil(W / g) + 1, gh = Math.ceil(H / g) + 1;
  // 1) how far each point of the photo moves, on a coarse grid, softened so nothing tears
  let UX = new Float32Array(gw * gh), UY = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const [dx, dy] = push(parts, i * g, j * g); UX[j * gw + i] = dx; UY[j * gw + i] = dy; }
  const blur = (F, r) => {
    const T = new Float32Array(F.length);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const ii = i + k; if (ii >= 0 && ii < gw) { s += F[j * gw + ii]; n++; } } T[j * gw + i] = s / n; }
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const jj = j + k; if (jj >= 0 && jj < gh) { s += T[jj * gw + i]; n++; } } F[j * gw + i] = s / n; }
  };
  for (let p = 0; p < 2; p++) { blur(UX, 2); blur(UY, 2); }
  const U = (F, x, y) => { const gx = Math.max(0, Math.min(gw - 1.001, x / g)), gy = Math.max(0, Math.min(gh - 1.001, y / g)), i = gx | 0, j = gy | 0, fx = gx - i, fy = gy - j, k = j * gw + i;
    return (F[k] * (1 - fx) + F[k + 1] * fx) * (1 - fy) + (F[k + gw] * (1 - fx) + F[k + gw + 1] * fx) * fy; };
  // 2) for each output point, find where it came from
  const mapX = new Float32Array(gw * gh), mapY = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const ox = i * g, oy = j * g; let x = ox, y = oy;
    for (let it = 0; it < 6; it++) { x = ox - U(UX, x, y); y = oy - U(UY, x, y); }
    mapX[j * gw + i] = x; mapY[j * gw + i] = y;
  }
  const sctx = (A._src ||= (() => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, W, H); return x.getImageData(0, 0, W, H); })());
  const src = sctx.data, ctx = out.getContext('2d'), dst = ctx.createImageData(W, H), D = dst.data;
  for (let y = 0; y < H; y++) {
    const gy = y / g, j = Math.min(gh - 2, gy | 0), fy = gy - j;
    for (let x = 0; x < W; x++) {
      const gx = x / g, i = Math.min(gw - 2, gx | 0), fx = gx - i, k = j * gw + i;
      const sxp = (mapX[k] * (1 - fx) + mapX[k + 1] * fx) * (1 - fy) + (mapX[k + gw] * (1 - fx) + mapX[k + gw + 1] * fx) * fy;
      const syp = (mapY[k] * (1 - fx) + mapY[k + 1] * fx) * (1 - fy) + (mapY[k + gw] * (1 - fx) + mapY[k + gw + 1] * fx) * fy;
      const x0 = Math.max(0, Math.min(W - 2, sxp | 0)), y0 = Math.max(0, Math.min(H - 2, syp | 0));
      const ax = Math.max(0, Math.min(1, sxp - x0)), ay = Math.max(0, Math.min(1, syp - y0));
      const p = (y0 * W + x0) * 4, o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[p + c] * (1 - ax) + src[p + 4 + c] * ax, bot = src[p + W * 4 + c] * (1 - ax) + src[p + W * 4 + 4 + c] * ax;
        D[o + c] = top * (1 - ay) + bot * ay;
      }
      D[o + 3] = 255;
    }
  }
  ctx.putImageData(dst, 0, 0);
}

// --- keep photos on this phone (IndexedDB), never in backups ---------------------------------------
function db() {
  return new Promise((res, rej) => { const r = indexedDB.open('bodyforecast-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function tx(mode, fn) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('photos', mode); const r = fn(t.objectStore('photos')); t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error); }); }
export const savePhoto = (slot, A) => { const { _parts, _partsR, _src, ...keep } = A; return tx('readwrite', s => s.put(keep, slot)); };
export const loadPhoto = slot => tx('readonly', s => s.get(slot));
export const deletePhoto = slot => tx('readwrite', s => s.delete(slot));
