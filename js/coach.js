// "Say what I did": spoken (or typed) workout -> Claude lists the exercises and says keep going / go light / rest, and what to eat or drink.
import { askFood } from './photo.js';
import { addDays, dayFood, dailyGoal } from './model.js';
import { EXERCISES, findExercise, activeKcal } from './exercises.js';

const str = description => ({ type: 'string', description });
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items', 'note', 'reply', 'verdict', 'reason', 'refuel', 'question'],
  properties: {
    items: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['name', 'kind', 'sets', 'minutes', 'met', 'kcal_said', 'detail', 'confidence'],
      properties: {
        name: str('Exercise name. Use a name from the list exactly when one fits, else a short normal name'),
        kind: { type: 'string', enum: ['lift', 'cardio'], description: 'lift = strength exercise, cardio = cardio, sport, class or stretching' },
        sets: { type: 'array', description: 'Lifts: one entry per set. Empty for cardio, holds like planks, and lifting with no sets mentioned', items: {
          type: 'object', additionalProperties: false, required: ['reps', 'weight'],
          properties: { reps: { type: 'integer' }, weight: { type: 'number', description: '0 for body weight or when not said' } } } },
        minutes: { type: 'number', description: 'Cardio, holds, or lifting with no sets: total minutes. 0 for lifts with sets' },
        met: { type: 'number', description: 'Cardio: MET value for the pace or effort described. 0 for lifts' },
        kcal_said: { type: 'number', description: 'Calories burned, only if they said a number. Else 0' },
        detail: str('What was assumed or extra facts, like "5 miles, assumed 10 min/mile". Empty if nothing'),
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      } } },
    note: str('One short sentence: the biggest assumption. Empty if none'),
    reply: str('Said out loud: repeat back what they did in one short friendly sentence. No calories'),
    verdict: { type: 'string', enum: ['keep_going', 'go_light', 'rest'], description: 'keep_going = fine to do more today, go_light = only easy things like a walk or stretching, rest = stop until tomorrow' },
    reason: str('Said out loud right after the verdict: one or two short sentences with the real reason from their data, and what to do or train next'),
    refuel: str('Said out loud: one or two short sentences on what to drink and eat now'),
    question: str('One short question about the missing fact that matters most. Empty if nothing important is missing'),
  },
};
const PROMPT = `Someone is telling a workout log what they did. The text comes from speech recognition, so expect filler words, misheard words
and no punctuation. List each exercise they did, then coach them.
Logging:
- "3 sets of 10 at 135" is three sets. If they correct themselves, use the correction. Only list what they did, not what they plan to do.
- If reps were not said, make a typical guess and set confidence to low. If cardio time was not said, work it out from distance and a normal pace.
- If no exercise is mentioned, return an empty list and say so in the reply; still answer if they asked whether to keep going.
Keep going or rest (verdict): look at the whole day and the last 7 days, not only this workout.
- rest: a long or very hard session, a lot already today, the same muscles trained hard yesterday, many hard days in a row, very little sleep, or they say they are exhausted.
- go_light: solid work is done, but easy movement is fine.
- keep_going: short or easy so far. Say what would go well next, and about how much.
- Sharp pain, an injury, dizziness or feeling faint: always rest, and say to get it checked if it does not ease. Chest pain, fainting or trouble breathing:
  always rest, and the reason must say to get medical help right now.
- If a goal is given, fit your advice on what to train next and what to eat to it.
- Only use facts given here. Do not invent sleep or past workouts. If the history is empty, go by today only.
Drink and eat (refuel): match it to what they did.
- Under about an hour and not very sweaty: water is enough. Over an hour, hot, or very sweaty: water plus electrolytes. Say to sip it over the next hours, never to force down a lot at once.
- After lifting: a protein food. After long cardio: carbs plus some protein. Name one or two real foods, and fit them to the calories left and protein eaten today.
- After a small workout, say water and the normal next meal is enough. Never tell them to skip food. No supplements except electrolytes, and no medicine.
Talk like a friendly trainer, in plain short words.`;

