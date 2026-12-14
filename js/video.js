// Workout video -> log + form tips.
//  1) The video is played (muted, fast) on this device and turned into frames.
//  2) Reps are counted on this device from the motion (free): the main up/down movement is found
//     (first principal component of small grey frames) and its repeats are counted.
//  3) ~12 frames go to Claude (user's own key) to name the exercise, check the count and give form tips.
//     The video itself is never uploaded; only those still frames are sent.
import { aiSettings } from './photo.js';

const SMALL_W = 64, SMALL_H = 48, MAX_SECONDS = 180, KEY_FRAMES = 12;

// Play the video and collect small grey frames (for counting) + a few bigger JPEG frames (for Claude).
export async function extractFrames(file, onProgress = () => {}) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  // Keep it in the page (invisible): some browsers skip frames of videos that aren't on the page.
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(v);
  try {
    await new Promise((ok, bad) => { v.onloadedmetadata = ok; v.onerror = () => bad(new Error('This video format can’t be opened here. Try a normal phone video (MP4/MOV).')); });
    if (v.duration === Infinity) {   // some recorded clips don't store their length: jump to the end to find it
      await new Promise(ok => { v.ondurationchange = () => { if (v.duration !== Infinity) ok(); }; v.currentTime = 1e7; setTimeout(ok, 4000); });
      v.currentTime = 0; await new Promise(ok => { v.onseeked = ok; setTimeout(ok, 1500); });
    }
    const dur = v.duration;
    if (!isFinite(dur) || dur <= 0) throw new Error('Could not read the video length.');
    if (dur > MAX_SECONDS) throw new Error('Video is longer than 3 minutes — trim it to one set or exercise.');
    const small = document.createElement('canvas'); small.width = SMALL_W; small.height = SMALL_H;
    const sg = small.getContext('2d', { willReadFrequently: true });
    const big = document.createElement('canvas');
    const scale = Math.min(1, 512 / Math.max(v.videoWidth, v.videoHeight));
    big.width = Math.round(v.videoWidth * scale); big.height = Math.round(v.videoHeight * scale);
    const bg = big.getContext('2d');
    const series = []; const keys = [];
    const keyTimes = Array.from({ length: KEY_FRAMES }, (_, i) => (dur * (i + 0.5)) / KEY_FRAMES);
    const grab = (t) => {
      sg.drawImage(v, 0, 0, SMALL_W, SMALL_H);
      const d = sg.getImageData(0, 0, SMALL_W, SMALL_H).data; const g = new Float32Array(SMALL_W * SMALL_H);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      series.push({ t, g });
      while (keys.length < KEY_FRAMES && t >= keyTimes[keys.length]) {
        bg.drawImage(v, 0, 0, big.width, big.height);
        keys.push({ t, jpeg: big.toDataURL('image/jpeg', 0.8).split(',')[1] });
      }
      onProgress(Math.min(1, t / dur));
    };
    if ('requestVideoFrameCallback' in v) {
      // Fast path: play at 2x and grab every decoded frame.
      v.playbackRate = 2;
      await new Promise((ok, bad) => {
        const step = (_, meta) => { grab(meta.mediaTime); if (!v.ended) v.requestVideoFrameCallback(step); };
        v.requestVideoFrameCallback(step);
        v.onended = ok; v.onerror = () => bad(new Error('The video stopped playing.'));
        v.play().catch(bad);
      });
    }
    if (series.length < dur * 6) {
      // Too few frames came through (or no frame callback): step through the video 8 times a second instead.
      series.length = 0; keys.length = 0; v.pause();
      for (let t = 0; t < dur; t += 1 / 8) {
        await new Promise(ok => { const to = setTimeout(ok, 1500); v.onseeked = () => { clearTimeout(to); ok(); }; v.currentTime = t; });
        grab(t);
      }
    }
    while (keys.length < KEY_FRAMES && series.length) {   // very short clip: top up from the end
      bg.drawImage(v, 0, 0, big.width, big.height); keys.push({ t: dur, jpeg: big.toDataURL('image/jpeg', 0.8).split(',')[1] });
    }
    return { duration: dur, series, keys };
  } finally { v.removeAttribute('src'); v.load(); v.remove(); URL.revokeObjectURL(url); }
}

