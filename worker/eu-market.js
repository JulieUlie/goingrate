// The national market for buying and letting a home, for every EU country: the yearly change of house prices
// (Eurostat prc_hpi_q) and of rents paid by tenants (Eurostat prc_hicp_minr, COICOP 04.1). Not a going rate: both are
// indices. One request per series returns every country, so the answer is the same for every visitor from that country.
// Read live, cached like the other trends (see trend-cache.js); licence: Eurostat, reuse with acknowledgement.
import { cachedTrend } from './trend-cache.js';

const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data';
const FRESH_S = 24 * 3600;
export const EU = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];
export const eurostatGeo = c => (c === 'GR' ? 'EL' : c);   // Eurostat writes Greece as EL

// JSON-stat (every dimension but geo and time has one value) -> { AT: { annual, period: '2026-Q2' }, ... }, the newest
// period each country has. A country without a figure in the asked periods is left out. Exported for the tests.
export function parseByCountry(j) {
  const out = {};
  if (!j || !j.dimension || !j.value) return out;
  const at = d => j.id.indexOf(d), step = d => j.size.slice(at(d) + 1).reduce((a, b) => a * b, 1);
  const geos = j.dimension.geo.category.index, times = j.dimension.time.category.index;
  const newest = Object.keys(times).sort().reverse();
  for (const c of [...EU, 'EU27_2020']) {
    const g = geos[eurostatGeo(c)];
    if (g === undefined) continue;
    for (const t of newest) {
      const v = j.value[g * step('geo') + times[t] * step('time')];
      if (typeof v === 'number') { out[c === 'EU27_2020' ? 'EU' : c] = { annual: v, period: t }; break; }
    }
  }
  return out;
}

async function series(path) {
  const res = await fetch(`${API}/${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`Eurostat ${res.status}`);
  const parsed = parseByCountry(await res.json());
  if (!parsed.EU) throw new Error('Eurostat: unexpected answer');
  return parsed;
}

async function load() {
  const [prices, rents] = await Promise.all([
    series('prc_hpi_q?unit=RCH_A&purchase=TOTAL&lastTimePeriod=3'),
    series('prc_hicp_minr?coicop18=CP041&unit=RCH_A&lastTimePeriod=3'),
  ]);
  return { prices, rents, fetched: new Date().toISOString() };
}

export async function euMarket(ctx, env, country) {
  const d = await cachedTrend({ name: 'eu-market', load, env, ctx, freshS: FRESH_S });
  if (!d) return null;
  return { country, price: d.prices[country] || null, price_eu: d.prices.EU || null, rent: d.rents[country] || null, stale: d.stale,
    source: 'Eurostat, house price index (prc_hpi_q) and HICP actual rents (prc_hicp_minr)' };
}
