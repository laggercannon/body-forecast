// 3D body from the free MakeHuman model (CC0 — free for any use; see vendor/makehuman/LICENSE-MakeHuman-assets.md).
// A real human mesh is reshaped with MakeHuman's weight / muscle / sex shapes so fat shows where it really goes
// (softer chest, belly, love handles, arms, thighs, face), then a small skeleton makes it walk.
import * as THREE from '../vendor/three.module.js';

let dataPromise = null;
export function loadBodyData() {
  if (!dataPromise) dataPromise = (async () => {
    const base = new URL('../vendor/makehuman/', import.meta.url);
    const [meta, buf] = await Promise.all([
      fetch(new URL('body.json', base)).then(r => { if (!r.ok) throw new Error('body.json ' + r.status); return r.json(); }),
      fetch(new URL('body.bin', base)).then(r => { if (!r.ok) throw new Error('body.bin ' + r.status); return r.arrayBuffer(); }),
    ]);
    const n = meta.nVerts, o = meta.offsets;
    const targets = {};
    for (const t of meta.targets) targets[t] = new Int16Array(buf, o['t:' + t], n * 3);
    return {
      meta, n,
      positions: new Float32Array(buf, o.positions, n * 3),
      index: new Uint16Array(buf, o.index, meta.nIndex),
      skinIndex: new Uint8Array(buf, o.skinIndex, n * 4),
      skinWeight: new Uint8Array(buf, o.skinWeight, n * 4),
      targets,
    };
  })();
  return dataPromise;
}

// --- body numbers -> MakeHuman "weight" and "muscle" sliders (0..1, 0.5 = average) ---------------
// Fat mass index (fat kg / m²) drives weight; lean mass index drives muscle, compared with what is
// usual for someone carrying that much fat (heavier people also carry more lean mass).
const NORM = {
  male:   { F: [1.5, 4.5, 9.5], L: 18.5, Lr: 5 },
  female: { F: [3, 6.5, 12],   L: 15,   Lr: 4 },
};
const clamp01 = x => Math.max(0, Math.min(1, x));
export function sliders({ heightCm, weightKg, bfPct, sex }) {
  const s = sex === 'female' ? 'female' : 'male', N = NORM[s];
  const h = heightCm / 100, fm = weightKg * bfPct / 100;
  const F = fm / (h * h), L = (weightKg - fm) / (h * h);
  const [fmin, favg, fmax] = N.F;
  // "max weight" in MakeHuman is only about BMI 30, so heavier bodies go past it (up to 1.9).
  const weight = Math.min(1.9, Math.max(0, F < favg ? 0.5 * (F - fmin) / (favg - fmin) : 0.5 + 0.5 * (F - favg) / (fmax - favg)));
  const expectL = N.L + 0.55 * (F - favg);   // extra lean mass that comes with carrying more weight
  const muscle = clamp01(0.5 + 0.5 * (L - expectL) / N.Lr);
  return { sex: s, weight, muscle, heightM: h };
}
// MakeHuman's own blend: each slider mixes its min / average / max shapes.
const mix3 = v => v < 0.5 ? { min: 1 - 2 * v, average: 2 * v, max: 0 } : { min: 0, average: 2 - 2 * v, max: 2 * v - 1 };   // past 1 it carries on the same way

