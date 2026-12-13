// Automatic Apple Watch sync without an App Store app:
// iPhone Shortcut (runs by itself) -> one issue in the user's own PRIVATE GitHub repo -> this app reads it when it opens.
// The key only opens that one repo. It is kept in its own slot in this browser, never in backup files.
import { toDate, num } from './health.js';
import { ymd, addDays } from './model.js';

const SLOT = 'bodyforecast.sync', TITLE = 'Watch data';
export function syncSettings() { try { return JSON.parse(localStorage.getItem(SLOT)) || null; } catch { return null; } }
export function saveSync(s) { if (s) localStorage.setItem(SLOT, JSON.stringify(s)); else localStorage.removeItem(SLOT); }

async function gh(path, token, opts = {}) {
  let r;
  try {
    r = await fetch('https://api.github.com/repos/' + path, { cache: 'no-store', ...opts,
      headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + token } });
  } catch { throw new Error('No connection to GitHub. Check the internet and try again.'); }
  if (r.status === 401) throw new Error('GitHub says the key is wrong or expired. Make a new one and connect again.');
  if (r.status === 403 || r.status === 404) throw new Error('GitHub can’t open that repo with this key. Check your username, and that the key is for that repo with Issues set to “Read and write”.');
  if (!r.ok) throw new Error('GitHub is not answering right now (' + r.status + '). Try again later.');
  return r.json();
}
// Checks the repo is private, then finds (or makes) the issue the Shortcut writes to.
export async function connect(repo, token) {
  repo = repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$|\/+$/g, ''); token = token.trim();
  if (repo && !repo.includes('/')) repo += '/body-forecast-data';   // just the GitHub username is enough
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Type your GitHub username.');
  if (!token) throw new Error('Paste the key from GitHub.');
  if (!(await gh(repo, token)).private) throw new Error('That repo is public, so anyone could see your activity. Make it private first.');
  const list = await gh(`${repo}/issues?state=all&per_page=100`, token);
  const it = list.find(i => i.title === TITLE) || await gh(`${repo}/issues`, token, { method: 'POST', body: JSON.stringify({ title: TITLE, body: '' }) });
  const s = { repo, token, issue: it.number }; saveSync(s); return s;
}
export const shortcutUrl = s => `https://api.github.com/repos/${s.repo}/issues/${s.issue}`;

// What the Shortcut can send. `label` is the word it puts between the days and the values.
export const METRICS = [
  { id: 'active', label: 'kcal', name: 'Active calories', type: 'Active Energy', must: true },
  { id: 'steps', label: 'steps', name: 'Steps', type: 'Steps' },
  { id: 'distance', label: 'distance', name: 'Walking + running distance', type: 'Walking + Running Distance' },
  { id: 'exercise', label: 'exercise', name: 'Exercise minutes', type: 'Exercise Minutes' },
  { id: 'hr', label: 'heart', name: 'Average heart rate', type: 'Heart Rate' },
  { id: 'rhr', label: 'resting', name: 'Resting heart rate', type: 'Resting Heart Rate' },
  { id: 'sleep', label: 'sleep', name: 'Sleep', type: 'Sleep' },
];
const DATE = /^\d{4}-\d\d-\d\d|^\d{1,2}[/.]\d{1,2}[/.]\d{4}|^[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|^\d{1,2} [A-Za-z]{3,9}\.? \d{4}/;

// Minutes asleep per wake-up day. Overlapping pieces (two trackers) count once; awake and in-bed time is left out.
function sleepDays(starts, ends, stages) {
  const by = {};
  starts.forEach((a, i) => {
    if (/awake|in ?bed/i.test(stages[i])) return;
    const s = +new Date(a), e = +new Date(ends[i]);
    if (s < e) (by[ymd(new Date(e))] ||= []).push([s, e]);
  });
  const out = {};
  for (const d in by) {
    let ms = 0, until = 0;
    for (const [s, e] of by[d].sort((x, y) => x[0] - y[0])) { if (e > until) { ms += e - Math.max(s, until); until = e; } }
    out[d] = Math.round(ms / 60000);
  }
  return out;
}

// Each kind of data is a block: its days, its label, its values in the same order.
// Sleep has no daily total, so it is: start times, "sleep", end times, "stage", stages.
// -> { activeDays, healthDays: { date: { steps, km, exercise, hr, rhr, sleep } }, got: [ids], problems: [text] }
export function parseWatch(text, imperial = false) {
  const L = String(text || '').split(/\r?\n/).map(l => l.replace(/[\u202f\u00a0]/g, ' ').trim()).filter(Boolean);
  const out = { activeDays: {}, healthDays: {}, workouts: [], latest: {}, got: [], problems: [] };
  const blocks = []; let cur = { dates: [], vals: [], stages: null };
  for (const l of L) {
    const m = METRICS.find(x => x.label === l.toLowerCase());
    if (m) { if (cur.m) cur = { dates: [], vals: [], stages: null }; cur.m = m; blocks.push(cur); }
    else if (cur.m && cur.m.id === 'sleep' && /^stage$/i.test(l)) cur.stages = [];
    else if (!cur.m) cur.dates.push(l);
    else if (cur.stages && !DATE.test(l)) cur.stages.push(l);
    else if (DATE.test(l) && (cur.m.id !== 'sleep' || cur.stages)) cur = { dates: [l], vals: [], stages: null };
    else cur.vals.push(l);
  }
  for (const b of blocks) {
    const id = b.m.id, n = b.dates.length;
    if (!n && !b.vals.length) { out.problems.push(`${b.m.name}: nothing in it`); continue; }
    if (b.vals.length !== n || (id === 'sleep' && (b.stages || []).length !== n)) { out.problems.push(`${b.m.name}: ${n} days but ${b.vals.length} values, check its Text`); continue; }
    if (id === 'sleep') {
      const days = sleepDays(b.dates, b.vals, b.stages);
      for (const d in days) (out.healthDays[d] ||= {}).sleep = days[d];
      if (Object.keys(days).length) out.got.push(id); else out.problems.push('Sleep: no times asleep in it, check its Text');
      continue;
    }
    let any = false;
    b.dates.forEach((raw, i) => {
      const d = toDate(raw), v = num(b.vals[i]); if (!d || !isFinite(v)) return;
      any = true;
      if (id === 'active') out.activeDays[d] = Math.round(v);
      else if (id === 'distance') (out.healthDays[d] ||= {}).km = v * (/mi/i.test(b.vals[i]) || (imperial && !/km/i.test(b.vals[i])) ? 1.609344 : 1);
      else (out.healthDays[d] ||= {})[id] = Math.round(v);
    });
    if (any) out.got.push(id); else out.problems.push(`${b.m.name}: no days with numbers, check its Text`);
  }
  return out;
}
// -> { res, at } or null when the Shortcut has not sent anything yet.
export async function fetchWatch(s, imperial) {
  const it = await gh(`${s.repo}/issues/${s.issue}`, s.token);
  if (!(it.body || '').trim()) return null;
  const res = parseWatch(it.body, imperial);
  if (!res.got.length) throw new Error('Your iPhone sent something, but there were no numbers in it. ' + (res.problems.join('. ') || 'Check the Text steps') + '.');
  // "Last 7 days" starts at this time of day, so the oldest day is only part of a day. Don't let it replace a full one.
  const from = addDays(ymd(new Date(it.updated_at)), -7);
  for (const days of [res.activeDays, res.healthDays]) for (const d in days) if (d <= from) delete days[d];
  return { res, at: it.updated_at };
}
