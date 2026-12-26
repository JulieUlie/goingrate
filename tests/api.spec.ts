import { test, expect } from '@playwright/test';
import { LIVE, needs, epcKey, idsOf } from './live-data';
import { parseIpabCsv } from '../worker/it-trend.js';
// @ts-ignore plain JS modules of the Worker
import { parseByCountry } from '../worker/eu-market.js';
// @ts-ignore
import { isDep, mergeFrance, mergePortugal, parseIne } from '../worker/eu-local.js';

test('meta carries the disclaimer, coverage and licences', async ({ request }) => {
  const meta = await (await request.get('/api/meta')).json();
  expect(meta.disclaimer).toContain('not investment');
  expect(meta.provinces).not.toContain('West-Vlaanderen');
  expect(meta.provinces).toHaveLength(4);   // the map; the scorer covers all of Belgium
  expect(meta.counts.municipalities).toBe(223);
  expect((await (await request.get('/api/municipalities')).json())).toHaveLength(223);
  const statbel = meta.sources.find((s: any) => s.id === 'statbel');
  expect(statbel.access).toBe('open');
  expect(statbel.terms).toContain('CC BY 4.0');
  for (const id of ['immoweb', 'zimmo', 'immovlan', 'biddit']) {
    expect(meta.sources.find((s: any) => s.id === id).access).toBe('blocked');
  }
});

test('filters combine and every result respects them', async ({ request }) => {
  const all = await (await request.get('/api/listings')).json();
  expect(all.count, 'no listings at all: the daily collection failed or expired').toBeGreaterThan(0);
  const deals = await (await request.get('/api/listings', {
    params: { type: 'house,apartment', max_price: 600000, min_discount: 10, max_risk: 'medium' },
  })).json();
  // A minimum bid (not comparable) never counts as a discount, whatever its score.
  expect(idsOf(deals.items)).toEqual(idsOf(all.items.filter((i: any) => ['house', 'apartment'].includes(i.property_type)
    && i.asking_price <= 600000 && i.band !== 'not_comparable' && i.score >= 0.10 && i.risk_level !== 'high')));
  expect(deals.count).toBe(deals.items.length);
  if (!LIVE) {
    expect(deals.count).toBeGreaterThan(0);
    expect(deals.count).toBeLessThan(all.count);
  }
  // Limits taken from a listing that is there now, so this combination always finds at least one.
  const one = all.items[0], risks = ['low', 'medium', 'high'];
  const near = await (await request.get('/api/listings', {
    params: { type: one.property_type, max_price: one.asking_price, max_risk: one.risk_level },
  })).json();
  expect(idsOf(near.items)).toContain(one.id);
  expect(idsOf(near.items)).toEqual(idsOf(all.items.filter((i: any) => i.property_type === one.property_type
    && i.asking_price <= one.asking_price && risks.indexOf(i.risk_level) <= risks.indexOf(one.risk_level))));
});

test('EPC filter keeps the chosen labels, land and the minimum area', async ({ request }) => {
  const all = (await (await request.get('/api/listings')).json()).items;
  const { items } = await (await request.get('/api/listings', { params: { epc: 'A,B,land', min_area: 55 } })).json();
  expect(idsOf(items)).toEqual(idsOf(all.filter((i: any) => ['A', 'B', 'land'].includes(epcKey(i))
    && (i.area == null || i.area >= 55))));   // unknown area stays visible
  if (!LIVE) expect(items.length).toBeGreaterThan(0);
  // Every label in the data, one by one: together they return each listing exactly once.
  const keys = [...new Set(all.map(epcKey))] as string[];
  const perLabel = await Promise.all(keys.map(async epc => {
    const found = (await (await request.get('/api/listings', { params: { epc } })).json()).items;
    for (const it of found) expect(epcKey(it)).toBe(epc);
    return found;
  }));
  expect(idsOf(perLabel.flat())).toEqual(idsOf(all));
  expect((await request.get('/api/listings?epc=H')).status()).toBe(400);
  expect((await request.get('/api/listings?epc=A%2B%2B')).status()).toBe(200);
});