// Count repeats of the main movement. Returns { reps, periodSec, signal }.
export function countReps(series, duration) {
  if (series.length < 10) return { reps: 0, periodSec: null, signal: [] };
  // resample to an even 10 per second
  const fps = 10, n = Math.max(10, Math.floor(duration * fps)); const D = series[0].g.length;
  const X = []; let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fps; while (k < series.length - 1 && series[k + 1].t <= t) k++;
    X.push(series[k].g);
  }
  const mean = new Float32Array(D); for (const x of X) for (let j = 0; j < D; j++) mean[j] += x[j] / n;
  const C = X.map(x => { const c = new Float32Array(D); for (let j = 0; j < D; j++) c[j] = x[j] - mean[j]; return c; });
  // first principal component by power iteration
  let v = new Float32Array(D).map((_, j) => Math.sin(j * 12.9898) * 0.5 + 0.5);
  for (let it = 0; it < 40; it++) {
    const s = C.map(c => { let a = 0; for (let j = 0; j < D; j++) a += c[j] * v[j]; return a; });
    const nv = new Float32Array(D); C.forEach((c, i) => { for (let j = 0; j < D; j++) nv[j] += c[j] * s[i]; });
    let norm = 0; for (let j = 0; j < D; j++) norm += nv[j] * nv[j]; norm = Math.sqrt(norm) || 1;
    for (let j = 0; j < D; j++) nv[j] /= norm; v = nv;
  }
  let sig = C.map(c => { let a = 0; for (let j = 0; j < D; j++) a += c[j] * v[j]; return a; });
  // smooth (0.3 s) and remove slow drift (3 s)
  const ma = (a, w) => a.map((_, i) => { let s = 0, m = 0; for (let j = Math.max(0, i - w); j <= Math.min(a.length - 1, i + w); j++) { s += a[j]; m++; } return s / m; });
  const slow = ma(sig, 15); sig = ma(sig.map((x, i) => x - slow[i]), 1);
  const mu = sig.reduce((a, b) => a + b, 0) / n; const sd = Math.sqrt(sig.reduce((a, b) => a + (b - mu) ** 2, 0) / n) || 1;
  const z = sig.map(x => (x - mu) / sd);
  // Period from autocorrelation (0.6 s .. 8 s per rep). Two or three reps together repeat just as well as one,
  // so take the shortest lag that peaks nearly as high as the best one; the plain maximum halves fast sets.
  const top = Math.min(80, Math.floor(n / 2)), r = [];
  for (let lag = 5; lag <= top + 1; lag++) { let a = 0; for (let i = 0; i + lag < n; i++) a += z[i] * z[i + lag]; r[lag] = a / (n - lag); }
  const peaks = []; for (let lag = 6; lag <= top; lag++) if (r[lag] > 0.2 && r[lag] > r[lag - 1] && r[lag] >= r[lag + 1]) peaks.push(lag);
  const bestR = Math.max(...peaks.map(l => r[l])), best = peaks.find(l => r[l] >= 0.75 * bestR);
  if (!best) return { reps: 0, periodSec: null, signal: z };
  // A rep = a peak with a dip on BOTH sides (a full swing), so a still start/end isn't counted.
  // The signal can come out upside down (tracking "arm down" instead of "arm up"), so count both ways and keep the larger.
  const minGap = Math.round(best * 0.6), reach = Math.ceil(best * 1.2);
  const count = (s) => {
    let reps = 0, last = -1e9;
    for (let i = 0; i < n; i++) {
      const y = s * z[i];
      if (y <= 0.3 || (i > 0 && y < s * z[i - 1]) || (i < n - 1 && y < s * z[i + 1]) || i - last < minGap) continue;
      let left = false, right = false;
      for (let j = Math.max(0, i - reach); j < i && !left; j++) left = s * z[j] < -0.3;
      for (let j = i + 1; j <= Math.min(n - 1, i + reach) && !right; j++) right = s * z[j] < -0.3;
      if (left && right) { reps++; last = i; }
    }
    return reps;
  };
  return { reps: Math.max(count(1), count(-1)), periodSec: best / fps, signal: z };
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['exercise', 'is_exercise', 'reps', 'sets', 'met', 'form_good', 'form_tips', 'confidence', 'note'],
  properties: {
    is_exercise: { type: 'boolean', description: 'false if the frames do not show someone exercising' },
    exercise: { type: 'string', description: 'Short name, e.g. "Dumbbell bicep curls"' },
    reps: { type: 'integer', description: 'Total reps you believe were done in the video' },
    sets: { type: 'integer' },
    met: { type: 'number', description: 'Typical MET value for this exercise at this effort (e.g. 3.5 for light curls, 6 for vigorous lifting)' },
    form_good: { type: 'array', items: { type: 'string' }, description: '1-2 short things done well' },
    form_tips: { type: 'array', items: { type: 'string' }, description: '2-4 short, specific form tips based on what is visible' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    note: { type: 'string', description: 'One short sentence on anything uncertain (camera angle, frames missing). Empty if none.' },
  },
};

