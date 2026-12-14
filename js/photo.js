// Photo logging.
//  1) Barcode photo -> read the barcode on this device (ZXing, Apache-2.0) -> look up the product in Open Food Facts.
//  2) Plate photo   -> Claude (Anthropic API) names the foods and estimates portions + calories.
//     Uses the user's own API key, kept only in this browser (not in backup files). Each photo costs a little money.
import { normalize } from './foodsearch.js';

// ---------- image helpers ----------
export async function loadImage(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode(); return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
export function toCanvas(img, maxSide, rotate = 0) {
  const w0 = img.width, h0 = img.height; const s = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.round(w0 * s), h = Math.round(h0 * s);
  const c = document.createElement('canvas');
  if (rotate) { c.width = h; c.height = w; } else { c.width = w; c.height = h; }
  const g = c.getContext('2d', { willReadFrequently: true });
  if (rotate) { g.translate(h / 2, w / 2); g.rotate(rotate); g.drawImage(img, -w / 2, -h / 2, w, h); }
  else g.drawImage(img, 0, 0, w, h);
  return c;
}

// ---------- barcode ----------
let zxingLoad = null;
function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  return (zxingLoad ||= new Promise((ok, bad) => {
    const s = document.createElement('script'); s.src = new URL('../vendor/zxing.min.js', import.meta.url).href;
    s.onload = () => ok(window.ZXing); s.onerror = () => bad(new Error('Could not load the barcode reader.'));
    document.head.appendChild(s);
  }));
}
async function nativeDetect(canvas) {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const d = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
    const r = await d.detect(canvas); return r.length ? r[0].rawValue : null;
  } catch { return null; }
}
function zxingDecode(Z, canvas) {
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader(); reader.setHints(hints);
  try {
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    return reader.decode(bmp).getText();
  } catch { return null; }
}
// Tries a few sizes and a sideways turn, since phone photos vary.
export async function readBarcode(img) {
  for (const side of [1600, 1000]) {
    const v = await nativeDetect(toCanvas(img, side)); if (v) return v;
  }
  const Z = await loadZXing();
  for (const [side, rot] of [[1200, 0], [1800, 0], [800, 0], [1200, Math.PI / 2]]) {
    const v = zxingDecode(Z, toCanvas(img, side, rot)); if (v) return v;
  }
  return null;
}
// UPC-A codes are often stored in the database as 13 digits with a leading 0.
export async function lookupBarcode(code) {
  const FIELDS = 'code,product_name,product_name_en,brands,quantity,serving_size,serving_quantity,nutriments';
  const tries = [code]; if (/^\d{12}$/.test(code)) tries.push('0' + code); if (/^0\d{12}$/.test(code)) tries.push(code.slice(1));
  for (const c of tries) {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${c}?fields=${FIELDS}`);
    if (r.status === 404) continue;
    if (!r.ok) throw new Error('The food database is busy — try again in a minute.');
    const j = await r.json();
    if (j.status === 1 && j.product) { const it = normalize(j.product); if (it.name && (it.serving || it.per100)) return it; }
  }
  return null;
}

// ---------- plate photo -> Claude ----------
const AI_KEY = 'bodyforecast.ai';
export function aiSettings() { try { return JSON.parse(localStorage.getItem(AI_KEY)) || {}; } catch { return {}; } }
export function saveAiSettings(s) { localStorage.setItem(AI_KEY, JSON.stringify(s)); }
export const AI_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 — most accurate (~1-3¢ a photo)'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 — cheapest (~0.1-0.3¢ a photo)'],
];

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items', 'note'],
  properties: {
    note: { type: 'string', description: 'One short sentence: anything uncertain (hidden oil, sauce, portion size). Empty if none.' },
    items: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['name', 'portion', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'confidence'],
      properties: {
        name: { type: 'string', description: 'Short food name, e.g. "Grilled chicken breast"' },
        portion: { type: 'string', description: 'Estimated amount in US units with grams, e.g. "1 cup (160 g)"' },
        kcal: { type: 'number' }, protein_g: { type: 'number' }, carbs_g: { type: 'number' }, fat_g: { type: 'number' }, fiber_g: { type: 'number' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      } } },
  },
};
const PROMPT = `This is a photo of food someone is about to eat. List each separate food or drink you can see,
with your best estimate of the portion shown and its calories, protein, carbs, fat and fiber for that portion.
Use reference objects (plate, cutlery, hands, cans) to judge size. Include visible sauces, dressings and drinks.
If it is a packaged product with a readable label, use the label. If there is no food in the photo, return an empty list
and say so in the note. Round calories to the nearest 5 and grams to whole numbers.`;

export async function analyzePlate(img, opts) {
  const b64 = toCanvas(img, 1024).toDataURL('image/jpeg', 0.85).split(',')[1];
  return askFood([
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
    { type: 'text', text: PROMPT },
  ], SCHEMA, opts);
}

// ---------- spoken (or typed) meal -> Claude ----------
const MEAL_SCHEMA = { ...SCHEMA, required: ['items', 'note', 'reply', 'suggestion', 'question'], properties: { ...SCHEMA.properties,
  reply: { type: 'string', description: 'Said out loud: repeat back what they ate in one short friendly sentence, with the amounts used. No calorie or macro numbers (the app adds those).' },
  suggestion: { type: 'string', description: 'Said out loud after the app says how many calories are left: one short, specific suggestion. No calorie or macro numbers.' },
  question: { type: 'string', description: 'One short question about the unclear amount that changes the calories most. Empty if nothing important is unclear.' } } };
const MEAL_PROMPT = `Someone is telling a food log what they ate. The text comes from speech recognition, so expect filler words,
misheard words and no punctuation. List each separate food or drink they ate, with calories, protein, carbs, fat and fiber for the whole amount eaten.
- Use the amounts they give. If an amount is missing or vague ("a handful of cheese", "a pack of ground beef"), assume a typical US
  amount, put the assumed amount in "portion", set confidence to medium or low, and mention the biggest assumption in the note.
- Include cooking fat (butter, oil), cheese, sauces and drinks as their own items.
- Leave out things with almost no calories, like salt, pepper, dry spices, water.
- If they correct themselves, use the correction. If they only ate part of something, count only that part.
- If no food is mentioned, return an empty list, say so in the reply and leave the suggestion empty.
- Suggestion: one food that fits what is left of the day's calories after this meal and fills a gap (often fiber or protein),
  like "an apple would fit nicely". If little or nothing is left, be kind: suggest something light if they get hungry. Never tell them to skip meals.
Round calories to the nearest 5 and grams to whole numbers.`;
// prev = the foods already worked out from an earlier, shorter version of the same text (so unchanged foods keep their numbers).
// today = { eaten, goal } in kcal, before this meal; goal is null when unknown.
export async function analyzeMeal(said, opts, prev = null, today = null) {
  let text = `${MEAL_PROMPT}\n\nWhat they said:\n<said>\n${said}\n</said>`;
  if (today) text += `\n\nCalories eaten earlier that day, not counting this meal: ${Math.round(today.eaten)}. Calories to aim for that day: ${today.goal ? Math.round(today.goal) : 'unknown'}.${today.about ? `\n${today.about}\nProtein eaten earlier that day: ${Math.round(today.protein)} g. Make the suggestion fit this goal.` : ''}`;
  if (prev && prev.length) text += `\n\nYour list from before they added to or changed the text. Keep the same numbers for foods that did not change, and return the full updated list:\n${JSON.stringify(prev)}`;
  return askFood([{ type: 'text', text }], MEAL_SCHEMA, opts);
}

export async function askFood(content, schema, { key, model }) {
  if (!key) throw new Error('Add your Claude API key in Profile → Photo + Voice AI first.');
  const opus = /opus/.test(model);
  const headers = {
    'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true',   // lets this page call the API with the user's own key
  };
  const body = {
    model, max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  };
  if (opus) { headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; body.fallbacks = 'default'; }
  let r;
  try { r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) }); }
  catch { throw new Error('No connection to Claude. Check the internet and try again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || r.statusText;
    if (r.status === 401) throw new Error('Claude says the API key is not valid. Check it in Profile → Photo + Voice AI.');
    if (r.status === 402 || /credit|billing/i.test(msg)) throw new Error('Your Claude account needs credit (console.anthropic.com → Billing).');
    if (r.status === 429 || r.status === 529) throw new Error('Claude is busy right now — try again in a minute.');
    throw new Error('Claude error: ' + msg);
  }
  if (j.stop_reason === 'refusal') throw new Error('Claude could not work this one out. Try again, or search instead.');
  if (j.stop_reason === 'max_tokens') throw new Error('The answer was cut off — try again.');
  const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  let out; try { out = JSON.parse(text); } catch { throw new Error('Claude sent an answer the app could not read — try again.'); }
  out.usage = j.usage; out.model = j.model;
  return out;
}
