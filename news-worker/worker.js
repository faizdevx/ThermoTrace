// ThermoTrace news search (Cloudflare Worker). GET /search?lat=&lon=&from=YYYY-MM-DD&to=YYYY-MM-DD[&name=][&start=1..5]
//
// Searches public news for one heat source and widens step by step until something relevant turns up:
//   1 facility name + event words   2 facility name   3 town at the point   4 district   5 named places within 25 km
// A hit must be dated inside the event window, carry an event word (English or an Indian language) in its headline and
// name the place searched for. Answers are cached for an hour. Sources: Google News RSS (India, English + Hindi),
// OpenStreetMap Nominatim (place names) and a bundled GeoNames list of Indian towns (nearby places).

import TOWNS from './towns.js';

const ALLOWED_ORIGINS = ['https://faizdevx.github.io', 'http://localhost:5173', 'http://localhost:4173', 'http://localhost:8080'];
const UA = 'ThermoTrace-news/1.0 (+https://github.com/faizdevx/ThermoTrace)';
const EVENT_WORDS = [
  'fire', 'blaze', 'blast', 'explosion', 'explode', 'leak', 'gas', 'smoke', 'flames', 'burn', 'boiler', 'accident', 'mishap',
  'आग', 'विस्फोट', 'धमाका', 'रिसाव', 'आगजनी', 'हादसा',      // Hindi
  'આગ', 'વિસ્ફોટ', 'ધડાકો',                                // Gujarati
  'स्फोट', 'गळती',                                          // Marathi
  'தீ விபத்து', 'வெடி',                                     // Tamil
  'మంటలు', 'పేలుడు', 'অগ্নিকাণ্ড', 'আগুন', 'বিস্ফোরণ',        // Telugu, Bengali
];
// a district or city is big: there a headline must also be about industry, not any fire (cars, homes, audits)
const INDUSTRY_WORDS = ['factory', 'plant', 'company', 'industr', 'chemical', 'refinery', 'godown', 'warehouse', 'mill', 'boiler',
  'unit', 'gidc', 'midc', 'furnace', 'reactor', 'tanker', 'pharma', 'fertili', 'cracker', 'फैक्ट्री', 'कंपनी', 'कारखाना', 'फैक्टरी',
  'પ્લાન્ટ', 'કંપની', 'ફેક્ટરી', 'कारखान्या'];
const QUERY_EVENTS = '(fire OR blast OR explosion OR leak OR आग OR विस्फोट)';
const EDITIONS = [['en-IN', 'IN:en'], ['hi', 'IN:hi']];
const GENERIC = new Set(['limited', 'ltd', 'private', 'pvt', 'india', 'plant', 'refinery', 'factory', 'industries', 'industry',
  'unit', 'works', 'company', 'corporation', 'power', 'station', 'thermal', 'steel', 'cement', 'chemical', 'chemicals', 'mine',
  'mines', 'oil', 'gas', 'unnamed', 'generic', 'the', 'and', 'of']);
const MAX_STEP = 5;

// ── pure helpers (tested in worker.test.mjs) ─────────────────────────────────────────────────────────────────────────────
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
export const decode = s => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, m => ENTITIES[m]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));

export function parseRss(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const get = tag => {
      const r = m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return r ? decode(r[1].replace(/<!\[CDATA\[|\]\]>/g, '')).trim() : '';
    };
    const source = get('source');
    let title = get('title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    items.push({ title, link: get('link'), date: get('pubDate'), source });
  }
  return items;
}

/** Words of a facility or place name that identify it (not "refinery", "limited", ...). */
export function keyTokens(name) {
  return (name || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/)
    .filter(w => w.length >= 4 && !GENERIC.has(w));
}

export function relevant(item, place, fromMs, toMs, industrial = false) {
  const t = item.title.toLowerCase();
  if (!EVENT_WORDS.some(w => t.includes(w))) return false;
  if (industrial && !INDUSTRY_WORDS.some(w => t.includes(w))) return false;
  const tokens = keyTokens(place);
  if (tokens.length && !tokens.some(w => t.includes(w))) return false;
  const d = Date.parse(item.date);
  return Number.isFinite(d) && d >= fromMs - 86400e3 && d <= toMs + 3 * 86400e3;
}

export function dedupe(items) {
  const seen = new Set();
  return items.filter(i => {
    const k = i.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 60);
    if (seen.has(k)) return false;
    seen.add(k);
    return /^https:\/\//.test(i.link);
  });
}

export function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/** Validates the query string; throws a message for a 400. India only, a window of at most 45 days. */
export function parseParams(u) {
  const q = u.searchParams;
  const lat = Number(q.get('lat')), lon = Number(q.get('lon'));
  if (!(lat >= 5 && lat <= 38 && lon >= 67 && lon <= 98)) throw new Error('lat/lon must be inside India');
  const day = s => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? Date.parse(`${s}T00:00:00Z`) : NaN);
  const fromMs = day(q.get('from')), toMs = day(q.get('to'));
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs || toMs - fromMs > 45 * 86400e3) {
    throw new Error('from/to must be YYYY-MM-DD, at most 45 days apart');
  }
  const name = (q.get('name') || '').trim().slice(0, 120);
  const start = Math.min(Math.max(parseInt(q.get('start') || '1', 10) || 1, 1), MAX_STEP);
  return { lat, lon, fromMs, toMs, from: q.get('from'), to: q.get('to'), name: keyTokens(name).length ? name : '', start };
}

