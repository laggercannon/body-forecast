// "Your video": a short clip of you turning around, reshaped frame by frame to the forecast date.
// Same idea as the photos (bodyphoto.js): MediaPipe finds the body in every frame, the 3D model says how much
// each part changes, and each frame is gently pushed in. Everything runs on the phone; nothing is uploaded.
import { detect, reshape } from './bodyphoto.js';

const MAX_SIDE = 480, FPS = 10, MAX_SECONDS = 12;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const toBlob = (cv, q = 0.85) => new Promise(r => cv.toBlob(r, 'image/jpeg', q));
const tick = () => new Promise(r => setTimeout(r, 0));

function seek(v, t) {
  return new Promise(res => {
    const done = () => { clearTimeout(to); v.removeEventListener('seeked', done); res(); };
    const to = setTimeout(done, 2000);
    v.addEventListener('seeked', done); v.currentTime = t;
  });
}

// Read the video, find the body in ~10 frames per second. onProgress(0..1).
export async function analyzeVideo(file, onProgress = () => {}) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('I couldn’t open this video. Try a normal video from your camera.')); });
    try { await v.play(); v.pause(); } catch { /* some phones need this to show frames; fine if not */ }
    const dur = Math.min(MAX_SECONDS, v.duration || 0);
    if (!(dur >= 1)) throw new Error('I need a video that is at least 1 second long.');
    const k = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const W = Math.round(v.videoWidth * k / 2) * 2, H = Math.round(v.videoHeight * k / 2) * 2;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const n = Math.floor(dur * FPS), frames = [];
    for (let i = 0; i < n; i++) {
      await seek(v, i / FPS + 0.02);
      ctx.drawImage(v, 0, 0, W, H);
      const d = await detect(cv, 2);
      const ok = d && [11, 12, 23, 24].every(j => d.lm[j].v > 0.3);
      frames.push({ blob: await toBlob(cv), ...(ok ? { lm: d.lm, mask: d.mask, mw: d.mw, mh: d.mh } : {}) });
      onProgress((i + 1) / n);
    }
    const found = frames.filter(f => f.lm).length;
    if (found < n * 0.5) throw new Error('I couldn’t find you in most of the video. Prop the phone up so your whole body stays in the picture the whole time.');
    smooth(frames);
    return { w: W, h: H, fps: FPS, frames };
  } finally { URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); }
}

// Joints jitter a little from frame to frame; smooth them, and work out how far each frame is turned to the side.
function smooth(frames) {
  const raw = frames.map(f => f.lm && f.lm.map(p => ({ ...p })));
  const wts = [1, 2, 1];
  frames.forEach((f, i) => {
    if (!f.lm) return;
    f.lm = f.lm.map((p, j) => {
      let x = 0, y = 0, s = 0;
      for (let k = -1; k <= 1; k++) { const q = raw[i + k]?.[j]; if (!q) continue; x += q.x * wts[k + 1]; y += q.y * wts[k + 1]; s += wts[k + 1]; }
      return { x: x / s, y: y / s, v: p.v };
    });
  });
  const turn = frames.map(f => {
    if (!f.lm) return null;
    const L = f.lm, mx = (L[11].x + L[12].x) / 2, my = (L[11].y + L[12].y) / 2, hx = (L[23].x + L[24].x) / 2, hy = (L[23].y + L[24].y) / 2;
    const torso = Math.hypot(mx - hx, my - hy), spread = Math.abs(L[11].x - L[12].x) / torso;
    return { s: clamp((0.55 - spread) / 0.3, 0, 1), face: Math.sign(L[0].x - mx) || 1 };
  });
  frames.forEach((f, i) => {
    if (!f.lm) return;
    let s = 0, c = 0, face = 0;
    for (let k = -2; k <= 2; k++) { const T = turn[i + k]; if (!T) continue; s += T.s; c++; face += T.face; }
    f.sideness = s / c; f.view = f.sideness > 0.5 ? 'side' : 'front'; f.facing = Math.sign(face) || turn[i].face;
  });
}

// Reshape every frame for ratios R. Returns one JPEG per frame (frames where no body was found stay as they are).
export async function renderVideo(V, R, onProgress = () => {}, isStale = () => false) {
  const out = document.createElement('canvas'), res = [];
  for (let i = 0; i < V.frames.length; i++) {
    const F = V.frames[i];
    if (!F.lm) res.push(F.blob);
    else {
      const img = await createImageBitmap(F.blob);
      const A = { w: V.w, h: V.h, lm: F.lm, mask: F.mask, mw: F.mw, mh: F.mh, view: F.view, sideness: F.sideness, facing: F.facing };
      reshape(A, img, R, out); img.close?.();
      res.push(await toBlob(out, 0.88));
    }
    onProgress((i + 1) / V.frames.length);
    if (isStale()) return null;
    if (i % 3 === 2) await tick();
  }
  return res;
}

// Make a side-by-side "Now | Future" video file to save or post. Plays it once in real time while recording.
export async function exportVideo(V, fut, label, loops = 2) {
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const type = types.find(t => window.MediaRecorder?.isTypeSupported?.(t));
  if (!type) throw new Error('This browser can’t save videos.');
  // tall 9:16 video (TikTok / Shorts / Reels): "Now" and the future side by side, a title on top
  const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1920;
  const gap = 12, W = (cv.width - gap) / 2, H = Math.min(cv.height * 0.8, W * V.h / V.w), y0 = Math.max(260, (cv.height - H) / 2);
  const ctx = cv.getContext('2d');
  const stream = cv.captureStream(V.fps), rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 });
  const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const stopped = new Promise(r => (rec.onstop = r));
  const tag = (txt, x, color) => {
    ctx.font = 'bold 44px system-ui, sans-serif'; ctx.textBaseline = 'top';
    const w = ctx.measureText(txt).width;
    ctx.fillStyle = '#000b'; ctx.fillRect(x, y0 + 16, w + 28, 62);
    ctx.fillStyle = color; ctx.fillText(txt, x + 14, y0 + 26);
  };
  const draw = async i => {
    const [a, b] = await Promise.all([createImageBitmap(V.frames[i].blob), createImageBitmap(fut[i])]);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
    const dw = H * V.w / V.h, dx = (W - dw) / 2;
    ctx.drawImage(a, dx, y0, dw, H); ctx.drawImage(b, W + gap + dx, y0, dw, H); a.close?.(); b.close?.();
    ctx.font = 'bold 72px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fff'; ctx.fillText('My body ' + label.toLowerCase(), cv.width / 2, y0 - 60); ctx.textAlign = 'left';
    tag('Now', 16, '#fff'); tag(label, W + gap + 16, '#ffb020');
  };
  await draw(0);
  rec.start();
  const t0 = performance.now(), n = V.frames.length * loops;
  for (let k = 0; k < n; k++) {
    await draw(k % V.frames.length);
    const wait = t0 + (k + 1) * 1000 / V.fps - performance.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
  }
  rec.stop(); await stopped;
  return new File(chunks, `body-forecast.${type.includes('mp4') ? 'mp4' : 'webm'}`, { type: type.split(';')[0] });
}