test('government listings are minimum bids with a source link', async ({ request }) => {
  const { items } = await (await request.get('/api/listings')).json();
  for (const it of items) expect(it.is_sample).toBe(false);
  const gov = items.filter((i: any) => /Finimmoweb|Vastgoedtransacties/.test(i.source_name || ''));
  needs(gov, 'government sale');
  for (const it of gov) {
    expect(it.is_sample).toBe(false);
    expect(it.price_kind).toBe('minimum_bid');
    expect(it.band).toBe('not_comparable');
    const d = await (await request.get(`/api/listings/${it.id}`)).json();
    expect(d.source_url).toMatch(/^https:\/\/(www\.finimmoweb\.be|vastgoedtransacties\.be)\//);
    expect(d.flags.some((f: any) => f.code === 'public_sale')).toBe(true);
  }
});

test('bbox limits results to the box', async ({ request }) => {
  const all = (await (await request.get('/api/listings')).json()).items;
  const antwerp = [4.3, 51.15, 4.5, 51.3];
  const one = all[0], nearOne = [one.lon - 0.05, one.lat - 0.05, one.lon + 0.05, one.lat + 0.05];
  for (const box of [antwerp, nearOne]) {
    const { items } = await (await request.get('/api/listings', { params: { bbox: box.join(',') } })).json();
    expect(idsOf(items)).toEqual(idsOf(all.filter((i: any) =>
      i.lon >= box[0] && i.lat >= box[1] && i.lon <= box[2] && i.lat <= box[3])));
    if (box === nearOne) expect(idsOf(items)).toContain(one.id);
    else if (!LIVE) expect(items.length).toBeGreaterThan(0);
  }
});

test('no listing is shown under the going rate without flags', async ({ request }) => {
  const all = (await (await request.get('/api/listings')).json()).items;
  const { items } = await (await request.get('/api/listings', { params: { band: 'under' } })).json();
  expect(idsOf(items)).toEqual(idsOf(all.filter((i: any) => i.band === 'under')));
  needs(items, 'listing under the going rate');
  for (const it of items) expect(it.flag_count).toBeGreaterThan(0);
});

test('listing detail explains the score and the costs', async ({ request }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const { items } = await (await request.get('/api/listings', { params: { band: 'fair', type: 'house' } })).json();
  const d = await (await request.get(`/api/listings/${items[0].id}`)).json();
  expect(d.expected_price).toBeGreaterThan(0);
  expect(d.score).toBeCloseTo((d.expected_price - d.asking_price) / d.expected_price, 3);
  expect(d.explanation.source).toBe('statbel');
  expect(d.costs.scenarios.map((s: any) => s.rate)).toEqual([0.12, 0.02]);
});

test('bad input gives clear errors', async ({ request }) => {
  expect((await request.get('/api/listings?max_risk=extreme')).status()).toBe(400);
  expect((await request.get('/api/listings?min_price=cheap')).status()).toBe(400);
  expect((await request.get('/api/listings?bbox=1,2,3')).status()).toBe(400);
  expect((await request.get('/api/listings/NOPE')).status()).toBe(404);
  expect((await request.post('/api/listings')).status()).toBe(405);
});

test('source filter takes a list of source ids; unknown ids match nothing', async ({ request }) => {
  const all = await (await request.get('/api/listings')).json();
  for (const it of all.items) expect(typeof it.source).toBe('string');
  const ids = [...new Set(all.items.map((i: any) => i.source))] as string[];
  if (!LIVE) expect(ids).toEqual(expect.arrayContaining(['finimmoweb', 'vastgoedtransacties']));
  const on = (i: any, ids: string[]) => ids.includes(i.source) || i.also_on_sources.some((s: string) => ids.includes(s));
  // Each source that has listings now, and a list of two.
  for (const list of [...ids.map(id => [id]), ['finimmoweb', 'vastgoedtransacties']]) {
    const got = await (await request.get('/api/listings', { params: { source: list.join(',') } })).json();
    expect(idsOf(got.items), list.join(',')).toEqual(idsOf(all.items.filter((i: any) => on(i, list))));
    expect(got.count).toBe(got.items.length);
  }
  const none = await request.get('/api/listings', { params: { source: 'no-such-source' } });
  expect(none.status()).toBe(200);
  expect((await none.json()).count).toBe(0);
  // An unknown id next to a real one, combined with a label that source has.
  const one = all.items.find((i: any) => i.source === 'finimmoweb') || all.items[0];
  const mixed = await (await request.get('/api/listings', { params: { source: `no-such-source,${one.source}`, epc: epcKey(one) } })).json();
  expect(idsOf(mixed.items)).toContain(one.id);
  expect(idsOf(mixed.items)).toEqual(idsOf(all.items.filter((i: any) => on(i, [one.source]) && epcKey(i) === epcKey(one))));
});

test('meta lists the listing sources, the blocked ones and the collection report', async ({ request }) => {
  const meta = await (await request.get('/api/meta')).json();
  const listing = meta.sources.filter((s: any) => s.access === 'open' && ['government', 'municipal', 'housing', 'agency'].includes(s.kind));
  expect(listing.map((s: any) => s.id)).toEqual(expect.arrayContaining(['finimmoweb', 'vastgoedtransacties']));
  for (const s of meta.sources.filter((x: any) => x.access === 'blocked')) expect(s.terms.length).toBeGreaterThan(10);
  expect(Array.isArray(meta.etl)).toBe(true);
  expect(meta.real_refreshed).toBeTruthy();
});

test('meta counts the live listings and says when they were collected', async ({ request }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const meta = await (await request.get('/api/meta')).json();
  const { count } = await (await request.get('/api/listings')).json();
  expect(meta.counts.real).toBe(count);
  expect(meta.counts.listings).toBe(count);
  expect(meta.live_status).toBe('ok');
  expect(meta.real_refreshed).toBe('2026-11-27T10:00:00+00:00');
  expect(meta.etl).toEqual([]);
});

test('a source list of only commas is no filter', async ({ request }) => {
  const all = (await (await request.get('/api/listings')).json()).count;
  for (const source of [',', ' , ,']) {
    expect((await (await request.get('/api/listings', { params: { source } })).json()).count).toBe(all);
  }
});

test('a listing merged from two sources counts for both', async ({ request }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const { items } = await (await request.get('/api/listings')).json();
  const twin = items.find((i: any) => i.id === 'VT-tweeling');
  expect(twin.source).toBe('vastgoedtransacties');
  expect(twin.also_on_sources).toEqual(['finimmoweb']);
  for (const it of items.filter((i: any) => i.id !== 'VT-tweeling')) expect(it.also_on_sources).toEqual([]);
  for (const source of ['finimmoweb', 'vastgoedtransacties']) {
    const ids = (await (await request.get('/api/listings', { params: { source } })).json()).items.map((i: any) => i.id);
    expect(ids).toContain('VT-tweeling');
  }
  const testIds = (await (await request.get('/api/listings', { params: { source: 'test' } })).json()).items.map((i: any) => i.id);
  expect(testIds).not.toContain('VT-tweeling');
  const d = await (await request.get('/api/listings/VT-tweeling')).json();
  expect(d.also_on[0].source_url).toMatch(/^https:\/\/www\.finimmoweb\.be\//);
});

test('/api/score accepts a regulated price', async ({ request }) => {
  const base = { property_type: 'apartment', asking_price: 180000, nis: '11002', living_area: 80, epc: 'B' };
  const res = await request.post('/api/score', { data: { ...base, price_kind: 'regulated' } });
  expect(res.status()).toBe(200);
  expect((await res.json()).covered).toBe(true);
  expect((await request.post('/api/score', { data: { ...base, price_kind: 'bargain' } })).status()).toBe(400);
});

// Spain: the INE regional trend, read live from INE (so it stays current). With INE down and no
// copy yet, the API says so (503) instead of making up numbers.
test('Spanish trend: the latest INE quarter per region, with source and licence', async ({ request }) => {
  const res = await request.get('/api/es/trend');
  if (res.status() === 503) {
    expect((await res.json()).detail).toMatch(/INE/);
    return;
  }
  expect(res.status()).toBe(200);
  const d = await res.json();
  expect(d.licence).toBe('CC BY 4.0');
  expect(d.source).toMatch(/INE/);
  expect(d.period.quarter).toBeGreaterThanOrEqual(1);
  expect(d.period.quarter).toBeLessThanOrEqual(4);
  // Current: no older than about 9 months before today (INE publishes a quarter about 2.5 months after it ends).
  const end = new Date(Date.UTC(d.period.year, d.period.quarter * 3, 1));
  expect(Date.now() - end.getTime()).toBeLessThan(270 * 86400e3);
  expect(typeof d.regions.ES.annual).toBe('number');
  expect(Object.keys(d.regions).length).toBeGreaterThanOrEqual(18);
});

// ISTAT publishes a quarter for Italy first and for the areas months later (seen on 22 Dec 2026).
test('Italian trend keeps every area when ISTAT has only the national figure for the newest quarter', () => {
  const areas = ['ITC', 'ITD', 'ITE', 'ITFG', 'ITE43', 'ITC45', 'ITC11'];
  const csv = (rows: [string, string, number][]) => ['DATAFLOW,FREQ,REF_AREA,DATA_TYPE,MEASURE,PURCHASES_DWELLINGS,TIME_PERIOD,OBS_VALUE',
    ...rows.map(([area, time, v]) => `X,Q,${area},105,7,ALL,${time},${v}`)].join('\r\n');
  const quarter = (time: string, v: number) => areas.map(a => [a, time, v] as [string, string, number]);

  const early = parseIpabCsv(csv([['IT', '2026-Q2', 2], ['IT', '2026-Q3', 3], ...quarter('2026-Q1', 1), ...quarter('2026-Q2', 5)]))!;
  expect(early.period).toEqual({ year: 2026, quarter: 2 });
  expect(Object.keys(early.areas).sort()).toEqual(['CE', 'IT', 'MILANO', 'NE', 'NW', 'ROMA', 'SI', 'TORINO']);
  expect(early.areas.IT.annual).toBe(2);        // the same quarter as the areas it is compared with
  expect(early.areas.MILANO.annual).toBe(5);

  // Once the areas are out too, the newest quarter wins, also across a new year.
  const full = parseIpabCsv(csv([['IT', '2026-Q4', 2], ['IT', '2027-Q1', 3], ...quarter('2026-Q4', 4), ...quarter('2027-Q1', 6)]))!;
  expect(full.period).toEqual({ year: 2027, quarter: 1 });
  expect(full.areas.ROMA.annual).toBe(6);
  expect(parseIpabCsv(csv(quarter('2026-Q2', 5)))).toBeNull();   // no national figure to compare with
});

// Italy: the ISTAT house price index (IPAB) per macro-area and for Rome, Milan and Turin, read live.
test('Italian trend: the latest ISTAT quarter for Italy, its macro-areas and three cities', async ({ request }) => {
  test.setTimeout(75_000);   // with no stored copy the API itself waits up to 45 s for ISTAT
  const res = await request.get('/api/it/trend', { timeout: 60_000 });
  if (res.status() === 503) {
    expect((await res.json()).detail).toMatch(/ISTAT/);
    return;
  }
  expect(res.status()).toBe(200);
  const d = await res.json();
  expect(d.licence).toBe('CC BY 4.0');
  expect(d.source).toMatch(/ISTAT/);
  const end = new Date(Date.UTC(d.period.year, d.period.quarter * 3, 1));
  expect(Date.now() - end.getTime()).toBeLessThan(270 * 86400e3);
  for (const k of ['IT', 'NW', 'NE', 'CE', 'SI', 'ROMA', 'MILANO', 'TORINO']) expect(typeof d.areas[k].annual, k).toBe('number');
});

// The other euro countries: Eurostat per country, official local prices and rents for France and Portugal. Invented values.
test('Eurostat answer: the newest period each country has; Greece is EL; no figure, no country', () => {
  const j = { id: ['freq', 'geo', 'time'], size: [1, 3, 2], value: { 0: 5, 1: 4, 2: 1, 5: 7 },
    dimension: { geo: { category: { index: { EU27_2020: 0, FR: 1, EL: 2 } } }, time: { category: { index: { '2026-Q1': 0, '2026-Q2': 1 } } } } };
  expect(parseByCountry(j)).toEqual({ EU: { annual: 4, period: '2026-Q2' }, FR: { annual: 1, period: '2026-Q1' }, GR: { annual: 7, period: '2026-Q2' } });
});

test('France: sales and rents of a commune come together; missing medians stay missing', () => {
  const places = mergeFrance([{ code_geo: '24999', libelle_geo: 'Saint-Fictif', med_prix_m2_whole_maison: 2000, nb_ventes_whole_maison: 20, med_prix_m2_whole_appartement: null }],
    [{ INSEE_C: '24999', LIBGEO: 'Saint-Fictif', loypredm2: 12.46 }], [{ INSEE_C: '24998', LIBGEO: 'Ailleurs', loypredm2: 8 }]);
  expect(places).toEqual({ 24999: { name: 'Saint-Fictif', house: 2000, house_n: 20, rent_flat: 12.5 }, 24998: { name: 'Ailleurs', rent_house: 8 } });
  for (const d of ['01', '24', '2A', '95', '974']) expect(isDep(d), d).toBe(true);
  for (const d of ['00', '20', '96', '99', '2C', '975', '24&x=1', '']) expect(isDep(d), d).toBe(false);
});

test('Portugal: municipalities only, all homes together; a name used twice is left out', () => {
  const row = (geocod: string, geodsg: string, valor: string, dim_3 = 'H1') => ({ geocod, geodsg, valor, dim_3 });
  const sales = parseIne([{ Dados: { 'P1': [row('PT', 'Portugal', '1900'), row('11D0401', 'Vila', '800'), row('11D0401', 'Vila', '700', 'H12'),
    row('1500806', 'Lagoa', '3000'), row('2004201', 'Lagoa', '1200'), row('11D0402', 'Sem valor', '')] } }])!;
  expect(mergePortugal(sales, { period: 'P1', rows: { '11D0401': { name: 'Vila', value: 5.04 } } })).toEqual([{ name: 'Vila', all: 800, rent_all: 5 }]);
  expect(parseIne([{}])).toBeNull();
});

test('EU market and local routes: only known countries and departments; live figures or an honest 503', async ({ request }) => {
  test.setTimeout(75_000);
  for (const u of ['eu/market?country=XX', 'eu/market', 'eu/local?country=DE', 'eu/local?country=FR', 'eu/local?country=FR&dep=99', 'abroad/costs?country=US']) {
    expect((await request.get('/api/' + u)).status(), u).toBe(400);
  }
  const [m, fr] = await Promise.all([request.get('/api/eu/market?country=PT', { timeout: 60_000 }), request.get('/api/eu/local?country=FR&dep=24', { timeout: 60_000 })]);
  if (m.status() !== 503) {
    const d = await m.json();
    expect(typeof d.price.annual).toBe('number');
    expect(typeof d.rent.annual).toBe('number');
    expect(d.source).toMatch(/Eurostat/);
  }
  if (fr.status() !== 503) {
    const d = await fr.json();
    expect(d.licence).toMatch(/Licence Ouverte/);
    const b = d.places.find((p: { name: string }) => p.name === 'Bergerac');
    expect(b.house).toBeGreaterThan(300);
    expect(b.rent_house).toBeGreaterThan(2);
  }
});
