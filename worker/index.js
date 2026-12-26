// Going Rate API on Cloudflare Workers. Same endpoints as backend/goingrate/api.py (FastAPI).
// - model.json : Statbel going rates per municipality + model settings (no listing data)
// - real listings: read live from Workers KV (key "live"), which the daily collector
//   (python -m goingrate.cli live-push) fills with a 36-hour expiry. Nothing about real
//   places is stored in this code or the repository.
// - /api/score : scores any property on request (score.js, a port of the Python scorer), for
//   the browser extension. Stateless: nothing from a request is stored or logged.
// Everything else is a static file from ../site.
import model from './model.json';
import { scoreListing, parseDeadline } from './score.js';
import { esTrend } from './es-trend.js';
import { ovRates, addPropertyTax } from './ov-rates.js';
import { mortgageRate, addMortgagePayment, YEARS } from './mortgage-rate.js';
import { insuranceData, addInsurance, AGE } from './insurance.js';
import { itTrend } from './it-trend.js';
import { euMarket, EU, eurostatGeo } from './eu-market.js';
import { euLocal, isDep } from './eu-local.js';

const RISK = { low: 0, medium: 1, high: 2 };
const SUMMARY = ['id', 'lat', 'lon', 'title', 'property_type', 'facades', 'asking_price', 'expected_price',
  'score', 'band', 'strong', 'risk_level', 'confidence', 'municipality', 'sale_type', 'living_area', 'plot_area', 'epc',
  'is_sample', 'source', 'source_name', 'status', 'price_kind', 'deadline', 'also_on_sources'];
const munis = new Map(model.municipalities.map(m => [m.nis, m]));
// The map covers four provinces; the rest of Belgium (map: false) is scored for the extension only.
const mapMunis = model.municipalities.filter(m => m.map !== false);
const LIVE_MEMO_MS = 5 * 60 * 1000;            // per-isolate memo of the KV value
let memo = { at: 0, live: null, listings: [] };

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const shortOf = n => String(n || '').split(' (')[0].split(' – ')[0].trim().toLowerCase();

// Adds also_on_sources: the source ids of the other sites a merged listing is also on, from
// also_on[].source when given, else from the link's host or the source name (learnt from the listings
// themselves and the sources in meta, so a new source needs no change here). Same as api.py.
function withAlsoOnSources(listings, sources) {
  const hosts = new Map(), names = new Map();
  for (const s of sources || []) if (!names.has(shortOf(s.name))) names.set(shortOf(s.name), s.id);
  for (const l of listings) {
    const h = hostOf(l.source_url);
    if (l.source && h && !hosts.has(h)) hosts.set(h, l.source);
    if (l.source && l.source_name) names.set(shortOf(l.source_name), l.source);
  }
  return listings.map(l => {
    const ids = [];
    for (const a of l.also_on || []) {
      const id = a.source || hosts.get(hostOf(a.source_url)) || names.get(shortOf(a.source_name));
      if (id && id !== l.source && !ids.includes(id)) ids.push(id);
    }
    return { ...l, also_on_sources: ids };
  });
}

async function loadData(env) {
  if (Date.now() - memo.at > LIVE_MEMO_MS) {
    let live = null;
    try { live = env.LIVE ? await env.LIVE.get('live', 'json') : null; } catch { live = null; }
    memo = { at: Date.now(), live, listings: withAlsoOnSources(live?.listings || [], model.meta.sources) };
  }
  const live = memo.live;
  const listings = memo.listings, real = listings;
  const meta = {
    ...model.meta,
    counts: { municipalities: mapMunis.length, real: real.length, listings: listings.length },
    real_refreshed: live?.fetched_at || null,
    live_status: live ? 'ok' : 'empty',
    etl: live?.reports || [],
  };
  return { meta, listings, byId: new Map(listings.map(l => [l.id, l])) };
}

const EPC_VALUES = new Set(['A++', 'A+', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'none', 'land']);
// Building land needs no EPC; homes without a label count as "none".
const epcKey = l => (l.property_type === 'land' ? 'land' : l.epc || 'none');
const TYPES = new Set(['house', 'apartment', 'land', 'other']);
const areaOf = l => (l.property_type === 'land' ? l.plot_area : l.living_area);