export async function analyzeWorkout(frames, { localReps, duration, weightKg }) {
  const { key, model = 'claude-opus-5-5' } = aiSettings();
  if (!key) throw new Error('Add your Claude API key in Profile → Photo + Voice AI first (the same key works for videos).');
  const content = [];
  frames.keys.forEach((f, i) => {
    content.push({ type: 'text', text: `Frame ${i + 1}, at ${f.t.toFixed(1)} s:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.jpeg } });
  });
  content.push({ type: 'text', text:
`These are ${frames.keys.length} still frames, in order, from a ${duration.toFixed(0)}-second video of someone working out.
1) Say which exercise it is.
2) Reps: motion analysis of every frame of the video counted ${localReps} repeats of the main movement. You only see a few frames,
so use that count unless the frames clearly show it is wrong (for example two arms alternating, or a pause counted as a rep).
3) Give friendly, specific form feedback from what you can see (posture, range of motion, elbows, back, tempo, control).
Do not give medical advice; if something looks risky, say to slow down or lower the weight.` });
  const opus = /opus/.test(model);
  const headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true' };
  const body = { model, max_tokens: 16000, output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content }] };
  if (opus) { headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; body.fallbacks = 'default'; }
  let r;
  try { r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) }); }
  catch { throw new Error('No connection to Claude. Check the internet and try again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || r.statusText;
    if (r.status === 401) throw new Error('Claude says the API key is not valid. Check it in Profile → Photo + Voice AI.');
    if (r.status === 402 || /credit|billing/i.test(m)) throw new Error('Your Claude account needs credit (console.anthropic.com → Billing).');
    if (r.status === 429 || r.status === 529) throw new Error('Claude is busy right now — try again in a minute.');
    throw new Error('Claude error: ' + m);
  }
  if (j.stop_reason === 'refusal') throw new Error('Claude could not look at this video. Try another clip.');
  if (j.stop_reason === 'max_tokens') throw new Error('The answer was cut off — try again.');
  let out; try { out = JSON.parse((j.content || []).filter(b => b.type === 'text').map(b => b.text).join('')); }
  catch { throw new Error('Claude sent an answer the app could not read — try again.'); }
  const minutes = Math.max(1, Math.round(duration / 60));
  out.minutes = minutes;
  out.kcal = Math.round((out.met || 3.5) * (weightKg || 80) * (duration / 3600));   // MET x kg x hours
  return out;
}