// What the coach may look at. Kept small: names, sets and minutes for 7 days, sleep, and food totals for the day.
export function coachContext(state, day, now = new Date()) {
  const w2t = w => w.type + (w.setList ? ` ${w.setList.map(x => x.reps + (x.wt ? 'x' + x.wt : '')).join(', ')}` : w.minutes ? ` ${Math.round(w.minutes)} min` : '');
  const on = d => state.workouts.filter(w => w.date === d).map(w2t).join('; ');
  const food = dayFood(state, day), goal = dailyGoal(state, day), lines = [];
  lines.push(`Time now: ${now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. Weights are in ${state.profile.units === 'metric' ? 'kg' : 'lb'}.`);
  lines.push(`Already logged this day, do not list again: ${on(day) || 'nothing'}.`);
  for (let i = 1; i <= 7; i++) {
    const d = addDays(day, -i), h = (state.healthDays || {})[d] || {}, bits = [on(d)];
    if (h.sleep != null) bits.push(`slept ${(h.sleep / 60).toFixed(1)} h`);
    if (h.rhr != null) bits.push(`resting heart rate ${Math.round(h.rhr)}`);
    const t = bits.filter(Boolean).join('; '); if (t) lines.push(`${i === 1 ? 'Day before' : i + ' days before'}: ${t}.`);
  }
  if (lines.length === 2) lines.push('Nothing logged in the 7 days before.');
  lines.push(food.n ? `Eaten this day: ${Math.round(food.kcal)} calories, ${Math.round(food.p)} g protein${goal ? `, of about ${Math.round(goal)} calories for the day` : ''}.` : 'No food logged this day (they may have eaten without logging it).');
  return lines.join('\n');
}

// prev = items from an earlier, shorter version of the same text.
export async function analyzeWorkoutTalk(said, opts, state, day, prev = null, goalText = '') {
  let text = `${PROMPT}\n\nExercise names in the app:\n${EXERCISES.map(e => e.name).join(', ')}\n\n${goalText ? goalText + '\n\n' : ''}Their data:\n${coachContext(state, day)}\n\nWhat they said:\n<said>\n${said}\n</said>`;
  if (prev && prev.length) text += `\n\nYour list from before they added to or changed the text. Keep what did not change, and return the full updated list:\n${JSON.stringify(prev)}`;
  return askFood([{ type: 'text', text }], SCHEMA, opts);
}

// Claude's item -> a workout in the app's own format (same as the ones logged by hand).
export function toWorkout(it, profile) {
  const name = findExercise(it.name)?.name || it.name, unit = profile.units === 'metric' ? 'kg' : 'lb', minutes = Math.max(0, Math.round(+it.minutes || 0));
  if (it.kind === 'lift') {
    const setList = (it.sets || []).filter(s => s.reps > 0).map(s => ({ reps: s.reps, wt: Math.max(0, +s.weight || 0) }));
    const w = { type: name, kind: 'lift', minutes: setList.length ? 0 : minutes, kcal: 0, strength: true, source: 'manual' };
    return setList.length ? { ...w, setList, unit } : w;
  }
  return { type: name, kind: 'cardio', minutes, kcal: it.kcal_said > 0 ? Math.round(it.kcal_said) : activeKcal(+it.met || 4, profile.weightKg, minutes), source: 'manual' };
}

export const VERDICTS = { keep_going: ['💪', 'You can keep going today.'], go_light: ['🚶', 'Only light stuff from here today.'], rest: ['🛌', 'Stop here and rest until tomorrow.'] };
// The keep going / rest part only makes sense for today, not when filling in an older day.
export function workoutSpeech(res, kcal, isToday) {
  return [res.reply, kcal > 0 && `That's about ${Math.round(kcal).toLocaleString('en-US')} calories burned.`,
    ...(isToday ? [(VERDICTS[res.verdict] || [])[1], res.reason, res.refuel] : []), res.question].filter(Boolean).join(' ');
}