// A listing matches a source when it comes from it (or is also listed there, for merged twins).
const fromSource = (l, ids) => ids.has(l.source) || ids.has(l.is_sample ? 'sample' : 'real')
  || (l.also_on_sources || []).some(id => ids.has(id));

function summary(l) {
  const s = {};
  for (const k of SUMMARY) s[k] = l[k] ?? null;
  s.area = areaOf(l);
  s.flags = l.flags.filter(f => f.level === 'high' || f.level === 'medium').slice(0, 3).map(f => f.title);
  s.flag_count = l.flags.length;
  return s;
}

function num(q, k) {
  const v = q.get(k);
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `${k} must be a number`);
  return n;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function filter(data, q) {
  const types = q.get('type') ? new Set(q.get('type').split(',')) : null;
  const bands = q.get('band') ? new Set(q.get('band').split(',')) : null;
  const minPrice = num(q, 'min_price'), maxPrice = num(q, 'max_price');
  const minArea = num(q, 'min_area'), maxArea = num(q, 'max_area');
  const minDiscount = num(q, 'min_discount');
  const maxRisk = q.get('max_risk');
  const epc = q.get('epc') ? new Set(q.get('epc').split(',')) : null;   // A++ to G, none (no label), land
  // Listing source ids (finimmoweb, vastgoedtransacties, ...). Unknown ids simply match nothing, so new
  // sources need no change here; "real" and "sample" stay as aliases for the older real/sample switch.
  // Only commas ("source=,") leaves an empty list: no filter, like api.py.
  const sourceIds = (q.get('source') || '').split(',').map(x => x.trim()).filter(Boolean);
  const source = sourceIds.length ? new Set(sourceIds) : null;
  if (epc && [...epc].some(e => !EPC_VALUES.has(e))) throw new HttpError(400, 'epc must be a list of A++, A+, A-G, none, land');
  if (maxRisk && !(maxRisk in RISK)) throw new HttpError(400, 'max_risk must be low, medium or high');
  let box = null;
  if (q.get('bbox')) {
    box = q.get('bbox').split(',').map(Number);
    if (box.length !== 4 || box.some(n => !Number.isFinite(n))) throw new HttpError(400, 'bbox must be west,south,east,north');
  }
  return data.listings.filter(l => {
    const area = areaOf(l);   // null when the source does not publish it
    if (types && !types.has(l.property_type)) return false;
    if (minPrice !== null && l.asking_price < minPrice) return false;
    if (maxPrice !== null && l.asking_price > maxPrice) return false;
    // An unknown area is not treated as 0 m²: listings without a published area stay visible.
    if (minArea !== null && area != null && area < minArea) return false;
    if (maxArea !== null && area != null && area > maxArea) return false;
    if (minDiscount !== null && (l.score === null || l.band === 'not_comparable' || l.score * 100 < minDiscount)) return false;
    if (maxRisk && RISK[l.risk_level] > RISK[maxRisk]) return false;
    if (bands && !bands.has(l.band)) return false;
    if (epc && !epc.has(epcKey(l))) return false;
    if (source && !fromSource(l, source)) return false;
    if (box) { const [w, s, e, n] = box; if (l.lon < w || l.lon > e || l.lat < s || l.lat > n) return false; }
    return true;
  }).map(summary);
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120',
             'access-control-allow-origin': '*' },
});

// ---------------------------------------------------------------- /api/score
// GET query params or POST JSON with the same fields. Called from content scripts on other
// sites (immoweb.be), so CORS is open and every answer is no-store.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type',
  'access-control-expose-headers': 'Retry-After',
  'access-control-max-age': '86400',
};
const fresh = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS, ...extra },
});

const GEOCODER = 'https://geo.api.vlaanderen.be/geolocation/v4/Location';
const USER_AGENT = 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)';
const BEST = 'https://best.pr.fedservices.be/api/opendata/best/v1/belgianAddress/v2';
const NOT_COVERED = 'Not a postcode of a Belgian municipality.';
const MAX_BODY = 16 * 1024;
const normName = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Flanders goes to the Flemish geocoder, which answers with a name; Brussels (1000-1299) and Wallonia
// (1300-1499, 4000-7999) go to BeST, the federal address register, which answers with the NIS code.
const muniByName = new Map(model.municipalities.filter(m => !m.region || m.region === 'flanders').map(m => [normName(m.name), m]));
const flemishPostcode = pc => (pc >= 1500 && pc <= 3999) || pc >= 8000;

