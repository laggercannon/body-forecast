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