// Face and neck follow body FAT. MakeHuman's weight shapes barely change the face, and its "muscle" shape widens
// the jaw and neck (a face would look fuller after losing fat while lifting). So the head gets average muscle,
// and face fat is added here, where people put it on and lose it first: cheeks and jowls, under the chin
// (double chin) and the neck. Amount follows the fat slider (0.5 = average fat; more fat = fuller, less = leaner).
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const gauss = (x, m, s) => Math.exp(-0.5 * ((x - m) / s) ** 2);
let faceCache = null;
function getFaceField(D) {
  if (faceCache && faceCache.D === D) return faceCache;
  const P = D.positions, jy = (name, k = 1) => { const l = D.meta.joints[name]; let v = 0; for (const i of l) v += P[i * 3 + k]; return v / l.length; };
  const neck = jy('neck01'), H = jy('head_tail') - neck;   // model units (dm); u = 0 at the neck joint, 1 at the top of the head
  const n = D.n, mask = new Float32Array(n), dir = new Float32Array(n * 3);
  const s = H / 2.514;   // the numbers below were measured on the base head (H = 2.514)
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], u = (y - neck) / H, ax = Math.abs(x) / s, zz = z / s;
    mask[i] = sstep(-0.35, -0.05, u);                                          // head + neck get average muscle
    let dx = 0, dy = 0, dz = 0;
    // cheeks + jowls: sides of the lower face, pushed out (and a little forward)
    const wc = gauss(u, 0.25, 0.11) * sstep(0.2, 0.5, ax) * sstep(0.2, 0.9, zz);
    dx += Math.sign(x) * 0.11 * wc; dz += 0.04 * wc;
    // under the chin: fills the angle between chin and neck (double chin)
    const wsm = gauss(u, 0.06, 0.05) * sstep(0.35, 0.75, zz) * (1 - sstep(0.3, 0.6, ax));
    dz += 0.17 * wsm; dy -= 0.05 * wsm;
    // neck: a bit thicker all round
    const wn = gauss(u, -0.02, 0.09) * (1 - sstep(0.6, 1.0, ax));
    const rx = x / s, rz = zz - 0.2, rl = Math.hypot(rx, rz) || 1;
    dx += 0.07 * wn * rx / rl; dz += 0.07 * wn * rz / rl;
    dir[i * 3] = dx * s; dir[i * 3 + 1] = dy * s; dir[i * 3 + 2] = dz * s;
  }
  faceCache = { D, mask, dir }; return faceCache;
}
function morphRaw(D, sl) {
  const out = Float32Array.from(D.positions);
  const add = (name, w) => {
    const t = D.targets[name]; if (!t || !w) return;
    const k = w * D.meta.deltaScale;
    for (let i = 0; i < out.length; i++) if (t[i]) out[i] += t[i] * k;
  };
  for (const r of ['african', 'asian', 'caucasian']) add(`${r}-${sl.sex}-young`, 1 / 3);
  const wm = mix3(sl.muscle), ww = mix3(sl.weight);
  for (const m in wm) for (const w in ww) add(`universal-${sl.sex}-young-${m}muscle-${w}weight`, wm[m] * ww[w]);
  return out;
}
function morph(D, sl) {
  const out = morphRaw(D, sl);
  if (sl.oldFace) return out;
  const head = morphRaw(D, { ...sl, muscle: 0.5 }), F = getFaceField(D);
  const fat = sl.weight - 0.5, A = fat > 0 ? fat : 0.6 * fat;   // leaner than average: a little hollower, not as much
  for (let i = 0; i < D.n; i++) {
    const w = F.mask[i]; if (!w) continue;
    for (let k = 0; k < 3; k++) out[i * 3 + k] += (head[i * 3 + k] - out[i * 3 + k]) * w + F.dir[i * 3 + k] * A;
  }
  return out;
}