const EPC_INPUT = { 'A++': 'A++', 'A+': 'A+', A: 'A', B: 'B', C: 'C', D: 'D', E: 'E', F: 'F', G: 'G' };
const ENUMS = {
  property_type: ['house', 'apartment', 'land', 'other'],
  sale_type: ['private', 'auction', 'public_sale', 'forced_sale'],
  auction_phase: ['announced', 'bidding', 'closed'],
  price_kind: ['asking', 'minimum_bid', 'starting_bid', 'regulated'],   // regulated: social/municipal price, not comparable
  ownership: ['full', 'bare', 'leasehold'],
  zoning: ['residential', 'agricultural', 'forest', 'nature', 'park', 'recreation', 'industrial', 'community',
    'infrastructure', 'other'],
  location_precision: ['address', 'street', 'municipality'],
  status: ['for_sale', 'option', 'sold'],
  heating: ['gas', 'electric', 'heat_pump', 'fuel_oil', 'wood', 'pellet', 'other'],
  condition: ['new', 'good', 'to_be_done_up', 'to_renovate', 'to_restore'],
};

const blank = v => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function textIn(raw, k, max = 120) {
  const v = raw[k];
  if (blank(v)) return null;
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `${k} must be text`);
  const s = String(v).trim();
  if (s.length > max) throw new HttpError(400, `${k} is too long (max ${max} characters)`);
  return s;
}

function numIn(raw, k, { min, max, int = false, above = false } = {}) {
  const v = raw[k];
  if (blank(v)) return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN;
  if (!Number.isFinite(n)) throw new HttpError(400, `${k} must be a number`);
  if (int && !Number.isInteger(n)) throw new HttpError(400, `${k} must be a whole number`);
  if ((above ? n <= min : n < min) || n > max) throw new HttpError(400, `${k} must be ${above ? 'above' : 'at least'} ${min} and at most ${max}`);
  return n;
}

function enumIn(raw, k, fallback = null) {
  const s = textIn(raw, k);
  if (s === null) return fallback;
  const v = s.toLowerCase();
  if (!ENUMS[k].includes(v)) throw new HttpError(400, `${k} must be one of ${ENUMS[k].join(', ')}`);
  return v;
}

function letterIn(raw, k, allowed) {
  const s = textIn(raw, k);
  if (s === null) return null;
  const v = s.toUpperCase();
  if (!allowed.includes(v)) throw new HttpError(400, `${k} must be one of ${allowed.join(', ')}`);
  return v;
}

function boolIn(raw, k) {
  const v = raw[k];
  if (blank(v)) return false;
  if (v === true || v === false) return v;
  const s = String(v).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(s)) return true;
  if (['false', '0', 'no'].includes(s)) return false;
  throw new HttpError(400, `${k} must be true or false`);
}

