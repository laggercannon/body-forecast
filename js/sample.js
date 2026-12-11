// Demo data so the app can be tried right away (made-up person, not real).
import { addDays, ymd } from './model.js';
import { emptyState, uid } from './store.js';

const MEALS = [
  ['Eggs + toast', 420, 24, 30, 22], ['Chicken bowl', 720, 48, 70, 24], ['Burger + fries', 1150, 38, 105, 62],
  ['Protein shake', 240, 40, 8, 4], ['Pizza (3 slices)', 900, 36, 99, 36], ['Chipotle burrito', 1050, 52, 120, 38],
  ['Wings (10)', 860, 70, 4, 60], ['Oatmeal + banana', 380, 12, 68, 7], ['Soda', 250, 0, 65, 0], ['Steak + rice', 820, 58, 72, 30],
];
export function sampleState(today = ymd(new Date())) {
  const s = emptyState();
  s.profile = { units: 'imperial', heightCm: 178, weightKg: 86, age: 27, sex: 'male', bodyFatPct: null, lifestyle: 1.2 };
  for (let i = 9; i >= 0; i--) {
    const d = addDays(today, -i);
    const pick = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].sort((a, b) => ((a * 7 + i * 3) % 10) - ((b * 7 + i * 3) % 10)).slice(0, 3 + (i % 2));
    for (const k of pick) { const [name, kcal, p, c, f] = MEALS[k]; s.foods.push({ id: uid(), date: d, name, kcal, p, c, f }); }
    if (i % 2 === 0) s.workouts.push({ id: 'watch:' + d + 'run', date: d, start: d + ' 18:00:00', type: 'Running', minutes: 30, kcal: 310, source: 'watch' });
    if (i % 3 === 1) s.workouts.push({ id: uid(), date: d, type: 'Strength Training', minutes: 45, kcal: 220, source: 'manual' });
    if (i > 0) s.activeDays[d] = 420 + ((i * 97) % 260) + (i % 2 === 0 ? 310 : 0);
  }
  return s;
}
