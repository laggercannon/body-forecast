import { ymd, addDays, dayFood, dayActivity, weeklyBalance, forecast, bodyFatOf, parseFoodLine, dailyGoal, mealSpeech, goalPlan, reachDay,
  kgToLb, lbToKg, cmToIn, inToCm } from './model.js';
import { load, save, uid, emptyState, mergeHealth, addWater, qtyOf, setQty, addWorkout, combineWorkouts } from './store.js';
import { importHealthExport, parseShortcutText } from './health.js';
import { sampleState } from './sample.js';
import { QUESTS, RACE_MAX, gameStatus, raceStatus } from './game.js';
import { makeSetup, setupRecent } from './watchsetup.js';

let state = load();
if (combineWorkouts(state)) save(state);   // older days: the same exercise logged twice becomes one
const $ = id => document.getElementById(id);
const today = () => ymd(new Date());
let day = today();
let tab = state.profile.weightKg ? 'food' : 'profile';
if (setupRecent()) tab = 'import';   // back from GitHub or Shortcuts in the middle of the Watch setup
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r0 = n => Math.round(n).toLocaleString();
const imperial = () => state.profile.units !== 'metric';
const fmtW = kg => imperial() ? `${kgToLb(kg).toFixed(1)} lb` : `${kg.toFixed(1)} kg`;
const fmtDW = kg => (kg >= 0 ? '+' : '−') + (imperial() ? `${Math.abs(kgToLb(kg)).toFixed(1)} lb` : `${Math.abs(kg).toFixed(1)} kg`);
function persist() { save(state); }
// Time a food was logged, "HH:MM" (can be changed in the list)
const nowHM = () => new Date().toTimeString().slice(0, 5);
const fmtHM = hm => new Date(`2000-01-01T${hm}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// ---------------- tabs + day ----------------
function showTab(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + t));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $('daynav').style.visibility = (t === 'food' || t === 'move') ? 'visible' : 'hidden';
  if (t === 'goal') fillGoal();
  render();
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
$('day').value = day;
$('day').onchange = e => { day = e.target.value || today(); render(); };
$('prevDay').onclick = () => { day = addDays(day, -1); $('day').value = day; render(); };
$('nextDay').onclick = () => { day = addDays(day, 1); $('day').value = day; render(); };

// ---------------- food ----------------
// One box: a line with calories ("burrito 900 40p") is logged as typed; words only ("body armor zero") search.
const HINT = 'Type a brand or food to search. Add a number to log it your own way: “2 eggs 140 12p 1c 10f”.';
let searchTimer = null, searchCtl = null, results = [];
const fmtKcal = k => k == null ? '—' : r0(k);
function addFood(entry) {
  state.foods.push({ id: uid(), date: day, time: nowHM(), ...entry }); persist();
  $('quickLine').value = ''; clearSearch(); $('quickPreview').textContent = `Added ${entry.name} (${r0(entry.kcal)} kcal).`;
  render();
}
function clearSearch() {
  clearTimeout(searchTimer); if (searchCtl) searchCtl.abort();
  $('searchResults').innerHTML = ''; $('pickPanel').hidden = true; results = [];
}
function localMatches(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return recentFoods(100).filter(f => words.every(w => f.name.toLowerCase().includes(w))).slice(0, 5);
}
function showResults(q, online, status) {
  const mine = localMatches(q);
  let html = '';
  if (mine.length) html += '<li class="head">Your foods</li>' + mine.map((f, i) => `<li data-mine="${i}"><div class="name">${esc(f.name)}<small>${r0(f.p)}p · ${r0(f.c)}c · ${r0(f.f)}f</small></div><span class="kcal">${r0(f.kcal)}<small>kcal</small></span></li>`).join('');
  if (status) html += `<li class="head">${status}</li>`;
  else if (online) {
    html += '<li class="head">Food database</li>' + (online.length ? online.slice(0, 15).map((it, i) => {
      const s = it.serving; const unit = it.per100 ? it.per100.unit : 'g';
      return `<li data-hit="${i}"><div class="name">${esc(it.name)}<small>${esc([it.brand, it.size].filter(Boolean).join(' · '))}</small></div>
        <span class="kcal">${s ? fmtKcal(s.kcal) : fmtKcal(it.per100.kcal)}<small>${s ? 'per ' + esc(s.label) : 'per 100 ' + unit}</small></span></li>`;
    }).join('') : '<li class="head">Nothing found — try fewer words, or type it with calories.</li>')
      + (online.partial ? '<li class="head">Food database is busy, so some results may be missing — press Search again in a minute.</li>' : '');
  }
  $('searchResults').innerHTML = html;
  $('offCredit').hidden = !online;
  document.querySelectorAll('[data-mine]').forEach(li => li.onclick = () => { const f = mine[+li.dataset.mine]; addFood({ name: f.name, kcal: f.kcal, p: f.p, c: f.c, f: f.f }); });
  document.querySelectorAll('[data-hit]').forEach(li => li.onclick = () => openPick(online[+li.dataset.hit]));
}
async function runSearch(q) {
  if (searchCtl) searchCtl.abort();
  searchCtl = new AbortController();
  showResults(q, null, '<span class="spin"></span> Searching…');
  try {
    const { searchFoods } = await import('./foodsearch.js');
    results = await searchFoods(q, { signal: searchCtl.signal });
    if ($('quickLine').value.trim() === q) showResults(q, results);
  } catch (e) {
    if (e.name === 'AbortError') return;
    showResults(q, null, navigator.onLine === false ? 'No internet — type it with calories instead.' : 'Food search is busy — wait a minute and press Search again.');
  }
}
async function openPick(it) {
  const { portion } = await import('./foodsearch.js');
  const units = [];
  if (it.serving) units.push(['serving', `serving (${it.serving.label})`]);
  if (it.per100) units.push([it.per100.unit, it.per100.unit === 'ml' ? 'ml' : 'grams']);
  const fullName = it.brand && !it.name.toLowerCase().includes(it.brand.toLowerCase()) ? `${it.brand} ${it.name}` : it.name;
  const P = $('pickPanel'); P.hidden = false;
  P.innerHTML = `<div class="pname">${esc(it.name)}</div><div class="pbrand">${esc([it.brand, it.size].filter(Boolean).join(' · '))}</div>
    <div class="amt"><input id="pAmt" type="number" inputmode="decimal" step="any" min="0" value="${units[0][0] === 'serving' ? 1 : 100}">
    <select id="pUnit">${units.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>
    <div class="macros" id="pMac"></div>
    <div class="row"><button type="button" class="primary" id="pAdd">Add</button><button type="button" id="pCancel">Back</button></div>`;
  const upd = () => {
    const u = $('pUnit').value, a = +$('pAmt').value || 0;
    const v = portion(it, a, u === 'serving' ? 'serving' : 'g');
    $('pMac').innerHTML = `<b>${r0(v.kcal)}</b> kcal · ${v.p}p · ${v.c}c · ${v.f}f`; return { v, a, u };
  };
  $('pUnit').onchange = () => { $('pAmt').value = $('pUnit').value === 'serving' ? 1 : 100; upd(); };
  $('pAmt').oninput = upd; upd();
  $('pCancel').onclick = () => { P.hidden = true; $('searchResults').hidden = false; };
  $('pAdd').onclick = () => {
    const { v, a, u } = upd();
    const amount = u === 'serving' ? (a === 1 ? '' : ` ×${a}`) : ` ${a} ${u}`;
    addFood({ name: fullName + amount, ...v });
  };
  $('searchResults').hidden = true;
  $('pAmt').focus(); $('pAmt').select();
}
$('quickLine').oninput = e => {
  const q = e.target.value.trim();
  const f = parseFoodLine(q);
  clearTimeout(searchTimer); $('pickPanel').hidden = true; $('searchResults').hidden = false;
  $('quickBtn').textContent = f ? 'Add' : 'Search';
  if (f) { $('quickPreview').textContent = `→ ${f.name}: ${f.kcal} kcal · ${f.p}p ${f.c}c ${f.f}f   (press Enter to add)`; $('searchResults').innerHTML = ''; return; }
  $('quickPreview').textContent = q ? '' : HINT;
  if (q.length < 2) { $('searchResults').innerHTML = ''; return; }
  showResults(q, null, q.length >= 3 ? '<span class="spin"></span> Searching…' : '');
  if (q.length >= 3) searchTimer = setTimeout(() => runSearch(q), 900);   // wait for a pause in typing
};
$('quickFood').onsubmit = e => {
  e.preventDefault();
  const q = $('quickLine').value.trim(); if (!q) return;
  const f = parseFoodLine(q);
  if (f) { addFood(f); $('quickLine').focus(); return; }
  clearTimeout(searchTimer); runSearch(q);
};
// ---- photo logging: barcode (free) and plate photo (Claude, user's own key) ----
const photoMod = () => import('./photo.js');
$('barcodeFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  clearSearch(); $('plateBox').hidden = true;
  msg('photoMsg', 'Reading the barcode…');
  try {
    const P = await photoMod(); const img = await P.loadImage(f);
    const code = await P.readBarcode(img);
    if (!code) { msg('photoMsg', 'No barcode found. Get closer so the barcode fills the photo, keep it flat and sharp, and try again.', true); return; }
    msg('photoMsg', `Barcode ${code} — looking it up…`);
    const it = await P.lookupBarcode(code);
    if (!it) { msg('photoMsg', `Barcode ${code} isn't in the food database yet. Search the name instead, or type it with calories.`, true); return; }
    msg('photoMsg', `Found it (barcode ${code}). Pick how much and press Add.`);
    openPick(it);
  } catch (err) { msg('photoMsg', err.message, true); }
};
$('plateFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  clearSearch();
  const P = await photoMod(); const ai = P.aiSettings();
  if (!ai.key) { msg('photoMsg', 'To use food photos, add your Claude API key in Profile → Photo + Voice AI (barcode scans work without it).', true); return; }
  const box = $('plateBox'); box.hidden = false;
  const url = URL.createObjectURL(f);
  box.innerHTML = `<img src="${url}" alt="Your food photo"><p class="hint"><span class="spin"></span> Claude is looking at your food…</p>`;
  $('photoMsg').textContent = '';
  try {
    const img = await P.loadImage(f);
    const res = await P.analyzePlate(img, { key: ai.key, model: ai.model || P.AI_MODELS[0][0] });
    if (!res.items.length) { box.innerHTML = `<img src="${url}" alt=""><p class="hint">${esc(res.note || 'No food found in this photo.')}</p>`; return; }
    showEstimate(box, res, { head: `<img src="${url}" alt="Your food photo">`, from: 'photo', done: () => { box.hidden = true; URL.revokeObjectURL(url); } });
  } catch (err) { box.hidden = true; msg('photoMsg', err.message, true); }
};
// Claude's list of foods with checkboxes and editable calories. Used by the photo and the voice log.
function showEstimate(box, res, { head, from, done }) {
  const items = res.items.map(i => ({ ...i, kcal0: i.kcal }));
  box.innerHTML = `${head}
    <ul class="list">${items.map((it, k) => `<li><input type="checkbox" checked data-pk="${k}" style="width:auto">
      <div class="name">${esc(it.name)}<span class="conf ${it.confidence === 'low' ? 'low' : ''}">${esc(it.confidence)}</span>
      <small>${esc(it.portion)} · ${r0(it.protein_g)}p ${r0(it.carbs_g)}c ${r0(it.fat_g)}f · ${r0(it.fiber_g || 0)} fiber</small></div>
      <input type="number" inputmode="numeric" value="${Math.round(it.kcal)}" data-pkcal="${k}" aria-label="Calories"></li>`).join('')}</ul>
    ${res.note ? `<p class="hint">${esc(res.note)}</p>` : ''}
    <p class="hint">AI estimate — fix the calories if you know better (protein/carbs/fat follow).</p>
    <div class="row"><button type="button" class="primary" data-add>Add checked</button><button type="button" data-cancel>Cancel</button></div>`;
  box.querySelectorAll('[data-pkcal]').forEach(inp => inp.oninput = () => { items[+inp.dataset.pkcal].kcal = +inp.value || 0; });
  box.querySelector('[data-cancel]').onclick = done;
  box.querySelector('[data-add]').onclick = () => {
    let n = 0;
    box.querySelectorAll('[data-pk]').forEach(cb => {
      if (!cb.checked) return; const it = items[+cb.dataset.pk]; const k = it.kcal0 ? it.kcal / it.kcal0 : 1;
      state.foods.push({ id: uid(), date: day, time: nowHM(), name: `${it.name} (${it.portion})`, kcal: Math.round(it.kcal),
        p: Math.round(it.protein_g * k), c: Math.round(it.carbs_g * k), f: Math.round(it.fat_g * k), fi: Math.round((it.fiber_g || 0) * k), src: from }); n++;
    });
    persist(); done(); msg('photoMsg', `Added ${n} item${n === 1 ? '' : 's'} from your ${from}.`); render();
  };
}
// ---- voice logging: talk (or type) -> Claude lists it -> check -> add. Talk again to correct or add. ----
// One for food (ids voice…) and one for workouts (ids wv…).
let V = null;
import('./voice.js').then(m => { V = m; });   // loaded early: the mic must start directly inside the tap
const voices = [];
function makeVoice(pre, { verb, working, needKey, msgId, opened, ask }) {
  const el = n => $(pre + n);
  let mic = null, run = 0, prev = null;
  const idle = text => { mic = null; el('Talk').textContent = el('Text').value.trim() ? 'Say more' : 'Talk'; el('Talk').classList.remove('live'); el('Go').disabled = false; if (text != null) el('Msg').textContent = text; };
  const close = () => {
    run++; if (mic) mic.cancel(); V?.say(''); prev = null;
    el('Text').value = ''; el('Out').innerHTML = ''; idle(''); el('Box').hidden = true;
  };
  const talk = () => {
    if (mic) { mic.stop(); return; }
    if (!V?.canListen()) { idle('Tap the box and use the microphone on your keyboard, or type.'); el('Text').focus(); return; }
    V.say(''); V.unlock(); run++;   // a new recording replaces an answer still on its way
    const before = el('Text').value.trim(); let heard = false;
    try {
      mic = V.listen({
        onText: t => { heard = !!t; el('Text').value = [before, t].filter(Boolean).join('\n'); el('Text').scrollTop = 1e6; },
        onEnd: err => { idle(err); if (heard && !err) go(); },
      });
    } catch { idle('Voice didn’t start. Tap Talk again.'); return; }
    el('Talk').textContent = '⏹ Done talking'; el('Talk').classList.add('live'); el('Go').disabled = true;
    el('Msg').textContent = `Listening… say what you ${verb} and how much.`;
  };
  async function go() {
    const said = el('Text').value.trim();
    if (!said) { el('Msg').textContent = `Say or type what you ${verb} first.`; return; }
    const mine = ++run; el('Go').disabled = true;
    el('Msg').innerHTML = `<span class="spin"></span> ${working}`;
    try {
      const P = await photoMod(); const ai = P.aiSettings();
      const { items, speech, show } = await ask(said, { key: ai.key, model: ai.model || P.AI_MODELS[0][0] }, prev);
      if (mine !== run) return;
      prev = items; idle(speech); V?.say(speech);
      el('Out').innerHTML = ''; if (items.length) show(el('Out'), close);
    } catch (err) { if (mine === run) idle(err.message); }
  }
  el('Open').onclick = () => {
    if (!el('Box').hidden) { close(); return; }
    voices.forEach(c => c()); opened();
    let key = false; try { key = !!JSON.parse(localStorage.getItem('bodyforecast.ai'))?.key; } catch { /* none */ }
    if (!key) { msg(msgId, needKey, true); return; }
    el('Box').hidden = false; talk();
  };
  el('Talk').onclick = talk;
  el('Go').onclick = () => { V?.unlock(); go(); };
  el('Close').onclick = close;
  voices.push(close);
}
makeVoice('voice', {
  verb: 'ate', working: 'Working out the calories…', msgId: 'photoMsg',
  needKey: 'To log by voice, add your Claude API key in Profile → Photo + Voice AI.',
  opened: () => { clearSearch(); $('plateBox').hidden = true; $('photoMsg').textContent = ''; },
  ask: async (said, opts, prev) => {
    const ctx = { eaten: dayFood(state, day).kcal, goal: dailyGoal(state, today()), own: state.profile.kcalGoal > 0 || !!goalPlan(state, today())?.kcal, day: day === today() ? 'today' : 'that day',
      protein: dayFood(state, day).p, about: (await import('./goal.js')).goalText(state, today()) };
    const res = await (await photoMod()).analyzeMeal(said, opts, prev, ctx);
    return { items: res.items, speech: mealSpeech(res, ctx), show: (box, done) => showEstimate(box, res, { head: '', from: 'voice log', done }) };
  },
});
makeVoice('wv', {
  verb: 'did', working: 'Writing it down and checking your week…', msgId: 'wvNote',
  needKey: 'To log by voice, add your Claude API key in Profile → Photo + Voice AI.',
  opened: () => { $('wvNote').textContent = ''; },
  ask: async (said, opts, prev) => {
    const C = await import('./coach.js'), on = day;
    const res = await C.analyzeWorkoutTalk(said, opts, state, on, prev, (await import('./goal.js')).goalText(state, today()));
    const list = res.items.map(it => C.toWorkout(it, state.profile)), kcal = list.reduce((s, w) => s + w.kcal, 0);
    return { items: res.items, speech: C.workoutSpeech(res, kcal, on === today()), show: (box, done) => showWorkouts(box, res, list, on, done) };
  },
});
// Claude's list of exercises with checkboxes. Adding also keeps today's advice on the Workouts tab.
function showWorkouts(box, res, list, on, done) {
  const cardio = list.some(w => w.kind === 'cardio'), synced = Object.keys(state.activeDays).length > 0 || !!localStorage.getItem('bodyforecast.sync');
  box.innerHTML = `<ul class="list">${list.map((w, k) => `<li><input type="checkbox" checked data-wk="${k}" style="width:auto" aria-label="Log ${esc(w.type)}">
      <div class="name">${esc(w.type)}<span class="conf ${res.items[k].confidence === 'low' ? 'low' : ''}">${esc(res.items[k].confidence)}</span>
      <small>${w.setList ? `${w.setList.length} set${w.setList.length === 1 ? '' : 's'} · ${esc(setsText(w))}` : `${w.minutes} min`}${res.items[k].detail ? ' · ' + esc(res.items[k].detail) : ''}</small></div>
      ${w.kind === 'cardio' ? `<input type="number" inputmode="numeric" value="${w.kcal}" data-wkcal="${k}" aria-label="Calories">` : '<span class="kcal"></span>'}</li>`).join('')}</ul>
    ${res.note ? `<p class="hint">${esc(res.note)}</p>` : ''}
    ${cardio ? `<label class="check"><input type="checkbox" data-tracked ${synced ? 'checked' : ''}> My Watch or Nike Run Club recorded this too (don’t count the calories twice)</label>` : ''}
    <p class="hint">Something wrong? Tap Say more and correct it. General tips, not medical advice.</p>
    <div class="row"><button type="button" class="primary" data-add>Log checked</button><button type="button" data-cancel>Cancel</button></div>`;
  box.querySelector('[data-cancel]').onclick = done;
  box.querySelector('[data-add]').onclick = () => {
    const picked = [...box.querySelectorAll('[data-wk]')].filter(c => c.checked).map(c => +c.dataset.wk);
    if (!picked.length) return;
    const tracked = !!box.querySelector('[data-tracked]')?.checked;
    for (const k of picked) {
      const w = { id: uid(), date: on, ...list[k] }, inp = box.querySelector(`[data-wkcal="${k}"]`);
      if (inp) { w.kcal = Math.max(0, +inp.value || 0); if (tracked) w.tracked = true; }
      addWorkout(state, w);
    }
    if (on === today()) state.coach = { [on]: { verdict: res.verdict, reason: res.reason, refuel: res.refuel } };   // only the latest is kept
    persist(); done(); msg('wvNote', `Logged ${picked.length} exercise${picked.length === 1 ? '' : 's'}.`); render();
  };
}
// Photo + Voice AI settings (Profile). The key is kept in its own storage slot, never in backups.
async function fillAi() {
  const P = await photoMod(); const ai = P.aiSettings();
  $('aiModel').innerHTML = P.AI_MODELS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
  $('aiModel').value = ai.model || P.AI_MODELS[0][0];
  $('aiKey').value = ''; $('aiKey').placeholder = ai.key ? 'Key saved on this device (type to replace)' : 'sk-ant-…';
}
$('aiForm').onsubmit = async e => {
  e.preventDefault(); const P = await photoMod(); const ai = P.aiSettings();
  const k = $('aiKey').value.trim();
  if (k) ai.key = k; ai.model = $('aiModel').value; P.saveAiSettings(ai); fillAi();
  msg('aiMsg', ai.key ? 'Saved on this device.' : 'Model saved. Paste a key to use food photos.', !ai.key);
};
$('aiRemove').onclick = async () => { const P = await photoMod(); const ai = P.aiSettings(); delete ai.key; P.saveAiSettings(ai); fillAi(); msg('aiMsg', 'Key removed from this device.'); };