// Validate the request fields into a Listing-shaped object (plus the address to resolve).
function parseScoreInput(raw, now) {
  const property_type = enumIn(raw, 'property_type');
  if (!property_type) throw new HttpError(400, `property_type is required (${ENUMS.property_type.join(', ')})`);
  const asking_price = numIn(raw, 'asking_price', { min: 0, max: 1e9, above: true });
  if (asking_price === null) throw new HttpError(400, 'asking_price is required');

  const nis = textIn(raw, 'nis', 5);
  if (nis !== null && !/^\d{5}$/.test(nis)) throw new HttpError(400, 'nis must be a 5-digit NIS code');
  const postcode = textIn(raw, 'postcode', 4);
  if (postcode !== null && !/^[1-9]\d{3}$/.test(postcode)) throw new HttpError(400, 'postcode must be a 4-digit Belgian postcode');
  if (nis === null && postcode === null) throw new HttpError(400, 'nis or postcode is required');

  let epc = textIn(raw, 'epc', 3);
  if (epc !== null) {
    epc = EPC_INPUT[epc.toUpperCase()];
    if (!epc) throw new HttpError(400, 'epc must be one of A++, A+, A, B, C, D, E, F, G');
  }
  const flood_zone = textIn(raw, 'flood_zone', 20);
  if (flood_zone !== null && flood_zone.split(',').some(z => !['river', 'rain', 'sea'].includes(z))) {
    throw new HttpError(400, 'flood_zone must be a comma-separated list of river, rain, sea');
  }
  const deadlineText = textIn(raw, 'deadline', 40);
  if (deadlineText !== null && !parseDeadline(deadlineText)) throw new HttpError(400, 'deadline must be an ISO date or date-time');
  const cost_pct = numIn(raw, 'cost_pct', { min: 0, max: 0.5 });

  return {
    address: { nis, postcode, locality: textIn(raw, 'locality'), street: textIn(raw, 'street'), number: textIn(raw, 'number', 20) },
    listing: {
      id: textIn(raw, 'id', 200),
      property_type, asking_price,
      living_area: numIn(raw, 'living_area', { min: 0, max: 100000 }),
      plot_area: numIn(raw, 'plot_area', { min: 0, max: 10000000 }),
      facades: numIn(raw, 'facades', { min: 1, max: 4, int: true }),
      build_year: numIn(raw, 'build_year', { min: 1000, max: now.getUTCFullYear() + 10, int: true }),
      epc,
      epc_kwh_m2: numIn(raw, 'epc_kwh_m2', { min: -1000, max: 5000 }),
      heating: enumIn(raw, 'heating'),
      condition: enumIn(raw, 'condition'),
      cadastral_income: numIn(raw, 'cadastral_income', { min: 0, max: 1000000 }),
      zoning: enumIn(raw, 'zoning'),
      zoning_name: textIn(raw, 'zoning_name'),
      flood_zone,
      flood_p: letterIn(raw, 'flood_p', ['A', 'B', 'C', 'D']),
      flood_g: letterIn(raw, 'flood_g', ['A', 'B', 'C', 'D']),
      sale_type: enumIn(raw, 'sale_type', 'private'),
      auction_phase: enumIn(raw, 'auction_phase'),
      price_kind: enumIn(raw, 'price_kind', 'asking'),
      ownership: enumIn(raw, 'ownership', 'full'),
      status: enumIn(raw, 'status', 'for_sale'),
      on_vacancy_register: boolIn(raw, 'on_vacancy_register'),
      deadline: deadlineText,
      cost_pct: cost_pct || null,
      description: textIn(raw, 'description', 5000) || '',
      location_precision: enumIn(raw, 'location_precision'),
      lat: numIn(raw, 'lat', { min: -90, max: 90 }),
      lon: numIn(raw, 'lon', { min: -180, max: 180 }),
    },
  };
}

