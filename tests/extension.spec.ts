// Going Rate for Immoweb (browser extension). Loads the real unpacked extension from ../extension into
// Chromium, serves a SYNTHETIC listing page on a fake www.immoweb.be URL (invented values, written for
// these tests, shaped like Immoweb's inline `window.classified = {...}` script) and mocks /api/score.
// No real Immoweb page or API is contacted: every other request is aborted.
import { test as base, expect, chromium, type BrowserContext, type Page, type Route, type Request } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const API = 'https://goingrate.julietous.workers.dev/api/score';
const BATCH = 'https://goingrate.julietous.workers.dev/api/score/batch';
const ALLOWED = ['property_type', 'asking_price', 'postcode', 'locality', 'street', 'number', 'living_area', 'plot_area',
  'facades', 'build_year', 'epc', 'sale_type', 'price_kind', 'lat', 'lon', 'flood_p', 'flood_g'];

const HOUSE_URL = 'https://www.immoweb.be/en/classified/house/for-sale/testdorp/2999/90000001';
const APT_URL = 'https://www.immoweb.be/nl/zoekertje/appartement/te-koop/voorbeeldstad/9999/90000002';
const LAND_URL = 'https://www.immoweb.be/fr/annonce/terrain-a-batir/a-vendre/exempleville/3999/90000003';

// ------------------------------------------------------------------ synthetic listing fixture
type Obj = Record<string, any>;
const merge = (a: Obj, b: Obj): Obj => {
  const out: Obj = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v;
  }
  return out;
};

function listing(over: Obj = {}): Obj {
  return merge({
    id: 90000001,
    cluster: null,
    customers: [{ id: 501, name: 'Fictief Kantoor', email: 'agent@example.test', phoneNumber: '+32 000 00 00 00' }],
    flags: { isPublicSale: false, isAnInteractiveSale: null, isNotarySale: null, isLifeAnnuitySale: false, isSoldOrRented: false, isNewRealEstateProject: false },
    media: { pictures: [{ largeUrl: 'https://pictures.example.test/fake-photo.jpg' }] },
    property: {
      type: 'HOUSE', subtype: 'HOUSE', title: 'Invented test house', description: 'SECRET-DESCRIPTION do not send',
      netHabitableSurface: 150, bedroomCount: 3,
      building: { constructionYear: 1975, facadeCount: 3, condition: 'GOOD' },
      land: { surface: 400 },
      location: { country: 'Belgium', region: 'Flanders', province: 'Antwerpen', district: 'Testdistrict', locality: 'Testdorp',
        postalCode: '2999', street: 'Verzonnenstraat', number: '12', box: null, latitude: 51.1, longitude: 4.5, approximated: null },
      constructionPermit: { floodZoneType: 'NON_FLOOD_ZONE', pScore: 'A', gScore: 'B' },
    },
    transaction: {
      type: 'FOR_SALE', subtype: 'BUY_REGULAR', hidePrice: null,
      certificates: { epcScore: 'C', primaryEnergyConsumptionPerSqm: 250 },
      sale: { price: 300000, hasStartingPrice: false, publicSale: null, isSubjectToVat: false, lifeAnnuity: null },
    },
    price: { type: 'residential_sale', mainValue: 300000, hidePrice: false, mainDisplayPrice: '€300,000' },
  }, over);
}

function pageHtml(classified: Obj): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Synthetic listing</title></head>
<body style="margin:0;font-family:sans-serif">
  <header style="height:60px;background:#eee">Synthetic portal header</header>
  <main style="padding:20px;min-height:1400px"><h1>Invented test listing</h1><p>Fake page for extension tests.</p>
    <button id="contact" style="position:fixed;left:16px;bottom:16px">Contact</button></main>
  <div>
    <script type="text/javascript">
            window.classified = ${JSON.stringify(classified)};
            window.hasVirtualStaging = false;
            window.virtualStagingPictures = [];
    </script>
  </div>
