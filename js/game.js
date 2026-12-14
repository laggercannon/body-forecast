// Levels, daily quests and the streak. All worked out from the log, so nothing extra is saved and deleting an entry takes its XP back.
// XP is for logging, never for eating less, and each quest pays once a day. Any one quest keeps the streak, so rest days are safe.
import { addDays } from './model.js';

export const QUESTS = [
  { id: 'food', name: 'Log your food', xp: 20, done: (s, d) => s.foods.some(f => f.date === d) },
  { id: 'water', name: 'Empty the jug', xp: 20, done: (s, d, aim) => (s.water[d] || 0) >= aim },
  { id: 'move', name: 'Log a workout', xp: 30, done: (s, d) => s.workouts.some(w => w.date === d) || ((s.healthDays[d] || {}).exercise || 0) >= 20 },
];
// The weekly race (Monday to Sunday) against last week's you. Only 5 workouts a week score here, so nobody has to skip rest to win.
const MAX_MOVES = 5;
export const RACE_MAX = QUESTS.reduce((a, q) => a + q.xp * (q.id === 'move' ? MAX_MOVES : 7), 0);
function weekXp(s, monday, upTo, aim) {
  let xp = 0;
  for (const q of QUESTS) {
    let n = 0; for (let i = 0; i < 7; i++) { const d = addDays(monday, i); if (d <= upTo && q.done(s, d, aim)) n++; }
    xp += q.xp * (q.id === 'move' ? Math.min(MAX_MOVES, n) : n);
  }
  return xp;
}
// you = this week so far; rival = last week by the end of this same weekday; target = last week's full score;
// wins = finished weeks that beat the week before (a full score only has to match it).
export function raceStatus(s, today, aim) {
  const monday = addDays(today, -((new Date(today + 'T12:00').getDay() + 6) % 7)), last = addDays(monday, -7);
  const first = [...s.foods, ...s.workouts].map(x => x.date).concat(Object.keys(s.water), Object.keys(s.healthDays)).sort()[0] || today;
  let wins = 0, score = weekXp(s, last, today, aim); const target = score;
  for (let m = last; m > first; ) {
    m = addDays(m, -7); const before = weekXp(s, m, today, aim);
    if (before && (score > before || score === RACE_MAX)) wins++;
    score = before;
  }
  return { you: weekXp(s, monday, today, aim), rival: weekXp(s, last, addDays(today, -7), aim), target, wins };
}
const RANKS = ['Drizzle', 'Breeze', 'Clear Sky', 'Sunshine', 'Heat Wave', 'Thunder', 'Lightning', 'Hurricane'];   // a new one every 2 levels

export function gameStatus(s, today, aim) {
  const days = new Set([...s.foods, ...s.workouts].map(x => x.date).concat(Object.keys(s.water), Object.keys(s.healthDays)).filter(d => d <= today));
  let xp = 0; const played = new Set();
  for (const d of days) for (const q of QUESTS) if (q.done(s, d, aim)) { xp += q.xp; played.add(d); }
  let level = 1, left = xp, need = 100;   // each level takes 50 XP more than the last
  while (left >= need) { left -= need; level++; need += 50; }
  let streak = 0, d = played.has(today) ? today : addDays(today, -1);   // today still counts as open until it is over
  while (played.has(d)) { streak++; d = addDays(d, -1); }
  return { xp, level, into: left, need, streak, rank: RANKS[Math.min(RANKS.length - 1, (level - 1) >> 1)] };
}
