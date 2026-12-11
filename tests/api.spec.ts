import { test, expect } from '@playwright/test';

test('meta carries the disclaimer, coverage and licences', async ({ request }) => {
  const meta = await (await request.get('/api/meta')).json();
  expect(meta.disclaimer).toContain('not investment');
  expect(meta.provinces).not.toContain('West-Vlaanderen');
  expect(meta.provinces).toHaveLength(4);
  const statbel = meta.sources.find((s: any) => s.id === 'statbel');
  expect(statbel.access).toBe('open');
  expect(statbel.terms).toContain('CC BY 4.0');
  for (const id of ['immoweb', 'zimmo', 'immovlan', 'biddit']) {
    expect(meta.sources.find((s: any) => s.id === id).access).toBe('blocked');
  }
});

test('filters combine and every result respects them', async ({ request }) => {
  const all = await (await request.get('/api/listings')).json();
  expect(all.count).toBeGreaterThan(5);
  const res = await request.get('/api/listings', {
    params: { type: 'house,apartment', max_price: 600000, min_discount: 10, max_risk: 'medium' },
  });
  const data = await res.json();
  expect(data.count).toBeGreaterThan(0);
  expect(data.count).toBeLessThan(all.count);
  for (const it of data.items) {
    expect(['house', 'apartment']).toContain(it.property_type);
    expect(it.asking_price).toBeLessThanOrEqual(600000);
    expect(it.score).toBeGreaterThanOrEqual(0.10);
    expect(it.risk_level).not.toBe('high');
  }
});

test('EPC filter keeps the chosen labels, land and the minimum area', async ({ request }) => {
  const { items } = await (await request.get('/api/listings', { params: { epc: 'A,B,land', min_area: 55 } })).json();
  expect(items.length).toBeGreaterThan(0);
  for (const it of items) {
    expect(it.property_type === 'land' || ['A', 'B'].includes(it.epc)).toBe(true);
    if (it.area != null) expect(it.area).toBeGreaterThanOrEqual(55);   // unknown area stays visible
  }
  const none = (await (await request.get('/api/listings', { params: { epc: 'none' } })).json()).items;
  for (const it of none) expect(it.epc).toBeNull();
  expect((await request.get('/api/listings?epc=H')).status()).toBe(400);
  expect((await request.get('/api/listings?epc=A%2B%2B')).status()).toBe(200);
});

test('government listings are minimum bids with a source link', async ({ request }) => {
  const { items } = await (await request.get('/api/listings')).json();
  const gov = items.filter((i: any) => /Finimmoweb|Vastgoedtransacties/.test(i.source_name || ''));
  expect(gov.length).toBeGreaterThan(0);
  for (const it of gov) {
    expect(it.is_sample).toBe(false);
    expect(it.price_kind).toBe('minimum_bid');
    expect(it.band).toBe('not_comparable');
    const d = await (await request.get(`/api/listings/${it.id}`)).json();
    expect(d.source_url).toMatch(/^https:\/\/(www\.finimmoweb\.be|vastgoedtransacties\.be)\//);
    expect(d.flags.some((f: any) => f.code === 'public_sale')).toBe(true);
  }
  for (const it of items) expect(it.is_sample).toBe(false);
});

test('bbox limits results to the box', async ({ request }) => {
  const box = [4.3, 51.15, 4.5, 51.3];                    // around Antwerp
  const { items } = await (await request.get('/api/listings', { params: { bbox: box.join(',') } })).json();
  expect(items.length).toBeGreaterThan(0);
  for (const it of items) {
    expect(it.lon).toBeGreaterThanOrEqual(box[0]);
    expect(it.lat).toBeLessThanOrEqual(box[3]);
  }
});

test('no listing is shown under the going rate without flags', async ({ request }) => {
  const { items } = await (await request.get('/api/listings', { params: { band: 'under' } })).json();
  expect(items.length).toBeGreaterThan(0);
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
  expect(ids).toEqual(expect.arrayContaining(['finimmoweb', 'vastgoedtransacties']));
  const on = (i: any, ids: string[]) => ids.includes(i.source) || i.also_on_sources.some((s: string) => ids.includes(s));
  const fi = await (await request.get('/api/listings', { params: { source: 'finimmoweb' } })).json();
  expect(fi.count).toBe(all.items.filter((i: any) => on(i, ['finimmoweb'])).length);
  expect(fi.count).toBeGreaterThan(0);
  for (const it of fi.items) expect(on(it, ['finimmoweb'])).toBe(true);
  const gov = await (await request.get('/api/listings', { params: { source: 'finimmoweb,vastgoedtransacties' } })).json();
  expect(gov.count).toBe(all.items.filter((i: any) => on(i, ['finimmoweb', 'vastgoedtransacties'])).length);
  const none = await request.get('/api/listings', { params: { source: 'no-such-source' } });
  expect(none.status()).toBe(200);
  expect((await none.json()).count).toBe(0);
  const mixed = await (await request.get('/api/listings', { params: { source: 'no-such-source,finimmoweb', epc: 'C' } })).json();
  expect(mixed.count).toBeGreaterThan(0);
  for (const it of mixed.items) expect(it.source).toBe('finimmoweb');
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

// Italy: the ISTAT house price index (IPAB) per macro-area and for Rome, Milan and Turin, read live.
test('Italian trend: the latest ISTAT quarter for Italy, its macro-areas and three cities', async ({ request }) => {
  const res = await request.get('/api/it/trend');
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
