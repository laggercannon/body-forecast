// The goal in words (for Claude), and "what should I eat / train" suggestions that follow it.
import { askFood } from './photo.js';
import { coachContext } from './coach.js';
import { dayFood, dailyGoal, goalPlan, bodyFatOf, kgToLb } from './model.js';

const PLACES = { gym: 'a gym', home: 'home, with little or no equipment', both: 'a gym or home' };
const LEVEL = { new: 'less than 1 year', some: '1 to 3 years', years: 'more than 3 years' };

// A few plain lines about the goal, added to every request to Claude. Empty when there is nothing to say.
export function goalText(state, today) {
  const p = state.profile, g = state.goal || {}, plan = goalPlan(state, today), w = kg => p.units === 'metric' ? `${kg.toFixed(1)} kg` : `${Math.round(kgToLb(kg))} lb`, out = [];
  if (plan && !plan.blocked) {
    out.push(`Their goal: ${w(plan.weightKg)}${plan.bfPct ? ` at ${plan.bfPct}% body fat` : ''}. Now: ${w(p.weightKg)} at about ${bodyFatOf(p).toFixed(0)}% body fat.`);
    out.push(`Daily targets: about ${dailyGoal(state, today)} calories and ${plan.protein} g protein. Plan: ${{ lose: 'lose fat and keep muscle', gain: 'gain weight slowly, mostly muscle', recomp: 'same weight, less fat, more muscle', keep: 'stay where they are' }[plan.mode]}.`);
  } else if (plan) out.push('They set a goal the app will not make a calorie plan for. Do not encourage weight loss or eating less; suggest healthy, regular meals and normal activity.');
  if (plan || g.days || g.place) out.push(`They want to train ${+g.days || 3} days a week at ${PLACES[g.place] || PLACES.gym}. Lifting experience: ${LEVEL[p.liftExp] || LEVEL.new}.`);
  if (g.avoid) out.push(`Foods they do not eat or are allergic to (never suggest these or anything containing them): ${g.avoid}.`);
  return out.join('\n');
}

const str = description => ({ type: 'string', description });
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'why', 'items'],
  properties: {
    title: str('Short title, like "Dinner ideas" or "Upper body day"'),
    why: str('One or two short sentences: why this fits their goal and their day'),
    items: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['name', 'detail', 'kcal', 'protein_g'],
      properties: { name: str('Meal name or exercise name'), detail: str('Meal: what is in it, with amounts. Exercise: sets and reps, or minutes and pace'),
        kcal: { type: 'number', description: 'Meals only, else 0' }, protein_g: { type: 'number', description: 'Meals only, else 0' } } } },
  },
};
const MEAL = `Suggest what this person should eat next. Give exactly 3 different options they can pick from, easy to make or buy.
- Fit what is left of today's calories and protein, and leave room for later meals if it is early in the day.
- Lean on foods they already eat. Make at least one option need no cooking.
- If little or nothing is left for today, give light, filling options. Never tell them to skip meals or make up for food.`;
const TRAIN = `Suggest one workout for this person for today, as a list of 1 to 7 exercises they can follow.
- Build it around their goal, where they train, their experience, and what they trained in the last 7 days. Do not hit the same muscles hard two days in a row.
- Losing fat while keeping muscle means lifting first, with some cardio. Mention starting weights only as "a weight you could lift 2 more times".
- If their sleep or the last days say they need a break, suggest a rest day with an easy walk or stretching.
- If they already trained hard today, say they are done and give only light things.`;

export async function suggest(kind, opts, state, today) {
  const food = dayFood(state, today), goal = dailyGoal(state, today), plan = goalPlan(state, today);
  const names = list => [...new Set(list.map(f => f.name))].slice(0, 25).join(', ') || 'nothing logged';
  const text = `${kind === 'meal' ? MEAL : TRAIN}
Use only the facts given here. Plain short words. General tips, not medical advice.

${goalText(state, today)}

Their data:
${coachContext(state, today)}
Eaten today: ${names(state.foods.filter(f => f.date === today))}.
Left for today: ${goal ? Math.round(goal - food.kcal) + ' calories' : 'calories unknown'}${plan ? `, ${Math.max(0, Math.round(plan.protein - food.p))} g protein` : ''}.
Foods they logged lately: ${names([...state.foods].reverse())}.`;
  return askFood([{ type: 'text', text }], SCHEMA, opts);
}