// --- how much each part of the body gets wider / narrower between two body states ---------------
// Used to reshape real photos. Torso: width (x) and front/back depth (z) in bands from the hips (t=0)
// to the shoulders (t=1). Limbs: average thickness. Face: cheek width.
function measure(D, metrics) {
  const sl = { ...sliders(metrics), oldFace: metrics.oldFace }, p = morph(D, sl);
  const J = {};
  for (const [name, list] of Object.entries(D.meta.joints)) {
    const v = [0, 0, 0]; for (const i of list) for (let k = 0; k < 3; k++) v[k] += p[i * 3 + k];
    J[name] = v.map(x => x / list.length);
  }
  const bone = i => { let b = 0, w = -1; for (let k = 0; k < 4; k++) if (D.skinWeight[i * 4 + k] > w) { w = D.skinWeight[i * 4 + k]; b = D.skinIndex[i * 4 + k]; } return D.meta.bones[b]; };
  const hipY = (J['upperleg01.L'][1] + J['upperleg01.R'][1]) / 2, shY = (J['upperarm01.L'][1] + J['upperarm01.R'][1]) / 2;
  const cx = J.spine05[0], cz = J.spine05[2];
  const NB = TORSO_BANDS.length, band = TORSO_BANDS.map(() => ({ x: 0, zf: 0, zb: 0 }));
  const limbs = {}, face = { x: 0, n: 0 };
  const segOf = { 'upperleg': ['upperleg01', 'lowerleg01'], 'lowerleg': ['lowerleg01', 'foot'], 'upperarm': ['upperarm01', 'lowerarm01'], 'lowerarm': ['lowerarm01', 'wrist'] };
  const seen = new Set();
  for (const i of D.index) {
    if (seen.has(i)) continue; seen.add(i);
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2], b = bone(i);
    if (b === 'root') {
      const t = (y - hipY) / (shY - hipY);
      if (t >= TORSO_BANDS[0] - 0.06 && t <= TORSO_BANDS[NB - 1] + 0.06) {
        let k = 0, best = 9; TORSO_BANDS.forEach((tb, j) => { if (Math.abs(tb - t) < best) { best = Math.abs(tb - t); k = j; } });
        const B = band[k]; B.x = Math.max(B.x, Math.abs(x - cx)); B.zf = Math.max(B.zf, z - cz); B.zb = Math.max(B.zb, cz - z);
      }
      const fy = (y - J.neck01[1]) / (J.head_tail[1] - J.neck01[1]);   // 0 at the neck, 1 at the top of the head
      if (fy > 0.15 && fy < 0.45) { face.x += Math.abs(x - cx); face.n++; }   // jaw and cheeks
    } else {
      const [part, sd] = b.split('.'); const seg = segOf[part]; if (!seg) continue;
      const a = J[`${seg[0]}.${sd}`], c = J[`${seg[1]}.${sd}`];
      const ab = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
      const s = Math.max(0, Math.min(1, ((x - a[0]) * ab[0] + (y - a[1]) * ab[1] + (z - a[2]) * ab[2]) / L2));
      if (s < 0.15 || s > 0.85) continue;   // skip the joints, they barely change
      const d = Math.hypot(x - a[0] - s * ab[0], y - a[1] - s * ab[1], z - a[2] - s * ab[2]);
      const L = limbs[part] || (limbs[part] = { sum: 0, n: 0 }); L.sum += d; L.n++;
    }
  }
  const limb = {}; for (const k in limbs) limb[k] = limbs[k].sum / limbs[k].n;
  let lo = Infinity, hi = -Infinity; for (const i of seen) { const y = p[i * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; }
  return { band, limb, face, h: hi - lo };
}
const TORSO_BANDS = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.0];
export async function shapeRatios(metricsNow, metricsFuture) {
  const D = await loadBodyData();
  const a = measure(D, metricsNow), b = measure(D, metricsFuture);
  const k = a.h / b.h, r = (x, y) => (x > 1e-6 ? Math.min(1.3, Math.max(0.7, k * y / x)) : 1);   // same real height for both
  return {
    bands: TORSO_BANDS.map((t, i) => ({ t, x: r(a.band[i].x, b.band[i].x), zf: r(a.band[i].zf, b.band[i].zf), zb: r(a.band[i].zb, b.band[i].zb) })),
    limb: Object.fromEntries(Object.keys(a.limb).map(k => [k, r(a.limb[k], b.limb[k])])),
    face: r(a.face.x / a.face.n, b.face.x / b.face.n),
    look: { bf0: metricsNow.bfPct, bf1: metricsFuture.bfPct, lean0: metricsNow.weightKg * (1 - metricsNow.bfPct / 100), lean1: metricsFuture.weightKg * (1 - metricsFuture.bfPct / 100), sex: metricsNow.sex },
  };
}