</body></html>`;
}

// ------------------------------------------------------------------ mocked API answers
const scenarios = [
  { key: 'own_home', label: 'Only home, reduced rate', rate: 0.02, duties: 6000, notary: { total: 3100 }, total: 309100, extra_pct: 0.0303 },
  { key: 'standard', label: 'Standard rate', rate: 0.12, duties: 36000, notary: { total: 3100 }, total: 339100, extra_pct: 0.1303 },
  { key: 'third', label: 'Third scenario that must not show', rate: 0.12, duties: 36000, notary: null, total: 999999, extra_pct: 0.5 },
];
function scored(over: Obj = {}): Obj {
  return merge({
    covered: true,
    municipality: { nis: '99999', name: 'Testdorp', province: 'Antwerpen' },
    expected_price: 340000, expected_sold: 320000, score: 0.12, band: 'under', strong: false, comparable_reason: null,
    confidence: 'medium', risk_level: 'high',
    flags: [
      { code: 'epc', level: 'low', title: 'Low flag title', detail: 'Low flag detail.' },
      { code: 'flood', level: 'high', title: 'High flag title', detail: 'High flag detail.' },
      { code: 'info', level: 'info', title: 'Info flag title', detail: 'Info flag detail.' },
      { code: 'renovation', level: 'medium', title: 'Medium flag title', detail: 'Medium flag detail.' },
    ],
    costs: { price: 300000, basis: 'asking', note: 'Estimate for a test.', scenarios },
    explanation: { median_price: 330000, baseline_m2: 2200, n_local: 84, periods: ['2025'], quarterly_trend: 0.01 },
  }, over);
}

// ------------------------------------------------------------------ fixtures: real extension, routed network
type ApiHandler = (route: Route, body: Obj) => Promise<void> | void;
type Fixtures = {
  context: BrowserContext;
  page: Page;
  api: { calls: { body: Obj; headers: Record<string, string> }[]; handle: (fn: ApiHandler) => void };
  batch: { calls: { body: Obj; headers: Record<string, string> }[]; handle: (fn: ApiHandler) => void };
  others: string[];
  open: (url: string, classified: Obj) => Promise<void>;
};

const json = (route: Route, status: number, body: Obj) =>
  route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

const test = base.extend<Fixtures>({
  context: async ({}, use, testInfo) => {
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 800 },
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
    await use(context);
    await context.close();
  },
  others: async ({ context }, use) => {
    const others: string[] = [];
    // Everything except the mocked API is blocked and recorded, unless a test page route (added later,
    // so it wins) serves it. The browser's own favicon probe is blocked but not counted.
    await context.route(url => url.href !== API && url.href !== BATCH, route => {
      const u = route.request().url();
      if (!u.endsWith('/favicon.ico')) others.push(u);
      return route.abort();
    });
    await use(others);
  },
  api: async ({ context }, use) => {
    const calls: { body: Obj; headers: Record<string, string> }[] = [];
    let handler: ApiHandler = route => json(route, 200, scored());
    await context.route(API, async route => {
      const req: Request = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
      const body = req.postDataJSON();
      calls.push({ body, headers: await req.allHeaders() });
      await handler(route, body);
    });
    await use({ calls, handle: fn => { handler = fn; } });
  },
  batch: async ({ context }, use) => {
    const calls: { body: Obj; headers: Record<string, string> }[] = [];
    let handler: ApiHandler = (route, body) => json(route, 200, { results: body.items.map((it: Obj) => ({ key: it.key, ...scored() })) });
    await context.route(BATCH, async route => {
      const req: Request = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
      const body = req.postDataJSON();
      calls.push({ body, headers: await req.allHeaders() });
      await handler(route, body);
    });
    await use({ calls, handle: fn => { handler = fn; } });
  },
  // Every test page has the network fences up: the API mocks and the block-everything-else route.
  page: async ({ context, others, api, batch }, use) => {
    void others; void api; void batch;
    const page = context.pages()[0] || await context.newPage();
    await use(page);
  },
  open: async ({ context, page }, use) => {
    await use(async (url, classified) => {
      await context.route(url, route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: pageHtml(classified) }));
      await page.goto(url);
    });
  },
});

const panel = (page: Page) => page.locator('#goingrate-extension');
const big = (page: Page) => panel(page).locator('.big');

// ------------------------------------------------------------------ tests
test('under: shows the discount, prices, confidence, sorted flags and two cost scenarios', async ({ page, api, open }) => {
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('12% under the going rate');
  const p = panel(page);
  await expect(p.getByRole('heading', { name: 'Going Rate' })).toBeVisible();
  await expect(p.locator('.chip')).toHaveText('−12%');
  const rows = p.locator('.score tbody tr');
  await expect(rows.nth(0)).toContainText('Asking price');
  await expect(rows.nth(0)).toContainText('€ 300.000');
  await expect(rows.nth(0)).toContainText('€ 2.000/m²');
  await expect(rows.nth(1)).toContainText('Going rate');
  await expect(rows.nth(1)).toContainText('€ 340.000');
  await expect(rows.nth(1)).toContainText('€ 2.267/m²');
  await expect(p.locator('.conf')).toHaveText('Medium confidence · 84 local sales · Testdorp');
  await expect(p.getByRole('heading', { name: 'Risk flags (4)' })).toBeVisible();
  await expect(p.locator('.flag')).toHaveText([/High flag title/, /Medium flag title/, /Low flag title/, /Info flag title/]);
  await expect(p.locator('.flag').first()).toHaveClass(/high/);
  await expect(p.getByRole('heading', { name: 'Total cost to buy' })).toBeVisible();
  await expect(p.locator('.cost-total')).toHaveCount(2);
  await expect(p.locator('.cost-total').nth(0)).toContainText('Only home, reduced rate');
  await expect(p.locator('.cost-total').nth(0)).toContainText('€ 309.100 (+3.0%)');
  await expect(p.locator('.cost-total').nth(1)).toContainText('Standard rate');
  await expect(p).not.toContainText('Third scenario');
  const how = p.getByRole('link', { name: 'How this is calculated' });
  await expect(how).toHaveAttribute('href', 'https://goingrate.julietous.workers.dev/');
  await expect(how).toHaveAttribute('rel', /noreferrer/);
  await expect(p).toContainText('Not investment advice');
  expect(api.calls).toHaveLength(1);
});

test('fair: around the going rate', async ({ page, api, open }) => {
  api.handle(route => json(route, 200, scored({ band: 'fair', score: -0.03, expected_price: 291000 })));
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('Around the going rate');
  await expect(panel(page).locator('.why')).toHaveText('3% over, within the normal range.');
  await expect(panel(page).locator('.chip')).toHaveText('≈');
});

test('over: shows the premium', async ({ page, api, open }) => {
  api.handle(route => json(route, 200, scored({ band: 'over', score: -0.08, expected_price: 277800, strong: false })));
  await open(HOUSE_URL, listing({ transaction: { sale: { hasStartingPrice: true } } }));
  await expect(big(page)).toHaveText('8% over the going rate');
  await expect(panel(page)).toContainText('starting price (“from”), so the final price may be higher');
  await expect(panel(page).locator('.chip')).toHaveText('+8%');
  await expect(panel(page).locator('.score')).toHaveClass(/over/);
});

test('not comparable: shows the reason', async ({ page, api, open }) => {
  api.handle(route => json(route, 200, scored({ band: 'not_comparable', score: null, comparable_reason: 'Invented reason: too unusual for the local median.' })));
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('Not comparable');
  await expect(panel(page)).toContainText('Invented reason: too unusual for the local median.');
  await expect(panel(page).locator('.chip')).toHaveText('n/a');
});

test('not covered: shows the API reason', async ({ page, api, open }) => {
  api.handle(route => json(route, 200, { covered: false, reason: 'Outside the covered provinces (Antwerpen, Limburg, Oost-Vlaanderen, Vlaams-Brabant)' }));
  await open(HOUSE_URL, listing());
  await expect(panel(page).locator('.msg-title')).toHaveText('Not covered here');
  await expect(panel(page)).toContainText('Outside the covered provinces (Antwerpen, Limburg, Oost-Vlaanderen, Vlaams-Brabant)');
});

test('price on request: explains, and asks the API nothing', async ({ page, api, open }) => {
  await open(HOUSE_URL, listing({ price: { mainValue: null, hidePrice: true }, transaction: { sale: { price: null } } }));
  await expect(panel(page).locator('.msg-title')).toHaveText('No asking price');
  await expect(panel(page)).toContainText('price on request');
  await page.waitForTimeout(500);
  expect(api.calls).toHaveLength(0);
});

test('API error: shows a retry button that works', async ({ page, api, open }) => {
  let n = 0;
  api.handle(route => (++n === 1 ? json(route, 500, { detail: 'Invented server failure' }) : json(route, 200, scored())));
  await open(HOUSE_URL, listing());
  const p = panel(page);
  await expect(p.locator('.msg-title')).toHaveText('Could not get a score');
  await expect(p).toContainText('Invented server failure');
  await p.getByRole('button', { name: 'Try again' }).click();
  await expect(big(page)).toHaveText('12% under the going rate');
  expect(api.calls).toHaveLength(2);
});

test('network failure: shows a retry button', async ({ page, api, open }) => {
  let n = 0;
  api.handle(route => (++n === 1 ? route.abort('internetdisconnected') : json(route, 200, scored({ band: 'over', score: -0.2 }))));
  await open(HOUSE_URL, listing());
  await expect(panel(page)).toContainText('could not be reached');
  await panel(page).getByRole('button', { name: 'Try again' }).click();
  await expect(big(page)).toHaveText('20% over the going rate');
});

test('privacy: the request carries only allow-listed scoring facts', async ({ page, api, open, others }) => {
  await open(HOUSE_URL, listing());
  await expect(big(page)).toBeVisible();
  expect(api.calls).toHaveLength(1);
  const { body, headers } = api.calls[0];
  expect(body).toEqual({
    property_type: 'house', asking_price: 300000, postcode: '2999', locality: 'Testdorp', street: 'Verzonnenstraat', number: '12',
    living_area: 150, plot_area: 400, facades: 3, build_year: 1975, epc: 'C', sale_type: 'private', lat: 51.1, lon: 4.5,
    flood_p: 'A', flood_g: 'B',
  });
  for (const k of Object.keys(body)) expect(ALLOWED).toContain(k);
  const raw = JSON.stringify(body);
  for (const secret of ['immoweb', '90000001', 'SECRET-DESCRIPTION', 'example.test', 'Fictief Kantoor', 'Invented test house', 'http']) {
    expect(raw).not.toContain(secret);
  }
  expect(headers.referer ?? '').not.toContain('immoweb');
  expect(headers.cookie).toBeUndefined();
  // No crawling or prefetching: nothing else was requested.
  expect(others).toEqual([]);
});

test('mapping: NL apartment URL without plot, EPC A+ and no lat/lon', async ({ page, api, open }) => {
  await open(APT_URL, listing({
    id: 90000002,
    property: { type: 'APARTMENT', subtype: 'PENTHOUSE', netHabitableSurface: 95, land: null, building: { constructionYear: 2016, facadeCount: null },
      location: { postalCode: '9999', locality: 'Voorbeeldstad', street: null, number: null, latitude: null, longitude: null }, constructionPermit: { pScore: null, gScore: null } },
    transaction: { certificates: { epcScore: 'A+' }, sale: { price: 250000 } },
    price: { mainValue: 250000 },
  }));
  await expect(big(page)).toBeVisible();
  expect(api.calls[0].body).toEqual({
    property_type: 'apartment', asking_price: 250000, postcode: '9999', locality: 'Voorbeeldstad', living_area: 95, build_year: 2016,
    epc: 'A+', sale_type: 'private',
  });
});

test('mapping: FR building land, public sale becomes auction, postcode from the URL when missing', async ({ page, api, open }) => {
  api.handle(route => json(route, 200, scored({ band: 'not_comparable', score: 0.3, comparable_reason: 'Starting bid, not a selling price.' })));
  await open(LAND_URL, listing({
    id: 90000003,
    flags: { isPublicSale: true },
    property: { type: 'LAND', subtype: 'BUILDING_LAND', netHabitableSurface: null, building: null, land: { surface: 700 },
      location: { postalCode: null, locality: 'Exempleville', street: null, number: null } },
    transaction: { certificates: { epcScore: null }, sale: { price: 120000, publicSale: { date: '2026-12-01' } } },
    price: { mainValue: 120000 },
  }));
  await expect(big(page)).toHaveText('Not comparable');
  await expect(panel(page).locator('.score tbody tr').first()).toContainText('Starting bid');
  const body = api.calls[0].body;
  expect(body.property_type).toBe('land');
  expect(body.sale_type).toBe('auction');
  expect(body.postcode).toBe('3999');
  expect(body.plot_area).toBe(700);
  expect(body.living_area).toBeUndefined();
  expect(body.epc).toBeUndefined();
});

test('mapping: interactive sale is a private sale, a starting bid only when Immoweb marks a starting price', async ({ page, api, open }) => {
  // Online offer round with a starting price: private sale, price_kind starting_bid.
  await open(HOUSE_URL, listing({ flags: { isAnInteractiveSale: true }, transaction: { sale: { hasStartingPrice: true } } }));
  await expect(big(page)).toBeVisible();
  expect(api.calls[0].body.sale_type).toBe('private');
  expect(api.calls[0].body.price_kind).toBe('starting_bid');
  await expect(panel(page).locator('.score tbody tr').first()).toContainText('Starting bid');

  // Interactive sale without a starting price: a plain private sale with an asking price.
  const url2 = HOUSE_URL.replace('90000001', '90000006');
  await open(url2, listing({ id: 90000006, flags: { isAnInteractiveSale: true } }));
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.calls[1].body.sale_type).toBe('private');
  expect(api.calls[1].body.price_kind).toBeUndefined();
  await expect(panel(page).locator('.score tbody tr').first()).toContainText('Asking price');

  // Marked only through the subtype / price type (no flag), with a starting price.
  const url3 = HOUSE_URL.replace('90000001', '90000007');
  await open(url3, listing({ id: 90000007, transaction: { subtype: 'INTERACTIVE_SALE', sale: { hasStartingPrice: true } },
    price: { type: 'interactive_sale' } }));
  await expect.poll(() => api.calls.length).toBe(3);
  expect(api.calls[2].body.sale_type).toBe('private');
  expect(api.calls[2].body.price_kind).toBe('starting_bid');

  // A starting price on an ordinary private sale stays an asking price.
  const url4 = HOUSE_URL.replace('90000001', '90000008');
  await open(url4, listing({ id: 90000008, transaction: { sale: { hasStartingPrice: true } } }));
  await expect.poll(() => api.calls.length).toBe(4);
  expect(api.calls[3].body.sale_type).toBe('private');
  expect(api.calls[3].body.price_kind).toBeUndefined();
});

test('mapping: a notarial public sale stays an auction, also when it is also flagged interactive', async ({ page, api, open }) => {
  await open(HOUSE_URL, listing({ flags: { isPublicSale: true, isAnInteractiveSale: true },
    transaction: { subtype: 'PUBLIC_SALE', sale: { hasStartingPrice: true, publicSale: { date: '2026-12-01' } } } }));
  await expect(big(page)).toBeVisible();
  expect(api.calls[0].body.sale_type).toBe('auction');
  expect(api.calls[0].body.price_kind).toBeUndefined();
});

test('privacy: toRequest keeps only allow-listed fields and known enum values', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const sandbox: Obj = {};
  vm.runInNewContext(readFileSync(resolve(EXT, 'src', 'extract.js'), 'utf8'), { globalThis: sandbox, URL });
  const X = sandbox.GoingRateExtract;
  expect([...X.ALLOWED_FIELDS]).toEqual(ALLOWED);
  const out = X.toRequest({ property_type: 'house', asking_price: 1, postcode: '2999', sale_type: 'public_sale', price_kind: 'minimum_bid',
    url: 'https://www.immoweb.be/x', id: 90000001, description: 'SECRET', lat: { x: 1 } });
  expect(JSON.parse(JSON.stringify(out))).toEqual({ property_type: 'house', asking_price: 1, postcode: '2999' });
  expect(JSON.parse(JSON.stringify(X.toRequest({ sale_type: 'private', price_kind: 'starting_bid' }))))
    .toEqual({ sale_type: 'private', price_kind: 'starting_bid' });
});

test('mapping: villa is a house, apartment block is other', async ({ page, api, open }) => {
  await open(HOUSE_URL, listing({ property: { subtype: 'VILLA' } }));
  await expect(big(page)).toBeVisible();
  expect(api.calls[0].body.property_type).toBe('house');
  const url2 = HOUSE_URL.replace('90000001', '90000004');
  await open(url2, listing({ id: 90000004, property: { subtype: 'APARTMENT_BLOCK' } }));
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.calls[1].body.property_type).toBe('other');
});

test('states without a score: project, life annuity, sold, no postcode', async ({ page, api, open }) => {
  await open('https://www.immoweb.be/en/classified/new-real-estate-project-houses/for-sale/testdorp/2999/90000005',
    listing({ id: 90000005, property: { type: 'HOUSE_GROUP', subtype: 'HOUSE_GROUP' } }));
  await expect(panel(page).locator('.msg-title')).toHaveText('New-build project');
  await open(HOUSE_URL, listing({ flags: { isLifeAnnuitySale: true } }));
  await expect(panel(page).locator('.msg-title')).toHaveText('Life annuity sale');
  await open(HOUSE_URL, listing({ flags: { isSoldOrRented: true } }));
  await expect(panel(page).locator('.msg-title')).toHaveText('Marked as sold');
  await open('https://www.immoweb.be/en/classified/house/for-sale/nergens/0000/90000006',
    listing({ id: 90000006, property: { location: { postalCode: null } } }));
  await expect(panel(page).locator('.msg-title')).toHaveText('No postcode on this page');
  expect(api.calls).toHaveLength(0);
});

test('rental and search pages get no panel', async ({ page, context, api, open }) => {
  await open('https://www.immoweb.be/en/classified/house/for-rent/testdorp/2999/90000007', listing({ id: 90000007 }));
  await page.waitForTimeout(800);
  await expect(panel(page)).toHaveCount(0);
  await open(HOUSE_URL, listing({ transaction: { type: 'FOR_RENT' } }));
  await page.waitForTimeout(800);
  await expect(panel(page)).toHaveCount(0);
  expect(api.calls).toHaveLength(0);
  void context;
});

test('SPA navigation: re-runs when the listing in the URL changes', async ({ page, api, open }) => {
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('12% under the going rate');
  // Same listing, other hash/query: no new request.
  await page.evaluate(() => history.pushState({}, '', location.pathname + '?tab=photos#gallery'));
  await page.waitForTimeout(1500);
  expect(api.calls).toHaveLength(1);
  // Another listing without reload, page data not updated (yet): ask for a reload.
  const next = '/en/classified/house/for-sale/testdorp/2999/90000008';
  await page.evaluate(u => history.pushState({}, '', u), next);
  await expect(panel(page).locator('.msg-title')).toHaveText('Reload to score this listing');
  // The page swaps in the new listing data and navigates again: scored with the new facts.
  api.handle(route => json(route, 200, scored({ band: 'over', score: -0.15 })));
  const fresh = JSON.stringify(listing({ id: 90000009, property: { netHabitableSurface: 99 } }));
  await page.evaluate(data => {
    const s = document.createElement('script');
    s.type = 'text/javascript';
    s.textContent = `window.classified = ${data};`;
    document.querySelector('script')!.replaceWith(s);
    history.pushState({}, '', '/en/classified/house/for-sale/testdorp/2999/90000009');
  }, fresh);
  await expect(big(page)).toHaveText('15% over the going rate');
  expect(api.calls).toHaveLength(2);
  expect(api.calls[1].body.living_area).toBe(99);
  // Leaving listings removes the panel.
  await page.evaluate(() => history.pushState({}, '', '/en/search/house/for-sale'));
  await expect(panel(page)).toHaveCount(0);
});

test('panel is keyboard accessible and collapsible', async ({ page, open }) => {
  await open(HOUSE_URL, listing());
  await expect(big(page)).toBeVisible();
  const toggle = panel(page).getByRole('button', { name: 'Hide Going Rate details' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.focus();
  await page.keyboard.press('Enter');
  const show = panel(page).getByRole('button', { name: 'Show Going Rate details' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await expect(big(page)).toBeHidden();
  await expect(panel(page).locator('.chip')).toHaveText('−12%');
  await page.keyboard.press('Space');
  await expect(big(page)).toBeVisible();
  // Escape inside the panel collapses it and keeps focus on the toggle.
  await panel(page).getByRole('link', { name: 'How this is calculated' }).focus();
  await page.keyboard.press('Escape');
  await expect(big(page)).toBeHidden();
  await expect(show).toBeFocused();
  await expect(panel(page).getByRole('status')).toHaveText(/Going Rate: 12% under the going rate/);
});

test('panel sits bottom-right, leaves the page usable, and is readable in dark mode', async ({ page, open }) => {
  await open(HOUSE_URL, listing());
  await expect(big(page)).toBeVisible();
  const box = (await panel(page).locator('.card').boundingBox())!;
  expect(box.x + box.width).toBeGreaterThan(1280 - 40);
  expect(box.y + box.height).toBeGreaterThan(800 - 40);
  expect(box.width).toBeLessThanOrEqual(342);
  expect(box.height).toBeLessThanOrEqual(520);
  // Stays under the page's own overlays (header, photo viewer, cookie banner).
  expect(Number(await panel(page).locator('.gr').evaluate(el => getComputedStyle(el).zIndex))).toBeLessThan(1800);
  await page.locator('#contact').click();    // the page's own bottom-left button stays clickable
  const light = await panel(page).locator('.card').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(light).toBe('rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await panel(page).locator('.card').evaluate(el => getComputedStyle(el).backgroundColor);
  const ink = await big(page).evaluate(el => getComputedStyle(el).color);
  expect(dark).toBe('rgb(22, 26, 32)');
  expect(ink).toBe('rgb(127, 211, 160)');
});

test('narrow window: starts collapsed above the bottom contact bar', async ({ page, open }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await open(HOUSE_URL, listing());
  const show = panel(page).getByRole('button', { name: 'Show Going Rate details' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page).locator('.chip')).toHaveText('−12%');
  const box = (await panel(page).locator('.card').boundingBox())!;
  expect(900 - (box.y + box.height)).toBeGreaterThanOrEqual(64);
  expect(box.height).toBeLessThan(60);
  await show.click();
  await expect(big(page)).toHaveText('12% under the going rate');
});

test('the manifest asks for the minimum', async () => {
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync(resolve(EXT, 'manifest.json'), 'utf8'));
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.permissions ?? []).toEqual([]);
  // Content scripts put the panel on Immoweb listing pages; no host permission for Immoweb is needed.
  expect(manifest.host_permissions).toEqual(['https://goingrate.julietous.workers.dev/*']);
  expect(manifest.version).toBe('1.1.0');
  for (const cs of manifest.content_scripts) expect(cs.matches.every((m: string) => m.startsWith('https://www.immoweb.be/'))).toBe(true);
  expect(manifest.content_scripts[1].matches).toEqual(['https://www.immoweb.be/nl/zoeken*', 'https://www.immoweb.be/fr/recherche*',
    'https://www.immoweb.be/en/search*']);
});

// ------------------------------------------------------------------ search result pages (badges)
// A SYNTHETIC results page: invented cards shaped like a result list (article card, title link to a
// listing URL, price with a screen-reader amount, rooms/area line, "postcode locality" line, EPC image).
const SEARCH_URL = 'https://www.immoweb.be/nl/zoeken/huis/te-koop?provincie=TEST&page=1';
type Card = { id: number; slug?: string; price?: string; area?: string; pc?: string; place?: string; epc?: string; flag?: string };
function cardHtml(c: Card): string {
  const slug = c.slug ?? 'huis';
  const pc = c.pc ?? '2999', place = c.place ?? 'Testdorp';
  const price = c.price ?? '€ 300.000';
  const sr = /\d/.test(price) ? price.replace(/€\s*([\d.]+)/g, (_, n) => `${n.replace(/\./g, '')}€`) : price;
  return `<article id="result_${c.id}" class="card card--result">
    <div class="media"><span class="fake-photo">photo</span>${c.flag ? `<div class="flag-list__item"><span>${c.flag}</span></div>` : ''}
      ${c.epc ? `<img class="card__certificate" alt="EPC test : ${c.epc}">` : ''}</div>
    <h2 class="card__title"><a class="card__title-link" href="https://www.immoweb.be/nl/zoekertje/${slug}/te-koop/${place.toLowerCase()}/${pc}/${c.id}">Invented card ${c.id}</a></h2>
    <div class="card--result__price-container"><p class="card--result__price"><span aria-hidden="true">${price}</span>
      <span class="sr-only">${sr}</span></p></div>
    <p class="card__information card__information--property">3 rooms · ${c.area ?? '150'} m²</p>
    <p class="card__information card--results__information--locality">${pc} ${place}</p>
    <div class="card__description">SECRET-CARD-DESCRIPTION ${c.id}</div><div class="agency">Fictief Kantoor</div>
  </article>`;
}
function searchHtml(cards: Card[]): string {
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Synthetic results</title></head>
<body style="margin:0;font-family:sans-serif"><main id="list" style="padding:20px">${cards.map(cardHtml).join('\n')}</main></body></html>`;
}
// Mocked batch answers: the band follows the asking price, so each card gets a known verdict.
function batchAnswer(it: Obj): Obj {
  if (it.asking_price === 300000) return { key: it.key, ...scored() };
  if (it.asking_price === 291000) return { key: it.key, ...scored({ band: 'fair', score: -0.03, expected_price: 282000 }) };
  if (it.asking_price === 400000) return { key: it.key, ...scored({ band: 'over', score: -0.08, expected_price: 370000 }) };
  if (it.asking_price === 500000) return { key: it.key, ...scored({ band: 'not_comparable', score: null, comparable_reason: 'Invented: too unusual.' }) };
  if (it.asking_price === 610000) return { key: it.key, covered: false, reason: 'Outside the covered provinces (Antwerpen, Limburg, Oost-Vlaanderen, Vlaams-Brabant)' };
  return { key: it.key, error: 'invented item error', status: 400 };
}
const badge = (page: Page, id: number) => page.locator(`#result_${id} .goingrate-badge`).locator('button');
const pop = (page: Page, id: number) => page.locator(`#result_${id} .goingrate-badge`).locator('.pop');
const openSearch = async (context: BrowserContext, page: Page, cards: Card[], url = SEARCH_URL) => {
  await context.route(url, route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: searchHtml(cards) }));
  await page.goto(url);
};