async function geocode(q) {
  let res;
  try {
    res = await fetch(`${GEOCODER}?q=${encodeURIComponent(q)}&c=1`, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    throw new HttpError(502, 'The address service (Digitaal Vlaanderen) is unreachable; try again or pass nis.');
  }
  if (!res.ok) throw new HttpError(502, `The address service (Digitaal Vlaanderen) answered ${res.status}; try again or pass nis.`);
  const data = await res.json().catch(() => null);
  return data?.LocationResult?.[0] || null;
}

async function best(path) {
  let res;
  try {
    res = await fetch(`${BEST}/${path}`, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
  } catch {
    throw new HttpError(502, 'The address service (BeST) is unreachable; try again or pass nis.');
  }
  if (!res.ok) throw new HttpError(502, `The address service (BeST) answered ${res.status}; try again or pass nis.`);
  return (await res.json().catch(() => null))?.items || [];
}

// Brussels and Wallonia. A postcode can span two municipalities (1000, 1040 and 1050 also hold a strip of the City
// of Brussels or Schaerbeek): the address decides, then the place name, then the municipality that is not the
// City of Brussels (except for the city's own 1000).
async function resolveBest({ postcode, locality, street, number }) {
  if (street && number) {
    const q = new URLSearchParams({ postCode: postcode, streetName: street, houseNumber: String(number) });
    const hit = (await best(`addresses?${q}`).catch(() => []))[0];
    const muni = hit && munis.get(hit.hasMunicipality?.nisCode);
    const at = hit?.addressPosition?.wgs84;
    if (muni && at) {
      return { muni, lat: at.lat ?? null, lon: at.long ?? null, precision: 'address', formatted: `${street} ${hit.houseNumber}, ${postcode} ${muni.name}` };
    }
  }
  const items = await best(`municipalities?postCode=${postcode}`);
  if (!items.length) throw new HttpError(404, `Postcode ${postcode} was not found by the address service.`);
  const want = normName(locality);
  const pick = items.find(i => want && Object.values(i.name || {}).some(n => normName(n) === want))
    || (postcode === '1000' ? items.find(i => i.nisCode === '21004') : items.find(i => i.nisCode !== '21004')) || items[0];
  const muni = munis.get(pick.nisCode);
  return muni ? { muni, lat: null, lon: null, precision: 'municipality', formatted: `${postcode} ${muni.name}` } : null;
}

const precisionOf = type => (/huisnummer/i.test(type || '') ? 'address' : /straat/i.test(type || '') ? 'street' : 'municipality');
const sameNumber = (a, b) => !blank(a) && !blank(b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const coveredNis = nis => /^([13-9]|2[1345])/.test(nis);
const UNKNOWN_NIS = 'Unknown or outdated NIS code (municipalities merged on 1 Jan 2025); send the postcode instead';

// nis, or postcode (+ street, number, locality) -> {muni, lat, lon, precision, formatted} or null when not covered.
async function resolveMunicipality({ nis, postcode, locality, street, number }) {
  if (nis !== null) {
    const muni = munis.get(nis);
    if (muni) return { muni, lat: null, lon: null, precision: null, formatted: null };
    if (coveredNis(nis)) throw new HttpError(400, UNKNOWN_NIS);     // e.g. a pre-2025 code of a merged municipality
    return null;
  }
  if (!flemishPostcode(Number(postcode))) return resolveBest({ postcode, locality, street, number });
  let hit = null;
  if (street) {
    // A full address gives a precise point; trust it only when it lands in the requested postcode.
    const r = await geocode(`${street}${number ? ' ' + number : ''}, ${postcode}${locality ? ' ' + locality : ''}`);
    if (r && r.Zipcode === postcode && muniByName.has(normName(r.Municipality))) hit = r;
  }
  if (!hit) {
    // The postcode alone resolves sub-municipalities too ("3001 Heverlee" finds nothing, "3001" finds Leuven).
    hit = await geocode(postcode);
    if (!hit) throw new HttpError(404, `Postcode ${postcode} was not found by the address service.`);
  }
  const muni = muniByName.get(normName(hit.Municipality));
  if (!muni) return null;
  let precision = precisionOf(hit.LocationType);
  // The geocoder may answer with another house number in the street: then only the street is known.
  if (precision === 'address' && !sameNumber(hit.Housenumber, number)) precision = 'street';
  return {
    muni, lat: hit.Location?.Lat_WGS84 ?? null, lon: hit.Location?.Lon_WGS84 ?? null,
    precision, formatted: hit.FormattedAddress || null,
  };
}

async function readScoreRequest(request, url) {
  if (request.method === 'GET') return Object.fromEntries(url.searchParams);
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY) throw new HttpError(413, 'body too large');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'body too large');
  let body;
  try { body = JSON.parse(text); } catch { throw new HttpError(400, 'body must be a JSON object'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'body must be a JSON object');
  return body;
}

// One validated request -> the /api/score answer body. `resolve` looks up the municipality.
async function scoreOne(raw, now, resolve, forcePrecision = null, rates = null, mortgage = null, insurance = null) {
  const { address, listing } = parseScoreInput(raw, now);
  const place = await resolve(address);
  if (!place) return { covered: false, reason: NOT_COVERED };
  const { muni } = place;
  const lat = listing.lat ?? place.lat, lon = listing.lon ?? place.lon;
  // What the listing publishes (exact address or not) drives the location and scam checks.
  const precision = forcePrecision || listing.location_precision
    || (address.street && address.number ? 'address' : address.street ? 'street' : 'municipality');
  const result = scoreListing({ ...listing, nis: muni.nis, lat, lon, location_precision: precision }, model, now);
  if (listing.cadastral_income && rates) addPropertyTax(result, listing.cadastral_income, muni, await rates());
  if (mortgage) addMortgagePayment(result, await mortgage());
  if (insurance) addInsurance(result, await insurance());
  return {
    covered: true,
    municipality: { nis: muni.nis, name: muni.name, province: muni.province, ...(muni.map === false ? { region: muni.region, map: false } : {}) },
    lat, lon, location_precision: precision,
    geocoded: place.precision ? { address: place.formatted, precision: place.precision } : null,
    ...result,
  };
}

async function handleScore(request, url, rates, mortgage, insurance) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return fresh({ detail: 'method not allowed' }, 405, { allow: 'GET, POST, OPTIONS' });
  }
  try {
    return fresh(await scoreOne(await readScoreRequest(request, url), new Date(), resolveMunicipality, null, rates, mortgage, insurance));
  } catch (e) {
    if (e instanceof HttpError) return fresh({ detail: e.message }, e.status);
    throw e;
  }
}

