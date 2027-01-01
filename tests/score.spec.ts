import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { scoreListing } from '../worker/score.js';
import { parsePage, parseRates, propertyTax } from '../worker/ov-rates.js';

// JS port of the Python scorer (worker/score.js) and the /api/score endpoint for the extension.
const read = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const readText = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const model = read('../worker/model.json');
const parity = read('./fixtures/parity.json');

const codes = (flags: any[]) => flags.map(f => `${f.code}:${f.level}`);

test.describe('parity with the Python scorer', () => {
  for (const c of parity.cases) {
    test(`case ${c.listing.id} (${c.listing.property_type})`, () => {
      const js = scoreListing(c.listing, model, parity.now);
      const py = c.result;
      for (const k of ['listing_id', 'band', 'strong', 'comparable_reason', 'confidence', 'risk_level']) {
        expect(js[k], k).toEqual(py[k]);
      }
      for (const k of ['expected_price', 'expected_sold']) {
        if (py[k] === null) expect(js[k], k).toBeNull();
        else expect(Math.abs(js[k] - py[k]), k).toBeLessThanOrEqual(1);
      }
      if (py.score === null) expect(js.score).toBeNull();
      else expect(Math.abs(js.score - py.score)).toBeLessThanOrEqual(0.0005);
      expect(codes(js.flags)).toEqual(codes(py.flags));
      expect(js.flags).toEqual(py.flags);                              // same titles and details too
      expect(js.costs.basis).toBe(py.costs.basis);
      expect(js.costs.scenarios.map((s: any) => s.key)).toEqual(py.costs.scenarios.map((s: any) => s.key));
      js.costs.scenarios.forEach((s: any, i: number) => {
        expect(Math.abs(s.total - py.costs.scenarios[i].total)).toBeLessThanOrEqual(1);
      });
      expect(js.costs.note).toBe(py.costs.note);
      expect(js.costs.scenarios.map((s: any) => s.label)).toEqual(py.costs.scenarios.map((s: any) => s.label));
      // extra costs (mortgage duty, renovation obligation, energy): same items, texts and amounts (±1)
      const je = js.costs.extra, pe = py.costs.extra;
      expect(je.items.map((i: any) => [i.key, i.period, i.label, i.basis])).toEqual(pe.items.map((i: any) => [i.key, i.period, i.label, i.basis]));
      je.items.forEach((i: any, n: number) => expect(Math.abs(i.amount - pe.items[n].amount), i.key).toBeLessThanOrEqual(1));
      expect(je.not_included).toEqual(pe.not_included);
      expect(je.all_in?.scenario).toEqual(pe.all_in?.scenario);
      if (pe.all_in) expect(Math.abs(je.all_in.total - pe.all_in.total)).toBeLessThanOrEqual(2);
      expect(Object.keys(js)).toEqual(Object.keys(py));
    });
  }

  test('a missing baseline is not comparable, like Python', () => {
    const muni = model.municipalities.find((m: any) => m.nis === '12025');
    const { land, apartment, ...rest } = muni;
    const thin = { ...model, municipalities: [rest] };
    const r = scoreListing({ id: 'X', property_type: 'land', nis: '12025', asking_price: 220000, plot_area: 650,
      zoning: 'residential' }, thin, parity.now);
    expect(r.band).toBe('not_comparable');
    expect(r.comparable_reason).toBe('Statbel publishes no current building-land prices, so there is no going rate for land.');
    expect(r.expected_price).toBeNull();
    expect(r.score).toBeNull();
    expect(r.confidence).toBe('low');
    expect(codes(r.flags)).toEqual(['flood:low', 'thin_data:low']);
    expect(r.costs.scenarios.map((s: any) => s.key)).toEqual(['duties_standard']);
    expect(r.explanation).toEqual({});
    const flat = scoreListing({ id: 'Z', property_type: 'apartment', nis: '12025', asking_price: 200000, living_area: 80,
      epc: 'B', zoning: 'residential' }, thin, parity.now);
    expect(flat.comparable_reason).toBe('No price data for this municipality and type.');
    // another reason wins over the missing baseline
    const agri = scoreListing({ id: 'Y', property_type: 'land', nis: '12025', asking_price: 60000, plot_area: 700,
      zoning: 'agricultural' }, thin, parity.now);
    expect(agri.comparable_reason).toBe('Zoned as agricultural area: building-land prices do not apply.');
  });
});