// --- build one figure: returns a Group (scaled to real height, feet on the floor) ----------------
export function buildBodyFrom(D, metrics, material, clothes = null) {
  const sl = { ...sliders(metrics), oldFace: metrics.oldFace };
  const p = morph(D, sl);
  // size: only vertices that are part of the skin (not the joint helpers)
  let minY = Infinity, maxY = -Infinity, sx = 0, sz = 0;
  for (const i of D.index) { const y = p[i * 3 + 1]; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const s = sl.heightM / (maxY - minY);
  const J = {};
  for (const [name, list] of Object.entries(D.meta.joints)) {
    const v = new THREE.Vector3(); for (const i of list) v.add(new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
    v.divideScalar(list.length); J[name] = v;
  }
  sx = J.spine05.x; sz = J.spine05.z;
  const pos = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) { pos[i] = (p[i] - sx) * s; pos[i + 1] = (p[i + 1] - minY) * s; pos[i + 2] = (p[i + 2] - sz) * s; }
  for (const v of Object.values(J)) v.set((v.x - sx) * s, (v.y - minY) * s, (v.z - sz) * s);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(D.index, 1));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Uint16Array.from(D.skinIndex), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from(D.skinWeight, x => x / 255), 4));
  g.computeVertexNormals();

  // skeleton: root (hips) -> legs, root -> arms
  const bone = (at, parent) => { const b = new THREE.Bone(); b.position.copy(at).sub(parent ? parent.userData.at : new THREE.Vector3()); b.userData.at = at.clone(); if (parent) parent.add(b); return b; };
  const root = bone(J.spine05, null);
  const B = { root }; const order = [root];
  for (const sd of ['L', 'R']) {
    const ul = bone(J[`upperleg01.${sd}`], root), ll = bone(J[`lowerleg01.${sd}`], ul), ft = bone(J[`foot.${sd}`], ll);
    B[`upperleg.${sd}`] = ul; B[`lowerleg.${sd}`] = ll; B[`foot.${sd}`] = ft;
  }
  for (const sd of ['L', 'R']) {
    const ua = bone(J[`upperarm01.${sd}`], root), la = bone(J[`lowerarm01.${sd}`], ua);
    B[`upperarm.${sd}`] = ua; B[`lowerarm.${sd}`] = la;
  }
  const bones = D.meta.bones.map(name => B[name]);
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.frustumCulled = false;
  mesh.add(root); root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));

  // arms: MakeHuman's rest pose has them out at an angle; bring them down beside the body
  // (a little further out for a wider body so they don't sink into the hips).
  const rig = { B, arms: [], legs: [] };
  for (const sd of ['L', 'R']) {
    const a = J[`upperarm01.${sd}`], e = J[`lowerarm01.${sd}`], w = J[`wrist.${sd}`];
    const side = Math.sign(a.x) || 1;
    const want = 0.06 + 0.12 * Math.min(1.9, sl.weight);                      // arm angle out from the body
    const up = e.clone().sub(a).normalize(), fore = w.clone().sub(e).normalize();
    const dUp = new THREE.Vector3(side * Math.sin(want), -Math.cos(want), 0);
    const qUp = new THREE.Quaternion().setFromUnitVectors(up, dUp);
    rig.arms.push({ ua: B[`upperarm.${sd}`], la: B[`lowerarm.${sd}`], side, qUp, dUp, fore, qUpInv: qUp.clone().invert() });
    rig.legs.push({ ul: B[`upperleg.${sd}`], ll: B[`lowerleg.${sd}`], ft: B[`foot.${sd}`], side: Math.sign(J[`upperleg01.${sd}`].x) || 1 });
  }
  if (clothes) addClothes(D, mesh, g, J, sl.sex, clothes);
  const grp = new THREE.Group(); grp.add(mesh); grp.userData.rig = rig; grp.userData.mesh = mesh;
  poseStand(grp);
  return grp;
}

