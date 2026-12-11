// Exercise directory: search an exercise you did (like the food search) and log it.
// Lifts are logged as sets × reps × weight (no calories). Cardio/sports are logged in minutes
// (calories filled in from MET values, Compendium of Physical Activities; you can change them).
// Built in, works offline, nothing is sent anywhere.

// Lifts, by muscle group. The group name is searchable too, so "chest press" finds every chest press.
// Extra search words after "|".
const LIFTS = {
  Chest: `Flat bench press (barbell)|flat bench chest press
Flat dumbbell press|flat bench chest press db
Incline bench press (barbell)|incline chest press
Incline dumbbell press|incline chest press db
Decline bench press (barbell)|decline chest press
Decline dumbbell press|decline chest press db
Machine chest press|seated chest press
Incline machine chest press|incline chest press
Decline machine chest press|decline chest press
Smith machine bench press|flat chest press
Smith machine incline press|incline chest press
Hammer Strength chest press|plate loaded machine
Floor press|chest press
Landmine press|chest shoulder
Push-ups|pushups press ups bodyweight
Incline push-ups|pushups
Decline push-ups|pushups
Chest dips|dip
Cable fly (mid)|flies crossover
Low-to-high cable fly|flies crossover upper
High-to-low cable fly|flies crossover lower
Dumbbell fly|flies flat
Incline dumbbell fly|flies
Pec deck / machine fly|flies butterfly
Svend press|plate squeeze`,
  Back: `Deadlift (conventional)|barbell
Sumo deadlift|
Trap bar deadlift|hex bar
Rack pull|
Pull-ups|pullups bodyweight
Chin-ups|chinups
Neutral-grip pull-ups|pullups
Assisted pull-up machine|pullups
Lat pulldown (wide grip)|lats
Close-grip lat pulldown|lats v bar
Reverse-grip lat pulldown|lats underhand
Single-arm lat pulldown|lats
Straight-arm pulldown|lats pullover cable
Dumbbell pullover|lats
Barbell row (bent over)|bent over row
Pendlay row|barbell row
Dumbbell row (one arm)|single arm row db
Chest-supported row|incline row
Seated cable row|low row
T-bar row|landmine row
Machine row|seated row
Hammer Strength row|plate loaded high row low row
Seal row|
Inverted row|bodyweight row
Meadows row|landmine
Back extension / hyperextension|lower back
Good mornings|lower back
Barbell shrugs|traps
Dumbbell shrugs|traps`,
  Shoulders: `Overhead press (barbell)|ohp military press standing shoulder press
Seated dumbbell shoulder press|overhead press db
Standing dumbbell shoulder press|overhead press db
Arnold press|shoulder press
Machine shoulder press|overhead press
Smith machine shoulder press|overhead press
Push press|overhead
Lateral raises (dumbbell)|side raises delts
Cable lateral raises|side raises delts
Machine lateral raises|side raises delts
Front raises (dumbbell)|delts
Front raises (plate)|delts
Cable front raises|delts
Rear delt fly (dumbbell)|reverse fly rear delts
Reverse pec deck|rear delt fly machine
Face pulls|rear delts cable
Upright row|traps`,
  Biceps: `Barbell curl|bicep curls arms
EZ-bar curl|bicep curls arms
Dumbbell curl|bicep curls arms
Hammer curl|bicep curls arms
Cross-body hammer curl|bicep curls arms
Incline dumbbell curl|bicep curls arms
Preacher curl (EZ bar)|bicep curls arms
Machine preacher curl|bicep curls arms
Concentration curl|bicep curls arms
Cable curl|bicep curls arms
Bayesian cable curl|bicep curls arms
Spider curl|bicep curls arms
Reverse curl|bicep curls forearms
Drag curl|bicep curls
21s|bicep curls`,
  Triceps: `Tricep pushdown (rope)|triceps pressdown arms cable
Tricep pushdown (straight bar)|triceps pressdown arms cable
Single-arm cable pushdown|triceps arms
Overhead cable tricep extension|triceps arms
Overhead dumbbell tricep extension|triceps arms
Skull crushers (EZ bar)|triceps lying extension arms
Dumbbell skull crushers|triceps lying extension arms
Close-grip bench press|triceps chest press
Tricep dips|triceps dip arms
Bench dips|triceps arms
Tricep kickbacks|triceps arms
JM press|triceps
Diamond push-ups|triceps pushups`,
  Legs: `Back squat (barbell)|squats leg day quads
Front squat|squats leg day quads
Goblet squat|squats leg day
Smith machine squat|squats leg day
Hack squat|squats leg day machine
Pendulum squat|squats leg day machine
Box squat|squats leg day
Pause squat|squats leg day
Jump squats|squats plyo
Sissy squat|squats quads
Leg press|leg day quads
Single-leg leg press|leg day
Bulgarian split squat|split squats lunges leg day
Split squat|lunges leg day
Walking lunges|lunges leg day
Reverse lunges|lunges leg day
Forward lunges|lunges leg day
Step-ups|lunges box leg day
Leg extensions|quads leg day machine
Lying leg curl|hamstrings leg day machine
Seated leg curl|hamstrings leg day machine
Standing leg curl|hamstrings leg day machine
Nordic curls|hamstrings
Romanian deadlift (barbell)|rdl hamstrings
Romanian deadlift (dumbbell)|rdl hamstrings
Stiff-leg deadlift|hamstrings
Single-leg Romanian deadlift|rdl hamstrings
Standing calf raise|calves
Seated calf raise|calves
Leg press calf raise|calves
Smith machine calf raise|calves`,
  Glutes: `Hip thrust (barbell)|glutes booty
Machine hip thrust|glutes booty
Glute bridge|glutes booty
Cable kickbacks|glutes booty
Glute kickback machine|glutes booty
Hip abduction machine|glutes outer thigh
Hip adduction machine|inner thigh
Cable pull-through|glutes`,
  Abs: `Crunches|core
Sit-ups|core situps
Decline sit-ups|core situps
Cable crunch|core
Machine crunch|core
Bicycle crunches|core
Hanging leg raises|core
Hanging knee raises|core
Lying leg raises|core
Captain's chair leg raises|core
Plank|core
Side plank|core obliques
Russian twists|core obliques
Ab wheel rollout|core
Dead bug|core
Pallof press|core
Cable woodchoppers|core obliques
V-ups|core
Hollow hold|core
Mountain climbers|core cardio`,
  'Forearms & grip': `Wrist curls|forearms
Reverse wrist curls|forearms
Farmer's carry|grip walk
Dead hang|grip`,
  'Full body': `Kettlebell swings|kb
Kettlebell goblet squat|kb
Turkish get-up|kettlebell
Power clean|olympic
Clean and jerk|olympic
Snatch|olympic
Thrusters|
Burpees|
Box jumps|plyo
Wall balls|
Medicine ball slams|
Sled push|prowler
Sled pull|
Battle ropes|`,
};