test.describe('regulated (social / affordable-housing) prices', () => {
  test('never comparable, flagged, costs on the price itself', () => {
    const base = { id: 'R', property_type: 'apartment', nis: '11002', living_area: 85, epc: 'B', zoning: 'residential',
      flood_p: 'A', flood_g: 'A' };
    const market = scoreListing({ ...base, asking_price: 1 }, model, parity.now).expected_price;
    for (const sale_type of ['private', 'auction']) {
      const price = Math.round(market * 0.6);
      const r = scoreListing({ ...base, sale_type, price_kind: 'regulated', asking_price: price }, model, parity.now);
      expect(r.band).toBe('not_comparable');
      expect(r.comparable_reason).toBe('Social or affordable-housing sale with buyer conditions and a regulated price: '
        + 'not comparable with market sales.');
      const flag = r.flags.find((f: any) => f.code === 'regulated');
      expect(flag).toEqual({ code: 'regulated', level: 'medium', title: 'Buyer conditions apply',
        detail: 'Sold under social or affordable-housing rules (income, ownership or local-ties conditions). '
          + 'The price is regulated and not a market price.' });
      expect(r.flags.some((f: any) => ['low_price', 'scam', 'checked'].includes(f.code))).toBe(false);
      expect(r.costs.basis).toBe('asking');
    }
  });
});

