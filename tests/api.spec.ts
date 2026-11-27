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
  expect(all.count).toBeGreaterThan(200);
  const res = await request.get('/api/listings', {
    params: { type: 'house,apartment', max_price: 400000, min_discount: 10, max_risk: 'medium' },
  });
  const data = await res.json();
  expect(data.count).toBeGreaterThan(0);
  expect(data.count).toBeLessThan(all.count);
  for (const it of data.items) {
    expect(['house', 'apartment']).toContain(it.property_type);
    expect(it.asking_price).toBeLessThanOrEqual(400000);
    expect(it.score).toBeGreaterThanOrEqual(0.10);
    expect(it.risk_level).not.toBe('high');
  }
});

test('EPC filter keeps the chosen labels, land and the minimum area', async ({ request }) => {
  const { items } = await (await request.get('/api/listings', { params: { epc: 'A,B,land', min_area: 55 } })).json();
  expect(items.length).toBeGreaterThan(0);
  for (const it of items) {
    expect(it.property_type === 'land' || ['A', 'B'].includes(it.epc)).toBe(true);
    expect(it.area).toBeGreaterThanOrEqual(55);
  }
  const none = (await (await request.get('/api/listings', { params: { epc: 'none' } })).json()).items;
  for (const it of none) expect(it.epc).toBeNull();
  expect((await request.get('/api/listings?epc=G')).status()).toBe(400);
});

test('real listings are government sales with a source link', async ({ request }) => {
  const { items } = await (await request.get('/api/listings', { params: { source: 'real' } })).json();
  expect(items.length).toBeGreaterThan(0);
  for (const it of items) {
    expect(it.is_sample).toBe(false);
    expect(it.price_kind).toBe('minimum_bid');
    const d = await (await request.get(`/api/listings/${it.id}`)).json();
    expect(d.source_url).toMatch(/^https:\/\/(www\.finimmoweb\.be|vastgoedtransacties\.be)\//);
    expect(d.flags.some((f: any) => f.code === 'public_sale')).toBe(true);
  }
  const samples = (await (await request.get('/api/listings', { params: { source: 'sample' } })).json()).items;
  for (const it of samples) expect(it.is_sample).toBe(true);
  expect((await request.get('/api/listings?source=fake')).status()).toBe(400);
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