function recentFoods(limit = 10) {
  const seen = new Map();
  for (const f of [...state.foods].reverse()) {
    const k = f.name.toLowerCase();
    if (!seen.has(k)) seen.set(k, { ...f, n: 0 });
    seen.get(k).n++;
  }
  return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, limit);
}
// National Academies total-water intake (3.7 L men, 2.7 L women) minus the ~20% that comes from food
const OZ = 29.5735, waterAim = () => { const f = state.profile.sex === 'female'; return imperial() ? (f ? 75 : 100) * OZ : f ? 2200 : 3000; };
// Sunny reacts to logging only, never to how much was eaten.
let buddyWas = '';
function renderBuddy() {
  const on = tab === 'food' || tab === 'move'; $('buddy').hidden = $('game').hidden = !on; if (!on) return;
  const party = renderGame();
  const n = state.foods.filter(f => f.date === day).length, w = state.workouts.filter(x => x.date === day).length, ml = state.water[day] || 0;
  const wet = ml >= waterAim(), [mood, say] = tab === 'move'
    ? (w ? ['cool', w > 1 ? `${w} workouts! Look at you go.` : 'Workout logged! Look at you go.'] : ['sleep', 'Zzz… log a workout to wake me up.'])
    : n && wet ? ['cool', 'Food logged, jug empty. We’re shining!'] : n ? ['open', `${n} food${n > 1 ? 's' : ''} logged. Don’t forget your water!`]
    : ml ? ['open', 'Good sips! What did you eat?'] : ['sleep', 'Zzz… log some food to wake me up.'];
  $('buddyFace').dataset.mood = mood; const line = party || say; if ($('buddySay').textContent !== line) $('buddySay').textContent = line;
  const [view, was] = buddyWas.split('|'), total = n + w + ml; buddyWas = `${tab}${day}|${total}`;
  if (view === tab + day && total > +was && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    $('buddyFace').animate([{ transform: 'none' }, { transform: 'translateY(-16px) rotate(14deg) scale(1.15)' }, { transform: 'rotate(-8deg)' }, { transform: 'none' }], { duration: 600, easing: 'ease-out' });
}
// Returns what Sunny should shout when a quest was just finished or a level was just reached.
let gameWas = null;
function renderGame() {
  const aim = waterAim(), g = gameStatus(state, today(), aim), done = QUESTS.filter(q => q.done(state, day, aim)), n = done.length;
  $('lvlNum').textContent = g.level; $('lvlRank').textContent = `Level ${g.level}: ${g.rank}`; $('lvlXp').textContent = `${g.into} / ${g.need} XP`;
  $('lvlBar').style.width = `${g.into / g.need * 100}%`;
  $('quests').innerHTML = QUESTS.map(q => { const ok = done.includes(q); return `<li class="${ok ? 'ok' : ''}"><i aria-hidden="true">${ok ? '✓' : ''}</i>${q.name}<span>${ok ? 'done, ' : ''}+${q.xp} XP</span></li>`; }).join('');
  $('streak').innerHTML = g.streak ? `<b>${g.streak} day streak.</b> Any quest counts, so rest days are fine.` : 'Finish any quest to start a streak.';
  const r = raceStatus(state, today(), aim), gap = r.you - r.rival, at = xp => `calc(${Math.min(1, xp / RACE_MAX)} * (100% - 44px))`;
  $('raceYou').style.left = at(r.you); $('racePast').style.left = at(r.rival); $('racePast').hidden = !r.target;
  $('raceSay').innerHTML = (!r.target ? `<b>${r.you} XP this week.</b> Next week you race this score, so make it a good one!`
    : r.you > r.target || r.you === RACE_MAX ? `<b>You win this week!</b> Your ${r.you} XP against last week’s ${r.target}.`
    : `<b>${gap > 0 ? `You’re ${gap} XP ahead` : gap < 0 ? `${-gap} XP behind` : 'Neck and neck with'}${gap > 0 ? ' of' : ''} last week’s you.</b> Score to beat by Sunday: ${r.target} XP.`)
    + (r.wins ? ` Weeks won: ${r.wins}.` : '');
  const was = gameWas; gameWas = { day, done, level: g.level };
  if (!was || was.day !== day || n <= was.done.length) return '';
  confetti(g.level > was.level ? 60 : 24);
  if (g.level > was.level) return `LEVEL UP! You’re level ${g.level}: ${g.rank}!`;
  return n === QUESTS.length ? 'All quests done! What a day!' : `Quest done! +${done.filter(q => !was.done.includes(q)).reduce((a, q) => a + q.xp, 0)} XP`;
}
function confetti(n) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i'); c.className = 'confetti'; c.style.cssText = `left:${Math.random() * 100}vw;background:${['#ffd02e', '#ff6b4a', '#2aa8ff', '#6bd455', '#b57bff'][i % 5]}`;
    document.body.append(c);
    c.animate([{ transform: 'none' }, { transform: `translate(${Math.random() * 120 - 60}px, 105vh) rotate(${Math.random() * 1400}deg)` }], { duration: 1400 + Math.random() * 1400, easing: 'cubic-bezier(.3,.1,.7,1)' }).onfinish = () => c.remove();
  }
}
function renderWater() {
  const oz = imperial(), amt = ml => oz ? `${r0(ml / OZ)} oz` : `${r0(ml)} ml`, glass = oz ? 8 * OZ : 250;
  const aim = waterAim();
  const ml = state.water[day] || 0, left = Math.max(0, aim - ml);
  $('jugFill').style.transform = `translateY(${(ml >= aim ? 1 : ml / aim) * 76}px)`;   // full jug in the morning, empty when done
  $('waterTotal').innerHTML = `<b>${left >= 1 ? `${amt(left)} left` : 'All done'}</b><span>${amt(ml)} of ${amt(aim)} drunk</span>`;
  $('waterBtns').innerHTML = `<button type="button" data-water="${glass}">+ Glass (${amt(glass)})</button>
    <button type="button" data-water="500">+ Bottle (${amt(500)})</button><button type="button" data-water="${-glass}"${ml ? '' : ' disabled'}>− ${amt(glass)}</button>`;
  $('waterHint').textContent = `${amt(aim)} of drinks a day is a common guide, not a must. You need more when it is hot or you sweat a lot.`;
  document.querySelectorAll('[data-water]').forEach(b => b.onclick = () => { addWater(state, day, +b.dataset.water); persist(); renderWater(); renderBuddy(); });
}
function renderFood() {
  const t = dayFood(state, day);
  $('foodTotals').innerHTML = `<div><b>${r0(t.kcal)}</b><span>kcal</span></div><div><b>${r0(t.p)}</b><span>protein g</span></div>
    <div><b>${r0(t.c)}</b><span>carbs g</span></div><div><b>${r0(t.f)}</b><span>fat g</span></div>`;
  const aim = dailyGoal(state, today()), plan = goalPlan(state, today());
  $('foodLeft').hidden = !(plan && plan.kcal);
  if (plan && plan.kcal) {
    const k = aim - t.kcal, p = plan.protein - t.p;
    $('foodLeft').innerHTML = `${k >= 0 ? `<b>${r0(k)}</b> calories left` : `<b>${r0(-k)}</b> calories over`} of ${r0(aim)} · ${p > 0 ? `<b>${r0(p)} g</b> protein to go` : 'protein goal reached ✓'}`;
  }
  renderWater();
  const items = state.foods.filter(f => f.date === day).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  // How long since the last meal today, so meals aren't too close together
  const eaten = day === today() && items.map(f => f.time).filter(t => t && t <= nowHM()).pop();
  const mins = eaten ? (Date.parse(`2000-01-01T${nowHM()}`) - Date.parse(`2000-01-01T${eaten}`)) / 60000 : 0;
  $('lastMeal').hidden = !eaten;
  if (eaten) $('lastMeal').innerHTML = `Last ate at <b>${fmtHM(eaten)}</b> · ${mins >= 60 ? Math.floor(mins / 60) + ' h ' : ''}${mins % 60} min ago`;
  $('foodList').innerHTML = items.length ? items.map(f => `<li><div class="name">${esc(f.name)}<small>${r0(f.p)}p · ${r0(f.c)}c · ${r0(f.f)}f</small>
    <span class="qty"><button type="button" data-qty="-1" data-id="${f.id}" aria-label="One less">−</button><input type="number" inputmode="decimal" step="any" min="0.25" value="${qtyOf(f)}" data-qty-in="${f.id}" aria-label="How many"><span>×</span><button type="button" data-qty="1" data-id="${f.id}" aria-label="One more">+</button>
    <span>at</span><input type="time" class="ftime" value="${f.time || ''}" data-time-in="${f.id}" aria-label="Time eaten"></span></div>
    <span class="kcal">${r0(f.kcal)}</span><button class="del" data-del-food="${f.id}" aria-label="Delete">✕</button></li>`).join('')
    : '<li class="empty">Nothing yet. Type above and press Enter.</li>';
  $('recentFoods').innerHTML = recentFoods().map((f, i) => `<button type="button" data-recent="${i}">+ ${esc(f.name)} · ${r0(f.kcal)}</button>`).join('');
  const rec = recentFoods();
  document.querySelectorAll('[data-recent]').forEach(b => b.onclick = () => {
    const f = rec[+b.dataset.recent];
    state.foods.push({ id: uid(), date: day, time: nowHM(), name: f.name, kcal: f.kcal, p: f.p, c: f.c, f: f.f }); persist(); render();
  });
  // How many: − / + steps by 1 (by a half at 1 or below); or type any amount, like 1.5
  const changeQty = (id, q) => { const f = state.foods.find(x => x.id === id); if (f && q > 0) { setQty(f, q); persist(); render(); } };
  document.querySelectorAll('[data-qty]').forEach(b => b.onclick = () => {
    const q = qtyOf(state.foods.find(x => x.id === b.dataset.id)), up = +b.dataset.qty > 0;
    changeQty(b.dataset.id, up ? (q < 1 ? q + 0.5 : Math.floor(q) + 1) : (q <= 1 ? q - 0.5 : Math.ceil(q) - 1));
  });
  document.querySelectorAll('[data-qty-in]').forEach(i => i.onchange = () => changeQty(i.dataset.qtyIn, +i.value));
  document.querySelectorAll('[data-time-in]').forEach(i => i.onchange = () => {
    const f = state.foods.find(x => x.id === i.dataset.timeIn); if (f) { f.time = i.value; persist(); render(); }
  });
  document.querySelectorAll('[data-del-food]').forEach(b => b.onclick = () => {
    state.foods = state.foods.filter(f => f.id !== b.dataset.delFood); persist(); render();
  });
}