test.describe('/api/score', () => {
  const p1 = { nis: '11002', property_type: 'house', asking_price: 300000, living_area: 150, plot_area: 300, facades: 2,
    epc: 'C', build_year: 1998, zoning: 'residential', flood_p: 'A', flood_g: 'A', location_precision: 'address' };

  test('with nis: same score by GET and POST, CORS and no-store', async ({ request }) => {
    const get = await request.get('/api/score', { params: p1 });
    expect(get.status()).toBe(200);
    expect(get.headers()['access-control-allow-origin']).toBe('*');
    expect(get.headers()['cache-control']).toBe('no-store');
    const g = await get.json();
    expect(g.covered).toBe(true);
    expect(g.municipality).toEqual({ nis: '11002', name: 'Antwerpen', province: 'Antwerpen' });
    const local = scoreListing({ ...p1, id: null }, model, new Date());
    expect(g.band).toBe(local.band);
    expect(g.score).toBe(local.score);
    expect(g.expected_price).toBe(local.expected_price);
    expect(codes(g.flags)).toEqual(codes(local.flags));
    expect(g.costs.scenarios.length).toBe(2);
    expect(g.explanation.key).toBe('house_23');

    const post = await request.post('/api/score', { data: p1 });
    expect(post.status()).toBe(200);
    expect(post.headers()['access-control-allow-origin']).toBe('*');
    const b = await post.json();
    for (const k of ['band', 'score', 'expected_price', 'expected_sold', 'risk_level', 'flags', 'costs']) expect(b[k], k).toEqual(g[k]);
  });

  test('EPC keeps the full Immoweb scale (A++ ... G); G carries the renovation flag; no address means an approximate location', async ({ request }) => {
    const base = { nis: '24062', property_type: 'apartment', asking_price: 250000, living_area: 85, zoning: 'residential' };
    const aa = await (await request.get('/api/score', { params: { ...base, epc: 'A++' } })).json();
    const a = await (await request.get('/api/score', { params: { ...base, epc: 'a' } })).json();
    expect(aa.explanation.adjustments.epc).toBeGreaterThan(a.explanation.adjustments.epc);
    expect(aa.score).not.toBe(a.score);
    const g = await (await request.post('/api/score', { data: { ...base, epc: 'G' } })).json();
    expect(g.flags.find((f: any) => f.code === 'renovation').title).toBe('Renovation obligation (EPC G)');
    expect(g.location_precision).toBe('municipality');
    expect(codes(g.flags)).toContain('location:low');
  });

  test('auction with a deadline: starting bid is not comparable, costs on the going rate', async ({ request }) => {
    const deadline = new Date(Date.now() + 5 * 86400000).toISOString();
    const r = await (await request.post('/api/score', { data: { nis: '44021', property_type: 'house', asking_price: 150000,
      living_area: 140, facades: 3, sale_type: 'auction', auction_phase: 'bidding', deadline } })).json();
    expect(r.band).toBe('not_comparable');
    expect(r.comparable_reason).toBe('Starting price of a public sale or auction, not a selling price: bidding usually ends higher.');
    expect(r.costs.basis).toBe('expected');
    expect(r.costs.scenarios[0].key).toBe('public_sale');
    const auction = r.flags.find((f: any) => f.code === 'auction');
    expect(auction.title).toBe('Online auction (bidding)');
    expect(auction.detail).toMatch(/Bidding ends .* \(in 5 days\)\./);
  });

  test('auction without a phase or with a starting bid is not comparable; a closed one is', async ({ request }) => {
    const base = { nis: '44021', property_type: 'house', asking_price: 300000, living_area: 140, facades: 3, sale_type: 'auction' };
    const reason = 'Starting price of a public sale or auction, not a selling price: bidding usually ends higher.';
    const noPhase = await (await request.get('/api/score', { params: base })).json();
    expect(noPhase.comparable_reason).toBe(reason);
    // no phase: a generic public-sale flag, not the Biddit rules (8 days, 5-minute extension, ...)
    const generic = noPhase.flags.find((f: any) => f.code === 'auction');
    expect(generic).toEqual({ code: 'auction', level: 'medium', title: 'Public sale',
      detail: 'Sold at a public sale (notary or online auction). The price shown is a starting price; the final price is usually '
        + 'higher. Read the sale conditions: bids are binding and costs are higher than for a private sale.' });
    const starting = await (await request.get('/api/score', { params: { ...base, auction_phase: 'closed', price_kind: 'starting_bid' } })).json();
    expect(starting.comparable_reason).toBe(reason);
    const closed = await (await request.get('/api/score', { params: { ...base, auction_phase: 'closed' } })).json();
    expect(closed.comparable_reason).toBeNull();
    expect(['under', 'fair', 'over']).toContain(closed.band);
    const biddit = closed.flags.find((f: any) => f.code === 'auction');
    expect(biddit.title).toBe('Online auction (closed)');
    expect(biddit.detail).toContain('extends it by 5 minutes');
  });

  test('a private listing with a starting price (Immoweb interactive sale) is not comparable', async ({ request }) => {
    const base = { nis: '44021', property_type: 'house', asking_price: 150000, living_area: 140, facades: 3, price_kind: 'starting_bid' };
    const r = await (await request.post('/api/score', { data: base })).json();
    expect(r.band).toBe('not_comparable');
    expect(r.comparable_reason).toBe('Starting price of a public sale or auction, not a selling price: bidding usually ends higher.');
    expect(r.flags.map((f: any) => f.code)).not.toContain('auction');
    // private-sale costs (12 % / 2 % + notary), on the going rate because it is above the starting price
    expect(r.costs.scenarios.map((s: any) => s.key)).toEqual(['duties_standard', 'duties_own_home']);
    expect(r.costs.basis).toBe('expected');
    expect(r.costs.price).toBe(r.expected_price);
    const high = await (await request.post('/api/score', { data: { ...base, asking_price: 2000000 } })).json();
    expect(high.band).toBe('not_comparable');
    expect(high.costs.basis).toBe('asking');
    expect(high.costs.price).toBe(2000000);
  });

  test('with postcode 9000 Gent (live geocoder)', async ({ request }) => {
    const up = await fetch('https://geo.api.vlaanderen.be/geolocation/v4/Location?q=9000&c=1', {
      headers: { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)' },
      signal: AbortSignal.timeout(8000),
    }).then(r => r.ok).catch(() => false);
    test.skip(!up, 'Digitaal Vlaanderen geocoder unreachable (offline?)');

    const r = await (await request.get('/api/score', { params: { postcode: '9000', locality: 'Gent', property_type: 'apartment',
      asking_price: 250000, living_area: 80, epc: 'B' } })).json();
    expect(r.covered).toBe(true);
    expect(r.municipality).toEqual({ nis: '44021', name: 'Gent', province: 'Oost-Vlaanderen' });
    expect(r.lat).toBeGreaterThan(50.9);
    expect(r.lat).toBeLessThan(51.2);
    expect(r.lon).toBeGreaterThan(3.5);
    expect(r.lon).toBeLessThan(3.9);
    expect(r.geocoded.precision).toBe('municipality');
    expect(['under', 'fair', 'over']).toContain(r.band);

    const addr = await (await request.post('/api/score', { data: { postcode: '9000', locality: 'Gent', street: 'Veldstraat',
      number: '10', property_type: 'apartment', asking_price: 250000, living_area: 80, epc: 'B' } })).json();
    expect(addr.municipality.nis).toBe('44021');
    expect(addr.geocoded.precision).toBe('address');
    expect(addr.location_precision).toBe('address');
    expect(codes(addr.flags)).not.toContain('location:low');

    // the geocoder drops the box and answers house number 10: that is the street, not the requested address
    const box = await (await request.post('/api/score', { data: { postcode: '9000', locality: 'Gent', street: 'Veldstraat',
      number: '10 bus 1', property_type: 'apartment', asking_price: 250000, living_area: 80, epc: 'B' } })).json();
    expect(box.municipality.nis).toBe('44021');
    expect(box.geocoded.precision).toBe('street');

    // a sub-municipality (Heverlee) and a merged municipality (Kruibeke) resolve to today's municipality
    const hev = await (await request.get('/api/score', { params: { postcode: '3001', locality: 'Heverlee', property_type: 'house',
      asking_price: 400000, living_area: 150 } })).json();
    expect(hev.municipality.name).toBe('Leuven');
    const kru = await (await request.get('/api/score', { params: { postcode: '9150', locality: 'Kruibeke', property_type: 'house',
      asking_price: 400000, living_area: 150 } })).json();
    expect(kru.municipality.name).toBe('Beveren-Kruibeke-Zwijndrecht');
  });

  test('a code outside Belgium is not covered', async ({ request }) => {
    for (const nis of ['01000', '20001', '22001']) {
      const byNis = await (await request.post('/api/score', { data: { nis, property_type: 'house', asking_price: 300000 } })).json();
      expect(byNis, nis).toEqual({ covered: false, reason: 'Not a postcode of a Belgian municipality.' });
    }
  });

  test('all of Belgium: West-Vlaanderen, Brussels and Wallonia with their own duties', async ({ request }) => {
    for (const [nis, region, standard, own] of [['31005', 'flanders', 0.12, 0.02], ['21004', 'brussels', 0.125, 0.125], ['25005', 'wallonia', 0.125, 0.03],
      ['57081', 'wallonia', 0.125, 0.03], ['62063', 'wallonia', 0.125, 0.03], ['92094', 'wallonia', 0.125, 0.03]] as const) {
      const r = await (await request.post('/api/score', { data: { nis, property_type: 'house', asking_price: 300000, living_area: 150, epc: 'F' } })).json();
      expect(r, nis).toMatchObject({ covered: true, municipality: { nis, region, map: false } });
      expect(r.expected_price).toBeGreaterThan(100000);
      const rate = (k: string) => r.costs.scenarios.find((s: any) => s.key === k)?.rate;
      expect(rate('duties_standard'), nis).toBe(standard);
      if (region !== 'flanders') expect(rate('duties_own_home'), nis).toBe(own);
      expect(r.flags.some((f: any) => f.code === 'renovation'), nis).toBe(region === 'flanders');
    }
  });

  test('postcodes in Brussels and Wallonia (live address register): address, place name, shared postcodes', async ({ request }) => {
    const get = async (params: any) => (await request.get('/api/score', { params: { property_type: 'house', asking_price: 300000, living_area: 150, ...params } })).json();
    const namur = await get({ postcode: '5000', locality: 'Namur', street: 'Rue de Fer', number: '10' });
    expect(namur).toMatchObject({ municipality: { nis: '92094' }, location_precision: 'address' });
    expect(namur.lat).toBeCloseTo(50.46, 1);
    // 1040 and 1050 also hold a strip of the City of Brussels: the place name decides, then the municipality itself
    for (const [postcode, locality, nis] of [['1000', '', '21004'], ['1040', 'Etterbeek', '21005'], ['1050', '', '21009'], ['1050', 'Bruxelles', '21004'], ['4700', 'Eupen', '63023']]) {
      expect((await get({ postcode, ...(locality ? { locality } : {}) })).municipality.nis, `${postcode} ${locality}`).toBe(nis);
    }
    const none = await request.get('/api/score', { params: { property_type: 'house', asking_price: 300000, postcode: '4999' } });
    expect(none.status()).toBe(404);
  });

  test('an unknown NIS code in a covered province asks for the postcode', async ({ request }) => {
    const detail = 'Unknown or outdated NIS code (municipalities merged on 1 Jan 2025); send the postcode instead';
    // 46013 (Kruibeke) and 12030 (Puurs) are pre-2025 codes of merged municipalities; the others never existed
    for (const nis of ['46013', '12030', '23999', '24999', '71999', '44999']) {
      const res = await request.post('/api/score', { data: { nis, property_type: 'house', asking_price: 300000, living_area: 150 } });
      expect(res.status(), nis).toBe(400);
      expect(res.headers()['access-control-allow-origin']).toBe('*');
      expect(await res.json()).toEqual({ detail });
    }
  });

  test('bad input gives 400 with a detail', async ({ request }) => {
    const ok = { nis: '11002', property_type: 'house', asking_price: '300000', living_area: '150' };
    const bad: Record<string, string | null>[] = [
      { asking_price: null }, { asking_price: 'cheap' }, { asking_price: '-5' }, { asking_price: '0' },
      { property_type: null }, { property_type: 'castle' }, { epc: 'H' }, { nis: '123' }, { nis: null },
      { postcode: '90000' }, { facades: '7' }, { build_year: '19x5' }, { deadline: 'next week' },
      { sale_type: 'lottery' }, { zoning: 'moon' }, { flood_p: 'E' }, { living_area: '-1' },
    ];
    for (const change of bad) {
      const params: Record<string, string> = {};
      for (const [k, v] of Object.entries({ ...ok, ...change })) if (v !== null) params[k] = v;
      const res = await request.get('/api/score', { params });
      expect(res.status(), JSON.stringify(change)).toBe(400);
      expect(res.headers()['access-control-allow-origin']).toBe('*');
      expect(typeof (await res.json()).detail).toBe('string');
    }
    const notJson = await request.post('/api/score', { data: 'nope', headers: { 'content-type': 'application/json' } });
    expect(notJson.status()).toBe(400);
    const array = await request.post('/api/score', { data: [ok] });
    expect(array.status()).toBe(400);
    expect((await request.put('/api/score', { data: ok })).status()).toBe(405);
  });

  test('OPTIONS preflight allows a JSON POST from any origin', async ({ request }) => {
    const res = await request.fetch('/api/score', {
      method: 'OPTIONS',
      headers: { origin: 'https://www.immoweb.be', 'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type' },
    });
    expect(res.status()).toBe(204);
    const h = res.headers();
    expect(h['access-control-allow-origin']).toBe('*');
    expect(h['access-control-allow-methods']).toContain('POST');
    expect(h['access-control-allow-headers'].toLowerCase()).toContain('content-type');
  });
});

