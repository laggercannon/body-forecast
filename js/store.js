// Everything is saved in this browser only (localStorage). PC and iPhone each keep their own copy;
// use Profile > Backup to move data between them.
const KEY = 'bodyforecast.v1';

export function emptyState() {
  return {
    profile: { units: 'imperial', heightCm: null, weightKg: null, age: null, sex: 'male', bodyFatPct: null, lifestyle: 1.2 },
    foods: [], water: {}, workouts: [], activeDays: {}, healthDays: {}, coach: {}, goal: {}, health: { lastImport: null, latest: {} },
  };
}
export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.profile) { const e = emptyState(); return { ...e, ...s, profile: { ...e.profile, ...s.profile } }; }
  } catch (e) { /* fall through */ }
  return emptyState();
}
export function save(state) { localStorage.setItem(KEY, JSON.stringify(state)); }
// Water per day in ml; never below 0.
export function addWater(state, day, ml) { state.water[day] = Math.max(0, (state.water[day] || 0) + ml); }
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Merge a Health import: dates in the import replace old values; workouts are de-duplicated by id.
export function mergeHealth(state, res) {
  Object.assign(state.activeDays, res.activeDays);
  for (const d in res.healthDays || {}) state.healthDays[d] = { ...state.healthDays[d], ...res.healthDays[d] };
  const ids = new Set(res.workouts.map(w => w.id));
  state.workouts = state.workouts.filter(w => !ids.has(w.id)).concat(res.workouts);
  state.health.lastImport = new Date().toISOString();
  if (res.latest) for (const k of ['mass', 'fat', 'height']) if (res.latest[k]) state.health.latest[k] = res.latest[k];
}

// How many of a logged food: "Chips ×3" is 3; anything else starts at 1 (a gram entry is 1 × what was weighed).
export function qtyOf(f) { if (f.qty) return f.qty; const m = / ×(\d+(?:\.\d+)?)$/.exec(f.name); return m ? +m[1] : 1; }
// Change how many of a logged food you had. Calories and macros are kept per 1 in f.base, so editing back and forth never drifts.
export function setQty(f, q) {
  q = Math.min(99, Math.max(0.25, Math.round(q * 100) / 100));
  if (!f.base) {
    const old = qtyOf(f), x = / ×\d+(?:\.\d+)?$/.exec(f.name), g = !x && / (\d+(?:\.\d+)?) (g|ml)$/.exec(f.name);
    f.base = { name: x ? f.name.slice(0, x.index) : g ? f.name.slice(0, g.index) : f.name, amt: g ? +g[1] : 0, unit: g ? g[2] : '', per: {} };
    for (const k of ['kcal', 'p', 'c', 'f', 'fi']) if (f[k] != null) f.base.per[k] = f[k] / old;
  }
  const b = f.base, r1 = v => Math.round(v * 10) / 10;
  f.qty = q;
  for (const k in b.per) f[k] = k === 'kcal' ? Math.round(b.per[k] * q) : r1(b.per[k] * q);
  f.name = b.unit ? `${b.name} ${r1(b.amt * q)} ${b.unit}` : q === 1 ? b.name : `${b.name} ×${q}`;
}

// One exercise = one workout a day. Logging an exercise you already logged that day adds its sets (or minutes) to it.
const sameWorkout = (a, b) => a.date === b.date && a.source === 'manual' && b.source === 'manual' && a.kind === b.kind && (a.kind === 'lift' ? !!(a.setList && b.setList) : a.kind === 'cardio')
  && a.type.toLowerCase() === b.type.toLowerCase();
function mergeInto(a, b) {
  if (a.kind === 'lift') a.setList = [...(a.setList || []), ...(b.setList || [])];
  else { a.minutes = (+a.minutes || 0) + (+b.minutes || 0); a.kcal = (+a.kcal || 0) + (+b.kcal || 0); }
}
export function addWorkout(state, w) {
  const had = state.workouts.find(x => sameWorkout(x, w));
  if (had) { mergeInto(had, w); return had; }
  state.workouts.push(w); return w;
}
// Joins workouts that were logged twice on the same day (from before this rule). Returns true if anything changed.
export function combineWorkouts(state) {
  const out = [];
  for (const w of state.workouts) { const had = out.find(x => sameWorkout(x, w)); if (had) mergeInto(had, w); else out.push(w); }
  const changed = out.length !== state.workouts.length; state.workouts = out; return changed;
}