// Cardio and sports: logged in minutes. MET = burn compared with resting.
const CARDIO = `Treadmill run|7.5|running jog
Treadmill walk|3.5|walking
Incline treadmill walk|6|12 3 30 walking hill
Outdoor run|8|running jog
Outdoor walk|3.5|walking
Hiking|6|hike trail
Stationary bike|6.8|cycling exercise bike peloton
Spin class|8.5|cycling peloton soulcycle
Outdoor cycling|7|bike ride
Elliptical|5|cross trainer
Stair climber / StairMaster|9|stairs stepmill
Rowing machine|7|row erg
Jump rope|11|skipping
Swimming|7|swim laps pool
HIIT class|8|interval bootcamp
Basketball|7|hoops bball
Soccer|8|football futbol
Football|8|flag touch
Tennis|7|
Pickleball|5|
Volleyball|4|
Boxing|7|bag sparring
MMA / jiu-jitsu / kickboxing|9|martial arts bjj muay thai karate
Golf|4.5|
Yoga|2.5|
Pilates|3|
Stretching|2.3|mobility
Dancing|5|dance zumba`;

export const EXERCISES = [];
for (const [group, text] of Object.entries(LIFTS))
  for (const line of text.split('\n')) {
    const [name, alias = ''] = line.split('|');
    EXERCISES.push({ name, group, kind: 'lift', alias });
  }
for (const line of CARDIO.split('\n')) {
  const [name, met, alias = ''] = line.split('|');
  EXERCISES.push({ name, group: 'Cardio & sports', kind: 'cardio', met: +met, alias });
}

// Calories above resting burn (the forecast already counts resting): (MET - 1) x kg x hours.
export const activeKcal = (met, kg, minutes) => Math.max(0, Math.round((met - 1) * (kg || 80) * (minutes || 0) / 60));

const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\bpush ups?\b/g, 'pushups').replace(/\bpull ups?\b/g, 'pullups');
const plural = w => w.replace(/(es|s)$/, '');
const wordHit = (w, list) => list.some(x => x.startsWith(w) || plural(x) === plural(w));
// Every typed word must match a word in the name, the muscle group or the extra words.
// Names that match all the words come first, then the rest in list order.
export function searchExercises(q, limit = 25) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  EXERCISES.forEach((e, i) => {
    const nameW = norm(e.name).split(/\s+/), allW = nameW.concat(norm(e.group + ' ' + e.alias).split(/\s+/));
    if (!words.every(w => wordHit(w, allW))) return;
    const inName = words.filter(w => wordHit(w, nameW)).length;
    hits.push({ e, score: inName * 10 + (norm(e.name).startsWith(words[0]) ? 5 : 0) - i / 1000 });
  });
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map(h => h.e);
}
export const findExercise = name => EXERCISES.find(e => e.name.toLowerCase() === (name || '').trim().toLowerCase()) || null;