test.describe('property tax (v18)', () => {
  test('a cadastral income adds the yearly property tax from the live Flemish rates (Aalst example)', async ({ request }) => {
    const r = await (await request.post('/api/score', { data: { property_type: 'house', asking_price: 300000, nis: '41002',
      living_area: 150, epc: 'C', cadastral_income: 720 } })).json();
    const tax = r.costs.extra.items.find((i: any) => i.key === 'property_tax');
    test.skip(!tax, 'vlaanderen.be not reachable');
    // vlaanderen.be worked example: KI 720, Aalst 944 + Oost-Vlaanderen 148.47 opcentiemen
    expect(tax.indexed).toBe(Math.round(720 * tax.index));
    expect(tax.amount).toBe(Math.round(tax.indexed * 0.0397 * (1 + (tax.provincial + tax.municipal) / 100)));
    expect(r.costs.extra.not_included).not.toContain('property_tax');
    expect(r.costs.extra.yearly_total).toBe(r.costs.extra.items.filter((i: any) => i.period === 'year').reduce((a: number, i: any) => a + i.amount, 0));
  });
  test('no cadastral income: no property tax line', async ({ request }) => {
    const r = await (await request.post('/api/score', { data: { property_type: 'house', asking_price: 300000, nis: '41002', living_area: 150 } })).json();
    expect(r.costs.extra.items.map((i: any) => i.key)).not.toContain('property_tax');
    expect(r.costs.extra.not_included).toContain('property_tax');
  });
});

