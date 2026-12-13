// Apple Health import, all in the browser. Nothing is uploaded anywhere.
//  - export.zip or export.xml from iPhone Health > profile > "Export All Health Data" (streamed, works on big files)
//  - JSON / CSV text from an iPhone Shortcut (pasted or as a file)

const ACTIVE = 'HKQuantityTypeIdentifierActiveEnergyBurned';
const MASS = 'HKQuantityTypeIdentifierBodyMass';
const FAT = 'HKQuantityTypeIdentifierBodyFatPercentage';
const HEIGHT = 'HKQuantityTypeIdentifierHeight';

function attrs(tag) {
  const o = {}; const re = /([\w:]+)="([^"]*)"/g; let m;
  while ((m = re.exec(tag))) o[m[1]] = m[2];
  return o;
}
const toKcal = (v, unit) => (unit && unit.toLowerCase() === 'kj' ? v / 4.184 : v);
const toMin = (v, unit) => (unit === 's' ? v / 60 : unit === 'hr' || unit === 'h' ? v * 60 : v);
function toKg(v, unit) { return unit === 'lb' ? v / 2.20462 : unit === 'g' ? v / 1000 : unit === 'st' ? v * 6.35029 : v; }
function toCm(v, unit) { return unit === 'm' ? v * 100 : unit === 'in' ? v * 2.54 : unit === 'ft' ? v * 30.48 : v; }

export function prettyType(hk) {
  return (hk || 'Workout').replace('HKWorkoutActivityType', '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

// Streaming scanner for export.xml text. Feed chunks with push(), then call result().
export function makeScanner() {
  let buf = '';
  const activeBySource = {};   // date -> source -> kcal (Health exports iPhone + Watch both; we take the larger per day)
  const workouts = [];
  let mass = null, fat = null, height = null;
  let records = 0;
  const re = /<(Record|Workout) /g;

  function handleRecord(tag) {
    records++;
    if (tag.indexOf(ACTIVE) > -1) {
      const a = attrs(tag); const d = (a.startDate || '').slice(0, 10); const v = toKcal(+a.value, a.unit);
      if (!d || !isFinite(v)) return;
      const src = a.sourceName || '?';
      (activeBySource[d] ||= {})[src] = (activeBySource[d][src] || 0) + v;
    } else if (tag.indexOf(MASS) > -1 || tag.indexOf(FAT) > -1 || tag.indexOf(HEIGHT) > -1) {
      const a = attrs(tag); const d = a.startDate || ''; const v = +a.value;
      if (!isFinite(v)) return;
      if (a.type === MASS && (!mass || d >= mass.date)) mass = { kg: toKg(v, a.unit), date: d.slice(0, 10) };
      if (a.type === FAT && (!fat || d >= fat.date)) fat = { pct: v <= 1 ? v * 100 : v, date: d.slice(0, 10) };
      if (a.type === HEIGHT && (!height || d >= height.date)) height = { cm: toCm(v, a.unit), date: d.slice(0, 10) };
    }
  }
  function handleWorkout(tag, inner) {
    const a = attrs(tag);
    let kcal = a.totalEnergyBurned != null ? toKcal(+a.totalEnergyBurned, a.totalEnergyBurnedUnit) : null;
    if (kcal == null && inner) {   // iOS 16+: energy lives in <WorkoutStatistics type="...ActiveEnergyBurned" sum=...>
      const m = inner.match(/<WorkoutStatistics [^>]*ActiveEnergyBurned[^>]*>/);
      if (m) { const s = attrs(m[0]); kcal = toKcal(+s.sum, s.unit); }
    }
    const start = a.startDate || '';
    if (!start) return;
    workouts.push({
      id: 'watch:' + start + ':' + (a.workoutActivityType || ''),
      date: start.slice(0, 10), start, type: prettyType(a.workoutActivityType),
      minutes: Math.round(toMin(+a.duration || 0, a.durationUnit)), kcal: Math.round(kcal || 0), source: 'watch',
    });
  }

  return {
    push(chunk) {
      buf += chunk;
      let keepFrom = -1;
      re.lastIndex = 0; let m;
      while ((m = re.exec(buf))) {
        const i = m.index; const j = buf.indexOf('>', i);
        if (j < 0) { keepFrom = i; break; }
        if (m[1] === 'Record') { handleRecord(buf.slice(i, j + 1)); re.lastIndex = j + 1; continue; }
        if (buf[j - 1] === '/') { handleWorkout(buf.slice(i, j + 1), ''); re.lastIndex = j + 1; continue; }
        const k = buf.indexOf('</Workout>', j);
        if (k < 0) { keepFrom = i; break; }
        handleWorkout(buf.slice(i, j + 1), buf.slice(j + 1, k)); re.lastIndex = k + 10;
      }
      buf = keepFrom >= 0 ? buf.slice(keepFrom) : buf.slice(Math.max(0, buf.length - 16));
    },
    result() {
      const activeDays = {};
      for (const [d, bySrc] of Object.entries(activeBySource)) activeDays[d] = Math.round(Math.max(...Object.values(bySrc)));
      return { activeDays, workouts, latest: { mass, fat, height }, records };
    },
  };
}

// ---- minimal ZIP reader (finds apple_health_export/export.xml and streams it out) ----
async function readBytes(file, start, len) { return new Uint8Array(await file.slice(start, start + len).arrayBuffer()); }
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 4294967296;

async function findZipEntry(file, wanted) {
  const tailLen = Math.min(file.size, 66000 + 22);
  const tail = await readBytes(file, file.size - tailLen, tailLen);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('This is not a zip file.');
  let count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
  if (cdOff === 0xffffffff || count === 0xffff) {      // ZIP64
    const loc = e - 20;
    if (loc >= 0 && u32(tail, loc) === 0x07064b50) {
      const z64 = await readBytes(file, u64(tail, loc + 8), 56);
      count = u64(z64, 32); cdSize = u64(z64, 40); cdOff = u64(z64, 48);
    }
  }
  const cd = await readBytes(file, cdOff, cdSize);
  let p = 0;
  for (let n = 0; n < count && p < cd.length; n++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const method = u16(cd, p + 10); let comp = u32(cd, p + 20), unc = u32(cd, p + 24);
    const nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32); let local = u32(cd, p + 42);
    const name = new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nl));
    let x = p + 46 + nl; const xe = x + xl;
    while (x + 4 <= xe) {             // ZIP64 extra field
      const id = u16(cd, x), sz = u16(cd, x + 2); let q = x + 4;
      if (id === 1) {
        if (unc === 0xffffffff) { unc = u64(cd, q); q += 8; }
        if (comp === 0xffffffff) { comp = u64(cd, q); q += 8; }
        if (local === 0xffffffff) { local = u64(cd, q); q += 8; }
      }
      x += 4 + sz;
    }
    if (wanted(name)) {
      const lh = await readBytes(file, local, 30);
      const start = local + 30 + u16(lh, 26) + u16(lh, 28);
      return { name, method, start, comp, unc };
    }
    p = xe + cl;
  }
  throw new Error('No export.xml found inside the zip.');
}

