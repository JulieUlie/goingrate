// Official local prices and rents per m², where a country publishes them for reuse:
//   France: median price per m² of the homes sold, per commune (Statistiques DVF, data.gouv.fr, the last 10 half-years)
//           and the advertised rent per m² per commune ("Carte des loyers", charges included); Licence Ouverte 2.0.
//   Portugal: median price per m² of the dwellings sold in the last 12 months (INE 0012234) and median rent per m² of new
//           leases in the last 12 months (INE 0014696), per municipality; CC BY 4.0.
// Read live and cached for 7 days (last good copy in KV, see trend-cache.js). The answer covers a whole department or
// country; the extension finds the municipality itself, so the listing never leaves the page.
import { cachedTrend } from './trend-cache.js';

const FRESH_S = 7 * 86400;
const headers = { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)', accept: 'application/json' };
async function getJson(url) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
}

// ---- France
const TAB = 'https://tabular-api.data.gouv.fr/api/resources';
const DVF = '851d342f-9c96-41c1-924a-11a7a7aae8a6';
const RENTS_SLUG = 'carte-des-loyers-indicateurs-de-loyers-dannonce-par-commune-en-';
const RENTS_FALLBACK = { year: 2025, flat: '55b34088-0964-415f-9df7-d87dd98a09be', house: '129f764d-b613-44e4-952c-5ff50a8c9b73' };
export const isDep = d => /^(0[1-9]|[1-8]\d|9[0-5]|2[AB]|97[1-46])$/.test(d) && d !== '20';

async function allRows(resource, filter) {
  const page = n => getJson(`${TAB}/${resource}/data/?${filter}&page_size=200&page=${n}`);
  const first = await page(1);
  const pages = Math.min(8, Math.ceil(first.meta.total / 200));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 2)));
  return [first, ...rest].flatMap(p => p.data);
}

// The rent map is a new dataset every year (published in December): the newest one that exists.
async function rentFiles() {
  const now = new Date().getUTCFullYear();
  for (const year of [now, now - 1]) {
    try {
      const d = await getJson(`https://www.data.gouv.fr/api/1/datasets/${RENTS_SLUG}${year}/`);
      const id = re => (d.resources.find(r => r.format === 'csv' && re.test(r.url)) || {}).id;
      const flat = id(/pred-app-mef/i), house = id(/pred-mai-mef/i);
      if (flat && house) return { year, flat, house };
    } catch { /* not published yet */ }
  }
  return RENTS_FALLBACK;
}

const round1 = v => (typeof v === 'number' ? Math.round(v * 10) / 10 : null);
// Rows of the three files -> { '24037': { name, house, house_n, flat, flat_n, rent_house, rent_flat } }. Exported for the tests.
export function mergeFrance(sales, rentFlat, rentHouse) {
  const places = {};
  const get = (code, name) => (places[code] ||= { name });
  for (const r of sales) {
    const p = get(r.code_geo, r.libelle_geo);
    if (r.med_prix_m2_whole_maison > 0) { p.house = r.med_prix_m2_whole_maison; p.house_n = r.nb_ventes_whole_maison; }
    if (r.med_prix_m2_whole_appartement > 0) { p.flat = r.med_prix_m2_whole_appartement; p.flat_n = r.nb_ventes_whole_appartement; }
  }
  for (const [rows, key] of [[rentFlat, 'rent_flat'], [rentHouse, 'rent_house']]) {
    for (const r of rows) if (r.loypredm2 > 0) get(r.INSEE_C, r.LIBGEO)[key] = round1(r.loypredm2);
  }
  return places;
}

async function loadFrance(dep) {
  const rents = await rentFiles();
  const [sales, flat, house] = await Promise.all([
    allRows(DVF, `echelle_geo__exact=commune&code_geo__greater=${dep}${dep.length === 3 ? '00' : '000'}&code_geo__less=${dep}${dep.length === 3 ? '99' : '999'}`),
    allRows(rents.flat, `DEP__exact=${dep}`), allRows(rents.house, `DEP__exact=${dep}`),
  ]);
  const places = Object.values(mergeFrance(sales, flat, house));
  if (!places.length) throw new Error('data.gouv.fr: no communes');
  return { country: 'FR', dep, places, rent_period: String(rents.year), fetched: new Date().toISOString(),
    source: 'Statistiques DVF and Carte des loyers, data.gouv.fr', licence: 'Licence Ouverte 2.0' };
}

// ---- Portugal
const INE = code => `https://www.ine.pt/ine/json_indicador/pindica.jsp?op=2&varcd=${code}&lang=PT`;
// INE's JSON -> { period, rows: { geocod: { name, value } } }, municipalities only (7 characters), all homes together.
export function parseIne(j) {
  const d = Array.isArray(j) && j[0] && j[0].Dados;
  const period = d && Object.keys(d)[0];
  if (!period) return null;
  const rows = {};
  for (const r of d[period]) {
    if (String(r.geocod).length !== 7 || (r.dim_3 && !/^(H1|T)$/.test(r.dim_3))) continue;
    const value = Number(r.valor);
    if (r.valor && value > 0) rows[r.geocod] = { name: r.geodsg, value };
  }
  return { period, rows };
}
export function mergePortugal(sales, rents) {
  const places = Object.entries(sales.rows).map(([code, s]) => ({ name: s.name, all: s.value,
    ...(rents && rents.rows[code] ? { rent_all: round1(rents.rows[code].value) } : {}) }));
  // Two municipalities share a name (Lagoa, Calheta: mainland or Madeira and the Azores): a name alone cannot tell them apart.
  const count = {};
  for (const p of places) count[p.name] = (count[p.name] || 0) + 1;
  return places.filter(p => count[p.name] === 1);
}
// One table, cached by itself: when INE refuses the second request, the prices still work and the next visit asks again.
async function loadIne(code) {
  const table = parseIne(await getJson(INE(code)));
  if (!table || !Object.keys(table.rows).length) throw new Error(`INE Portugal ${code}: unexpected answer`);
  return { ...table, fetched: new Date().toISOString() };
}
async function portugal(ctx, env) {
  const table = code => cachedTrend({ name: `ine-pt-${code}`, load: () => loadIne(code), env, ctx, freshS: FRESH_S });
  const sales = await table('0012234');   // one after the other: INE limits parallel requests
  if (!sales) return null;
  const rents = await table('0014696');
  return { country: 'PT', places: mergePortugal(sales, rents), price_period: sales.period, rent_period: rents ? rents.period : null,
    fetched: sales.fetched, stale: sales.stale, source: 'INE Portugal, indicators 0012234 and 0014696', licence: 'CC BY 4.0' };
}

export function euLocal(ctx, env, country, dep) {
  return country === 'FR'
    ? cachedTrend({ name: `local-FR-${dep}`, load: () => loadFrance(dep), env, ctx, freshS: FRESH_S })
    : portugal(ctx, env);
}