test.describe('property tax at the change of year (v29)', () => {
  // A sheet like the official one: a column per year, 250 municipalities and five provinces.
  const sheet = (towns2027: number, provinces2027 = true) => [
    { A: 'Gemeente', B: '2026', C: '2027' },
    ...Array.from({ length: 250 }, (_, i) => ({ A: `Dorp${String.fromCharCode(97 + i % 26)}${String.fromCharCode(97 + Math.floor(i / 26))}`, B: '900', ...(i < towns2027 ? { C: '950' } : {}) })),
    { A: 'Provincie', B: '2026', C: '2027' },
    ...['Antwerpen', 'Limburg', 'Oost-Vlaanderen', 'Vlaams-Brabant', 'West-Vlaanderen'].map(p => ({ A: `Provincie ${p}`, B: '150', ...(provinces2027 ? { C: '160' } : {}) }))];
  const index = { 2026: 2.3 }, both = { 2026: 2.3, 2027: 2.35 };
  const tax = (r: any) => propertyTax(1000, { nis: '11999', name: 'Dorpaa' }, r);

  test('the new year is used only when its index, municipalities and provinces are all there', () => {
    expect(parseRates(sheet(250), both)).toMatchObject({ year: 2027, index: 2.35 });
    for (const r of [parseRates(sheet(250), index), parseRates(sheet(120), both), parseRates(sheet(250, false), both)]) {
      expect(r).toMatchObject({ year: 2026, index: 2.3 });
      expect(tax(r)).toMatchObject({ tax_year: 2026, amount: Math.round(2300 * 0.0397 * (1 + 1050 / 100)) });   // never a missing line
    }
    expect(() => parseRates(sheet(0), { 2030: 3 })).toThrow('unexpected file layout');
  });
  test('the link and the index come from the page, with the known ones as fallback', () => {
    const html = '<a href="https://assets.vlaanderen.be/raw/upload/v1800000000/OV_OverzichtOpcentiemen_nieuw.xlsx">x</a><tr><td><p>2019</p></td><td><p>1,8230</p></td></tr><tr><td>2027</td><td>2,3510</td></tr><tr><td>2028</td><td>9,9999</td></tr>';
    const p = parsePage(html);
    expect(p.source).toContain('_nieuw.xlsx');
    expect(p.index).toMatchObject({ 2019: 1.823, 2026: 2.3, 2027: 2.351 });
    expect(p.index).not.toHaveProperty('2028');        // not a believable index
    expect(parsePage('').source).toContain('OV_OverzichtOpcentiemen');
    expect(parsePage('').index).toMatchObject({ 2026: 2.3 });
  });
  test('a copy cached before this version still works', () => {
    expect(tax({ year: 2026, municipal: { dorpaa: 900 }, provincial: { antwerpen: 150 } })).toMatchObject({ index: 2.3, tax_year: 2026 });
  });
});