test.describe('search results', () => {
  test.beforeEach(async ({ batch }) => {
    batch.handle((route, body) => json(route, 200, { results: body.items.map(batchAnswer) }));
  });

  test('a badge per card for each band, in one batch request', async ({ page, context, batch, api }) => {
    await openSearch(context, page, [
      { id: 91000001, price: '€ 300.000', epc: 'C' }, { id: 91000002, price: '€ 291.000' }, { id: 91000003, price: '€ 400.000', slug: 'villa' },
      { id: 91000004, price: '€ 500.000', slug: 'kasteel' }, { id: 91000005, price: '€ 610.000', pc: '8999', place: 'Elders' },
    ]);
    await expect(badge(page, 91000001)).toHaveText('−12% under');
    await expect(badge(page, 91000002)).toHaveText('≈ fair');
    await expect(badge(page, 91000003)).toHaveText('+8% over');
    await expect(badge(page, 91000004)).toHaveText('not comparable');
    await expect(badge(page, 91000005)).toHaveText('no score');
    await expect(badge(page, 91000001)).toHaveAttribute('aria-label', 'Going Rate: 12% under the going rate. Show details');
    expect(batch.calls).toHaveLength(1);
    expect(batch.calls[0].body.items).toHaveLength(5);
    expect(batch.calls[0].body.items[3].property_type).toBe('other');
    expect(api.calls).toHaveLength(0);
    const cls = (id: number) => page.locator(`#result_${id} .goingrate-badge`).evaluate(h => h.shadowRoot!.querySelector('span')!.className);
    expect(await cls(91000001)).toBe('under');
    expect(await cls(91000002)).toBe('fair');
    expect(await cls(91000003)).toBe('over');
    expect(await cls(91000004)).toBe('nc');
    const border = await page.locator('#result_91000004 .goingrate-badge').evaluate(h => getComputedStyle(h.shadowRoot!.querySelector('button')!).borderTopStyle);
    expect(border).toBe('dashed');
  });

  test('popover: going rate, per m², confidence, top two flags, link; keyboard and Escape', async ({ page, context }) => {
    await openSearch(context, page, [{ id: 91000011, price: '€ 300.000', area: '150' }, { id: 91000012, price: '€ 400.000' }]);
    const b = badge(page, 91000011);
    await expect(b).toHaveText('−12% under');
    await expect(pop(page, 91000011)).toBeHidden();
    await b.focus();
    await page.keyboard.press('Enter');
    await expect(b).toHaveAttribute('aria-expanded', 'true');
    const p = pop(page, 91000011);
    await expect(p).toBeVisible();
    await expect(p.locator('tr').nth(0)).toContainText('€ 340.000');
    await expect(p.locator('tr').nth(1)).toContainText('€ 2.000/m²');
    await expect(p.locator('tr').nth(2)).toContainText('€ 2.267/m²');
    await expect(p.locator('.conf')).toHaveText('Medium confidence · Testdorp');
    await expect(p.locator('li')).toHaveText(['High flag title', 'Medium flag title']);
    const how = p.getByRole('link', { name: 'How this is calculated' });
    await expect(how).toHaveAttribute('href', 'https://goingrate.julietous.workers.dev/');
    await expect(how).toHaveAttribute('rel', /noreferrer/);
    await page.keyboard.press('Escape');
    await expect(p).toBeHidden();
    await expect(b).toHaveAttribute('aria-expanded', 'false');
    // Clicking another badge opens only that one, and does not follow the card.
    await badge(page, 91000012).click();
    await expect(pop(page, 91000012)).toBeVisible();
    await expect(pop(page, 91000011)).toBeHidden();
    expect(page.url()).toBe(SEARCH_URL);
  });

  test('no score: price on request and project ask nothing; an item error shows per card', async ({ page, context, batch }) => {
    await openSearch(context, page, [
      { id: 91000021, price: 'Prijs op aanvraag' },
      { id: 91000022, slug: 'nieuwbouwproject-huizen', price: '€ 300.000 - € 350.000' },
      { id: 91000023, price: '€ 123.000' },
      { id: 91000024, price: '€ 300.000' },
    ]);
    await expect(badge(page, 91000024)).toHaveText('−12% under');
    for (const id of [91000021, 91000022, 91000023]) await expect(badge(page, id)).toHaveText('no score');
    await badge(page, 91000021).click();
    await expect(pop(page, 91000021)).toContainText('Price on request');
    await badge(page, 91000022).click();
    await expect(pop(page, 91000022)).toContainText('New-build project');
    await badge(page, 91000023).click();
    await expect(pop(page, 91000023)).toContainText('invented item error');
    expect(batch.calls).toHaveLength(1);
    expect(batch.calls[0].body.items.map((i: Obj) => i.asking_price)).toEqual([123000, 300000]);
  });

  test('results added later get badges, each card asked once', async ({ page, context, batch }) => {
    await openSearch(context, page, [{ id: 91000031, price: '€ 300.000' }, { id: 91000032, price: '€ 400.000' }]);
    await expect(badge(page, 91000032)).toHaveText('+8% over');
    expect(batch.calls).toHaveLength(1);
    // The page appends more results (as when its list re-renders).
    await page.evaluate(html => document.querySelector('#list')!.insertAdjacentHTML('beforeend', html),
      [cardHtml({ id: 91000033, price: '€ 291.000' }), cardHtml({ id: 91000034, price: '€ 500.000' })].join(''));
    await expect(badge(page, 91000033)).toHaveText('≈ fair');
    await expect(badge(page, 91000034)).toHaveText('not comparable');
    expect(batch.calls).toHaveLength(2);
    expect(batch.calls[1].body.items).toHaveLength(2);
    // A re-rendered copy of an already scored card and a URL change ask nothing new.
    await page.evaluate(html => document.querySelector('#list')!.insertAdjacentHTML('beforeend', html),
      cardHtml({ id: 91000031, price: '€ 300.000' }).replace('result_91000031', 'result_copy'));
    await page.evaluate(() => history.pushState({}, '', location.pathname + '?provincie=TEST&page=1&sort=new'));
    await expect(page.locator('#result_copy .goingrate-badge button')).toHaveText('−12% under');
    await page.waitForTimeout(1500);
    expect(batch.calls).toHaveLength(2);
    await expect(page.locator('.goingrate-badge')).toHaveCount(5);
  });

  test('more than 60 cards are split into batches of at most 60', async ({ page, context, batch }) => {
    const cards = Array.from({ length: 70 }, (_, i) => ({ id: 91100000 + i, price: '€ 300.000' }));
    await openSearch(context, page, cards);
    await expect(badge(page, 91100069)).toHaveText('−12% under');
    await expect(badge(page, 91100000)).toHaveText('−12% under');
    expect(batch.calls.map(c => c.body.items.length)).toEqual([60, 10]);
  });

  test('privacy: batch items carry only allow-listed facts and a page-local key', async ({ page, context, batch, others }) => {
    await openSearch(context, page, [{ id: 91000041, price: '€ 300.000', epc: 'B' }], 'https://www.immoweb.be/fr/recherche/maison/a-vendre?page=1');
    await expect(badge(page, 91000041)).toHaveText('−12% under');
    const { body, headers } = batch.calls[0];
    expect(Object.keys(body)).toEqual(['items']);
    const item = body.items[0];
    expect(typeof item.key).toBe('string');
    expect(item).toEqual({ key: item.key, property_type: 'house', asking_price: 300000, postcode: '2999', locality: 'Testdorp',
      living_area: 150, epc: 'B', sale_type: 'private' });
    for (const k of Object.keys(item)) expect(['key', ...ALLOWED]).toContain(k);
    const raw = JSON.stringify(body);
    for (const secret of ['immoweb', '91000041', 'SECRET-CARD-DESCRIPTION', 'Fictief Kantoor', 'Invented card', 'http', 'photo']) {
      expect(raw).not.toContain(secret);
    }
    expect(headers.referer ?? '').not.toContain('immoweb');
    expect(headers.cookie).toBeUndefined();
    expect(others).toEqual([]);   // no other page fetched: no pagination, no prefetch
  });

  test('English search URL works too; listing pages get no badges', async ({ page, context, open }) => {
    await openSearch(context, page, [{ id: 91000051, price: '€ 400.000' }], 'https://www.immoweb.be/en/search/house/for-sale?page=1');
    await expect(badge(page, 91000051)).toHaveText('+8% over');
    await open(HOUSE_URL, listing());
    await expect(big(page)).toBeVisible();
    await expect(page.locator('.goingrate-badge')).toHaveCount(0);
  });
});