// --- simple clothes: grey shorts (everyone) and a sports top (women) ----------------------------
// Each piece is the body's own skin in that area, pushed out a few millimetres, so it fits any body
// shape and moves with the same skeleton.
function addClothes(D, mesh, g, J, sex, material) {
  const pos = g.attributes.position.array, nrm = g.attributes.normal.array;
  const armBones = new Set(D.meta.bones.map((b, i) => b.includes('arm') ? i : -1).filter(i => i >= 0));
  const isArm = i => { let w = 0; for (let k = 0; k < 4; k++) if (armBones.has(D.skinIndex[i * 4 + k])) w += D.skinWeight[i * 4 + k]; return w > 110; };
  const hip = (J['upperleg01.L'].y + J['upperleg01.R'].y) / 2, knee = (J['lowerleg01.L'].y + J['lowerleg01.R'].y) / 2;
  const shoulder = (J['upperarm01.L'].y + J['upperarm01.R'].y) / 2, waist = J.spine05.y, torso = shoulder - waist;
  const pieces = [{ lo: hip - 0.5 * (hip - knee), hi: waist + 0.12 * torso, push: 0.006 }];       // shorts: waist to mid-thigh
  if (sex === 'female') pieces.push({ lo: waist + 0.50 * torso, hi: shoulder - 0.04 * torso, push: 0.005 });   // sports top: under the bust to the armpits
  for (const pc of pieces) {
    // band = 0 at the bottom hem, 1 at the top; the shader cuts exactly there, so hems are straight lines
    const band = new Float32Array(pos.length / 3);
    for (let i = 0; i < band.length; i++) band[i] = (pos[i * 3 + 1] - pc.lo) / (pc.hi - pc.lo);
    const inBand = i => band[i] >= 0 && band[i] <= 1;
    const idx = [];
    for (let t = 0; t < D.index.length; t += 3) {
      const a = D.index[t], b = D.index[t + 1], c = D.index[t + 2];
      if ((inBand(a) || inBand(b) || inBand(c)) && !isArm(a) && !isArm(b) && !isArm(c)) idx.push(a, b, c);
    }
    const p2 = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i++) p2[i] = pos[i] + nrm[i] * pc.push;
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.BufferAttribute(p2, 3));
    cg.setAttribute('band', new THREE.BufferAttribute(band, 1));
    cg.setAttribute('skinIndex', g.attributes.skinIndex);
    cg.setAttribute('skinWeight', g.attributes.skinWeight);
    cg.setIndex(idx);
    cg.computeVertexNormals();
    const cm = new THREE.SkinnedMesh(cg, material);
    cm.frustumCulled = false;
    mesh.add(cm);
    cm.bind(mesh.skeleton, mesh.bindMatrix);
  }
}

// Walking pose at time t (seconds): legs swing from the hip, knee bends on the forward swing,
// arms swing opposite to the legs, and the body bobs a little (lowest when the feet are apart).
export function poseWalk(grp, t) {
  const rig = grp.userData.rig; if (!rig) return;
  const p = t * Math.PI * 2 * 0.9;   // ~0.9 steps per second per leg
  for (const { ul, ll, ft, side } of rig.legs) {
    const q = p + (side > 0 ? Math.PI : 0);
    const hip = -0.36 * Math.sin(q), knee = 0.75 * Math.pow(Math.max(0, Math.cos(q)), 1.5) + 0.06;
    ul.rotation.set(hip, 0, 0); ll.rotation.set(knee, 0, 0); ft.rotation.set(-0.5 * (hip + knee), 0, 0);
  }
  for (const arm of rig.arms) {
    const swing = 0.30 * Math.sin(p + (arm.side > 0 ? 0 : Math.PI));
    setArm(arm, swing, 0.22 + Math.max(0, -swing) * 0.5);
  }
  grp.userData.mesh.position.y = -0.016 * Math.pow(Math.sin(p), 2) - 0.004;
  grp.userData.mesh.rotation.y = 0.04 * Math.sin(p);
}
// Arm pose: swing = forward/back at the shoulder, bend = elbow bend forward (radians).
const _qx = new THREE.Quaternion(), _ax = new THREE.Vector3(1, 0, 0), _d = new THREE.Vector3(), _q = new THREE.Quaternion();
function setArm(arm, swing, bend) {
  _qx.setFromAxisAngle(_ax, -swing);
  arm.ua.quaternion.copy(_qx).multiply(arm.qUp);
  // forearm: continue the upper arm, bent forward by `bend`, expressed in the upper arm's frame
  _d.copy(arm.dUp).applyAxisAngle(_ax, -bend).applyQuaternion(arm.qUpInv);
  arm.la.quaternion.copy(_q.setFromUnitVectors(arm.fore, _d));
}
export function poseStand(grp) {
  const rig = grp.userData.rig; if (!rig) return;
  for (const { ul, ll, ft } of rig.legs) { ul.rotation.set(0, 0, 0); ll.rotation.set(0, 0, 0); ft.rotation.set(0, 0, 0); }
  for (const arm of rig.arms) setArm(arm, 0, 0.12);
  grp.userData.mesh.position.y = 0; grp.userData.mesh.rotation.y = 0;
}