// ---------------------------------------------------------------- /api/score/batch
// POST {items:[...]}: up to 60 /api/score requests at once (search result pages in the extension).
// Each item may carry an opaque "key" (string) that is returned as-is. Every postcode is geocoded at
// most once per request and never with a street or house number, so the location precision is
// "municipality". A bad item gets {key, error} without failing the others.
const MAX_BATCH = 60;
const MAX_BATCH_BODY = 64 * 1024;
const ITEM_FIELDS = new Set(['key', 'property_type', 'asking_price', 'nis', 'postcode', 'locality', 'street', 'number', 'id',
  'living_area', 'plot_area', 'facades', 'build_year', 'epc', 'epc_kwh_m2', 'heating', 'condition', 'cadastral_income', 'zoning', 'zoning_name',
  'flood_zone', 'flood_p', 'flood_g', 'sale_type', 'auction_phase', 'price_kind', 'ownership', 'status', 'on_vacancy_register',
  'deadline', 'cost_pct', 'description', 'location_precision', 'lat', 'lon']);

async function handleBatch(request, rates, mortgage, insurance) {
  if (request.method !== 'POST') return fresh({ detail: 'method not allowed' }, 405, { allow: 'POST, OPTIONS' });
  try {
    const length = Number(request.headers.get('content-length') || 0);
    if (length > MAX_BATCH_BODY) throw new HttpError(413, 'body too large');
    const text = await request.text();
    if (text.length > MAX_BATCH_BODY) throw new HttpError(413, 'body too large');
    let body;
    try { body = JSON.parse(text); } catch { throw new HttpError(400, 'body must be a JSON object'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'body must be a JSON object');
    const extra = Object.keys(body).filter(k => k !== 'items');
    if (extra.length) throw new HttpError(400, `unknown field: ${extra[0]}`);
    if (!Array.isArray(body.items) || body.items.length === 0) throw new HttpError(400, 'items must be a non-empty list');
    if (body.items.length > MAX_BATCH) throw new HttpError(400, `at most ${MAX_BATCH} items per request`);

    const now = new Date();
    const places = new Map();   // nis or postcode -> Promise of the resolved place
    const resolve = address => {
      const k = address.nis !== null ? `n${address.nis}` : `p${address.postcode}`;
      if (!places.has(k)) places.set(k, resolveMunicipality({ ...address, street: null, number: null }));
      return places.get(k);
    };
    const results = await Promise.all(body.items.map(async item => {
      const key = item && typeof item === 'object' && typeof item.key === 'string' && item.key.length <= 64 ? item.key : null;
      try {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new HttpError(400, 'item must be a JSON object');
        if (item.key !== undefined && key === null) throw new HttpError(400, 'key must be text (max 64 characters)');
        const unknown = Object.keys(item).filter(k => !ITEM_FIELDS.has(k));
        if (unknown.length) throw new HttpError(400, `unknown field: ${unknown[0]}`);
        const { key: _k, ...raw } = item;
        return { key, ...(await scoreOne(raw, now, resolve, 'municipality', rates, mortgage, insurance)) };
      } catch (e) {
        if (e instanceof HttpError) return { key, error: e.message, status: e.status };
        return { key, error: 'internal error', status: 500 };
      }
    }));
    return fresh({ results });
  } catch (e) {
    if (e instanceof HttpError) return fresh({ detail: e.message }, e.status);
    throw e;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'cache-control': 'no-store' } });
    let ratesP = null;
    const rates = () => (ratesP ||= ovRates(ctx, env));   // loaded once per request, only when a KI is sent
    let mortgageP = null;
    const mortgage = () => (mortgageP ||= mortgageRate(ctx, env));   // loaded once per request, cached 7 days
    let insuranceP = null;
    const insurance = () => (insuranceP ||= insuranceData(ctx, env, 'BE'));
    if (p === '/api/score') return handleScore(request, url, rates, mortgage, insurance);
    if (p === '/api/score/batch') return handleBatch(request, rates, mortgage, insurance);
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ detail: 'method not allowed' }, 405);
    if (p === '/api/abroad/costs') {
      // Any EU country: the country's live parameters only (mortgage rate, home insurance, life table). No listing
      // data is sent: the extension computes the repayment and the loan insurance from the price itself.
      const geo = (url.searchParams.get('country') || '').toUpperCase();
      if (!EU.includes(geo)) return fresh({ detail: 'country must be an EU country code, such as ES or IT' }, 400);
      const [rate, ins] = await Promise.all([mortgageRate(ctx, env, geo), insuranceData(ctx, env, eurostatGeo(geo))]);
      if (!rate && !ins) return fresh({ detail: 'ECB and Eurostat are not reachable' }, 503, { 'retry-after': '600' });
      return fresh({ country: geo, ltv: 0.8, years: YEARS, age: AGE, rate: rate || null, insurance: ins || null }, 200,
        { 'cache-control': 'public, max-age=3600' });
    }
    if (p === '/api/eu/market') {
      const geo = (url.searchParams.get('country') || '').toUpperCase();
      if (!EU.includes(geo)) return fresh({ detail: 'country must be an EU country code, such as FR or PT' }, 400);
      const d = await euMarket(ctx, env, geo);
      return d ? fresh(d, 200, { 'cache-control': 'public, max-age=3600' }) : fresh({ detail: 'Eurostat is not reachable' }, 503, { 'retry-after': '600' });
    }
    if (p === '/api/eu/local') {
      const geo = (url.searchParams.get('country') || '').toUpperCase(), dep = (url.searchParams.get('dep') || '').toUpperCase();
      if (geo !== 'FR' && geo !== 'PT') return fresh({ detail: 'country must be FR or PT' }, 400);
      if (geo === 'FR' && !isDep(dep)) return fresh({ detail: 'dep must be a French department number, such as 24 or 2A' }, 400);
      const d = await euLocal(ctx, env, geo, dep);
      return d ? fresh(d, 200, { 'cache-control': 'public, max-age=3600' })
        : fresh({ detail: geo === 'FR' ? 'data.gouv.fr is not reachable' : 'INE Portugal is not reachable' }, 503, { 'retry-after': '600' });
    }
    if (p === '/api/it/trend') {
      const d = await itTrend(ctx, env);
      return d ? fresh(d, 200, { 'cache-control': 'public, max-age=3600' }) : fresh({ detail: 'ISTAT is not reachable' }, 503, { 'retry-after': '600' });
    }
    if (p === '/api/es/trend') {
      const d = await esTrend(ctx, env);
      return d ? fresh(d, 200, { 'cache-control': 'public, max-age=3600' }) : fresh({ detail: 'INE is not reachable' }, 503, { 'retry-after': '600' });
    }
    try {
      const data = await loadData(env);
      if (p === '/api/meta') return json(data.meta);
      if (p === '/api/listings') { const items = filter(data, url.searchParams); return json({ count: items.length, items }); }
      if (p.startsWith('/api/listings/')) {
        const l = data.byId.get(decodeURIComponent(p.slice('/api/listings/'.length)));
        return l ? json(l) : json({ detail: 'listing not found' }, 404);
      }
      if (p === '/api/municipalities') return json(mapMunis);
      if (p.startsWith('/api/municipalities/')) {
        const m = munis.get(p.slice('/api/municipalities/'.length));
        return m ? json(m) : json({ detail: 'municipality not found' }, 404);
      }
      return json({ detail: 'not found' }, 404);
    } catch (e) {
      if (e instanceof HttpError) return json({ detail: e.message }, e.status);
      throw e;
    }
  },
};
