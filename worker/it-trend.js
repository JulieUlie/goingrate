// Italy: the latest annual change of house prices (IPAB, ISTAT) for Italy, its macro-areas and the three
// cities ISTAT publishes (Rome, Milan, Turin), live from ISTAT's SDMX service, licence CC BY 4.0. Not a going
// rate: ISTAT publishes an index, not a price per m², so this is only a trend. Kept up to date like Spain's:
// read live and cached for 12 hours; the last good copy is kept in KV and served at once while a newer one is fetched,
// or when ISTAT is down (marked stale, with its quarter; see trend-cache.js). The newest quarterly IPAB dataflow is looked up, so a new base year needs no code change.
import { cachedTrend } from './trend-cache.js';

const SDMX = 'https://esploradati.istat.it/SDMXWS/rest';
const FALLBACK_FLOW = '143_497_DF_DCSP_IPAB_6';
const FRESH_S = 12 * 3600;

// ISTAT area codes -> the codes the extension uses. ISTAT groups regions in macro-areas (NUTS 1):
// Nord-ovest, Nord-est, Centro, Sud e Isole; Rome, Milan and Turin have their own series.
const AREAS = { IT: 'IT', ITC: 'NW', ITD: 'NE', ITE: 'CE', ITFG: 'SI', ITE43: 'ROMA', ITC45: 'MILANO', ITC11: 'TORINO' };
const YEAR_ON_YEAR = '7';   // CL_MISURA1: percentage change on the same period of the previous year

const headers = { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)' };

async function newestFlow() {
  try {
    const res = await fetch(`${SDMX}/dataflow/IT1/143_497/latest`, { headers, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return FALLBACK_FLOW;
    const xml = await res.text();
    // "Quarterly data from 2010 onwards (base 2025)": the quarterly flow with the newest base year.
    let best = null;
    for (const m of xml.matchAll(/<structure:Dataflow [^>]*id="(143_497_DF_DCSP_IPAB_\d+)"[\s\S]*?<\/structure:Dataflow>/g)) {
      const en = (/<common:Name xml:lang="en">([^<]*)/.exec(m[0]) || [])[1] || '';
      const base = Number((/base (\d{4})/i.exec(en) || [])[1]);
      if (/quarterly/i.test(en) && /onwards/i.test(en) && base && (!best || base > best.base)) best = { id: m[1], base };
    }
    return best ? best.id : FALLBACK_FLOW;
  } catch { return FALLBACK_FLOW; }
}

// SDMX CSV -> { period, areas }. Exported for the tests. ISTAT publishes a new quarter for Italy as a whole first and
// for the macro-areas and cities months later, so the newest quarter alone can hold just "IT". The quarter with the most
// areas is used (the newest one if they are equal): every area then compares with Italy in the same quarter.
export function parseIpabCsv(csv) {
  const lines = String(csv || '').replace(/\r/g, '').split('\n').filter(Boolean);
  if (lines.length < 2) return null;
  const head = lines[0].split(',');
  const col = k => head.indexOf(k);
  const [cArea, cMeasure, cKind, cTime, cValue] = ['REF_AREA', 'MEASURE', 'PURCHASES_DWELLINGS', 'TIME_PERIOD', 'OBS_VALUE'].map(col);
  if ([cArea, cMeasure, cKind, cTime, cValue].some(i => i < 0)) return null;
  const quarters = new Map();   // "2026-Q2" -> { period, areas }
  for (const line of lines.slice(1)) {
    const f = line.split(',');
    if (f[cMeasure] !== YEAR_ON_YEAR || f[cKind] !== 'ALL' || !(f[cArea] in AREAS)) continue;
    const t = /^(\d{4})-Q([1-4])$/.exec(f[cTime]);
    const v = Number(f[cValue]);
    if (!t || f[cValue] === '' || !Number.isFinite(v)) continue;
    if (!quarters.has(f[cTime])) quarters.set(f[cTime], { period: { year: Number(t[1]), quarter: Number(t[2]) }, areas: {} });
    quarters.get(f[cTime]).areas[AREAS[f[cArea]]] = { annual: v };
  }
  const size = q => Object.keys(q.areas).length;
  const age = q => q.period.year * 4 + q.period.quarter;
  return [...quarters.values()].filter(q => q.areas.IT).sort((a, b) => size(b) - size(a) || age(b) - age(a))[0] || null;
}

async function load() {
  const flow = await newestFlow();
  const res = await fetch(`${SDMX}/data/IT1,${flow},1.0/?lastNObservations=2`, {
    headers: { ...headers, accept: 'application/vnd.sdmx.data+csv;version=1.0.0' }, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`ISTAT ${res.status}`);
  const parsed = parseIpabCsv(await res.text());
  if (!parsed) throw new Error('ISTAT data without the expected series');
  return { ...parsed, dataflow: flow, fetched: new Date().toISOString(),
    source: 'ISTAT, Prezzi delle abitazioni (IPAB)', licence: 'CC BY 4.0',
    source_url: 'https://esploradati.istat.it/databrowser/#/it/dw/categories/IT1,Z0400PRI,1.0/PRI_HOUSE' };
}

export function itTrend(ctx, env) {
  // Stored under a new name since 22 Dec 2026: the older copies can hold Italy only.
  return cachedTrend({ name: 'it-trend-2', load, env, ctx, freshS: FRESH_S });
}
