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
  const active = state.activeDays ? state.activeDays[date] : undefined;
  // tracked = logged by hand, but the Watch total has it too
  const manual = state.workouts.filter(w => w.date === date && w.source !== 'watch' && !(w.tracked && active != null))
    .reduce((s, w) => s + (+w.kcal || 0), 0);
  const watchWorkouts = state.workouts.filter(w => w.date === date && w.source === 'watch')
    .reduce((s, w) => s + (+w.kcal || 0), 0);
  if (active != null) return { watch: true, kcal: active + manual };
  return { watch: false, kcal: watchWorkouts + manual };
}

export function dayFood(state, date) {
  const items = state.foods.filter(f => f.date === date);
  const t = { kcal: 0, p: 0, c: 0, f: 0, n: items.length };
  for (const it of items) { t.kcal += +it.kcal || 0; t.p += +it.p || 0; t.c += +it.c || 0; t.f += +it.f || 0; }
  return t;
}

// Calories to aim for in a day: the user's own goal, else about what they burn (stay the same weight). null = profile not filled in.
export function dailyGoal(state, today) {
  const p = state.profile;
  if (p.kcalGoal > 0) return p.kcalGoal;
  if (!(p.weightKg && p.heightCm && p.age)) return null;
  const wb = weeklyBalance(state, today);
  return Math.round((wb ? wb.burn : bmr(p) * (+p.lifestyle || 1.2)) / 10) * 10;
}
// What the app says after a spoken meal: recap, totals, what is left, one suggestion, then a question if an amount was unclear.
export function mealSpeech(res, { eaten, goal, own, day = 'today' }) {
  if (!res.items.length) return res.reply;
  const sum = k => Math.round(res.items.reduce((s, i) => s + (+i[k] || 0), 0)), n = x => Math.round(x).toLocaleString('en-US');
  const kcal = sum('kcal'), left = goal ? Math.round((goal - eaten - kcal) / 10) * 10 : null;
  const leftTxt = left == null ? '' : (left >= 0 ? `You have about ${n(left)} calories left for ${day}` : `That puts you about ${n(-left)} calories over for ${day}`)
    + (own ? '.' : ', going by what you burn.');
  return [res.reply, `That's ${n(kcal)} calories, ${sum('protein_g')} grams of protein, ${sum('fiber_g')} grams of fiber and ${sum('carbs_g')} grams of carbs.`,
    leftTxt, res.suggestion, res.question].filter(Boolean).join(' ');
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
    days.push({ date: d, intake: food.kcal, protein: food.p, activity: act.kcal, watch: act.watch, m, c });
  }
  if (!days.length) return null;
  const avg = k => days.reduce((s, d) => s + d[k], 0) / days.length;
  const r = { days, n: days.length, intake: avg('intake'), activity: avg('activity'), m: avg('m'), c: avg('c'),
    watchDays: days.filter(d => d.watch).length };
  r.protein = avg('protein'); r.proteinKnown = days.some(d => d.protein > 0);
  r.liftPerWeek = liftPerWeek(state, today);
  r.bmr = bmr(p);
  r.burn = r.m * r.bmr + r.c;
  r.balance = r.intake - r.burn;
  return r;
}

// ---- muscle ----
// Lifting / strength workouts (manual names or Apple Watch types like "Traditional Strength Training").
export const isStrength = type => /strength|weight|lift|gym|resist|crossfit|calisthen|bodybuild|power|bench|squat|deadlift|push.?up|pull.?up|leg day|upper body|lower body|chest|arms|back day/i.test(type || '');
// Lifting days per week, averaged over the last 4 weeks (lifting is not every day, so 7 days is too short).
export function liftPerWeek(state, today) {
  const from = addDays(today, -27), days = new Set();
  for (const w of state.workouts) if (w.date >= from && w.date <= today && (w.strength || isStrength(w.type))) days.add(w.date);
  return days.size / 4;
}
// Muscle (lean mass) a person can build per month when everything is right: lifting 3+ times a week, enough protein,
// enough food. Rough figures used by coaches (e.g. Alan Aragon's model): new lifters ~1-1.5% of body weight a month in the first
// year, then about half, then much less. Kept on the careful side. Women gain about half as much in kg.
export const LIFT_EXPERIENCE = { new: 0.9, some: 0.45, years: 0.2 };   // kg lean / month, male
// How the forecast moves muscle: returns { train, protein, energy } factors 0..1 for the profile + weekly numbers.
export function muscleFactors(profile, wb, leanKg) {
  const train = Math.min(1, Math.pow((wb.liftPerWeek || 0) / 3, 0.7));
  const protein = wb.proteinKnown ? Math.max(0.25, Math.min(1, wb.protein / (2.0 * leanKg))) : 0.6;   // target ~2 g per kg lean mass
  return { train, protein };
}

// Day-by-day projection. Keeps eating/activity the same; resting burn follows the new weight.
// Lifting changes WHERE the weight goes: it keeps muscle you would otherwise lose in a deficit and builds new muscle
// (paid for by fat), so with lifting you can lose fat and gain muscle at the same time.
export function forecast(profile, wb, maxDays = 90) {
  const bf0 = bodyFatOf(profile);
  let fm = profile.weightKg * bf0 / 100;
  let ffm = profile.weightKg - fm;
  const out = [{ day: 0, weightKg: profile.weightKg, fatKg: fm, leanKg: ffm, bfPct: bf0, muscleKg: 0 }];
  const { train, protein } = muscleFactors(profile, wb, ffm);
  const perDay = (LIFT_EXPERIENCE[profile.liftExp] ?? LIFT_EXPERIENCE.new) * (profile.sex === 'female' ? 0.5 : 1) / 30.44;
  let built = 0;
  for (let day = 1; day <= maxDays; day++) {
    const w = fm + ffm;
    const burn = wb.m * bmr({ ...profile, weightKg: w }) + wb.c;
    const dW = (wb.intake - burn) / KCAL_PER_KG;
    const fatShare = Math.max(0, fm) / (Math.max(0, fm) + FORBES_C);
    let dL = (1 - fatShare) * dW, dF = fatShare * dW;
    if (train > 0) {
      if (dL < 0) { const keep = -dL * 0.6 * train * protein; dL += keep; dF -= keep; }   // lifting protects muscle in a deficit
      const bal = wb.intake - burn, bfNow = 100 * fm / w;
      let energy = bal >= 0 ? Math.min(1, 0.85 + 0.15 * bal / 300) : Math.max(0.25, 0.85 + 0.6 * bal / 1000);
      if (bal < 0) energy = Math.min(1, energy + 0.15 * Math.max(0, Math.min(1, (bfNow - 20) / 15)));   // more fat to spare = easier to build while losing
      const g = perDay * train * protein * energy * Math.exp(-day / 540);   // gains slow down over time
      if (dL >= 0) { const add = Math.max(0, g - dL); dL += add; dF -= add; built += add; }   // in a surplus, part of the gain is lean anyway: don't count it twice
      else { dL += g; dF -= g; built += g; }
    }
    fm = Math.max(0.03 * w, fm + dF);   // never below ~3% fat
    ffm = ffm + dL;
    const nw = fm + ffm;
    out.push({ day, weightKg: nw, fatKg: fm, leanKg: ffm, bfPct: 100 * fm / nw, muscleKg: built });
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
