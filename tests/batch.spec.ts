// POST /api/score/batch: up to 60 /api/score requests at once (used by the extension on search pages).
import { test, expect } from '@playwright/test';

const item = (over: Record<string, unknown> = {}) => ({ nis: '11002', property_type: 'house', asking_price: 300000, living_area: 150, ...over });

test.describe('/api/score/batch', () => {
  test('happy path with nis: keys come back as-is, same score as /api/score, CORS and no-store', async ({ request }) => {
    const res = await request.post('/api/score/batch', { data: { items: [item({ key: 'a' }), item({ key: 'b', asking_price: 900000 }), item()] } });
    expect(res.status()).toBe(200);
    expect(res.headers()['access-control-allow-origin']).toBe('*');
    expect(res.headers()['cache-control']).toBe('no-store');
    const { results } = await res.json();
    expect(results.map((r: any) => r.key)).toEqual(['a', 'b', null]);
    const single = await (await request.post('/api/score', { data: item() })).json();
    for (const k of ['band', 'score', 'expected_price', 'confidence']) expect(results[0][k], k).toEqual(single[k]);
    expect(results[0].municipality.name).toBe('Antwerpen');
    expect(results[0].location_precision).toBe('municipality');
    expect(results[1].score).toBeLessThan(results[0].score);
  });

  test('v20: search results get the same monthly repayment as /api/score (saved with the estimate)', async ({ request }) => {
    const { results } = await (await request.post('/api/score/batch', { data: { items: [item({ key: 'a' })] } })).json();
    const single = await (await request.post('/api/score', { data: item() })).json();
    const pay = (r: any) => r.costs.extra.items.find((i: any) => i.key === 'mortgage_payment');
    test.skip(!pay(single), 'ECB not reachable');
    expect(pay(results[0])).toMatchObject({ amount: pay(single).amount, rate_pct: pay(single).rate_pct });
    expect(results[0].costs.extra.monthly_total).toBe(single.costs.extra.monthly_total);
  });
  test('bad items get a per-item error, the others are still scored', async ({ request }) => {
    const res = await request.post('/api/score/batch', { data: { items: [
      item({ key: 'ok' }), item({ key: 'price', asking_price: 'cheap' }), item({ key: 'extra', url: 'https://example.test/x' }),
      'not an object', item({ key: 42 }), item({ key: 'out', nis: '01000' }),
    ] } });
    expect(res.status()).toBe(200);
    const { results } = await res.json();
    expect(results).toHaveLength(6);
    expect(results[0].covered).toBe(true);
    expect(results[1]).toEqual({ key: 'price', error: 'asking_price must be a number', status: 400 });
    expect(results[2]).toEqual({ key: 'extra', error: 'unknown field: url', status: 400 });
    expect(results[3]).toMatchObject({ key: null, status: 400 });
    expect(results[4]).toMatchObject({ key: null, status: 400 });
    expect(results[5]).toEqual({ key: 'out', covered: false, reason: 'Not a postcode of a Belgian municipality.' });
  });

  test('limits: 61 items, empty list, unknown top-level fields, too-large body, wrong method', async ({ request }) => {
    const many = Array.from({ length: 61 }, (_, i) => item({ key: `k${i}` }));
    const tooMany = await request.post('/api/score/batch', { data: { items: many } });
    expect([400, 413]).toContain(tooMany.status());
    expect(typeof (await tooMany.json()).detail).toBe('string');
    expect((await request.post('/api/score/batch', { data: { items: many.slice(0, 60) } })).status()).toBe(200);
    expect((await request.post('/api/score/batch', { data: { items: [] } })).status()).toBe(400);
    expect((await request.post('/api/score/batch', { data: [item()] })).status()).toBe(400);
    expect((await request.post('/api/score/batch', { data: { items: [item()], page: 'x' } })).status()).toBe(400);
    const huge = await request.post('/api/score/batch', { data: { items: [item({ description: 'x'.repeat(70000) })] } });
    expect(huge.status()).toBe(413);
    expect((await request.get('/api/score/batch')).status()).toBe(405);
    const pre = await request.fetch('/api/score/batch', { method: 'OPTIONS', headers: { origin: 'https://www.immoweb.be', 'access-control-request-method': 'POST' } });
    expect(pre.status()).toBe(204);
  });

  test('postcodes (live geocoder): one lookup per postcode, municipality precision, no street lookup', async ({ request }) => {
    const up = await fetch('https://geo.api.vlaanderen.be/geolocation/v4/Location?q=9000&c=1', {
      headers: { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)' },
      signal: AbortSignal.timeout(8000),
    }).then(r => r.ok).catch(() => false);
    test.skip(!up, 'Digitaal Vlaanderen geocoder unreachable (offline?)');
    const g = { postcode: '9000', locality: 'Gent', property_type: 'apartment', living_area: 80 };
    const items = [
      { key: 'g1', ...g, asking_price: 250000 }, { key: 'g2', ...g, asking_price: 260000, street: 'Veldstraat', number: '10' },
      { key: 'g3', ...g, asking_price: 270000 }, { key: 'l1', postcode: '3001', locality: 'Heverlee', property_type: 'house', asking_price: 400000 },
      { key: 'b1', postcode: '8000', locality: 'Brugge', property_type: 'house', asking_price: 300000 },
    ];
    const { results } = await (await request.post('/api/score/batch', { data: { items } })).json();
    for (const r of results.slice(0, 3)) {
      expect(r.municipality.nis).toBe('44021');
      expect(r.location_precision).toBe('municipality');
      expect(r.geocoded.precision).toBe('municipality');
    }
    // The same postcode resolves to the same point: it was looked up once, without the street.
    expect(results[1].lat).toBe(results[0].lat);
    expect(results[2].lon).toBe(results[0].lon);
    expect(results[3].municipality.name).toBe('Leuven');
    expect(results[4]).toMatchObject({ key: 'b1', covered: true, municipality: { nis: '31005', region: 'flanders', map: false } });
  });
});
