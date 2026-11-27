// Going Rate API on Cloudflare Workers. Same endpoints as backend/goingrate/api.py (FastAPI).
// - model.json : Statbel going rates per municipality + model settings (no listing data)
// - sample.json: invented demo listings
// - real listings: read live from Workers KV (key "live"), which the daily collector
//   (python -m goingrate.cli live-push) fills with a 36-hour expiry. Nothing about real
//   places is stored in this code or the repository.
// Everything else is a static file from ../site.
import model from './model.json';
import sample from './sample.json';

const RISK = { low: 0, medium: 1, high: 2 };
const SUMMARY = ['id', 'lat', 'lon', 'title', 'property_type', 'facades', 'asking_price', 'expected_price',
  'score', 'band', 'strong', 'risk_level', 'confidence', 'municipality', 'sale_type', 'living_area', 'plot_area', 'epc',
  'is_sample', 'source_name', 'status', 'price_kind', 'deadline'];
const munis = new Map(model.municipalities.map(m => [m.nis, m]));
const LIVE_MEMO_MS = 5 * 60 * 1000;            // per-isolate memo of the KV value
let memo = { at: 0, live: null };

async function loadData(env) {
  if (Date.now() - memo.at > LIVE_MEMO_MS) {
    let live = null;
    try { live = env.LIVE ? await env.LIVE.get('live', 'json') : null; } catch { live = null; }
    memo = { at: Date.now(), live };
  }
  const live = memo.live;
  const real = live?.listings || [];
  const listings = real.concat(sample.listings);
  const meta = {
    ...model.meta,
    counts: { municipalities: model.municipalities.length, real: real.length, sample: sample.listings.length, listings: listings.length },
    real_refreshed: live?.fetched_at || null,
    live_status: live ? 'ok' : 'empty',
    etl: live?.reports || [],
  };
  return { meta, listings, byId: new Map(listings.map(l => [l.id, l])) };
}

const EPC_VALUES = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'none', 'land']);
// Building land needs no EPC; homes without a label count as "none".
const epcKey = l => (l.property_type === 'land' ? 'land' : l.epc || 'none');
const TYPES = new Set(['house', 'apartment', 'land', 'other']);
const areaOf = l => (l.property_type === 'land' ? l.plot_area : l.living_area);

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
  const epc = q.get('epc') ? new Set(q.get('epc').split(',')) : null;   // A..F, none (no label), land
  const source = q.get('source') ? new Set(q.get('source').split(',')) : null;   // real, sample
  if (source && [...source].some(x => x !== 'real' && x !== 'sample')) throw new HttpError(400, 'source must be real and/or sample');
  if (epc && [...epc].some(e => !EPC_VALUES.has(e))) throw new HttpError(400, 'epc must be a list of A-F, none, land');
  if (maxRisk && !(maxRisk in RISK)) throw new HttpError(400, 'max_risk must be low, medium or high');
  let box = null;
  if (q.get('bbox')) {
    box = q.get('bbox').split(',').map(Number);
    if (box.length !== 4 || box.some(n => !Number.isFinite(n))) throw new HttpError(400, 'bbox must be west,south,east,north');
  }
  return data.listings.filter(l => {
    const area = areaOf(l) || 0;
    if (types && !types.has(l.property_type)) return false;
    if (minPrice !== null && l.asking_price < minPrice) return false;
    if (maxPrice !== null && l.asking_price > maxPrice) return false;
    if (minArea !== null && area < minArea) return false;
    if (maxArea !== null && area > maxArea) return false;
    if (minDiscount !== null && (l.score === null || l.band === 'not_comparable' || l.score * 100 < minDiscount)) return false;
    if (maxRisk && RISK[l.risk_level] > RISK[maxRisk]) return false;
    if (bands && !bands.has(l.band)) return false;
    if (epc && !epc.has(epcKey(l))) return false;
    if (source && !source.has(l.is_sample ? 'sample' : 'real')) return false;
    if (box) { const [w, s, e, n] = box; if (l.lon < w || l.lon > e || l.lat < s || l.lat > n) return false; }
    return true;
  }).map(summary);
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120',
             'access-control-allow-origin': '*' },
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ detail: 'method not allowed' }, 405);
    try {
      const data = await loadData(env);
      if (p === '/api/meta') return json(data.meta);
      if (p === '/api/listings') { const items = filter(data, url.searchParams); return json({ count: items.length, items }); }
      if (p.startsWith('/api/listings/')) {
        const l = data.byId.get(decodeURIComponent(p.slice('/api/listings/'.length)));
        return l ? json(l) : json({ detail: 'listing not found' }, 404);
      }
      if (p === '/api/municipalities') return json(model.municipalities);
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