test.describe('mortgage (v20)', () => {
  test('deed costs, own money at signing and a monthly repayment from the live ECB rate', async ({ request }) => {
    const r = await (await request.post('/api/score', { data: { property_type: 'house', asking_price: 300000, nis: '41002',
      living_area: 150, epc: 'C' } })).json();
    const x = r.costs.extra;
    const deed = x.items.find((i: any) => i.key === 'mortgage_deed');
    expect(deed.scale).toBe('Gbis');
    expect(deed.amount).toBe(deed.fee + deed.admin + deed.vat + deed.mortgage_fee + deed.disbursements);
    expect(x.all_in.loan).toBe(240000);
    expect(x.all_in.cash_needed).toBeGreaterThan(60000);
    const pay = x.items.find((i: any) => i.key === 'mortgage_payment');
    test.skip(!pay, 'ECB not reachable');
    const r12 = pay.rate_pct / 1200, n = pay.years * 12;
    expect(Math.abs(pay.amount - 240000 * r12 / (1 - (1 + r12) ** -n))).toBeLessThanOrEqual(1);
    expect(x.once_total).toBe(x.items.filter((i: any) => i.period !== 'year' && i.period !== 'month').reduce((a: number, i: any) => a + i.amount, 0));
    expect(x.monthly_total).toBe(pay.amount + Math.round(x.yearly_total / 12));
  });
});

