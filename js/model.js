// Body Forecast — the math. Pure functions, no DOM. Rough estimates, not medical advice.

export const KCAL_PER_KG = 7700;      // classic rule of thumb for 1 kg of body weight change
export const FORBES_C = 10.4;         // Forbes: share of change that is fat = FM / (FM + 10.4)

export function ymd(d) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

// Mifflin-St Jeor resting burn (kcal/day)
export function bmr({ weightKg, heightCm, age, sex }) {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === 'female' ? -161 : 5);
}

// Deurenberg 1991: body fat % from BMI, age, sex (used only when the user gives no body fat)
export function estimateBodyFat({ weightKg, heightCm, age, sex }) {
  const bmi = weightKg / Math.pow(heightCm / 100, 2);
  const bf = 1.2 * bmi + 0.23 * age - 10.8 * (sex === 'female' ? 0 : 1) - 5.4;
  return Math.min(60, Math.max(4, bf));
}

export function bodyFatOf(profile) {
  return profile.bodyFatPct > 0 ? profile.bodyFatPct : estimateBodyFat(profile);
}

// Activity of one day (kcal on top of resting burn).
// If the Watch's daily Active Energy was imported, it already contains Watch workouts,
// so only manual workouts are added on top. Otherwise: imported workouts + manual workouts.
export function dayActivity(state, date) {
  const manual = state.workouts.filter(w => w.date === date && w.source !== 'watch')
    .reduce((s, w) => s + (+w.kcal || 0), 0);
  const watchWorkouts = state.workouts.filter(w => w.date === date && w.source === 'watch')
    .reduce((s, w) => s + (+w.kcal || 0), 0);
  const active = state.activeDays ? state.activeDays[date] : undefined;
  if (active != null) return { watch: true, kcal: active + manual };
  return { watch: false, kcal: watchWorkouts + manual };
}

export function dayFood(state, date) {
  const items = state.foods.filter(f => f.date === date);
  const t = { kcal: 0, p: 0, c: 0, f: 0, n: items.length };
  for (const it of items) { t.kcal += +it.kcal || 0; t.p += +it.p || 0; t.c += +it.c || 0; t.f += +it.f || 0; }
  return t;
}

// Average over the last `windowDays` days (ending today) that have food logged.
// Days with no food logged are skipped, not counted as 0 kcal.
// Daily burn is expressed as  burn = m * BMR(weight) + c  so the forecast can update BMR as weight changes.
export function weeklyBalance(state, today, windowDays = 7) {
  const p = state.profile;
  const days = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    const food = dayFood(state, d);
    if (food.n === 0) continue;
    const act = dayActivity(state, d);
    const lifestyle = +p.lifestyle || 1.2;
    // Watch days: Active Energy covers movement; add ~10% for digesting food.
    // No-Watch days: resting burn x lifestyle factor (covers daily moving + digesting) + workouts.
    const m = act.watch ? 1 : lifestyle;
    const c = act.watch ? 0.1 * food.kcal + act.kcal : act.kcal;
    days.push({ date: d, intake: food.kcal, activity: act.kcal, watch: act.watch, m, c });
  }
  if (!days.length) return null;
  const avg = k => days.reduce((s, d) => s + d[k], 0) / days.length;
  const r = { days, n: days.length, intake: avg('intake'), activity: avg('activity'), m: avg('m'), c: avg('c'),
    watchDays: days.filter(d => d.watch).length };
  r.bmr = bmr(p);
  r.burn = r.m * r.bmr + r.c;
  r.balance = r.intake - r.burn;
  return r;
}

// Day-by-day projection. Keeps eating/activity the same; resting burn follows the new weight.
export function forecast(profile, wb, maxDays = 90) {
  const bf0 = bodyFatOf(profile);
  let fm = profile.weightKg * bf0 / 100;
  let ffm = profile.weightKg - fm;
  const out = [{ day: 0, weightKg: profile.weightKg, fatKg: fm, leanKg: ffm, bfPct: bf0 }];
  for (let day = 1; day <= maxDays; day++) {
    const w = fm + ffm;
    const burn = wb.m * bmr({ ...profile, weightKg: w }) + wb.c;
    const dW = (wb.intake - burn) / KCAL_PER_KG;
    const fatShare = Math.max(0, fm) / (Math.max(0, fm) + FORBES_C);
    fm = Math.max(0.03 * w, fm + fatShare * dW);   // never below ~3% fat
    ffm = ffm + (1 - fatShare) * dW;
    const nw = fm + ffm;
    out.push({ day, weightKg: nw, fatKg: fm, leanKg: ffm, bfPct: 100 * fm / nw });
  }
  return out;
}

// ---- units ----
export const LB_PER_KG = 2.20462;
export const kgToLb = kg => kg * LB_PER_KG;
export const lbToKg = lb => lb / LB_PER_KG;
export const cmToIn = cm => cm / 2.54;
export const inToCm = i => i * 2.54;

// ---- quick food line:  "chicken bowl 650 45p 60c 20f"  ----
export function parseFoodLine(line) {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  const name = []; let kcal = null; const m = { p: null, c: null, f: null };
  for (const t of tokens) {
    const mac = t.match(/^(\d+(?:\.\d+)?)\s*([pcf])$/i);
    const cal = t.match(/^(\d+(?:\.\d+)?)(?:kcal|cal)?$/i);
    if (mac && name.length) m[mac[2].toLowerCase()] = +mac[1];
    else if (cal && name.length) { if (kcal != null) name.push(String(kcal)); kcal = +cal[1]; }  // last number after the name = calories
    else name.push(t);                                                                            // "2 eggs": leading number is part of the name
  }
  const p = m.p ?? 0, c = m.c ?? 0, f = m.f ?? 0;
  if (kcal == null && (m.p != null || m.c != null || m.f != null)) kcal = Math.round(4 * p + 4 * c + 9 * f);
  if (!name.length || kcal == null) return null;
  return { name: name.join(' '), kcal, p, c, f };
}