async function textStreamOf(file) {
  const isZip = /\.zip$/i.test(file.name) || (await readBytes(file, 0, 4)).every((b, i) => b === [0x50, 0x4b, 3, 4][i]);
  if (!isZip) return { stream: file.stream().pipeThrough(new TextDecoderStream()), total: file.size, label: file.name };
  const ent = await findZipEntry(file, n => /(^|\/)export\.xml$/i.test(n));
  let s = file.slice(ent.start, ent.start + ent.comp).stream();
  if (ent.method === 8) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unzip. Unzip it first and pick export.xml.');
    s = s.pipeThrough(new DecompressionStream('deflate-raw'));
  } else if (ent.method !== 0) throw new Error('Unknown zip compression.');
  return { stream: s.pipeThrough(new TextDecoderStream()), total: ent.unc, label: ent.name };
}

// Import an export.zip / export.xml File. onProgress(fraction) is called as it reads.
export async function importHealthExport(file, onProgress = () => {}) {
  const { stream, total } = await textStreamOf(file);
  const sc = makeScanner();
  const reader = stream.getReader();
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    sc.push(value); done += value.length;
    onProgress(total ? Math.min(1, done / total) : 0);
  }
  onProgress(1);
  return sc.result();
}

// ---- Shortcut JSON / CSV ----
export function num(v) { if (v == null) return NaN; const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? +m[0] : NaN; }
export function toDate(v) {
  if (!v) return null; const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const d = new Date(s.replace(/ at /i, ' '));
  if (isNaN(d)) return null;
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function splitCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',' || ch === '\t' || ch === ';') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out.map(s => s.trim());
}
const KEYS = {
  date: ['date', 'day', 'start', 'startdate', 'start date'],
  active: ['active', 'active_kcal', 'activekcal', 'activeenergy', 'active energy', 'active_energy', 'move'],
  type: ['type', 'workout', 'activity', 'workout type'],
  minutes: ['minutes', 'min', 'duration', 'mins'],
  kcal: ['kcal', 'calories', 'energy', 'workout_kcal', 'burned'],
};
function pick(row, key) {
  for (const k of Object.keys(row)) if (KEYS[key].includes(k.toLowerCase().trim())) return row[k];
  return undefined;
}

// Rows: a row with an active-energy value -> daily Active Energy (summed per date).
//       a row with a workout type        -> a workout.
export function parseShortcutText(text) {
  text = text.trim(); let rows = [];
  if (text.startsWith('{') || text.startsWith('[')) {
    const j = JSON.parse(text);
    if (Array.isArray(j)) rows = j;
    else {
      for (const d of j.days || j.activeEnergy || []) rows.push({ date: d.date, active: d.activeEnergy ?? d.active_kcal ?? d.active ?? d.kcal ?? d.value });
      for (const w of j.workouts || []) rows.push(w);
    }
  } else {
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const head = splitCsvLine(lines[0]).map(h => h.toLowerCase());
    const hasHeader = head.some(h => Object.values(KEYS).flat().includes(h));
    const cols = hasHeader ? head : ['date', 'active'];          // header-less "date,kcal" lines = Active Energy
    for (const l of lines.slice(hasHeader ? 1 : 0)) {
      const v = splitCsvLine(l); const r = {}; cols.forEach((c, i) => (r[c] = v[i])); rows.push(r);
    }
  }
  const activeDays = {}; const workouts = []; let skipped = 0;
  for (const r of rows) {
    const date = toDate(pick(r, 'date'));
    if (!date) { skipped++; continue; }
    const type = pick(r, 'type'); const act = num(pick(r, 'active'));
    if (type) {
      const start = String(pick(r, 'date'));
      workouts.push({ id: 'watch:' + start + ':' + type, date, start, type: prettyType(String(type)),
        minutes: Math.round(num(pick(r, 'minutes')) || 0), kcal: Math.round(num(pick(r, 'kcal')) || 0), source: 'watch' });
    } else if (isFinite(act)) activeDays[date] = (activeDays[date] || 0) + act;
    else skipped++;
  }
  for (const d in activeDays) activeDays[d] = Math.round(activeDays[d]);
  return { activeDays, workouts, latest: {}, skipped };
}