test.describe('insurance (v21)', () => {
  test('Belgium: home and debt balance insurance from live Eurostat data, in the yearly and monthly totals', async ({ request }) => {
    const r = await (await request.post('/api/score', { data: { property_type: 'house', asking_price: 300000, nis: '41002', living_area: 150, epc: 'C' } })).json();
    const x = r.costs.extra;
    const home = x.items.find((i: any) => i.key === 'home_insurance');
    test.skip(!home, 'Eurostat not reachable');
    expect(home.amount).toBeGreaterThan(100);
    expect(home.amount).toBeLessThan(3000);
    const loan = x.items.find((i: any) => i.key === 'loan_insurance');
    const pay = x.items.find((i: any) => i.key === 'mortgage_payment');
    if (pay) {
      expect(loan.age).toBe(35);
      expect(loan.amount).toBe(Math.round(loan.total / loan.years));
      expect(x.monthly_total).toBe(pay.amount + Math.round(x.yearly_total / 12));
    }
    expect(x.yearly_total).toBe(x.items.filter((i: any) => i.period === 'year').reduce((a: number, i: any) => a + i.amount, 0));
    expect(x.not_included).not.toContain('insurance');
  });
  test('abroad: country parameters only (no listing data), ES and IT', async ({ request }) => {
    test.setTimeout(75_000);   // with no stored copy the API itself waits up to 20 s per country for Eurostat
    for (const c of ['ES', 'IT']) {
      const res = await request.get(`/api/abroad/costs?country=${c}`, { timeout: 60_000 });
      test.skip(res.status() === 503, 'ECB/Eurostat not reachable');
      const d = await res.json();
      expect(d).toMatchObject({ country: c, ltv: 0.8, years: 25, age: 35 });
      if (d.rate) expect(d.rate.rate).toBeGreaterThan(0);
      if (d.insurance) { expect(d.insurance.home.amount).toBeGreaterThan(0); expect(Object.keys(d.insurance.qx).length).toBeGreaterThanOrEqual(25); }
    }
    expect((await request.get('/api/abroad/costs?country=US')).status()).toBe(400);
  });
});

// The service writes English; extension/src/texts.js (copied to site/map/) translates it in the browser.
test.describe('texts of the service in five more languages (v29)', () => {
  const T = () => { const g: any = { Intl, Date }; g.globalThis = g; runInNewContext(readText('extension/src/texts.js'), g); return g.GoingRateTexts; };
  const KEYED = /^(Mortgage registration duty|Mortgage deed:|Energy for heating|Renovation to EPC|Mortgage repayment|Home insurance|Debt balance)|^EPC D$/;   // the panel has its own words for these

  test('every row is complete and keeps its values; the map has the same table', () => {
    for (const r of T().ROWS) {
      expect(r, r[0]).toHaveLength(6);
      const values = (x: string) => (x.match(/\{\w+\}/g) || []).sort();
      for (const x of r.slice(1)) {
        expect(x.trim(), r[0]).not.toBe('');
        if (!/closed\)\.$/.test(r[0])) expect(values(x), r[0]).toEqual(values(r[0]));
      }
    }
    expect(readText('site/map/texts.js')).toBe(readText('extension/src/texts.js'));
  });

  test('every risk, cost name, note and reason in the scorer has a translation', () => {
    const { tr, LANGS } = T();
    const seen = new Set<string>();
    const walk = (o: any, k = '') => {
      if (typeof o === 'string') { if (['title', 'detail', 'label', 'note', 'comparable_reason'].includes(k)) seen.add(o); }
      else if (o && typeof o === 'object') for (const [a, b] of Object.entries(o)) walk(b, a);
    };
    walk(parity.cases.map((c: any) => ({ ...c, listing: null })));
    const src = readText('worker/score.js');
    for (const m of src.matchAll(/add\('\w+', [^,]+?, '((?:[^'\\]|\\.)+)'/g)) seen.add(m[1]);
    for (const m of src.matchAll(/return '([A-Z][^']+\.)';/g)) seen.add(m[1]);
    expect(seen.size).toBeGreaterThan(70);
    for (const text of seen) if (!KEYED.test(text)) for (const lang of LANGS) expect(tr(text, lang), `${lang}: ${text}`).not.toBe(text);
  });

  test('values follow the language; an unknown text stays whole English', () => {
    const { tr } = T();
    expect(tr('Bids close 29 Dec 2026 (in 1 days).', 'nl')).toBe('Bieden kan tot 29 december 2026 (nog 1 dag).');
    expect(tr('Own home (12.5 %, first €200,000 free)', 'de')).toBe('Eigenheim (12,5\u00a0%, erste 200.000\u00a0€ frei)');
    expect(tr('You cannot build a home on it. Something new.', 'fr')).toBe('You cannot build a home on it. Something new.');
    expect(tr('Public sale', 'en')).toBe('Public sale');
  });
});