// ---------------- workouts ----------------
// Exercise directory (js/exercises.js): search the exercise you did, pick it, log sets × reps × weight
// (lifts, no calories) or minutes (cardio/sports). Like the food search.
const exMod = () => import('./exercises.js');
const wUnit = () => (state.profile.units === 'metric' ? 'kg' : 'lb');
const setsText = w => w.setList.map(x => x.wt ? `${x.reps}×${r0(x.wt)}` : `${x.reps}`).join(', ') + (w.setList.some(x => x.wt) ? ' ' + (w.unit || 'lb') : ' reps');
function lastOf(name) {
  for (let i = state.workouts.length - 1; i >= 0; i--) { const w = state.workouts[i]; if (w.type.toLowerCase() === name.toLowerCase() && w.source === 'manual') return w; }
  return null;
}
function wClose() { $('wPanel').hidden = true; $('wResults').hidden = false; }
function wSaved(text) { wClose(); $('wType').value = ''; $('wResults').innerHTML = ''; $('wHint').textContent = text; render(); }
// edit = a logged workout to change (its sets or minutes are filled in, and Save replaces them)
async function wOpen(ex, edit) {
  const { activeKcal } = await exMod();
  const P = $('wPanel'), last = edit || lastOf(ex.name);
  $('wResults').hidden = true; P.hidden = false;
  const head = `<div class="pname">${esc(ex.name)}</div><div class="pbrand">${esc(ex.group)}${last && !edit ? ` · last time (${esc(last.date)}): ${esc(last.setList ? setsText(last) : r0(last.minutes) + ' min')}` : ''}</div>`;
  const btns = `<div class="row"><button type="button" class="primary" id="wAdd">${edit ? 'Save' : 'Log it'}</button><button type="button" id="wBack">Back</button></div>`;
  if (ex.kind === 'cardio') {
    P.innerHTML = head + `<div class="setgrid cardio"><label>Minutes<input id="wMin" type="number" inputmode="numeric" value="${last ? r0(last.minutes) : ''}"></label>
      <label>Calories<input id="wKcal" type="number" inputmode="numeric" value="${edit ? r0(edit.kcal) : ''}"></label></div>
      <p class="hint">Calories are a guess from your weight — change them if your watch says different.</p>` + btns;
    let typed = !!edit;
    const upd = () => { if (!typed && ex.met) $('wKcal').value = +$('wMin').value ? activeKcal(ex.met, state.profile.weightKg, +$('wMin').value) : ''; };
    $('wMin').oninput = upd; $('wKcal').oninput = () => { typed = $('wKcal').value !== ''; }; upd();
    $('wAdd').onclick = () => {
      const minutes = +$('wMin').value || 0, kcal = +$('wKcal').value || 0;
      if (!minutes) { $('wMin').focus(); return; }
      if (edit) { edit.minutes = minutes; edit.kcal = kcal; persist(); wSaved(`Saved ${ex.name} · ${minutes} min.`); return; }
      const w = addWorkout(state, { id: uid(), date: day, type: ex.name, kind: 'cardio', minutes, kcal, source: 'manual' }); persist();
      wSaved(`Logged ${ex.name} · ${r0(w.minutes)} min today.`);
    };
    $('wMin').focus();
  } else {
    const u = wUnit(), start = last && last.setList ? last.setList.map(x => ({ ...x })) : [{}, {}, {}];
    P.innerHTML = head + `<div class="sets" id="wSets"></div><button type="button" class="link" id="wMore">+ Add set</button>` + btns;
    const rows = () => [...document.querySelectorAll('#wSets .setrow:not(.head)')].map(r => ({ reps: +r.querySelector('.reps').value || 0, wt: +r.querySelector('.wt').value || 0 }));
    const draw = list => {
      $('wSets').innerHTML = `<div class="setrow head"><span>Set</span><span>Reps</span><span>${u}</span><span></span></div>` + list.map((x, i) =>
        `<div class="setrow"><span>${i + 1}</span><input class="reps" type="number" inputmode="numeric" placeholder="10" value="${x.reps || ''}">
        <input class="wt" type="number" inputmode="decimal" step="any" placeholder="${u}" value="${x.wt || ''}"><button type="button" class="del" data-rm="${i}" aria-label="Remove set">✕</button></div>`).join('');
      document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const l = rows(); l.splice(+b.dataset.rm, 1); draw(l); });
    };
    draw(start);
    $('wMore').onclick = () => { const l = rows(); l.push({ ...(l[l.length - 1] || {}) }); draw(l); };
    $('wAdd').onclick = () => {
      const setList = rows().filter(x => x.reps > 0);
      if (!setList.length) { const r = document.querySelector('#wSets .reps'); if (r) r.focus(); return; }
      if (edit) { edit.setList = setList; edit.unit = u; persist(); wSaved(`Saved ${ex.name} · ${setsText(edit)}.`); return; }
      const w = addWorkout(state, { id: uid(), date: day, type: ex.name, kind: 'lift', setList, unit: u, minutes: 0, kcal: 0, strength: true, source: 'manual' }); persist();
      wSaved(`Logged ${ex.name} · ${w.setList.length} sets today: ${setsText(w)}.`);
    };
    const first = document.querySelector('#wSets .reps'); if (first) first.focus();
  }
  $('wBack').onclick = wClose;
}
$('wType').oninput = async () => {
  const q = $('wType').value.trim();
  const { searchExercises, findExercise } = await exMod();
  if (q !== $('wType').value.trim()) return;
  wClose();
  if (q.length < 2) { $('wResults').innerHTML = ''; return; }
  const words = q.toLowerCase().split(/\s+/), mine = [], seen = new Set();
  for (let i = state.workouts.length - 1; i >= 0 && mine.length < 4; i--) {
    const w = state.workouts[i], k = w.type.toLowerCase();
    if (w.source !== 'manual' || !w.kind || seen.has(k)) continue; seen.add(k);
    if (words.every(x => k.includes(x))) mine.push(w);
  }
  const hits = searchExercises(q).filter(e => !seen.has(e.name.toLowerCase()) || !mine.some(m => m.type.toLowerCase() === e.name.toLowerCase()));
  const custom = !findExercise(q) && !mine.some(m => m.type.toLowerCase() === q.toLowerCase());
  let html = '';
  if (mine.length) html += '<li class="head">Your exercises</li>' + mine.map((w, i) => `<li data-wmine="${i}"><div class="name">${esc(w.type)}<small>last: ${esc(w.setList ? setsText(w) : r0(w.minutes) + ' min')}</small></div></li>`).join('');
  if (hits.length) {
    let g = '';
    for (const [i, e] of hits.entries()) {
      if (e.group !== g) { g = e.group; html += `<li class="head">${esc(g)}</li>`; }
      html += `<li data-wex="${i}"><div class="name">${esc(e.name)}</div></li>`;
    }
  } else if (!mine.length) html += '<li class="head">Nothing found — try one word, like “press” or “curl”.</li>';
  if (custom) html += `<li class="head">Not in the list?</li><li data-wnew="lift"><div class="name">+ Add “${esc(q)}” as a lift<small>sets × reps × weight</small></div></li>
    <li data-wnew="cardio"><div class="name">+ Add “${esc(q)}” as cardio / sport<small>minutes</small></div></li>`;
  $('wResults').innerHTML = html;
  document.querySelectorAll('[data-wex]').forEach(li => li.onclick = () => wOpen(hits[+li.dataset.wex]));
  document.querySelectorAll('[data-wmine]').forEach(li => li.onclick = () => {
    const w = mine[+li.dataset.wmine];
    wOpen(findExercise(w.type) || { name: w.type, group: w.kind === 'lift' ? 'Your exercise' : 'Cardio & sports', kind: w.kind });
  });
  document.querySelectorAll('[data-wnew]').forEach(li => li.onclick = () => {
    const name = q.charAt(0).toUpperCase() + q.slice(1);
    wOpen({ name, group: 'Your exercise', kind: li.dataset.wnew });
  });
};
$('workoutForm').onsubmit = e => { e.preventDefault(); const li = document.querySelector('#wResults [data-wex], #wResults [data-wmine]'); if (li) li.click(); };
// Workout video: count reps on the device, then Claude names the exercise + form tips.
$('videoFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const V = await import('./video.js'); const P = await photoMod();
  const box = $('vidBox'); box.hidden = true;
  if (!P.aiSettings().key) { msg('vidMsg', 'Add your Claude API key in Profile → Photo + Voice AI first (the same key works for videos).', true); return; }
  const bar = $('vidProg'); bar.hidden = false; const fill = bar.firstElementChild; fill.style.width = '0%';
  msg('vidMsg', 'Watching the video and counting reps…');
  try {
    const fr = await V.extractFrames(f, p => (fill.style.width = (p * 100).toFixed(0) + '%'));
    const counted = V.countReps(fr.series, fr.duration);
    msg('vidMsg', `Counted about ${counted.reps} reps. Claude is checking the exercise and your form…`);
    const res = await V.analyzeWorkout(fr, { localReps: counted.reps, duration: fr.duration, weightKg: state.profile.weightKg });
    bar.hidden = true;
    if (!res.is_exercise) { msg('vidMsg', res.note || 'Claude didn’t see a workout in this video.', true); return; }
    $('vidMsg').textContent = '';
    box.hidden = false;
    const thumb = fr.keys[Math.floor(fr.keys.length / 2)].jpeg;
    box.innerHTML = `<img src="data:image/jpeg;base64,${thumb}" alt="Frame from your video">
      <div class="pname" style="margin-top:10px">${esc(res.exercise)} <span class="conf ${res.confidence === 'low' ? 'low' : ''}">${esc(res.confidence)}</span></div>
      <div class="vid-grid">
        <label>Reps<input id="vReps" type="number" inputmode="numeric" value="${res.reps}"></label>
        <label>Sets<input id="vSets" type="number" inputmode="numeric" value="${Math.max(1, res.sets || 1)}"></label>
        <label>Minutes<input id="vMin" type="number" inputmode="decimal" value="${res.minutes}"></label>
      </div>
      <p class="hint">≈ <b id="vKcal"></b> kcal (change minutes to cover your whole workout, not just the clip).
        Phone counted ${counted.reps} reps${res.reps !== counted.reps ? `; Claude says ${res.reps}` : ''}.</p>
      ${res.form_good.length ? `<ul class="tips good">${res.form_good.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      <ul class="tips">${res.form_tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      ${res.note ? `<p class="hint">${esc(res.note)}</p>` : ''}
      <p class="hint">Tips are general coaching from a few frames, not medical advice.</p>
      <div class="row"><button type="button" class="primary" id="vLog">Log it</button><button type="button" id="vCancel">Cancel</button></div>`;
    const kcalFor = () => Math.round(Math.max(0, (res.met || 3.5) - 1) * (state.profile.weightKg || 80) * ((+$('vMin').value || 0) / 60));
    $('vMin').oninput = () => { $('vKcal').textContent = kcalFor(); };
    $('vKcal').textContent = kcalFor();
    $('vCancel').onclick = () => { box.hidden = true; };
    $('vLog').onclick = () => {
      state.workouts.push({ id: uid(), date: day, type: res.exercise, minutes: +$('vMin').value || 0, kcal: kcalFor(),
        reps: +$('vReps').value || 0, sets: +$('vSets').value || 1, tips: res.form_tips, source: 'video' });
      persist(); box.hidden = true; msg('vidMsg', `Logged ${res.exercise}.`); render();
    };
  } catch (err) { bar.hidden = true; msg('vidMsg', err.message, true); }
};
function renderMove() {
  const act = dayActivity(state, day);
  const active = state.activeDays[day];
  const ws = state.workouts.filter(w => w.date === day);
  $('moveTotals').innerHTML = `<div><b>${r0(act.kcal)}</b><span>counted kcal</span></div>
    <div><b>${ws.length}</b><span>workouts</span></div><div><b>${r0(ws.reduce((s, w) => s + (+w.minutes || 0), 0))}</b><span>minutes</span></div>
    <div><b>${active != null ? r0(active) : '—'}</b><span>Watch active kcal</span></div>`;
  const tip = (state.coach || {})[day], V3 = { keep_going: 'Keep going', go_light: 'Light stuff only', rest: '🛌 Rest until tomorrow' };
  $('coachDay').hidden = !tip;
  $('coachDay').innerHTML = tip ? `<h2>${V3[tip.verdict] || 'Your coach'}</h2><p>${esc(tip.reason)}</p><p>${esc(tip.refuel)}</p><p class="hint">General tips, not medical advice.</p>` : '';
  const h = state.healthDays[day] || {}, cells = [
    h.steps != null && [r0(h.steps), 'steps'], h.km != null && [(imperial() ? h.km / 1.609344 : h.km).toFixed(1), imperial() ? 'miles' : 'km'],
    h.exercise != null && [r0(h.exercise), 'exercise min'], h.hr != null && [r0(h.hr), 'avg heart rate'], h.rhr != null && [r0(h.rhr), 'resting heart rate'],
    h.sleep != null && [`${Math.floor(h.sleep / 60)}h ${h.sleep % 60}m`, 'sleep']].filter(Boolean);
  $('healthDay').hidden = !cells.length;
  $('healthDay').innerHTML = `<h2>Your day from Apple Health</h2><div class="totals three">${cells.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>`;
  $('moveList').innerHTML = ws.length ? ws.map(w => `<li><div class="name">${esc(w.type)}${w.source === 'watch' ? '<span class="badge">Watch</span>' : ''}
    ${w.source === 'video' ? '<span class="badge">Video</span>' : ''}
    <small>${w.setList ? `${w.setList.length} sets · ${esc(setsText(w))}` : `${w.reps ? `${w.sets > 1 ? w.sets + ' sets · ' : ''}${w.reps} reps · ` : ''}${r0(w.minutes)} min`}</small>
    ${w.tips && w.tips.length ? `<details><summary class="wnote">Form tips</summary><ul class="tips">${w.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></details>` : ''}
    </div><span class="kcal">${w.setList ? '' : r0(w.kcal)}</span>
    ${w.source === 'manual' ? `<button type="button" class="link" data-edit-w="${esc(w.id)}">Edit</button>` : ''}
    <button class="del" data-del-w="${esc(w.id)}" aria-label="Delete">✕</button></li>`).join('')
    : '<li class="empty">No workouts this day.</li>';
  document.querySelectorAll('[data-edit-w]').forEach(b => b.onclick = async () => {
    const w = state.workouts.find(x => x.id === b.dataset.editW); if (!w) return;
    const { findExercise } = await exMod();
    await wOpen(findExercise(w.type) || { name: w.type, group: w.kind === 'lift' ? 'Your exercise' : 'Cardio & sports', kind: w.kind }, w);
    $('wPanel').scrollIntoView({ block: 'center' });
  });
  document.querySelectorAll('[data-del-w]').forEach(b => b.onclick = () => {
    state.workouts = state.workouts.filter(w => w.id !== b.dataset.delW); if (state.coach) delete state.coach[day]; persist(); render();
  });
}

// ---------------- goal ----------------
function fillGoal() {
  const g = state.goal || {};
  $('gW').value = g.weightKg ? +(imperial() ? kgToLb(g.weightKg) : g.weightKg).toFixed(1) : ''; $('gBF').value = g.bfPct ?? '';
  $('gPace').value = g.pace || 'steady'; $('gDays').value = String(g.days || 3); $('gPlace').value = g.place || 'gym'; $('gAvoid').value = g.avoid || '';
  $('goalMsg').textContent = '';
}
$('goalForm').onsubmit = e => {
  e.preventDefault();
  const old = state.goal || {}, w = +$('gW').value, kg = w > 0 ? (imperial() ? lbToKg(w) : w) : null, bf = +$('gBF').value || null;
  if (bf && (bf < 3 || bf > 60)) { msg('goalMsg', 'Body fat should be a number between 3 and 60.', true); return; }
  const same = Math.abs((old.weightKg || 0) - (kg || 0)) < 0.05 && (old.bfPct || null) === bf && old.startKg;
  state.goal = { weightKg: kg, bfPct: bf, pace: $('gPace').value, days: +$('gDays').value, place: $('gPlace').value, avoid: $('gAvoid').value.trim(),
    startKg: same ? old.startKg : state.profile.weightKg, startDate: same ? old.startDate : today() };
  persist(); $('ideaOut').innerHTML = ''; render();
  msg('goalMsg', kg || bf ? 'Saved. Your food, workout and forecast advice now follows this goal.' : 'Saved, but add a goal weight or body fat to get a plan.', !(kg || bf));
};
const inWeeks = w => w < 8 ? `${Math.max(1, Math.round(w))} week${Math.round(w) > 1 ? 's' : ''}` : `${Math.round(w / 4.345)} months`;
const monthOf = days => { const d = new Date(); d.setDate(d.getDate() + Math.round(days)); return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };
const absW = kg => fmtW(Math.abs(kg));
const goalName = plan => `${fmtW(plan.weightKg)}${plan.bfPct ? ` at ${plan.bfPct}% body fat` : ''}`;
// "Keep living like the last 7 logged days" compared with the goal.
function goalTrack(plan) {
  const b = weeklyBalance(state, today()); if (!b) return 'Log your food for a few days and I’ll tell you if you’re on track.';
  const f = forecast(state.profile, b, 365);
  if (plan.mode !== 'lose' && plan.mode !== 'gain') return `If you keep going like your last 7 logged days, you’d be ${fmtW(f[90].weightKg)} at ${f[90].bfPct.toFixed(1)}% in 3 months.`;
  const d = reachDay(f, plan.weightKg);
  return d != null ? `If you keep going like your last 7 logged days, you’d reach ${fmtW(plan.weightKg)} around <b>${monthOf(d)}</b>, at about ${f[d].bfPct.toFixed(0)}% body fat.`
    : `If you keep going like your last 7 logged days, you would <b>not</b> reach ${fmtW(plan.weightKg)} within a year. You’d be at ${fmtW(f[365].weightKg)}.`;
}
function renderGoal() {
  const p = state.profile, g = state.goal || {}, plan = goalPlan(state, today()), box = $('goalPlan');
  const has = g.weightKg > 0 || g.bfPct > 0;
  box.hidden = !has; $('ideaCard').hidden = !has;
  if (!has) return;
  if (!plan) { box.innerHTML = '<h2>Your plan</h2><p>Fill in your age, height and weight in <b>Profile</b> first, then your plan shows here.</p>'; $('ideaCard').hidden = true; return; }
  if (plan.blocked) {
    box.innerHTML = `<h2>Your plan</h2><p>${{ young: 'You’re under 18, so the app won’t set calorie targets. You’re still growing. A doctor can help you pick a safe goal.',
      thin: 'That weight is under the healthy range for your height, so the app won’t make a plan for it. Try a higher number.',
      lean: 'That body fat is too low to be healthy, so the app won’t make a plan for it. Try a higher number.' }[plan.blocked]}</p>`; return;
  }
  const own = p.kcalGoal > 0, done = g.startKg && Math.abs(g.startKg - plan.weightKg) > 0.5 ? Math.max(0, Math.min(1, (g.startKg - p.weightKg) / (g.startKg - plan.weightKg))) : null;
  const week = Array.from({ length: 7 }, (_, i) => addDays(today(), -i)), trained = week.filter(d => state.workouts.some(w => w.date === d)).length;
  const muscle = plan.lean == null ? '' : Math.abs(plan.lean) < 1.5 ? ' Your muscle stays about the same, so lifting and protein matter.'
    : plan.lean > 0 ? ` You’d also need about ${absW(plan.lean)} of new muscle, and that can take longer than the date below.` : '';
  const what = { lose: `Lose ${absW(plan.diff)}${plan.lean == null ? '' : Math.abs(plan.lean) < 1.5 ? ', nearly all of it fat' : `. That’s about ${absW(plan.fat)} of fat`}.${muscle}`, gain: `Gain ${absW(plan.diff)}, slowly, so more of it is muscle.${muscle}`,
    recomp: `Stay near this weight, but swap fat for muscle. This is slow, so think in months.${muscle}`, keep: 'You’re at your goal. The plan is to stay here.' }[plan.mode];
  box.innerHTML = `<h2>Your plan</h2><p><b>${goalName(plan)}</b><br>${what}</p>
    ${done != null ? `<div class="progress"><div style="width:${Math.round(done * 100)}%"></div></div><p class="hint">${Math.round(done * 100)}% there. Started at ${fmtW(g.startKg)}, now ${fmtW(p.weightKg)}. Update your weight in Profile to move this.</p>` : ''}
    <div class="totals three" style="margin-top:12px"><div><b>${r0(own ? p.kcalGoal : plan.kcal)}</b><span>calories a day</span></div><div><b>${plan.protein} g</b><span>protein a day</span></div><div><b>${trained} of ${plan.days}</b><span>days trained</span></div></div>
    ${own ? `<p class="hint">Using the ${r0(p.kcalGoal)} you typed in Profile. This plan would use ${r0(plan.kcal)}. Empty that box in Profile to use the plan.</p>` : ''}
    ${plan.weeks ? `<p>Eat like this and you’d get to ${fmtW(plan.weightKg)} in about <b>${inWeeks(plan.weeks)}</b> (${monthOf(plan.weeks * 7)}), at about ${absW(plan.perWeek)} a week.</p>` : ''}
    ${plan.capped ? '<p class="hint">Your pace would mean eating too little, so the plan stops at a safer number and takes longer.</p>' : ''}
    <p>${goalTrack(plan)}</p><p class="hint">Rough estimates, not medical advice. If you have a health condition, check with a doctor first.</p>`;
}
let ideaRun = 0;
async function idea(kind) {
  const ai = (await photoMod()).aiSettings(), run = ++ideaRun, btns = [$('ideaMeal'), $('ideaTrain')];
  $('ideaOut').innerHTML = '';
  if (!ai.key) { msg('ideaMsg', 'For ideas, add your Claude API key in Profile → Photo + Voice AI.', true); return; }
  btns.forEach(b => b.disabled = true); msg('ideaMsg', 'Looking at your goal and your day…');
  try {
    const P = await photoMod(), res = await (await import('./goal.js')).suggest(kind, { key: ai.key, model: ai.model || P.AI_MODELS[0][0] }, state, today());
    if (run !== ideaRun) return;
    msg('ideaMsg', '');
    $('ideaOut').innerHTML = `<div class="plate"><b>${esc(res.title)}</b><p>${esc(res.why)}</p><ul class="list">${res.items.map(i => `<li><div class="name">${esc(i.name)}<small>${esc(i.detail)}</small></div>
      ${kind === 'meal' ? `<span class="kcal">${r0(i.kcal)}<small style="display:block;font-weight:400">${r0(i.protein_g)} g protein</small></span>` : ''}</li>`).join('')}</ul><p class="hint">General tips, not medical advice. Check labels if you have an allergy.</p></div>`;
  } catch (e) { msg('ideaMsg', e.message, true); }
  finally { btns.forEach(b => b.disabled = false); }
}
$('ideaMeal').onclick = () => idea('meal');
$('ideaTrain').onclick = () => idea('train');

// ---------------- profile ----------------
function setUnits(u) {
  state.profile.units = u; persist();
  document.body.classList.toggle('imperial', u !== 'metric'); document.body.classList.toggle('metric', u === 'metric');
  document.querySelectorAll('[data-units]').forEach(b => b.classList.toggle('on', b.dataset.units === u));
  fillProfile();
}
document.querySelectorAll('[data-units]').forEach(b => b.onclick = () => { readProfile(); setUnits(b.dataset.units); });
function fillProfile() {
  const p = state.profile;
  $('pSex').value = p.sex; $('pAge').value = p.age ?? ''; $('pLife').value = String(p.lifestyle || 1.2); $('pLift').value = p.liftExp || 'new';
  $('pBF').value = p.bodyFatPct ?? ''; $('pGoal').value = p.kcalGoal ?? '';
  if (p.heightCm) { const inch = cmToIn(p.heightCm); $('pFt').value = Math.floor(inch / 12); $('pIn').value = Math.round((inch % 12) * 10) / 10; $('pCm').value = Math.round(p.heightCm); }
  $('pW').value = p.weightKg ? (imperial() ? kgToLb(p.weightKg) : p.weightKg).toFixed(1) : '';
  document.querySelectorAll('.wu').forEach(e => e.textContent = imperial() ? 'lb' : 'kg');
  const L = state.health.latest || {}; const bits = [];
  if (L.mass) bits.push(`weight ${fmtW(L.mass.kg)} (${L.mass.date})`);
  if (L.fat) bits.push(`body fat ${L.fat.pct.toFixed(1)}% (${L.fat.date})`);
  if (L.height) bits.push(`height ${Math.round(L.height.cm)} cm`);
  $('healthLatest').innerHTML = bits.length ? `Apple Health has: ${bits.join(', ')}. <button type="button" id="useHealth">Use these</button>` : '';
  if (bits.length) $('useHealth').onclick = () => {
    if (L.mass) p.weightKg = L.mass.kg; if (L.fat) p.bodyFatPct = +L.fat.pct.toFixed(1); if (L.height) p.heightCm = L.height.cm;
    persist(); fillProfile(); $('profileMsg').textContent = 'Updated from Apple Health.'; $('profileMsg').className = 'result ok';
  };
}
function readProfile() {
  const p = state.profile;
  p.sex = $('pSex').value; p.age = +$('pAge').value || null; p.lifestyle = +$('pLife').value || 1.2; p.liftExp = $('pLift').value;
  p.bodyFatPct = +$('pBF').value || null; p.kcalGoal = +$('pGoal').value || null;
  if (imperial()) { const inch = (+$('pFt').value || 0) * 12 + (+$('pIn').value || 0); p.heightCm = inch ? inToCm(inch) : null; }
  else p.heightCm = +$('pCm').value || null;
  const w = +$('pW').value; p.weightKg = w ? (imperial() ? lbToKg(w) : w) : null;
}
$('profileForm').onsubmit = e => {
  e.preventDefault(); readProfile(); persist();
  const p = state.profile; const ok = p.weightKg && p.heightCm && p.age;
  $('profileMsg').textContent = ok ? `Saved. Body fat used: ${bodyFatOf(p).toFixed(1)}%${p.bodyFatPct ? '' : ' (estimated from BMI)'}.` : 'Saved — fill in age, height and weight for the forecast.';
  $('profileMsg').className = 'result ' + (ok ? 'ok' : 'err');
};
$('backupBtn').onclick = () => {
  const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `body-forecast-backup-${today()}.json`; a.click();
};
$('restoreFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const s = JSON.parse(await f.text()); if (!s.profile) throw 0; state = { ...emptyState(), ...s }; persist(); setUnits(state.profile.units); msg('dataMsg', 'Backup loaded.'); }
  catch { msg('dataMsg', 'That file is not a Body Forecast backup.', true); }
  e.target.value = '';
};
$('sampleBtn').onclick = () => {
  if ((state.foods.length || state.workouts.length) && !confirm('Replace your data with demo data?')) return;
  state = sampleState(today()); persist(); setUnits(state.profile.units); msg('dataMsg', 'Demo data loaded — open Forecast.');
};
$('clearBtn').onclick = () => {
  if (!confirm('Erase all food, workouts, imports and profile on this device?')) return;
  state = emptyState(); persist(); setUnits(state.profile.units); msg('dataMsg', 'Erased.');
};
function msg(id, text, err) { $(id).textContent = text; $(id).className = 'result ' + (err ? 'err' : 'ok'); }

// ---------------- import ----------------
function summary(res) {
  const days = Object.keys(res.activeDays).sort();
  const parts = [];
  if (days.length) parts.push(`${days.length} days of Active Energy (${days[0]} → ${days[days.length - 1]})`);
  if (res.workouts.length) parts.push(`${res.workouts.length} workouts`);
  const L = res.latest || {};
  if (L.mass) parts.push(`latest weight ${fmtW(L.mass.kg)}`);
  if (L.fat) parts.push(`body fat ${L.fat.pct.toFixed(1)}%`);
  return parts.length ? 'Imported ' + parts.join(', ') + '.' : 'Nothing found to import.';
}
$('xmlFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const bar = $('xmlProg'); bar.hidden = false; const fill = bar.firstElementChild;
  msg('xmlResult', `Reading ${f.name}…`);
  try {
    const res = await importHealthExport(f, p => (fill.style.width = (p * 100).toFixed(1) + '%'));
    mergeHealth(state, res); persist(); msg('xmlResult', summary(res) + (res.latest.mass || res.latest.fat ? ' See Profile to use the weight/body fat.' : ''));
  } catch (err) { msg('xmlResult', 'Could not read it: ' + err.message, true); }
  e.target.value = '';
};
function importText(text, where) {
  try { const res = parseShortcutText(text); mergeHealth(state, res); persist(); msg(where, summary(res) + (res.skipped ? ` (${res.skipped} lines skipped)` : '')); }
  catch (err) { msg(where, 'Could not read it: ' + err.message, true); }
}
$('pasteImport').onclick = () => { if ($('pasteBox').value.trim()) importText($('pasteBox').value, 'csvResult'); };
$('csvFile').onchange = async e => { const f = e.target.files[0]; if (f) importText(await f.text(), 'csvResult'); e.target.value = ''; };

// ---- automatic Apple Watch sync (js/watchsync.js): checked when the app opens or comes back to the front ----
const WS = () => import('./watchsync.js');
let syncing = false;
async function fillSync() {
  const on = !!(await WS()).syncSettings(), open = setup.active();
  $('syncOn').hidden = !on || open;
  setup.draw();
}
// Returns what came in ({ res, at }), null when nothing was sent yet, undefined when not connected or it failed.
async function syncWatch(tell) {
  const W = await WS(), s = W.syncSettings(); if (!s || syncing) return;
  syncing = true; if (tell) msg('syncMsg', 'Checking…');
  try {
    const got = await W.fetchWatch(s, imperial());
    if (!W.syncSettings()) return;   // disconnected meanwhile
    if (!got) { msg('syncMsg', 'Connected. Waiting for the first numbers from your iPhone.'); return null; }
    const { activeDays, healthDays } = got.res;
    const changed = Object.entries(activeDays).some(([d, k]) => state.activeDays[d] !== k)
      || Object.entries(healthDays).some(([d, h]) => Object.entries(h).some(([k, v]) => (state.healthDays[d] || {})[k] !== v));
    if (changed) { mergeHealth(state, got.res); persist(); if (tab !== 'profile') render(); }
    const old = Date.now() - new Date(got.at) > 48 * 3600e3, names = W.METRICS.filter(m => got.res.got.includes(m.id)).map(m => m.name.toLowerCase());
    msg('syncMsg', `${old ? '⚠️ Nothing new from your iPhone since' : '✅ Last sent'} ${new Date(got.at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${names.join(', ')}`
      + (got.res.problems.length ? `. ⚠️ ${got.res.problems.join('. ')}.` : ''), old || got.res.problems.length > 0);
    return got;
  } catch (err) { msg('syncMsg', err.message, true); }
  finally { syncing = false; }
}
const setup = makeSetup({ box: $('setupBox'), bar: $('setupBar'), WS, check: () => syncWatch(true), changed: () => fillSync(),
  open: () => { showTab('import'); $('setupBox').scrollIntoView({ block: 'center' }); },
  yesterday: () => { const d = addDays(today(), -1); return state.activeDays[d]; } });
$('syncNow').onclick = () => syncWatch(true);
$('setupAgain').onclick = () => setup.start();
$('syncOff').onclick = async () => {
  if (!confirm('Stop the Watch sync on this device? Your logged days stay.')) return;
  (await WS()).saveSync(null); setup.reset(); await fillSync(); msg('syncMsg', 'Disconnected.');
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncWatch(); });
fillSync().then(() => syncWatch());

// ---------------- forecast + 3D ----------------
let views = null, proj = null, wb = null, horizon = 14, angle = 0.35;
async function ensureViews() {
  if (views) return views;
  const { BodyView } = await import('./body3d.js');
  views = [new BodyView($('cvNow'), { color: 0x5aa9e6 }), new BodyView($('cvFuture'), { color: 0xff8a5c })];
  for (const v of views) v.walking = $('walk').checked;
  const ro = new ResizeObserver(() => views.forEach(v => v.resize())); ro.observe($('cvNow')); ro.observe($('cvFuture'));
  // drag to rotate both
  for (const cv of [$('cvNow'), $('cvFuture')]) {
    let x0 = null;
    cv.addEventListener('pointerdown', e => { x0 = e.clientX; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => { if (x0 == null) return; angle += (e.clientX - x0) * 0.012; x0 = e.clientX; draw3d(); });
    cv.addEventListener('pointerup', () => (x0 = null)); cv.addEventListener('pointercancel', () => (x0 = null));
  }
  return views;
}
document.querySelectorAll('[data-ang]').forEach(b => b.onclick = () => { angle = +b.dataset.ang; draw3d(); });
$('daysSlider').oninput = e => { horizon = +e.target.value; renderForecastView(); };
$('ghost').onchange = () => renderForecastView();
$('walk').onchange = () => { if (views) { for (const v of views) v.walking = $('walk').checked; draw3d(); } };

function metricsAt(i) { const s = proj[i]; return { heightCm: state.profile.heightCm, weightKg: s.weightKg, bfPct: s.bfPct, sex: state.profile.sex }; }
function draw3d() {
  if (!views) return;
  document.querySelectorAll('[data-ang]').forEach(b => b.classList.toggle('on', Math.abs(+b.dataset.ang - angle) < 0.01));
  for (const v of views) { v.angle = angle; v.render(); }
}
function renderForecastView() {
  if (!proj) return;
  const s0 = proj[0], s1 = proj[horizon];
  const mo = horizon / 30.44, moTxt = horizon >= 365 ? '1 year' : horizon === 182 ? '6 months' : horizon >= 45 ? `~${mo.toFixed(1)} months` : '';
  document.querySelector('.viewer').style.setProperty('--t', horizon / 365);   // the sun comes up as you look further ahead
  $('daysOut').textContent = horizon + (moTxt ? ` (${moTxt})` : '');
  const when = new Date(); when.setDate(when.getDate() + horizon);
  $('capFuture').textContent = `In ${horizon >= 365 ? '1 year' : horizon === 182 ? '6 months' : horizon + ' day' + (horizon > 1 ? 's' : '')} · ${when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  $('lblNow').innerHTML = `<b>${fmtW(s0.weightKg)}</b><br>${s0.bfPct.toFixed(1)}% fat`;
  const dw = s1.weightKg - s0.weightKg;
  $('lblFuture').innerHTML = `<b>${fmtW(s1.weightKg)}</b> <span class="${dw > 0 ? 'pos' : 'neg'}">${fmtDW(dw)}</span><br>${s1.bfPct.toFixed(1)}% fat`;
  bpLoad().then(bpUpdate);
  ensureViews().then(([a, b]) => {
    const h = state.profile.heightCm / 100;
    a.frame(h); b.frame(h);
    a.set(metricsAt(0)); b.set(metricsAt(horizon), $('ghost').checked ? metricsAt(0) : null);
    a.resize(); b.resize(); draw3d();
  });
}
// ---------------- your photos (reshaped to the forecast date) ----------------
const bpSlots = { front: null, side: null };   // stored analysis + decoded image, per slot
let bpLoaded = false, bpTimer = null, bpRun = 0;
const BP = () => import('./bodyphoto.js');
async function bpLoad() {
  if (bpLoaded) return; bpLoaded = true;
  const M = await BP();
  for (const slot of ['front', 'side']) {
    const A = await M.loadPhoto(slot).catch(() => null);
    if (A) bpSlots[slot] = { A, img: await createImageBitmap(A.blob) };
  }
  bv.data = await M.loadPhoto('video').catch(() => null);
  const cached = bv.data && await M.loadPhoto('video-fut').catch(() => null);
  if (cached) { bv.fut = cached.blobs; bv.key = cached.key; }
  bpBuild(); bpUpdate();
}
function bpBuild() {
  const box = $('bpViews'); box.innerHTML = '';
  for (const slot of ['front', 'side']) {
    const S = bpSlots[slot]; if (!S) continue;
    const fig = document.createElement('figure'); fig.className = 'bp-fig';
    fig.innerHTML = `<canvas class="bp-fut"></canvas><canvas class="bp-now"></canvas><div class="bp-line"></div>
      <span class="bp-tag l">Now</span><span class="bp-tag r"></span><button class="bp-x">✕ Remove</button>`;
    const now = fig.querySelector('.bp-now'); now.width = S.A.w; now.height = S.A.h; now.getContext('2d').drawImage(S.img, 0, 0);
    const fut = fig.querySelector('.bp-fut'); fut.width = S.A.w; fut.height = S.A.h; fut.getContext('2d').drawImage(S.img, 0, 0);
    const setX = f => { f = Math.max(0, Math.min(1, f)); now.style.clipPath = `inset(0 ${100 - f * 100}% 0 0)`; fig.querySelector('.bp-line').style.left = f * 100 + '%'; };
    setX(0.5);
    const at = e => { const r = fig.getBoundingClientRect(); setX((e.clientX - r.left) / r.width); };
    fig.addEventListener('pointerdown', e => { if (e.target.closest('.bp-x')) return; fig.setPointerCapture(e.pointerId); at(e); fig.onpointermove = at; });
    fig.addEventListener('pointerup', () => (fig.onpointermove = null));
    fig.querySelector('.bp-x').onclick = async () => {
      if (!confirm('Remove this photo from the app?')) return;
      await (await BP()).deletePhoto(slot); bpSlots[slot] = null; bpBuild();
    };
    S.fig = fig; box.appendChild(fig);
  }
  bvBuild(box);
}
function bpUpdate() {
  if (!proj || !(Object.values(bpSlots).some(Boolean) || bv.data)) return;
  clearTimeout(bpTimer);
  bpTimer = setTimeout(async () => {
    const run = ++bpRun;
    const { shapeRatios } = await import('./body3d.js');
    const R = await shapeRatios(metricsAt(0), metricsAt(horizon));
    if (run !== bpRun) return;
    const M = await BP();
    for (const S of Object.values(bpSlots)) {
      if (!S?.fig) continue;
      M.reshape(S.A, S.img, R, S.fig.querySelector('.bp-fut'));
      S.fig.querySelector('.bp-tag.r').textContent = $('capFuture').textContent.split(' · ')[0];
    }
    bvRender(R);
  }, 120);
}

// ---------------- your video (turning around, reshaped frame by frame) ----------------
const bv = { data: null, fut: null, key: '', run: 0, fig: null, timer: null, file: null };
const BV = () => import('./bodyvideo.js');
const futLabel = () => $('capFuture').textContent.split(' · ')[0];
function bvBuild(box) {
  clearInterval(bv.timer); bv.fig = null; bv.file = null;
  if (!bv.data) return;
  const V = bv.data, wrap = document.createElement('div'); wrap.className = 'bv-wrap';
  wrap.innerHTML = `<figure class="bp-fig"><canvas class="bp-fut"></canvas><canvas class="bp-now"></canvas><div class="bp-line"></div>
      <span class="bp-tag l">Now</span><span class="bp-tag r"></span><button class="bp-x">✕ Remove</button></figure>
    <div class="row bv-ctl"><button class="bv-play">⏸ Pause</button><button class="bv-save">Save video</button></div>`;
  const fig = wrap.querySelector('figure'), now = fig.querySelector('.bp-now'), fut = fig.querySelector('.bp-fut');
  for (const c of [now, fut]) { c.width = V.w; c.height = V.h; }
  const setX = f => { f = Math.max(0, Math.min(1, f)); now.style.clipPath = `inset(0 ${100 - f * 100}% 0 0)`; fig.querySelector('.bp-line').style.left = f * 100 + '%'; };
  setX(0.5);
  const at = e => { const r = fig.getBoundingClientRect(); setX((e.clientX - r.left) / r.width); };
  fig.addEventListener('pointerdown', e => { if (e.target.closest('.bp-x')) return; fig.setPointerCapture(e.pointerId); at(e); fig.onpointermove = at; });
  fig.addEventListener('pointerup', () => (fig.onpointermove = null));
  fig.querySelector('.bp-x').onclick = async () => {
    if (!confirm('Remove this video from the app?')) return;
    const M = await BP(); await M.deletePhoto('video'); await M.deletePhoto('video-fut');
    Object.assign(bv, { data: null, fut: null, key: '' }); bpBuild();
  };
  // play in a loop
  let i = 0, busy = false, playing = true;
  const show = async k => {
    if (busy) return; busy = true;
    try {
      const F = V.frames[k], [a, b] = await Promise.all([createImageBitmap(F.blob), createImageBitmap(bv.fut?.[k] || F.blob)]);
      now.getContext('2d').drawImage(a, 0, 0); fut.getContext('2d').drawImage(b, 0, 0); a.close?.(); b.close?.();
    } finally { busy = false; }
  };
  show(0);
  bv.timer = setInterval(() => {
    if (!fig.isConnected) return clearInterval(bv.timer);
    if (!playing || document.hidden) return;
    i = (i + 1) % V.frames.length; show(i);
  }, 1000 / V.fps);
  const play = wrap.querySelector('.bv-play');
  play.onclick = () => { playing = !playing; play.textContent = playing ? '⏸ Pause' : '▶ Play'; };
  const save = wrap.querySelector('.bv-save');
  save.onclick = async () => {
    if (bv.file) {   // second tap: hand the finished video to the phone (Save Video / TikTok / etc.)
      if (navigator.canShare?.({ files: [bv.file] })) { try { await navigator.share({ files: [bv.file], title: 'Body Forecast' }); } catch { /* closed the share sheet */ } }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(bv.file); a.download = bv.file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
      return;
    }
    if (!bv.fut) return msg('bpMsg', 'One moment — the video is still being made.');
    save.disabled = true; save.textContent = '⏺ Making video…';
    try {
      bv.file = await (await BV()).exportVideo(V, bv.fut, futLabel());
      save.textContent = 'Share / save video';
      msg('bpMsg', 'Your before/after video is ready. Tap “Share / save video”, then “Save Video”.');
    } catch (err) { console.error(err); save.textContent = 'Save video'; msg('bpMsg', 'Sorry, saving didn’t work: ' + (err.message || err), true); }
    finally { save.disabled = false; }
  };
  bv.fig = fig; box.appendChild(wrap);
}
async function bvRender(R) {
  if (!bv.data || !bv.fig) return;
  const key = JSON.stringify(R), tag = bv.fig.querySelector('.bp-tag.r');
  if (key === bv.key && bv.fut) { tag.textContent = futLabel(); return; }
  const run = ++bv.run;
  const fut = await (await BV()).renderVideo(bv.data, R, p => { if (run === bv.run) tag.textContent = `Making ${futLabel().toLowerCase()}… ${Math.round(p * 100)}%`; }, () => run !== bv.run);
  if (!fut || run !== bv.run) return;
  bv.fut = fut; bv.key = key; bv.file = null; tag.textContent = futLabel();
  const sv = bv.fig?.parentElement.querySelector('.bv-save'); if (sv) sv.textContent = 'Save video';
  (await BP()).savePhoto('video-fut', { key, blobs: fut }).catch(() => {});
}
$('bpVideo').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const bar = $('bpProg'); bar.hidden = false; bar.firstElementChild.style.width = '2%';
  msg('bpMsg', 'Finding your body in every frame… this takes about 10–30 seconds. Keep the app open.');
  try {
    const V = await (await BV()).analyzeVideo(file, p => (bar.firstElementChild.style.width = Math.round(p * 100) + '%'));
    const M = await BP();
    await M.deletePhoto('video-fut'); await M.savePhoto('video', V);
    Object.assign(bv, { data: V, fut: null, key: '' });
    msg('bpMsg', 'Got it! Your video is being reshaped — then drag the line to compare, and try the days slider.');
    bpLoaded = true; bpBuild(); bpUpdate();
  } catch (err) {
    console.error(err);
    msg('bpMsg', err.message?.startsWith('I ') ? err.message : 'Sorry, that video didn’t work: ' + (err.message || err), true);
  } finally { bar.firstElementChild.style.width = '100%'; setTimeout(() => (bar.hidden = true), 300); }
};
for (const [id, slot] of [['bpFront', 'front'], ['bpSide', 'side']]) {
  $(id).onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const bar = $('bpProg'); bar.hidden = false; bar.firstElementChild.style.width = '30%';
    msg('bpMsg', 'Finding your body in the photo… (the first time takes a little longer)');
    try {
      const M = await BP();
      bar.firstElementChild.style.width = '60%';
      const A = await M.analyzePhoto(file);
      if ((slot === 'side') !== (A.view === 'side')) msg('bpMsg', `That looks like a ${A.view} photo — I’ll treat it as one.`);
      else msg('bpMsg', A.legs ? 'Got it! Drag the line on the photo to compare, and move the days slider above.' : 'Got it — but your legs aren’t fully in the picture, so only the top half changes.');
      await M.savePhoto(slot, A);
      bpSlots[slot] = { A, img: await createImageBitmap(A.blob) };
      bpLoaded = true; bpBuild(); bpUpdate();
    } catch (err) {
      console.error(err);
      msg('bpMsg', err.message?.startsWith('I ') ? err.message : 'Sorry, that photo didn’t work: ' + (err.message || err), true);
    } finally { bar.firstElementChild.style.width = '100%'; setTimeout(() => (bar.hidden = true), 300); }
  };
}

function renderForecast() {
  const p = state.profile;
  const missing = [];
  if (!p.weightKg || !p.heightCm || !p.age) missing.push('fill in your <b>Profile</b> (age, height, weight)');
  wb = missing.length ? null : weeklyBalance(state, today());
  if (!missing.length && !wb) missing.push('log some <b>Food</b> in the last 7 days');
  $('fcNeeds').hidden = !missing.length; $('fcBody').hidden = !!missing.length;
  if (missing.length) {
    $('fcNeeds').innerHTML = `<h2>Almost there</h2><p>To see your forecast, ${missing.join(' and ')}.</p><button id="demoBtn">Try it with demo data</button>`;
    $('demoBtn').onclick = () => $('sampleBtn').click();
    return;
  }
  proj = forecast(p, wb, 365);
  const bal = wb.balance;
  $('fcStats').innerHTML = `
    <div class="stat"><b>${r0(wb.intake)}</b><span>avg eaten / day</span></div>
    <div class="stat"><b>${r0(wb.burn)}</b><span>avg burned / day (rest ${r0(wb.bmr)} + moving)</span></div>
    <div class="stat big"><b class="${bal > 0 ? 'pos' : 'neg'}">${bal > 0 ? '+' : '−'}${r0(Math.abs(bal))} kcal / day</b>
      <span>${bal > 0 ? 'surplus → gaining' : 'deficit → losing'} · based on ${wb.n} logged day${wb.n > 1 ? 's' : ''} in the last 7${wb.watchDays ? `, ${wb.watchDays} with Watch data` : ''}${p.bodyFatPct ? '' : ' · body fat estimated'}</span></div>
    <div class="stat big"><b>${wb.liftPerWeek ? `${+wb.liftPerWeek.toFixed(1)}× / week` : 'No lifting'}</b>
      <span>${wb.liftPerWeek ? `lifting (last 4 weeks) → about <strong>${fmtDW(proj[182].leanKg - proj[0].leanKg)}</strong> muscle in 6 months (${fmtDW(proj[365].leanKg - proj[0].leanKg)} in 1 year)${wb.proteinKnown ? ` · protein ${r0(wb.protein)} g/day (aim ~${r0(2 * proj[0].leanKg)})` : ' · log protein to make this more exact'}`
        : 'log strength workouts (lifting, gym) and the forecast adds the muscle you build — and keeps the muscle you’d otherwise lose'}</span></div>`;
  const plan = goalPlan(state, today());
  $('fcGoal').innerHTML = !plan ? '<p>No goal set yet. <button type="button" class="link" id="fcGoalBtn">Set your goal</button></p>' : plan.blocked ? '' : `<h2>Goal: ${goalName(plan)}</h2><p>${goalTrack(plan)}</p>`;
  $('fcGoal').hidden = !$('fcGoal').innerHTML;
  if ($('fcGoalBtn')) $('fcGoalBtn').onclick = () => showTab('goal');
  const rows = [0, 14, 30, 90, 182, 365].map(d => {
    const s = proj[d]; const dw = s.weightKg - proj[0].weightKg;
    return `<tr><td>${d === 0 ? "Now" : d === 182 ? "6 months" : d === 365 ? "1 year" : d + " days"}</td><td>${fmtW(s.weightKg)}</td><td>${d ? `<span class="${dw > 0 ? 'pos' : 'neg'}">${fmtDW(dw)}</span>` : ''}</td>
      <td>${s.bfPct.toFixed(1)}%</td><td>${fmtW(s.fatKg)}</td><td>${fmtW(s.leanKg)}</td></tr>`;
  }).join('');
  $('fcTable').innerHTML = `<thead><tr><th></th><th>Weight</th><th>Change</th><th>Body fat</th><th>Fat mass</th><th>Lean mass</th></tr></thead><tbody>${rows}</tbody>`;
  renderForecastView();
}

function render() {
  renderBuddy();
  if (tab === 'food') renderFood();
  else if (tab === 'move') renderMove();
  else if (tab === 'forecast') renderForecast();
  else if (tab === 'goal') renderGoal();
  else if (tab === 'profile') { fillProfile(); fillAi(); }
}

setUnits(state.profile.units);
showTab(tab);
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
window.__bf = { get state() { return state; }, set day(d) { day = d; $('day').value = d; render(); }, showTab };
