// Going Rate for Immoweb (browser extension). Loads the real unpacked extension from ../extension into
// Chromium, serves a SYNTHETIC listing page on a fake www.immoweb.be URL (invented values, written for
// these tests, shaped like Immoweb's inline `window.classified = {...}` script) and mocks /api/score.
// No real Immoweb page or API is contacted: every other request is aborted.
import { test as base, expect, chromium, type BrowserContext, type Page, type Route, type Request } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const API = 'https://goingrate.julietous.workers.dev/api/score';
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
    await context.route(url => url.href !== API, route => {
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
  // Every test page has the network fences up: the API mock and the block-everything-else route.
  page: async ({ context, others, api }, use) => {
    void others; void api;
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
  expect(manifest.content_scripts[0].matches.every((m: string) => m.startsWith('https://www.immoweb.be/'))).toBe(true);
});
