// Food search (like MyFitnessPal's): looks up branded foods in Open Food Facts — a free, open food
// database (data license ODbL, no account or key needed). Only the words typed are sent.
// Their search allows ~10 searches a minute, so we wait for a pause in typing and cache results.

const FIELDS = 'code,product_name,product_name_en,brands,quantity,serving_size,serving_quantity,nutriments';
const cache = new Map();

function urls(q) {
  const e = encodeURIComponent(q);
  return [
    `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${e}&search_simple=1&action=process&json=1&page_size=24&sort_by=unique_scans_n&fields=${FIELDS}`,
    `https://search.openfoodfacts.org/search?q=${e}&page_size=24&fields=${FIELDS}`,   // backup service
  ];
}

const n = v => (v === '' || v == null || !isFinite(+v) ? null : +v);
function kcalOf(nut, suffix) {
  const k = n(nut['energy-kcal' + suffix]);
  if (k != null) return k;
  const kj = n(nut['energy-kj' + suffix]) ?? (nut['energy_unit'] === 'kJ' ? n(nut['energy' + suffix]) : null);
  return kj != null ? kj / 4.184 : null;
}

// One product -> { id, name, brand, serving: {label, kcal,p,c,f} | null, per100: {kcal,p,c,f, unit} | null }
export function normalize(p) {
  const nut = p.nutriments || {};
  const name = (p.product_name_en || p.product_name || '').trim();
  const brandRaw = Array.isArray(p.brands) ? p.brands.join(', ') : (p.brands || '');
  const brand = brandRaw.split(',')[0].replace(/^xx:/, '').trim();
  const per = s => ({ kcal: kcalOf(nut, s), p: n(nut['proteins' + s]) ?? 0, c: n(nut['carbohydrates' + s]) ?? 0, f: n(nut['fat' + s]) ?? 0 });
  let per100 = per('_100g');
  if (per100.kcal == null) per100 = null;
  else per100.unit = /ml|fl ?oz|l\b/i.test((p.serving_size || '') + ' ' + (p.quantity || '')) ? 'ml' : 'g';
  let serving = null;
  const sv = per('_serving'); const sq = n(p.serving_quantity);
  if (sv.kcal != null) serving = { ...sv };
  else if (per100 && sq) serving = { kcal: per100.kcal * sq / 100, p: per100.p * sq / 100, c: per100.c * sq / 100, f: per100.f * sq / 100 };
  if (serving) serving.label = p.serving_size || (sq ? `${sq} ${per100 ? per100.unit : 'g'}` : '1 serving');
  return { id: p.code || name + brand, name, brand, size: p.quantity || '', serving, per100 };
}

function rank(items, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).map(w => w.replace(/[^a-z0-9]/g, ''));
  const seen = new Set();
  return items
    .filter(it => it.name && (it.serving || it.per100))
    .filter(it => { const k = (it.brand + '|' + it.name + '|' + (it.serving && Math.round(it.serving.kcal))).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .map(it => {
      const hay = (it.brand + ' ' + it.name).toLowerCase().replace(/[^a-z0-9 ]/g, '');
      const squash = hay.replace(/ /g, '');
      const hits = words.filter(w => hay.includes(w) || squash.includes(w)).length;
      return { it, score: hits * 10 + (it.serving ? 3 : 0) + (it.brand ? 1 : 0) };
    })
    .sort((a, b) => b.score - a.score).map(x => x.it);
}

// One query: main service, backup service if the main one fails or finds nothing.
async function fetchOne(q, signal) {
  let lastErr = null, found = [];
  for (const url of urls(q)) {
    try {
      const r = await fetch(url, { signal });
      if (!r.ok) throw new Error('busy (' + r.status + ')');
      const j = await r.json();
      found = (j.products || j.hits || []).map(normalize);
      if (found.length) return found;
    } catch (e) { if (e.name === 'AbortError') throw e; lastErr = e; }
  }
  if (lastErr && !found.length) throw lastErr;
  return found;
}

export async function searchFoods(q, { signal } = {}) {
  q = q.trim().replace(/\s+/g, ' ');
  const key = q.toLowerCase();
  if (cache.has(key)) return cache.get(key);
  const saved = readSaved(key);
  if (saved) { cache.set(key, saved); return saved; }
  // Two routes at once: full-text search, and "everything from this brand" (brands are often one word:
  // "body armor" -> "bodyarmor"). The brand route is what lists all the flavors, like MyFitnessPal.
  const w = q.split(' ');
  const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const brand = w.length >= 2 ? slug(w[0] + w[1]) : slug(w[0]);
  const brandJob = fetchBrand(brand, signal).then(l => (l.length || w.length < 2 ? l : fetchBrand(slug(w[0] + '-' + w[1]), signal)));
  const settled = await Promise.allSettled([fetchOne(q, signal), brandJob]);
  if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
  const ok = settled.filter(s => s.status === 'fulfilled');
  if (!ok.length) throw settled[0].reason;
  let all = ok.flatMap(s => s.value);
  if (!all.length && w.length >= 2) all = await fetchOne([w[0] + w[1], ...w.slice(2)].join(' '), signal).catch(() => []);
  const list = rank(all, q);
  if (ok.length === settled.length) { cache.set(key, list); if (list.length) writeSaved(key, list); }   // keep only complete results
  else list.partial = true;
  return list;
}

async function fetchBrand(brand, signal) {
  if (!brand || brand.length < 3) return [];
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/search?brands_tags=${encodeURIComponent(brand)}&page_size=60&sort_by=unique_scans_n&fields=${FIELDS}`, { signal });
  if (!r.ok) throw new Error('busy (' + r.status + ')');
  return ((await r.json()).products || []).map(normalize);
}

// Keep results for a week on this device, so repeat searches don't use the service's limit.
const SKEY = 'bodyforecast.search.v1';
function readSaved(key) {
  try { const all = JSON.parse(localStorage.getItem(SKEY) || '{}'); const e = all[key]; return e && Date.now() - e.t < 7 * 864e5 ? e.list : null; } catch { return null; }
}
function writeSaved(key, list) {
  try {
    const all = JSON.parse(localStorage.getItem(SKEY) || '{}'); all[key] = { t: Date.now(), list: list.slice(0, 40) };
    const keys = Object.keys(all).sort((a, b) => all[b].t - all[a].t); for (const k of keys.slice(60)) delete all[k];
    localStorage.setItem(SKEY, JSON.stringify(all));
  } catch { /* storage full: skip */ }
}

// Amount -> entry. unit 'serving' uses the serving; 'g'/'ml' uses per-100 values.
export function portion(item, amount, unit) {
  const base = unit === 'serving' ? item.serving : item.per100;
  const mult = unit === 'serving' ? amount : amount / 100;
  const r = x => Math.round(x * 10) / 10;
  return { kcal: Math.round(base.kcal * mult), p: r(base.p * mult), c: r(base.c * mult), f: r(base.f * mult) };
}