// ── upstreams ────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, cf: { cacheTtl: 86400 }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return r.json();
}

async function news(query, p) {
  const shift = (ms, days) => new Date(ms + days * 86400e3).toISOString().slice(0, 10);
  const q = `${query} after:${shift(p.fromMs, -1)} before:${shift(p.toMs, 4)}`;
  const all = await Promise.all(EDITIONS.map(async ([hl, ceid]) => {
    const r = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=${hl}&gl=IN&ceid=${ceid}`,
      { headers: { 'User-Agent': UA }, cf: { cacheTtl: 3600 }, signal: AbortSignal.timeout(8000) });
    return r.ok ? parseRss(await r.text()) : [];
  }));
  return all.flat();
}

async function placeNames(lat, lon) {
  const a = (await getJson(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2&zoom=14&accept-language=en`)).address || {};
  return {
    town: a.village || a.town || a.city || a.suburb || a.hamlet || '',
    district: (a.state_district || a.county || '').replace(/ district$/i, ''),
    state: a.state || '',
  };
}

/** Towns of 15,000+ people within 40 km, nearest first (public Overpass servers proved unreliable or blocked). */
export function nearbyTowns(lat, lon, skip, towns = TOWNS) {
  return towns
    .map(([name, tlat, tlon]) => ({ name, km: km(lat, lon, tlat, tlon) }))
    .filter(t => t.km <= 40 && t.km >= 1 && !skip.has(t.name.toLowerCase()))
    .sort((a, b) => a.km - b.km)
    .slice(0, 5);
}

// ── the ladder ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function search(p) {
  const tried = [];
  const mid = (p.fromMs + p.toMs) / 2;
  const attempt = async (step, label, place, distance, query) => {
    if (step < p.start) return null;
    let items = [];
    try {
      items = dedupe((await news(query, p)).filter(i => relevant(i, place, p.fromMs, p.toMs, step === 4)))
        .sort((a, b) => Math.abs(Date.parse(a.date) - mid) - Math.abs(Date.parse(b.date) - mid)).slice(0, 8);
    } catch (e) {
      tried.push({ step, label, place, distance_km: distance, error: String(e.message || e) });
      return null;
    }
    tried.push({ step, label, place, distance_km: distance, found: items.length });
    return items.length ? { found: true, step, label, place, distance_km: distance, items } : null;
  };
  let hit = null;
  if (p.name) {
    hit = await attempt(1, 'exact facility', p.name, 0, `"${p.name}" ${QUERY_EVENTS}`)
       || await attempt(2, 'facility name', p.name, 0, `${keyTokens(p.name).join(' ')} ${QUERY_EVENTS}`);
  }
  let names = { town: '', district: '', state: '' };
  if (!hit && p.start <= MAX_STEP) {
    try { names = await placeNames(p.lat, p.lon); } catch (e) { tried.push({ step: 3, label: 'place lookup', error: String(e.message || e) }); }
  }
  if (!hit && names.town) hit = await attempt(3, 'same town', names.town, 0, `"${names.town}" ${QUERY_EVENTS}`);
  if (!hit && names.district) {
    hit = await attempt(4, 'district', names.district, null, `"${names.district}" (factory OR plant OR industrial OR company) ${QUERY_EVENTS}`);
  }
  if (!hit && p.start <= 5) {
    try {
      const skip = new Set([names.town, names.district].filter(Boolean).map(s => s.toLowerCase()));
      // all nearby places at once; the nearest one with news wins
      const places = nearbyTowns(p.lat, p.lon, skip);
      const hits = await Promise.all(places.map(pl => attempt(5, 'nearby', pl.name, Math.round(pl.km * 10) / 10, `"${pl.name}" ${QUERY_EVENTS}`)));
      hit = hits.find(Boolean) || null;
    } catch (e) { tried.push({ step: 5, label: 'nearby places', error: String(e.message || e) }); }
  }
  const at = { town: names.town, district: names.district, state: names.state };
  return hit ? { ...hit, at, tried, next_step: hit.step < MAX_STEP ? hit.step + 1 : null }
             : { found: false, at, tried, next_step: null, window: { from: p.from, to: p.to } };
}

function cors(req) {
  const o = req.headers.get('Origin');
  return ALLOWED_ORIGINS.includes(o) ? { 'Access-Control-Allow-Origin': o, Vary: 'Origin' } : {};
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const headers = { 'Content-Type': 'application/json; charset=utf-8', ...cors(req) };
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...headers, 'Access-Control-Allow-Methods': 'GET' } });
    if (req.method !== 'GET' || url.pathname !== '/search') return new Response('{"error":"not found"}', { status: 404, headers });
    let p;
    try { p = parseParams(url); } catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: 400, headers }); }
    // one cache entry per normalised question, whoever asks
    const key = new Request(`https://cache.thermotrace/search?${[p.lat.toFixed(3), p.lon.toFixed(3), p.from, p.to, p.name, p.start].join('|')}`);
    const cache = caches.default;
    const hit = await cache.match(key);
    if (hit) return new Response(hit.body, { headers: { ...headers, 'X-Cache': 'hit' } });
    const body = JSON.stringify(await search(p));
    ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'Cache-Control': 'max-age=3600' } })));
    return new Response(body, { headers: { ...headers, 'Cache-Control': 'public, max-age=600' } });
  },
};
