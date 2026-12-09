// Spain: the latest annual change of house prices per region (comunidad autónoma), live from INE's
// Índice de Precios de Vivienda (IPV), quarterly table, licence CC BY 4.0. Not a going rate: INE publishes
// an index, not a price per m², so this is only a trend. Kept up to date: read live from INE, cached for at
// most 12 hours; if INE is down, the last good copy is served (marked stale, with its quarter) for up to 30 days.
// The table id is looked up from INE's list of IPV tables, so a new base year is picked up without a code change.

const INE = 'https://servicios.ine.es/wstempus/js/ES';
const FALLBACK_TABLE = 80270;
const FRESH_S = 12 * 3600;
const KEEP_S = 30 * 86400;
const CACHE_URL = 'https://goingrate.internal/es-trend/v1';
const STALE_URL = 'https://goingrate.internal/es-trend/v1-last-good';

// INE region names -> stable codes the extension uses (ISO 3166-2:ES).
const REGIONS = {
  'Nacional': 'ES', 'Andalucía': 'AN', 'Aragón': 'AR', 'Asturias, Principado de': 'AS', 'Balears, Illes': 'IB',
  'Canarias': 'CN', 'Cantabria': 'CB', 'Castilla y León': 'CL', 'Castilla - La Mancha': 'CM', 'Cataluña': 'CT',
  'Comunitat Valenciana': 'VC', 'Extremadura': 'EX', 'Galicia': 'GA', 'Madrid, Comunidad de': 'MD',
  'Murcia, Región de': 'MC', 'Navarra, Comunidad Foral de': 'NC', 'País Vasco': 'PV', 'Rioja, La': 'RI',
  'Ceuta': 'CE', 'Melilla': 'ML',
};
// INE period codes for quarters: 19..22 = Q1..Q4.
const QUARTER = { 19: 1, 20: 2, 21: 3, 22: 4 };

async function getJson(url, timeoutMs = 20000) {
  const res = await fetch(url, { headers: { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)' },
    signal: AbortSignal.timeout(timeoutMs), cf: { cacheTtl: 0 } });
  if (!res.ok) throw new Error(`INE ${res.status}`);
  return res.json();
}

async function tableId() {
  try {
    const tabs = await getJson(`${INE}/TABLAS_OPERACION/IPV`);
    const t = (Array.isArray(tabs) ? tabs : [])
      .filter(x => x && /CCAA/.test(x.Nombre || '') && /Trimestral/i.test(x.Nombre || ''))
      .sort((a, b) => Date.parse(b.Ultima_Modificacion) - Date.parse(a.Ultima_Modificacion) || b.Id - a.Id)[0];
    return t ? t.Id : FALLBACK_TABLE;
  } catch { return FALLBACK_TABLE; }
}

// Parse INE's series list into { period, regions }. Exported for the tests.
export function parseIpv(series) {
  const regions = {};
  let period = null;
  for (const s of Array.isArray(series) ? series : []) {
    const m = /^(.+?)\. General\. Variación anual\.?\s*$/.exec((s && s.Nombre) || '');
    if (!m || !(m[1] in REGIONS)) continue;
    const d = (s.Data || []).filter(x => x && typeof x.Valor === 'number' && !x.Secreto && QUARTER[x.FK_Periodo])
      .sort((a, b) => b.Anyo - a.Anyo || b.FK_Periodo - a.FK_Periodo)[0];
    if (!d) continue;
    const p = { year: d.Anyo, quarter: QUARTER[d.FK_Periodo] };
    if (!period || p.year > period.year || (p.year === period.year && p.quarter > period.quarter)) period = p;
    regions[REGIONS[m[1]]] = { annual: d.Valor, year: p.year, quarter: p.quarter };
  }
  // Only the latest quarter counts: a region without it is left out rather than shown with an old figure.
  for (const [k, v] of Object.entries(regions)) if (!period || v.year !== period.year || v.quarter !== period.quarter) delete regions[k];
  if (!period || !regions.ES) return null;
  for (const v of Object.values(regions)) { delete v.year; delete v.quarter; }
  return { period, regions };
}

async function load() {
  const id = await tableId();
  const parsed = parseIpv(await getJson(`${INE}/DATOS_TABLA/${id}?nult=2`));
  if (!parsed) throw new Error('INE table without the expected series');
  return { ...parsed, table: id, fetched: new Date().toISOString(),
    source: 'INE, Índice de Precios de Vivienda (IPV)', licence: 'CC BY 4.0',
    source_url: `https://www.ine.es/jaxiT3/Tabla.htm?t=${id}` };
}

const asResponse = (body, maxAge) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge}` } });

export async function esTrend(ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const hit = await cache.match(CACHE_URL);
    if (hit) return { ...(await hit.json()), stale: false };
  }
  try {
    const data = await load();
    if (cache) {
      const put = Promise.all([cache.put(CACHE_URL, asResponse(data, FRESH_S)), cache.put(STALE_URL, asResponse(data, KEEP_S))]);
      if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put;
    }
    return { ...data, stale: false };
  } catch (e) {
    const last = cache && await cache.match(STALE_URL);
    if (last) return { ...(await last.json()), stale: true };
    return null;
  }
}