// --- a view with its own renderer (one canvas) ------------------------------------------------
export class BodyView {
  constructor(canvas, { color = 0xc9ced8 } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.0); key.position.set(2, 3, 4); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fd3ff, 1.2); rim.position.set(-3, 2, -3); this.scene.add(rim);
    this.material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.0 });
    this.clothMat = new THREE.MeshStandardMaterial({ color: 0x4d5563, roughness: 0.9, metalness: 0.0 });
    this.clothMat.onBeforeCompile = sh => {   // cut each piece cleanly at its hems (see addClothes)
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float band;\nvarying float vBand;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBand = band;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBand;')
        .replace('void main() {', 'void main() {\n  if (vBand < 0.0 || vBand > 1.0) discard;');
    };
    // "Now" outline: only its back faces are drawn, so it shows just where the old body sticks out past the new one.
    this.ghostMat = new THREE.MeshBasicMaterial({ color: 0x1f6fd0, side: THREE.BackSide, transparent: true, opacity: 0.55, depthWrite: false });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(0.45, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.001; this.scene.add(floor);
    this.pivot = new THREE.Group(); this.scene.add(this.pivot);
    // ground marks that slide backwards under the feet, so the figure looks like it walks forward
    this.marks = new THREE.Group(); this.pivot.add(this.marks);
    const markMat = new THREE.MeshBasicMaterial({ color: 0x8fa3bf, transparent: true, opacity: 0.35 });
    for (let i = 0; i < 8; i++) for (const x of [-0.32, 0.32]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.14), markMat); m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.002, 0); m.userData.z0 = i * 0.25; this.marks.add(m);
    }
    this.angle = 0.35; this.viewHeight = 1.85; this.walking = true; this.t = 0;
    const loop = (now) => {
      requestAnimationFrame(loop);
      if (!this.walking || !this.bodies || !this.canvas.offsetParent) return;
      this.t = now / 1000; this.render();
    };
    requestAnimationFrame(loop);
  }
  set(metrics, ghostMetrics = null) {
    for (const c of [...this.pivot.children]) { this.pivot.remove(c); if (c !== this.marks) c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.skeleton) o.skeleton.dispose(); }); }
    this.pivot.add(this.marks); this.bodies = null;
    const token = this.token = (this.token || 0) + 1;
    return loadBodyData().then(D => {
      if (token !== this.token) return;
      this.body = buildBodyFrom(D, metrics, this.material, this.clothMat); this.pivot.add(this.body); this.bodies = [this.body];
      if (ghostMetrics) { const g = buildBodyFrom(D, ghostMetrics, this.ghostMat); g.renderOrder = 2; this.pivot.add(g); this.bodies.push(g); }
      this.render();
    }).catch(err => console.error('3D body could not load', err));
  }
  frame(heightM) { this.viewHeight = Math.max(1.5, heightM) * 1.12; this.render(); }
  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.render();
  }
  render() {
    const vh = this.viewHeight; const dist = (vh / 2) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.02;
    this.pivot.rotation.y = this.angle;
    const speed = 0.9;   // metres per second, matched roughly to the step rate
    if (this.bodies) for (const b of this.bodies) this.walking ? poseWalk(b, this.t) : poseStand(b);
    this.marks.visible = this.walking;
    for (const m of this.marks.children) m.position.z = 1 - ((m.userData.z0 + this.t * speed) % 2);
    this.camera.position.set(0, vh * 0.47, dist); this.camera.lookAt(0, vh * 0.45, 0);
    this.renderer.render(this.scene, this.camera);
  }
}
