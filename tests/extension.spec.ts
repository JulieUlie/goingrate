// Going Rate for Immoweb (browser extension). Loads the real unpacked extension from ../extension into
// Chromium, serves a SYNTHETIC listing page on a fake www.immoweb.be URL (invented values, written for
// these tests, shaped like Immoweb's inline `window.classified = {...}` script) and mocks /api/score.
// No real Immoweb page or API is contacted: every other request is aborted.
import { test as base, expect, chromium, type BrowserContext, type Page, type Route, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const API = 'https://goingrate.julietous.workers.dev/api/score';
const BATCH = 'https://goingrate.julietous.workers.dev/api/score/batch';
// Requests carry ?lang=<page language>; routes match the path whatever the query.
const isApi = (u: URL) => u.origin + u.pathname === API;
const isBatch = (u: URL) => u.origin + u.pathname === BATCH;
const TREND = 'https://goingrate.julietous.workers.dev/api/es/trend';
const TREND_IT = 'https://goingrate.julietous.workers.dev/api/it/trend';
const isTrend = (u: URL) => u.origin + u.pathname === TREND || u.origin + u.pathname === TREND_IT;
// Synthetic country parameters (shape of /api/abroad/costs), not real data: 3 % rate, EUR 150 home insurance, flat qx.
const ABROAD = 'https://goingrate.julietous.workers.dev/api/abroad/costs';
const isAbroad = (u: URL) => u.origin + u.pathname === ABROAD;
const ABROAD_DATA = { country: 'IT', ltv: 0.8, years: 25, age: 35, rate: { rate: 3, period: '2026-10' },
  insurance: { country: 'IT', home: { amount: 150, survey_year: '2020' }, age: 35, qx: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [35 + i, 0.001])) } };
const abroadCalls: string[] = [];
// Synthetic answers in the shape of /api/eu/market and /api/eu/local, not real data.
const EU = 'https://goingrate.julietous.workers.dev/api/eu/';
const euCalls: string[] = [];
const euDown = { on: false };
const EU_MARKET = { price: { annual: 2.5, period: '2026-Q2' }, price_eu: { annual: 4, period: '2026-Q2' }, rent: { annual: 3.1, period: '2026-11' }, stale: false };
const EU_LOCAL: Obj = {
  FR: { country: 'FR', dep: '24', rent_period: '2025', places: [{ name: 'Saint-Fictif', house: 2000, house_n: 120, flat: 1500, flat_n: 9, rent_house: 10, rent_flat: 12.5 }] },
  PT: { country: 'PT', price_period: '2.º Trimestre de 2026', rent_period: '2.º Trimestre de 2026', places: [{ name: 'Bragança', all: 900 }, { name: 'Vila Fictícia', all: 500, rent_all: 4 }] },
};
// Synthetic ISTAT figures (shape of /api/it/trend), not real data.
const TREND_IT_DATA = { period: { year: 2026, quarter: 2 }, areas: { IT: { annual: 3 }, NW: { annual: 2 }, CE: { annual: 5.5 }, ROMA: { annual: 7 } },
  source: 'ISTAT, Prezzi delle abitazioni (IPAB)', licence: 'CC BY 4.0', stale: false };
// Synthetic INE figures (shape of /api/es/trend), not real data.
const TREND_DATA = { period: { year: 2026, quarter: 3 }, regions: { ES: { annual: 11.9 }, AN: { annual: 12.5 }, VC: { annual: -2 } },
  source: 'INE, Índice de Precios de Vivienda (IPV)', licence: 'CC BY 4.0', stale: false };
const SITE = 'https://goingrate.julietous.workers.dev/';
const ALLOWED = ['property_type', 'asking_price', 'postcode', 'locality', 'street', 'number', 'living_area', 'plot_area',
  'facades', 'build_year', 'epc', 'sale_type', 'price_kind', 'lat', 'lon', 'flood_p', 'flood_g', 'epc_kwh_m2', 'heating', 'condition', 'cadastral_income'];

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
      sale: { price: 300000, cadastralIncome: 1150, hasStartingPrice: false, publicSale: null, isSubjectToVat: false, lifeAnnuity: null },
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
type Call = { body: Obj; headers: Record<string, string>; lang: string | null };
type Fixtures = {
  context: BrowserContext;
  page: Page;
  api: { calls: Call[]; handle: (fn: ApiHandler) => void };
  batch: { calls: Call[]; handle: (fn: ApiHandler) => void };
  others: string[];
  trend: { calls: string[]; handle: (fn: (route: Route) => unknown) => void };
  open: (url: string, classified: Obj) => Promise<void>;
};

const json = (route: Route, status: number, body: Obj) =>
  route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

// Browser for the unpacked extension: Playwright's Chromium by default. On a PC where that build will not start
// (Windows side-by-side error, Dec 2026), run with EXT_CHANNEL=msedge: Edge still loads unpacked extensions.
const EXT_CHANNEL = process.env.EXT_CHANNEL || 'chromium';

// A fresh install opens the first-use screen and does nothing until the user agrees. Every test but those about that
// question starts as someone who agreed: the answer is saved as the screen saves it, and its tab is closed.
async function welcomeTab(context: BrowserContext): Promise<Page> {
  const is = (p: Page) => p.url().endsWith('/welcome/welcome.html');
  await expect.poll(() => context.pages().some(is), { timeout: 15_000 }).toBe(true);
  return context.pages().find(is)!;
}
async function agree(context: BrowserContext) {
  const tab = await welcomeTab(context);
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await sw.evaluate(async () => { await (globalThis as any).GoingRateSettings.setConsent(true); });
  if (context.pages().length === 1) await context.newPage();   // closing the last tab would end the browser
  await tab.close();
}

const test = base.extend<Fixtures & { fresh: boolean }>({
  fresh: [false, { option: true }],       // true: just installed, the question still open
  context: async ({ fresh }, use, testInfo) => {
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      channel: EXT_CHANNEL,
      headless: true,
      viewport: { width: 1280, height: 800 },
      ...(process.env.GUIDE_SHOTS ? { deviceScaleFactor: 2 } : {}),   // sharp guide pictures
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
    if (!fresh) await agree(context);
    await use(context);
    await context.close();
  },
  others: async ({ context }, use) => {
    const others: string[] = [];
    // Everything except the mocked API is blocked and recorded, unless a test page route (added later,
    // so it wins) serves it. The browser's own favicon probe is blocked but not counted.
    // The extension's own pages (the toolbar popup) are not network requests and stay untouched.
    await context.route(url => url.protocol !== 'chrome-extension:' && !isApi(url) && !isBatch(url) && !isTrend(url), route => {
      const u = route.request().url();
      if (isAbroad(new URL(u))) {
        abroadCalls.push(u);
        const country = new URL(u).searchParams.get('country')!;
        const none = ['HR', 'SK'].includes(country) ? { rate: null, insurance: null } : {};   // the ECB has no series for these two
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...ABROAD_DATA, country, ...none }) });
      }
      if (u.startsWith(EU)) {
        euCalls.push(u);
        if (euDown.on) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"down"}' });
        const q = new URL(u).searchParams.get('country')!;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(u.includes('/market') ? { country: q, ...EU_MARKET } : EU_LOCAL[q]) });
      }
      if (!u.endsWith('/favicon.ico')) others.push(u);
      return route.abort();
    });
    await use(others);
  },
  api: async ({ context }, use) => {
    const calls: Call[] = [];
    let handler: ApiHandler = route => json(route, 200, scored());
    await context.route(isApi, async route => {
      const req: Request = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
      const body = req.postDataJSON();
      calls.push({ body, headers: await req.allHeaders(), lang: new URL(req.url()).searchParams.get('lang') });
      await handler(route, body);
    });
    await use({ calls, handle: fn => { handler = fn; } });
  },
  batch: async ({ context }, use) => {
    const calls: Call[] = [];
    let handler: ApiHandler = (route, body) => json(route, 200, { results: body.items.map((it: Obj) => ({ key: it.key, ...scored() })) });
    await context.route(isBatch, async route => {
      const req: Request = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
      const body = req.postDataJSON();
      calls.push({ body, headers: await req.allHeaders(), lang: new URL(req.url()).searchParams.get('lang') });
      await handler(route, body);
    });
    await use({ calls, handle: fn => { handler = fn; } });
  },
  trend: async ({ context }, use) => {
    const calls: string[] = [];
    let handler: (route: Route) => unknown = route => json(route, 200, route.request().url().startsWith(TREND_IT) ? TREND_IT_DATA : TREND_DATA);
    await context.route(isTrend, async route => { calls.push(route.request().url()); await handler(route); });
    await use({ calls, handle: fn => { handler = fn; } });
  },
  // Every test page has the network fences up: the API mocks and the block-everything-else route.
  page: async ({ context, others, api, batch, trend }, use) => {
    void others; void api; void batch; void trend;
    const page = context.pages().find(p => !p.url().startsWith('chrome-extension:')) || await context.newPage();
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
  await expect(p.locator('.top .row')).toHaveText(['Risk flags (4)', /High flag title/, /Medium flag title/]);   // the worst two at a glance
  await p.locator('.top').click();
  await expect(p.getByRole('tab', { name: 'Risks 4' })).toBeFocused();
  await expect(p.getByRole('heading', { name: 'Risk flags (4)' })).toBeVisible();
  await expect(p.locator('.flag')).toHaveText([/High flag title/, /Medium flag title/, /Low flag title/, /Info flag title/]);
  await expect(p.locator('.flag').first()).toHaveClass(/high/);
  await p.getByRole('tab', { name: 'Buying' }).click();
  await expect(p.getByRole('heading', { name: 'Price with duties and notary' })).toBeVisible();
  await expect(p.locator('.sum')).toHaveCount(0);   // no costs.extra in this answer: no money-at-a-glance row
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
  api.handle(route => json(route, 200, { covered: false, reason: 'Not a postcode of a Belgian municipality.' }));
  await open(HOUSE_URL, listing());
  await expect(panel(page).locator('.msg-title')).toHaveText('Not covered here');
  await expect(panel(page)).toContainText('Not a postcode of a Belgian municipality.');
});

test('price on request: explains, and asks the API nothing', async ({ page, api, open }) => {
  await open(HOUSE_URL, listing({ price: { mainValue: null, hidePrice: true }, transaction: { sale: { price: null } } }));
  await expect(panel(page).locator('.msg-title')).toHaveText('No asking price');
  await expect(panel(page)).toContainText('price on request');
  await page.waitForTimeout(500);
  expect(api.calls).toHaveLength(0);
});

test('API error: one automatic retry, then a retry button that works', async ({ page, api, open }) => {
  let n = 0;
  api.handle(route => (++n <= 2 ? json(route, 500, { detail: 'Invented server failure' }) : json(route, 200, scored())));
  await open(HOUSE_URL, listing());
  const p = panel(page);
  await expect(p.locator('.msg-title')).toHaveText('Could not get a score');
  await expect(p).toContainText('Invented server failure');
  expect(api.calls).toHaveLength(2);           // the first answer and its one automatic retry
  await p.getByRole('button', { name: 'Try again' }).click();
  await expect(big(page)).toHaveText('12% under the going rate');
  expect(api.calls).toHaveLength(3);
});

test('network failure: retried once, then a retry button', async ({ page, api, open }) => {
  let n = 0;
  api.handle(route => (++n <= 2 ? route.abort('internetdisconnected') : json(route, 200, scored({ band: 'over', score: -0.2 }))));
  await open(HOUSE_URL, listing());
  await expect(panel(page)).toContainText('could not be reached');
  await panel(page).getByRole('button', { name: 'Try again' }).click();
  await expect(big(page)).toHaveText('20% over the going rate');
});

test('retry: a 503 is retried once automatically and then scores', async ({ page, api, open }) => {
  let n = 0;
  api.handle(route => (++n === 1 ? json(route, 503, { detail: 'Invented outage' }) : json(route, 200, scored())));
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('12% under the going rate');
  expect(api.calls).toHaveLength(2);
  await expect(panel(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('retry: a 429 waits for Retry-After before the one retry', async ({ page, api, open }) => {
  const at: number[] = [];
  api.handle(route => {
    at.push(Date.now());
    return at.length === 1
      ? route.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '2', 'access-control-allow-origin': '*' }, body: '{"detail":"slow down"}' })
      : json(route, 200, scored());
  });
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('12% under the going rate', { timeout: 8000 });
  expect(at).toHaveLength(2);
  expect(at[1] - at[0]).toBeGreaterThanOrEqual(1900);
});

test('retry: a 400 (cannot be scored) is never retried and offers no retry button', async ({ page, api, open }) => {
  api.handle(route => json(route, 400, { detail: 'Invented validation problem' }));
  await open(HOUSE_URL, listing());
  const p = panel(page);
  await expect(p.locator('.msg-title')).toHaveText('Could not get a score');
  await expect(p).toContainText('cannot score this listing: Invented validation problem');
  await expect(p.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await page.waitForTimeout(2000);
  expect(api.calls).toHaveLength(1);
});

test('privacy: the request carries only allow-listed scoring facts', async ({ page, api, open, others }) => {
  await open(HOUSE_URL, listing());
  await expect(big(page)).toBeVisible();
  expect(api.calls).toHaveLength(1);
  const { body, headers } = api.calls[0];
  expect(body).toEqual({
    property_type: 'house', asking_price: 300000, postcode: '2999', locality: 'Testdorp', street: 'Verzonnenstraat', number: '12',
    living_area: 150, plot_area: 400, facades: 3, build_year: 1975, epc: 'C', sale_type: 'private', lat: 51.1, lon: 4.5,
    flood_p: 'A', flood_g: 'B', epc_kwh_m2: 250, condition: 'good', cadastral_income: 1150,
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
    epc: 'A+', sale_type: 'private', epc_kwh_m2: 250, condition: 'good', cadastral_income: 1150,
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
  await expect(big(page)).toHaveText('Non comparable');               // a /fr/ page: French panel
  await expect(panel(page).locator('.score tbody tr').first()).toContainText('Mise à prix');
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
  expect(box.height).toBeLessThanOrEqual(560);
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

const EU_MATCHES = ['https://www.bienici.com/annonce/*', 'https://www.imovirtual.com/*/anuncio/*', 'https://www.imovirtual.com/anuncio/*',
  'https://www.idealista.pt/imovel/*', 'https://www.idealista.pt/*/imovel/*', 'https://www.funda.nl/detail/koop/*', 'https://www.funda.nl/en/detail/koop/*',
  'https://www.athome.lu/*', 'https://www.daft.ie/for-sale/*', 'https://www.immobilienscout24.de/expose/*', 'https://www.immobilienscout24.at/expose/*',
  'https://www.spitogatos.gr/en/property/*', 'https://www.spitogatos.gr/aggelia/*', 'https://www.imot.bg/obiava-*',
  'https://www.kyero.com/*/property/*', 'https://www.crozilla.com/nekretnina/*', 'https://www.crozilla.com/*/nekretnina/*', 'https://www.nehnutelnosti.sk/detail/*', 'https://www.etuovi.com/kohde/*',
  'https://www.kv.ee/*', 'https://www.ss.com/msg/*/real-estate/*', 'https://www.buysellcyprus.com/property-for-sale/*', 'https://www.propertymarket.com.mt/view/*'];
const BE_MATCHES = ['https://www.immoscoop.be/*', 'https://www.biddit.be/*', 'https://immo.notaris.be/*', 'https://immo.notaire.be/*', 'https://www.realo.be/*',
  'https://www.era.be/*', 'https://www.century21.be/*', 'https://www.trevi.be/*'];
test('the manifest asks for the minimum', async () => {
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync(resolve(EXT, 'manifest.json'), 'utf8'));
  expect(manifest.manifest_version).toBe(3);
  // "storage" for the switches and the watchlist; activeTab + scripting for "Score this page" (one tab, after a click,
  // no install warning). No tabs, no access to listing sites beyond the content scripts.
  expect(manifest.permissions).toEqual(['storage', 'activeTab', 'scripting']);
  // Name and description in English, Dutch and French, within the store's limits (75 and 132 characters).
  expect([manifest.default_locale, manifest.name, manifest.description]).toEqual(['en', '__MSG_extName__', '__MSG_extDescription__']);
  for (const [lang, name] of [['en', 'Going Rate for Belgian property'], ['nl', 'Going Rate voor Belgisch vastgoed'], ['fr', 'Going Rate pour l’immobilier belge']]) {
    const m = JSON.parse(readFileSync(resolve(EXT, '_locales', lang, 'messages.json'), 'utf8'));
    expect(m.extName.message).toBe(name);
    expect(m.extDescription.message.length).toBeLessThanOrEqual(132);
    expect(m.extDescription.message).toMatch(/Statbel.*18/);
  }
  expect(manifest.optional_permissions).toBeUndefined();
  expect(manifest.optional_host_permissions).toBeUndefined();
  // Content scripts put the panel on Immoweb listing pages; no host permission for Immoweb is needed.
  expect(manifest.host_permissions).toEqual(['https://goingrate.julietous.workers.dev/*']);
  expect(manifest.version).toBe('1.19.0');
  expect(manifest.action.default_popup).toBe('popup/popup.html');
  for (const cs of manifest.content_scripts) expect(cs.matches.every((m: string) => m.startsWith('https://www.immoweb.be/') || m === 'https://www.idealista.com/inmueble/*' || m === 'https://www.idealista.com/*/inmueble/*' || m === 'https://www.fotocasa.es/*/comprar/*' || m === 'https://www.fotocasa.es/*/buy/*' || /^https:\/\/www\.(idealista\.it\/(\*\/)?immobile|immobiliare\.it\/(\*\/)?annunci)\/\*$/.test(m) || m === 'https://www.zimmo.be/international/*' || EU_MATCHES.includes(m) || BE_MATCHES.includes(m))).toBe(true);
  for (const m of EU_MATCHES) expect(manifest.content_scripts[3].matches).toContain(m);
  expect(manifest.content_scripts[1].matches).toEqual(BE_MATCHES);
  expect(manifest.content_scripts[2].matches).toEqual(['https://www.immoweb.be/nl/zoeken*', 'https://www.immoweb.be/fr/recherche*',
    'https://www.immoweb.be/en/search*']);
});

// ------------------------------------------------------------------ search result pages (badges)
// A SYNTHETIC results page: invented cards shaped like a result list (article card, title link to a
// listing URL, price with a screen-reader amount, rooms/area line, "postcode locality" line, EPC image).
const SEARCH_URL = 'https://www.immoweb.be/en/search/house/for-sale?province=TEST&page=1';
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
function searchHtml(cards: Card[], css = ''): string {
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Synthetic results</title><style>${css}</style></head>
<body style="margin:0;font-family:sans-serif"><main id="list" style="padding:20px">${cards.map(cardHtml).join('\n')}</main></body></html>`;
}
const TALL = 'article.card--result{height:300px;overflow:hidden;box-sizing:border-box}';
const COMPACT = 'article.card--result{height:10px;overflow:hidden;margin:0;padding:0}';
// Mocked batch answers: the band follows the asking price, so each card gets a known verdict.
function batchAnswer(it: Obj): Obj {
  if (it.asking_price === 300000) return { key: it.key, ...scored() };
  if (it.asking_price === 291000) return { key: it.key, ...scored({ band: 'fair', score: -0.03, expected_price: 282000 }) };
  if (it.asking_price === 400000) return { key: it.key, ...scored({ band: 'over', score: -0.08, expected_price: 370000 }) };
  if (it.asking_price === 500000) return { key: it.key, ...scored({ band: 'not_comparable', score: null, comparable_reason: 'Invented: too unusual.' }) };
  if (it.asking_price === 610000) return { key: it.key, covered: false, reason: 'Not a postcode of a Belgian municipality.' };
  return { key: it.key, error: 'invented item error', status: 400 };
}
const badge = (page: Page, id: number) => page.locator(`#result_${id} .goingrate-badge`).locator('button.b');
const pop = (page: Page, id: number) => page.locator(`#result_${id} .goingrate-badge`).locator('.pop');
const openSearch = async (context: BrowserContext, page: Page, cards: Card[], url = SEARCH_URL, css = '') => {
  await context.route(url, route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: searchHtml(cards, css) }));
  await page.goto(url);
};
const live = (page: Page) => page.locator('#goingrate-live [role="status"]');

// The toolbar popup, opened as a page of the real extension.
async function openPopup(context: BrowserContext): Promise<Page> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const p = await context.newPage();
  await p.goto(`chrome-extension://${id}/popup/popup.html`);
  await expect(p.locator('#ver')).toHaveText(/^v1\.19\.0$/);
  return p;
}
const switchMain = (p: Page) => p.getByRole('switch', { name: /Going Rate on listing sites/ });
const switchBadges = (p: Page) => p.getByRole('switch', { name: /Badges on search results/ });
// The popup's status for the Immoweb tab (opened as a page, the popup's own tab is the active one).
async function popupStatusForImmowebTab(p: Page): Promise<string | null> {
  return p.evaluate(async () => {
    const g = globalThis as any;
    const tabs: any[] = await g.chrome.tabs.query({});
    for (const t of tabs) if (await g.GoingRatePopup.ping(t.id)) return g.GoingRatePopup.showStatusFor(t.id);
    return null;
  });
}

// WCAG contrast of the text of every element matching `sel` in an open shadow root against its effective
// background. Returns the pairs below `min`.
async function lowContrast(host: import('@playwright/test').Locator, sel: string, min = 4.5) {
  return host.evaluate((h, [s, m]) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
    const lum = (c: number[]) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const bgOf = (el: Element | null): number[] => {
      for (let e: any = el; e; e = e.parentElement || (e.getRootNode() as any).host) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c.length === 3 || (c.length === 4 && c[3] > 0.9)) return c.slice(0, 3);
      }
      return [255, 255, 255];
    };
    const root = (h as Element).shadowRoot!;
    const out: string[] = [];
    for (const el of root.querySelectorAll(s as string)) {
      const fg = rgb(getComputedStyle(el).color), bg = bgOf(el);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < (m as number)) out.push(`${el.className || el.tagName} ${ratio.toFixed(2)}`);
    }
    return out;
  }, [sel, min] as const);
}

test('the toolbar popup says what is sent and links to the privacy policy', async ({ context, page }) => {
  void page;
  const p = await openPopup(context);
  await expect(p.locator('.fine')).toContainText('its facts (such as price, address and size) are sent to Going Rate, which stores nothing');
  await expect(p.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', `${SITE}privacy/`);
  expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test.describe('search results', () => {
  test.beforeEach(async ({ batch }) => {
    batch.handle((route, body) => json(route, 200, { results: body.items.map(batchAnswer) }));
  });

  test('open details lie over the badges of the cards below', async ({ page, context }) => {
    await openSearch(context, page, [{ id: 91000061 }, { id: 91000062 }], SEARCH_URL, 'article.card--result{height:150px;overflow:visible;margin:0} h2,p,.card__description{margin:0}');
    await expect(badge(page, 91000062)).toHaveText('−12% under');
    await badge(page, 91000061).click();
    const b = (await badge(page, 91000062).boundingBox())!, d = (await pop(page, 91000061).boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    expect(y).toBeLessThan(d.y + d.height);                          // they do overlap on this page
    expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)!.closest('article')!.id, [x, y])).toBe('result_91000061');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)!.closest('article')!.id, [x, y])).toBe('result_91000062');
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
    await page.evaluate(() => history.pushState({}, '', location.pathname + '?province=TEST&page=1&sort=new'));
    await expect(page.locator('#result_copy .goingrate-badge button.b')).toHaveText('−12% under');
    await page.waitForTimeout(1500);
    expect(batch.calls).toHaveLength(2);
    await expect(page.locator('.goingrate-badge')).toHaveCount(5);
  });

  test('more than 60 cards are split into batches of at most 60', async ({ page, context, batch }) => {
    // Compact cards, so all 70 are on screen at once.
    const cards = Array.from({ length: 70 }, (_, i) => ({ id: 91100000 + i, price: '€ 300.000' }));
    await openSearch(context, page, cards, SEARCH_URL, COMPACT);
    await expect(badge(page, 91100069)).toHaveText('−12% under');
    await expect(badge(page, 91100000)).toHaveText('−12% under');
    expect(batch.calls.map(c => c.body.items.length)).toEqual([60, 10]);
  });

  test('privacy: batch items carry only allow-listed facts and a page-local key', async ({ page, context, batch, others }) => {
    await openSearch(context, page, [{ id: 91000041, price: '€ 300.000', epc: 'B' }], 'https://www.immoweb.be/fr/recherche/maison/a-vendre?page=1');
    await expect(badge(page, 91000041)).toHaveText(/^−12\s%\ssous$/);   // a /fr/ page: French badge
    expect(batch.calls[0].lang).toBe('fr');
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

// ------------------------------------------------------------------ 1.2: popup, visibility, retry, a11y
test.describe('1.2 refinements', () => {
  test.beforeEach(async ({ batch }) => {
    batch.handle((route, body) => json(route, 200, { results: body.items.map(batchAnswer) }));
  });

  test('popup: the main switch persists and hides/shows the panel live', async ({ page, context, api, open }) => {
    await open(HOUSE_URL, listing());
    await expect(big(page)).toHaveText('12% under the going rate');
    const pop = await openPopup(context);
    await expect(pop.locator('#status')).toHaveText('Open a property listing or an Immoweb search page');   // its own tab is active
    expect(await popupStatusForImmowebTab(pop)).toBe('listing');
    await expect(pop.locator('#status')).toHaveText('Active on this page');
    await expect(pop.getByRole('link', { name: 'Going Rate map' })).toHaveAttribute('href', 'https://goingrate.julietous.workers.dev/map/');
    await expect(pop.getByRole('link', { name: 'How this is calculated' })).toHaveAttribute('href', 'https://goingrate.julietous.workers.dev/');
    await expect(pop.locator('body')).toContainText('Not investment advice');

    await expect(switchMain(pop)).toBeChecked();
    await switchMain(pop).click();
    await expect(panel(page)).toHaveCount(0);                       // gone without a reload
    await expect(switchBadges(pop)).toBeDisabled();
    await expect(pop.locator('#status')).toHaveText('Switched off: no panel or badges on listings');
    // Only the two switches and the user's agreement are stored.
    const stored = await pop.evaluate(async () => {
      const c = (globalThis as any).chrome;
      return { sync: await c.storage.sync.get(null), local: await c.storage.local.get(null) };
    });
    expect(stored.sync).toEqual({ enabled: false });
    expect(stored.local).toEqual({ consent: { v: 1, agreed: true, at: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) } });
    // Persists: a fresh popup shows it off, and a reloaded listing shows no panel and asks nothing.
    await pop.reload();
    await expect(switchMain(pop)).not.toBeChecked();
    await page.bringToFront();
    await page.reload();
    await page.waitForTimeout(800);
    await expect(panel(page)).toHaveCount(0);
    expect(api.calls).toHaveLength(1);
    // Back on: the panel returns live.
    await switchMain(pop).click();
    await expect(big(page)).toHaveText('12% under the going rate');
    expect(api.calls).toHaveLength(2);
    await switchMain(pop).click();
    await expect(panel(page)).toHaveCount(0);
    await switchMain(pop).click();
    await expect(big(page)).toHaveText('12% under the going rate');
    expect(api.calls).toHaveLength(2);                              // same page: from memory
  });

  test('popup: the badges switch hides/shows badges live and stops new requests', async ({ page, context, batch }) => {
    await openSearch(context, page, [{ id: 92000001, price: '€ 300.000' }, { id: 92000002, price: '€ 400.000' }]);
    await expect(badge(page, 92000001)).toHaveText('−12% under');
    const pop = await openPopup(context);
    expect(await popupStatusForImmowebTab(pop)).toBe('search');
    await expect(pop.locator('#status')).toHaveText('Active on this page');
    await switchBadges(pop).click();
    await expect(pop.locator('#status')).toHaveText('Active on this page (badges off)');
    await page.bringToFront();
    await expect(badge(page, 92000001)).toBeHidden();
    await expect(badge(page, 92000002)).toBeHidden();
    // New results while off: no badge, no request.
    await page.evaluate(html => document.querySelector('#list')!.insertAdjacentHTML('beforeend', html), cardHtml({ id: 92000003, price: '€ 291.000' }));
    await page.waitForTimeout(800);
    expect(batch.calls).toHaveLength(1);
    await expect(page.locator('#result_92000003 .goingrate-badge')).toHaveCount(0);
    expect(await pop.evaluate(() => (globalThis as any).chrome.storage.sync.get(null))).toEqual({ badges: false });
    // On again: old badges come back, the new card is scored.
    await switchBadges(pop).click();
    await expect(badge(page, 92000001)).toBeVisible();
    await expect(badge(page, 92000003)).toHaveText('≈ fair');
    expect(batch.calls).toHaveLength(2);
    expect(batch.calls[1].body.items).toHaveLength(1);
    // The main switch also hides badges.
    await switchMain(pop).click();
    await expect(badge(page, 92000002)).toBeHidden();
    await switchMain(pop).click();
    await expect(badge(page, 92000002)).toHaveText('+8% over');
    await expect(badge(page, 92000002)).toBeVisible();
    expect(batch.calls).toHaveLength(2);
    await expect(page.locator('.goingrate-badge')).toHaveCount(3);
  });

  test('only cards in or near the viewport are requested, each once', async ({ page, context, batch }) => {
    const cards = Array.from({ length: 20 }, (_, i) => ({ id: 92100000 + i, price: `€ ${300 + i}.000` }));
    batch.handle((route, body) => json(route, 200, { results: body.items.map((it: Obj) => ({ key: it.key, ...scored() })) }));
    await openSearch(context, page, cards, SEARCH_URL, TALL);      // 20 x 300px: most far below the fold
    await expect(badge(page, 92100000)).toHaveText('−12% under');
    const asked = () => batch.calls.flatMap(c => c.body.items.map((i: Obj) => i.asking_price));
    await page.waitForTimeout(500);
    const first = asked();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThanOrEqual(6);                    // 800px viewport + 400px margin
    expect(first).not.toContain(315000);
    await expect(page.locator('#result_92100015 .goingrate-badge')).toHaveCount(0);
    // Scrolling down asks for the cards that come near, and only those.
    for (let y = 0; y <= 6000; y += 600) {
      await page.evaluate(top => window.scrollTo(0, top), y);
      await page.waitForTimeout(250);
    }
    await expect(badge(page, 92100019)).toHaveText('−12% under');
    await expect.poll(() => asked().length).toBe(20);
    expect(new Set(asked()).size).toBe(20);                         // never twice
    expect(batch.calls.length).toBeGreaterThan(1);
    // Scrolling back up asks nothing again.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
    expect(asked()).toHaveLength(20);
  });

  test('loading badge, then the result, announced politely', async ({ page, context }) => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await context.route(isBatch, async route => {
      await gate;
      const body = route.request().postDataJSON();
      await json(route, 200, { results: body.items.map(batchAnswer) });
    });
    await openSearch(context, page, [{ id: 92200001, price: '€ 300.000' }]);
    const btn = badge(page, 92200001);
    await expect(btn).toHaveText('…');
    await expect(btn).toHaveAttribute('aria-busy', 'true');
    await expect(btn).toHaveAttribute('aria-label', /checking the going rate/);
    await expect(live(page)).toHaveText('Going Rate: checking 1 result…');
    await expect(live(page)).toHaveAttribute('aria-live', 'polite');
    // prefers-reduced-motion: the loading dot does not pulse.
    const anim = await btn.evaluate(el => getComputedStyle(el, '::before').animationName);
    expect(anim).toBe('none');
    release();
    await expect(btn).toHaveText('−12% under');
    await expect(btn).not.toHaveAttribute('aria-busy', /.*/);
    await expect(live(page)).toHaveText('Going Rate: 1 result scored');
  });

  test('batch: a 503 is retried once, then scores', async ({ page, context, batch }) => {
    let n = 0;
    batch.handle((route, body) => (++n === 1 ? json(route, 503, { detail: 'Invented outage' })
      : json(route, 200, { results: body.items.map(batchAnswer) })));
    await openSearch(context, page, [{ id: 92300001, price: '€ 300.000' }, { id: 92300002, price: '€ 400.000' }]);
    await expect(badge(page, 92300001)).toHaveText('−12% under');
    await expect(badge(page, 92300002)).toHaveText('+8% over');
    expect(batch.calls).toHaveLength(2);
    expect(batch.calls[1].body.items).toHaveLength(2);
  });

  test('batch: two failures give a retry badge; Retry asks again', async ({ page, context, batch }) => {
    let n = 0;
    batch.handle((route, body) => (++n <= 2 ? route.abort('internetdisconnected')
      : json(route, 200, { results: body.items.map(batchAnswer) })));
    await openSearch(context, page, [{ id: 92400001, price: '€ 300.000' }]);
    const btn = badge(page, 92400001);
    await expect(btn).toHaveText('retry');
    await expect(live(page)).toContainText('could not be scored');
    expect(batch.calls).toHaveLength(2);
    await btn.click();
    const p = pop(page, 92400001);
    await expect(p).toContainText('could not be reached');
    await p.getByRole('button', { name: 'Retry' }).click();
    await expect(btn).toHaveText('−12% under');
    await expect(btn).toBeFocused();
    expect(batch.calls).toHaveLength(3);
  });

  test('batch: a 400 is never retried', async ({ page, context, batch }) => {
    batch.handle(route => json(route, 400, { detail: 'Invented bad request' }));
    await openSearch(context, page, [{ id: 92500001, price: '€ 300.000' }]);
    const btn = badge(page, 92500001);
    await expect(btn).toHaveText('no score');
    await page.waitForTimeout(2000);
    expect(batch.calls).toHaveLength(1);
    await btn.click();
    await expect(pop(page, 92500001)).toContainText('Invented bad request');
    await expect(pop(page, 92500001).getByRole('button', { name: 'Retry' })).toHaveCount(0);
  });

  test('popover: colour legend, municipality link, Escape returns focus to the badge', async ({ page, context }) => {
    await openSearch(context, page, [{ id: 92600001, price: '€ 300.000' }]);
    const btn = badge(page, 92600001);
    await expect(btn).toHaveText('−12% under');
    await btn.click();
    const p = pop(page, 92600001);
    await expect(p.locator('.legend')).toHaveText(/under\s*fair\s*over\s*not comparable/);
    await expect(p.locator('.legend')).toHaveAttribute('aria-label', 'Colours: green under, grey fair, red over, cyan dashed not comparable');
    const muni = p.getByRole('link', { name: 'Going rate in Testdorp' });
    await expect(muni).toHaveAttribute('href', 'https://goingrate.julietous.workers.dev/map/#m-99999');
    await expect(muni).toHaveAttribute('rel', /noreferrer/);
    await muni.focus();
    await page.keyboard.press('Escape');
    await expect(p).toBeHidden();
    await expect(btn).toBeFocused();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
  });

  test('re-rendered cards keep exactly one badge and ask nothing new', async ({ page, context, batch }) => {
    await openSearch(context, page, [{ id: 92700001, price: '€ 300.000' }, { id: 92700002, price: '€ 400.000' }]);
    await expect(badge(page, 92700002)).toHaveText('+8% over');
    // The framework re-renders card 1 from its own HTML (which now holds our host, without its shadow root)...
    await page.evaluate(() => { const c = document.querySelector('#result_92700001')!; c.outerHTML = c.outerHTML; });
    // ...and rebuilds the inside of card 2.
    await page.evaluate(() => { const c = document.querySelector('#result_92700002')!; c.innerHTML = c.innerHTML; });
    await expect(badge(page, 92700001)).toHaveText('−12% under');
    await expect(badge(page, 92700002)).toHaveText('+8% over');
    await page.waitForTimeout(800);
    await expect(page.locator('#result_92700001 .goingrate-badge')).toHaveCount(1);
    await expect(page.locator('#result_92700002 .goingrate-badge')).toHaveCount(1);
    expect(batch.calls).toHaveLength(1);
  });

  test('badges do not move the price or resize the card', async ({ page, context }) => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    await context.route(isBatch, async route => {
      await gate;
      const body = route.request().postDataJSON();
      await json(route, 200, { results: body.items.map(batchAnswer) });
    });
    await openSearch(context, page, [{ id: 92800001, price: '€ 300.000' }, { id: 92800002, price: '€ 400.000' }]);
    const geo = () => page.evaluate(() => {
      const c = document.querySelector('#result_92800001')!;
      const p = c.querySelector('.card--result__price span')!.getBoundingClientRect();
      const n = document.querySelector('#result_92800002')!.getBoundingClientRect();
      return { px: p.x, py: p.y, cardH: c.getBoundingClientRect().height, nextY: n.y };
    });
    await expect(badge(page, 92800001)).toHaveText('…');
    const loading = await geo();
    release();
    await expect(badge(page, 92800001)).toHaveText('−12% under');
    const done = await geo();
    expect(done).toEqual(loading);
    // Same geometry as with no badge at all.
    await page.evaluate(() => document.querySelectorAll('.goingrate-badge').forEach(h => (h as HTMLElement).style.setProperty('display', 'none', 'important')));
    expect(await geo()).toEqual(done);
  });

  test('contrast: badges, popover and the panel meet WCAG AA, light and dark', async ({ page, context, open }) => {
    await openSearch(context, page, [
      { id: 92900001, price: '€ 300.000' }, { id: 92900002, price: '€ 291.000' }, { id: 92900003, price: '€ 400.000' },
      { id: 92900004, price: '€ 500.000' }, { id: 92900005, price: 'Prijs op aanvraag' },
    ]);
    await expect(badge(page, 92900004)).toHaveText('not comparable');
    const popSel = 'button.b, .pop h3, .pop p, .pop th, .pop td, .pop a, .pop li';
    for (const id of [92900001, 92900002, 92900003, 92900004, 92900005]) {
      await badge(page, id).click();
      expect(await lowContrast(page.locator(`#result_${id} .goingrate-badge`), popSel)).toEqual([]);
      await page.keyboard.press('Escape');                            // open details cover the badge below
    }
    // The retry (error) badge colours.
    const host1 = page.locator('#result_92900001 .goingrate-badge');
    await host1.evaluate(h => { h.shadowRoot!.querySelector('span')!.className = 'err'; });
    expect(await lowContrast(host1, 'button.b')).toEqual([]);

    await open(HOUSE_URL, listing());
    await expect(big(page)).toBeVisible();
    const host = panel(page);
    // Probes for every band, flag level and chip, inside the panel's own shadow root.
    await host.evaluate(h => {
      const body = h.shadowRoot!.querySelector('.body')!;
      const probe = document.createElement('div');
      probe.innerHTML = ['under', 'over', 'fair', 'not_comparable'].map(b => `<div class="score ${b}"><p class="big ${b}">x</p><p class="why">x</p></div>`).join('')
        + '<ul class="flags">' + ['high', 'medium', 'low', 'info'].map(l => `<li class="flag ${l}"><b><em>${l}</em>t</b><span>d</span></li>`).join('') + '</ul>'
        + ['under', 'over', 'fair'].map(b => `<span class="chip ${b}">x</span>`).join('') + '<p class="note">x</p><p class="none">x</p>'
        + '<section class="sum"><dl><div class="tile"><dt>x</dt><dd class="v">x</dd><dd class="s">x</dd></div></dl></section>'
        + '<table class="extra"><tbody><tr class="grp"><th>x</th><td>x</td></tr></tbody></table>';
      body.prepend(probe);
    });
    const sel = '.big, .why, .note, .none, .conf, th, td, .flag b, .flag em, .flag span, .chip, .foot a, .foot span, .title, h3, .sum dt, .sum dd';
    expect(await lowContrast(host, sel)).toEqual([]);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await lowContrast(host, sel)).toEqual([]);

    const pop = await openPopup(context);
    const popupLow = () => pop.evaluate(() => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = (c: number[]) => {
        const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      };
      const out: string[] = [];
      for (const el of document.querySelectorAll('h1, .ver, .status, label b, label span, .links a, .fine, .wl h2, .wl-empty, .wl-open')) {
        let bg = [255, 255, 255];
        for (let e: Element | null = el; e; e = e.parentElement) {
          const c = rgb(getComputedStyle(e).backgroundColor);
          if (c.length === 3 || (c.length === 4 && c[3] > 0.9)) { bg = c.slice(0, 3); break; }
        }
        const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
        if ((a + 0.05) / (b + 0.05) < 4.5) out.push(`${el.className || el.tagName}`);
      }
      return out;
    });
    expect(await popupLow()).toEqual([]);
    await pop.emulateMedia({ colorScheme: 'dark' });
    expect(await popupLow()).toEqual([]);
  });
});

// ------------------------------------------------------------------ 1.3: watchlist (chrome.storage.local only)
test.describe('watchlist', () => {
  const star = (page: Page) => panel(page).getByRole('button', { name: /watchlist|seguimiento|suivi|volglijst/i });
  const info = (page: Page) => panel(page).locator('.watchinfo');
  async function extId(context: BrowserContext) {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    return new URL(sw.url()).host;
  }
  async function worker(context: BrowserContext) {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    return sw;
  }
  async function stored(context: BrowserContext): Promise<Obj[]> {
    return (await worker(context)).evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []);
  }
  async function seed(context: BrowserContext, list: Obj[]) {
    await (await worker(context)).evaluate(async l => { await (globalThis as any).chrome.storage.local.set({ watchlist: l }); }, list);
  }
  const entry = (over: Obj = {}): Obj => merge({
    id: 'immoweb:90000001', url: HOUSE_URL, title: 'House · Testdorp (2999)', property_type: 'house', postcode: '2999',
    locality: 'Testdorp', living_area: 150, epc: 'C', saved_at: '2026-11-01T10:00:00.000Z', saved_price: 300000, price: 300000,
    seen_at: '2026-11-01T10:00:00.000Z', history: [{ at: '2026-11-01T10:00:00.000Z', price: 300000 }],
    score: { band: 'under', score: 0.12, expected_price: 340000, municipality: 'Testdorp', nis: '99999', at: '2026-11-01T10:00:00.000Z' },
    facts: { property_type: 'house', asking_price: 300000, postcode: '2999', locality: 'Testdorp', living_area: 150 }, note: '',
  }, over);

  test('star on a listing saves it in this browser only, with allow-listed facts', async ({ context, page, open, others }) => {
    await open(HOUSE_URL + '?searchId=abc', listing());
    await expect(big(page)).toHaveText('12% under the going rate');
    await expect(star(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(star(page)).toHaveAccessibleName('Add to watchlist');
    await expect(info(page)).toBeHidden();
    await star(page).click();
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(info(page)).toContainText('On your watchlist since');
    await expect(info(page)).toContainText('300.000');
    const list = await stored(context);
    expect(list).toHaveLength(1);
    const e = list[0];
    expect(e.id).toBe('immoweb:90000001');
    expect(e.url).toBe(HOUSE_URL);                                  // no query string
    expect(e.title).toBe('House · Testdorp (2999)');
    expect(e.score).toMatchObject({ band: 'under', score: 0.12, expected_price: 340000, nis: '99999' });
    expect(Object.keys(e.facts).every(k => ALLOWED.includes(k))).toBe(true);
    const raw = JSON.stringify(list);
    for (const secret of ['SECRET', 'Fictief', 'agent@example', 'fake-photo']) expect(raw).not.toContain(secret);
    // Nothing about the watchlist is sent anywhere, and sync still holds no listing data.
    expect(others).toEqual([]);
    expect(await (await worker(context)).evaluate(() => (globalThis as any).chrome.storage.sync.get(null))).toEqual({});
  });

  test('a later visit records the new price and shows the change; the star removes it again', async ({ context, page, open, api }) => {
    await seed(context, [entry()]);
    api.handle(route => json(route, 200, scored({ asking_price: 285000 })));
    await open(HOUSE_URL, listing({ transaction: { sale: { price: 285000 } }, price: { mainValue: 285000 } }));
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(info(page)).toContainText(/since 1 Nov 2026 at €\s?300\.000/);
    await expect(info(page).locator('.down')).toHaveText(/285\.000 \(−5%\)/);
    await expect.poll(async () => (await stored(context))[0].history.map((h: Obj) => h.price)).toEqual([300000, 285000]);
    const e = (await stored(context))[0];
    expect(e.price).toBe(285000);
    expect(e.saved_price).toBe(300000);
    await star(page).click();
    await expect(star(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(info(page)).toBeHidden();
    await expect.poll(() => stored(context)).toEqual([]);
  });

  test('no star for a listing without price, but a saved one can be removed and is marked sold', async ({ context, page, open, api }) => {
    await open(APT_URL, listing({ id: 90000002, price: { hidePrice: true, mainValue: null }, transaction: { sale: { price: null } } }));
    await expect(panel(page).locator('.msg-title')).toHaveText('Geen vraagprijs');   // a /nl/ page
    await expect(star(page)).toBeHidden();

    await seed(context, [entry()]);
    await open(HOUSE_URL, listing({ flags: { isSoldOrRented: true } }));
    await expect(panel(page).locator('.msg-title')).toHaveText('Marked as sold');
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await stored(context))[0].gone).toBe(true);
    expect(api.calls).toHaveLength(0);
  });

  test('search badge details: add to watchlist, star on the badge, price seen in results is recorded', async ({ context, page, batch }) => {
    batch.handle((route, body) => json(route, 200, { results: body.items.map(batchAnswer) }));
    await seed(context, [entry({ id: 'immoweb:7002', url: 'https://www.immoweb.be/nl/zoekertje/huis/te-koop/testdorp/2999/7002', saved_price: 420000, price: 420000,
      history: [{ at: '2026-11-01T10:00:00.000Z', price: 420000 }] })]);
    await openSearch(context, page, [{ id: 7001 }, { id: 7002, price: '€ 400.000' }]);
    await expect(badge(page, 7001)).toHaveText('−12% under');
    await expect(badge(page, 7002)).toHaveClass(/\bw\b/);            // already saved: star on its badge
    await expect.poll(async () => (await stored(context)).find(e => e.id === 'immoweb:7002')!.price).toBe(400000);

    await badge(page, 7001).click();
    await pop(page, 7001).getByRole('button', { name: /Add to watchlist/ }).click();
    await expect(pop(page, 7001).getByRole('button', { name: /On watchlist/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(badge(page, 7001)).toHaveClass(/\bw\b/);
    await expect(page).toHaveURL(SEARCH_URL);                        // the click did not open the card
    const e = (await stored(context)).find(x => x.id === 'immoweb:7001')!;
    expect(e.url).toBe('https://www.immoweb.be/nl/zoekertje/huis/te-koop/testdorp/2999/7001');
    expect(e.score.band).toBe('under');
    await page.keyboard.press('Escape');                              // open details cover the badge below
    await badge(page, 7002).click();
    await expect(pop(page, 7002).locator('.wnote')).toContainText(/420\.000, now −4\.8%/);
  });

  test('popup lists saved listings and removes one; the open panel follows live', async ({ context, page, open, api }) => {
    await seed(context, [entry(), entry({ id: 'immoweb:5', url: 'https://www.immoweb.be/en/classified/house/for-sale/b/3999/5', title: 'House · B (3999)', saved_at: '2026-11-02T10:00:00.000Z' })]);
    await open(HOUSE_URL, listing());
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    const p = await openPopup(context);
    await expect(p.locator('#wl-count')).toHaveText('(2)');
    await expect(p.locator('.wl-item')).toHaveCount(2);
    await expect(p.locator('.wl-item a.t').first()).toHaveAttribute('href', HOUSE_URL);
    await expect(p.locator('.wl-item').first()).toContainText('12% under the going rate');
    await p.getByRole('button', { name: 'Remove House · Testdorp (2999) from watchlist' }).click();
    await expect(p.locator('.wl-item')).toHaveCount(1);
    await expect(star(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(p.getByRole('link', { name: /Open full watchlist/ })).toHaveAttribute('href', '../watchlist/watchlist.html');
  });

  test('watchlist page: sort, note, CSV export, refresh through the API, clear all', async ({ context, batch }) => {
    await seed(context, [
      entry(),
      entry({ id: 'immoweb:6', url: 'https://www.immoweb.be/en/classified/house/for-sale/c/3999/6', title: '=HYPERLINK("x") House', price: 250000, saved_price: 280000,
        saved_at: '2026-10-01T10:00:00.000Z', history: [{ at: '2026-10-01T10:00:00.000Z', price: 280000 }, { at: '2026-11-20T10:00:00.000Z', price: 250000 }],
        score: { band: 'over', score: -0.08, expected_price: 230000 }, facts: { property_type: 'house', asking_price: 250000, postcode: '3999', living_area: 120 } }),
    ]);
    const p = await context.newPage();
    await p.goto(`chrome-extension://${await extId(context)}/watchlist/watchlist.html`);
    await expect(p.locator('.item')).toHaveCount(2);
    await expect(p.locator('#count')).toHaveText('(2)');
    await expect(p.locator('.item h2').first()).toHaveText('House · Testdorp (2999)');   // recently saved first
    await p.locator('#sort').selectOption('drop');
    await expect(p.locator('.item h2').first()).toHaveText('=HYPERLINK("x") House');
    await expect(p.locator('.item').first().locator('.change')).toHaveText(/−€\s?30\.000 \(−10\.7%\)/);
    await expect(p.locator('.item').first().locator('summary')).toHaveText('Price history (2)');

    const note = p.getByRole('textbox', { name: 'Note for House · Testdorp (2999)' });
    await note.fill('Viewing on Saturday');
    await note.blur();
    await expect.poll(async () => (await stored(context)).find(e => e.id === 'immoweb:90000001')!.note).toBe('Viewing on Saturday');

    const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Export CSV' }).click()]);
    const { readFileSync } = await import('node:fs');
    const csv = readFileSync((await dl.path())!, 'utf8');
    expect(dl.suggestedFilename()).toMatch(/^going-rate-watchlist-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv).toContain('title,locality,postcode');
    expect(csv).toContain(`"'=HYPERLINK(""x"") House"`);           // formula neutralised
    expect(csv).toContain('Viewing on Saturday');

    batch.handle((route, body) => json(route, 200, { results: body.items.map((it: Obj) => ({ key: it.key, ...scored({ band: 'fair', score: 0.02, expected_price: 306000 }) })) }));
    await p.getByRole('button', { name: 'Refresh going rates' }).click();
    await expect(p.locator('#status')).toHaveText('Going rates refreshed for 2 listings.');
    expect(batch.calls).toHaveLength(1);
    expect(batch.calls[0].lang).toBe('en');
    expect(batch.calls[0].body.items).toHaveLength(2);
    for (const it of batch.calls[0].body.items) expect(Object.keys(it).every(k => k === 'key' || ALLOWED.includes(k))).toBe(true);
    await expect(p.locator('.verdict').first()).toHaveText('Around the going rate');

    p.once('dialog', d => d.accept());
    await p.getByRole('button', { name: 'Clear all' }).click();
    await expect(p.locator('#empty')).toBeVisible();
    expect(await stored(context)).toEqual([]);
  });

  test('privacy: "Refresh going rates" sends the facts of Belgian listings only, never the link, the note or the price history', async ({ context, batch, others }) => {
    const facts = { property_type: 'house', asking_price: 300000, postcode: '2999', locality: 'Testdorp', street: 'Verzonnenstraat', number: '12', living_area: 150 };
    await seed(context, [
      entry({ facts, note: 'SECRET-NOTE' }),
      entry({ id: 'bienici:agence-1-96000001', url: 'https://www.bienici.com/annonce/vente/saint-fictif/maison/5pieces/agence-1-96000001', title: 'House · Saint-Fictif',
        postcode: null, facts: null, note: 'SECRET-NOTE' }),
    ].map((e, i) => (i ? { ...e, facts: { property_type: 'house', asking_price: 150000, locality: 'Saint-Fictif', living_area: 100 } } : e)));
    const p = await context.newPage();
    await p.goto(`chrome-extension://${await extId(context)}/watchlist/watchlist.html`);
    await expect(p.locator('.item')).toHaveCount(2);
    await expect(p.locator('.intro')).toContainText('sends the facts of your Belgian listings to Going Rate again');
    await expect(p.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', `${SITE}privacy/`);
    await p.getByRole('button', { name: 'Refresh going rates' }).click();
    await expect(p.locator('#status')).toHaveText('Going rates refreshed for 1 listing.');
    expect(batch.calls).toHaveLength(1);
    expect(batch.calls[0].body).toEqual({ items: [{ key: 'w0', ...facts }] });
    expect(others).toEqual([]);
  });

  test('v20: saving keeps the full cost estimate; the watchlist shows it and downloads it as text', async ({ context, page, open, api }) => {
    const extra = { items: [
      { key: 'mortgage_duty', period: 'once', amount: 2640, loan: 240000, ltv: 0.8 },
      { key: 'mortgage_deed', period: 'once', amount: 2472, fee: 500, admin: 855, vat: 285, mortgage_fee: 792, disbursements: 40 },
      { key: 'energy', period: 'year', amount: 2804, kwh_m2: 350, kwh_source: 'label', epc: 'D', area: 150, fuel: 'gas' },
      { key: 'mortgage_payment', period: 'month', amount: 1250, loan: 240000, rate_pct: 3.87, years: 25, total_interest: 135000, rate_period: '2026-10' },
      { key: 'evil', period: 'once', amount: 1 },
    ], once_total: 5112, yearly_total: 2804, monthly_total: 1484, not_included: ['upkeep'],
    all_in: { scenario: 'own_home', total: 314212, per_m2: 2095, loan: 240000, cash_needed: 74212 } };
    api.handle(route => json(route, 200, scored({ costs: { extra } })));
    await open(HOUSE_URL, listing());
    await expect(big(page)).toHaveText('12% under the going rate');
    await expect(panel(page).locator('.sum .tile.signing')).toContainText('At signing');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-panel.png', fullPage: true });
    await star(page).click();
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    const x = (await stored(context))[0].estimate;
    expect(x).toMatchObject({ price: 300000, duties: 6000, notary: 3100, all_in: 314212, cash_needed: 74212, loan: 240000,
      monthly_total: 1484, rate_pct: 3.87, rate_period: '2026-10', years: 25 });
    expect(x.items.map((i: Obj) => i.key)).toEqual(['mortgage_duty', 'mortgage_deed', 'energy', 'mortgage_payment']);

    const p = await context.newPage();
    await p.goto(`chrome-extension://${await extId(context)}/watchlist/watchlist.html`);
    await expect(p.locator('.item .estimate')).toContainText('all-in €');
    await expect(p.locator('.item .estimate')).toContainText('per month');
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '-watchlist.png' });
    const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Download the cost estimate for House/ }).click()]);
    expect(dl.suggestedFilename()).toBe('going-rate-house-testdorp-2999.txt');
    const { readFileSync } = await import('node:fs');
    const txt = readFileSync((await dl.path())!, 'utf8');
    for (const s of ['Going Rate · House · Testdorp (2999)', 'Registration duty (2%)', 'Mortgage deed', 'Mortgage repayment', 'Own money needed at signing',
      'Monthly cost', 'Mortgage rate 3.87 % (2026-10', 'Not advice']) expect(txt).toContain(s);
    const [csvDl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Export CSV' }).click()]);
    const csv = readFileSync((await csvDl.path())!, 'utf8');
    expect(csv).toContain('all_in,cash_needed,monthly_cost,mortgage_rate_pct');
    expect(csv).toContain('314212,74212,1484,3.87');
  });

  test('stored entries are sanitised: unknown sites, bad fields and over-long notes are dropped', async ({ context }) => {
    const p = await openPopup(context);
    const out = await p.evaluate(() => {
      const W = (globalThis as any).GoingRateWatchlist;
      return {
        other: W.sanitize({ id: 'x:1', url: 'https://evil.example/listing/1' }),
        http: W.sanitize({ id: 'x:1', url: 'http://www.immoweb.be/en/classified/x/1' }),
        ok: W.sanitize({ id: 'immoweb:1', url: 'https://www.immoweb.be/en/classified/house/for-sale/a/1000/1?x=1', note: 'n'.repeat(400),
          score: { band: 'evil', score: 'x', nis: '<b>' }, facts: { asking_price: 1, description: 'nope' }, html: '<script>' }),
      };
    });
    expect(out.other).toBeNull();
    expect(out.http).toBeNull();
    expect(out.ok.url).toBe('https://www.immoweb.be/en/classified/house/for-sale/a/1000/1');
    expect(out.ok.note).toHaveLength(300);
    expect(out.ok.score).toMatchObject({ band: 'not_comparable', score: null, nis: null });
    expect(out.ok.facts).toEqual({ asking_price: 1 });
    expect(out.ok.html).toBeUndefined();
  });
});

// ------------------------------------------------------------------ 1.4: Idealista Spain (price per m² + watchlist, no API)
test.describe('idealista spain', () => {
  const URL_ES = 'https://www.idealista.com/inmueble/90000009/';
  const esHtml = (price = '147.000 €', area = '59 m²', title = 'Dúplex en venta en Calle Inventada') => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Synthetic</title></head>
<body><main><h1 class="main-info__title"><span class="main-info__title-main">${title}</span><span class="main-info__title-minor">Pueblo Ficticio, Jaén</span></h1>
<div class="info-data"><span class="info-data-price"><span class="txt-bold">${price}</span></span></div>
<div class="info-features"><span>${area}</span><span>1 hab.</span></div><p class="comment">SECRET-ES-DESCRIPTION</p></main></body></html>`;
  const star = (page: Page) => panel(page).getByRole('button', { name: /watchlist|seguimiento|suivi|volglijst/i });

  test('shows price per m² and the INE trend for its region (Jaén: Andalucía), sends no listing data', async ({ context, page, api, batch, others, trend }) => {
    await context.route(URL_ES + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: esHtml() }));
    await page.goto(URL_ES);
    await expect(panel(page).locator('.chip')).toHaveText(/2492\s€\/m²/);
    await expect(panel(page)).toContainText('Precio de la vivienda en Andalucía: +12,5% en un año');
    await expect(panel(page)).toContainText('T3 2026; toda España: +11,9%');
    await expect(panel(page)).toContainText('147.000');
    expect(trend.calls).toHaveLength(1);
    expect(trend.calls[0]).not.toMatch(/90000009|147|Jaén|Ja%C3%A9n|Inventada/);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'es');
    await expect(panel(page).locator('tbody th').first()).toHaveText('Precio de venta');
    await expect(star(page)).toHaveAccessibleName('Añadir a la lista de seguimiento');
    await expect(panel(page).getByRole('link', { name: 'Cómo se calcula' })).toHaveAttribute('href', `${SITE}?lang=es`);
    expect(api.calls).toHaveLength(0);
    expect(batch.calls).toHaveLength(0);
    expect(others).toEqual([]);
  });

  test('watchlist: star saves it, a later price is recorded', async ({ context, page }) => {
    let html = esHtml();
    await context.route(URL_ES + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(URL_ES + '?xtmc=1');
    await star(page).click();
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const list = async () => sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []);
    const e = (await list())[0];
    expect(e).toMatchObject({ id: 'idealista:90000009', site: 'idealista', url: URL_ES, title: 'Piso · Calle Inventada, Pueblo Ficticio, Jaén', price: 147000, living_area: 59 });
    expect(JSON.stringify(e)).not.toContain('SECRET');
    html = esHtml('139.000 €');
    await page.reload();
    await expect(panel(page).locator('.watchinfo .down')).toHaveText(/139\.000\s€ \(−5,4%\)/);
    await expect(panel(page).locator('.watchinfo')).toContainText('En tu lista de seguimiento');
  });

  test('rental listings get no panel', async ({ context, page }) => {
    await context.route(URL_ES + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: esHtml('600 €/mes', '59 m²', 'Piso en alquiler en Calle Inventada') }));
    await page.goto(URL_ES);
    await page.waitForTimeout(800);
    await expect(panel(page)).toHaveCount(0);
  });

  // 1.7: the same listing on Idealista's other language versions. Synthetic pages.
  const page2 = (lang: string, title: string, minor: string, price = '€ 380,000', area = '210 m²') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Synthetic</title></head>
<body><main><h1 class="main-info__title"><span class="main-info__title-main">${title}</span><span class="main-info__title-minor">${minor}</span></h1>
<div class="info-data"><span class="info-data-price"><span class="txt-bold">${price}</span></span></div>
<div class="info-features"><span>${area}</span><span>4 bedrooms</span></div></main></body></html>`;

  test('English Idealista page: English panel, house type, region from the place line', async ({ context, page, trend }) => {
    const u = 'https://www.idealista.com/en/inmueble/90000011/';
    await context.route(u + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page2('en', 'Detached house for sale in Calle Inventada', 'Pueblo Ficticio, Costa Blanca') }));
    await page.goto(u);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'en');
    await expect(panel(page).locator('.chip')).toHaveText(/1[.,\s ]?810/);
    await expect(panel(page)).toContainText('House prices in the Valencian Community: −2.0% in a year');
    await expect(panel(page)).toContainText('Q3 2026; all of Spain: +11.9%');
    await panel(page).getByRole('button', { name: /watchlist/i }).click();
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const e = (await sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []))[0];
    expect(e).toMatchObject({ id: 'idealista:90000011', site: 'idealista', url: u, price: 380000, living_area: 210 });
    expect(trend.calls).toHaveLength(1);
  });

  test('German and French Idealista pages: types read, each gets a panel in its own language; rentals in any language get none', async ({ context, page }) => {
    const de = 'https://www.idealista.com/de/inmueble/90000012/';
    await context.route(de + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page2('de', 'Wohnung zu verkaufen in Calle Inventada', 'Pueblo Ficticio, Mallorca', '250.000 €', '100 m²') }));
    await page.goto(de);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'de');
    await expect(panel(page)).toContainText(/Immobilienpreise, Spanien: \+11,9\s% in einem Jahr/);   // Mallorca: no figure in the mock, so Spain
    const fr = 'https://www.idealista.com/fr/inmueble/90000013/';
    await context.route(fr + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page2('fr', 'Appartement à vendre à Calle Inventada', 'Pueblo Ficticio, Málaga', '200 000 €', '80 m²') }));
    await page.goto(fr);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'fr');
    await expect(panel(page)).toContainText('Prix des logements, Andalousie : +12,5 % sur un an');
    const rent = 'https://www.idealista.com/en/inmueble/90000014/';
    await context.route(rent + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page2('en', 'Flat / apartment for rent in Calle Inventada', 'Málaga', '€ 900/month') }));
    await page.goto(rent);
    await page.waitForTimeout(800);
    await expect(panel(page)).toHaveCount(0);
  });


  // spain.js in a sandbox (content scripts live in an isolated world the page cannot reach).
  test('types in every site language; region names: longest match wins, islands and coasts count, unknown places give none', async () => {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const sb: Obj = { URL, Intl, setInterval: () => 0, setTimeout: () => 0, location: { href: 'https://example.test/' }, document: {} };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(readFileSync(resolve(EXT, 'src', 'i18n.js'), 'utf8'), sb);
    Object.assign(sb, { GoingRatePanel: {}, GoingRateWatchlist: null, GoingRateSettings: { onChange() {}, get: () => new Promise(() => {}) } });
    vm.runInContext(readFileSync(resolve(EXT, 'src', 'spain.js'), 'utf8'), sb);
    const Sp = sb.GoingRateSpain;
    expect(['Penthouse for sale in X', 'Wohnung zu verkaufen in X', 'Appartement à vendre à X', 'Villa in vendita in X',
      'Grundstück zu verkaufen in X', 'Plot for sale in Calle de la Casa', 'Ático en venta en Calle Mayor', 'Moradia à venda em X',
      'Flat / apartment for sale in Calle Villa', 'Dúplex en venta en Calle Inventada', 'Casa o chalet en venta en Calle Inventada', 'Garaje en venta en X',
      'Houses for sale in La Malagueta - Monte Sancha', 'Flats for sale in X', 'Duplexes for sale in X']   // Fotocasa /en/ titles are plural
      .map(t => Sp.typeOf(t))).toEqual(['apartment', 'apartment', 'apartment', 'house', 'land', 'land', 'apartment', 'house', 'apartment', 'apartment', 'house', 'other',
        'house', 'apartment', 'apartment']);
    expect(['Castilla y León', 'León', 'La Palma, Canarias', 'Palma de Mallorca', 'Costa Brava', 'Comunitat Valenciana',
      'Valencia', 'Bilbao, Bizkaia', 'Pueblo Ficticio', 'Napoleonstraat', '/es/comprar/vivienda/malaga-capital/x/1/d']
      .map(s => Sp.regionOf([s]))).toEqual(['CL', 'CL', 'CN', 'IB', 'CT', 'VC', 'VC', 'PV', null, null, 'AN']);
  });

  test('INE unreachable: no number at all, the plain note; stale figures say so', async ({ context, page, trend }) => {
    trend.handle(route => json(route, 503, { detail: 'INE is not reachable' }));
    await context.route(URL_ES + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: esHtml() }));
    await page.goto(URL_ES);
    await expect(panel(page)).toContainText('Aún no hay precio de mercado para España');
    await page.waitForTimeout(500);
    await expect(panel(page).locator('.msg')).not.toContainText('%');
    trend.handle(route => json(route, 200, { ...TREND_DATA, stale: true }));
    await page.reload();
    await expect(panel(page)).toContainText('Precio de la vivienda en Andalucía: +12,5% en un año');
    await expect(panel(page)).toContainText('No se ha podido contactar con el INE: son las últimas cifras cargadas.');
  });
});

// ------------------------------------------------------------------ gaps: sender check, full watchlist, failed save
// ------------------------------------------------------------------ 1.8: Italy (Idealista.it, Immobiliare.it; ISTAT trend)
test.describe('italy', () => {
  // Synthetic pages with the structure of the real sites (checked live on 11 Dec 2026).
  const idIt = (lang: string, title: string, minor: string, price: string, area: string, where: string) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Synthetic</title></head>
<body><main><h1 class="main-info__title"><span class="main-info__title-main">${title}</span><span class="main-info__title-minor">${minor}</span></h1>
<div class="info-data"><span class="info-data-price"><span class="txt-bold">${price}</span></span></div>
<div class="info-features"><span>14 locali</span><span>${area}</span></div><div id="headerMap">${where}</div><p>SECRET-IT-DESCRIPTION</p></main></body></html>`;
  const imm = (lang: string, h1: string, pairs: [string, string][]) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Synthetic</title></head>
<body><main><h1 class="Title_title__x1">${h1}</h1><div class="Price_price__x2">${(pairs.find(p => /prezzo|price/i.test(p[0])) || ['', ''])[1]}</div>
<dl>${pairs.map(([k, v]) => `<dt class="Item_title__x3">${k}</dt><dd class="Item_description__x4">${v}</dd>`).join('')}</dl><p>SECRET-IMM-DESCRIPTION</p></main></body></html>`;
  const star = (page: Page) => panel(page).getByRole('button', { name: /watchlist|osservazione|seguimiento|suivi|volglijst/i });

  test('English Idealista.it page: price per m², ISTAT trend for central Italy (Lucca), watchlist; no listing data sent', async ({ context, page, trend, api, others }) => {
    const u = 'https://www.idealista.it/en/immobile/96000001/';
    await context.route(u + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
      body: idIt('en', 'Villa for sale in Via Inventata', "Sant'Anna, Lucca", '800,000 €', '350 m²', 'Location Via del Prato District Pueblo Lucca Lucca') }));
    await page.goto(u);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'en');
    await expect(panel(page).locator('.chip')).toHaveText(/2[.,\s\u202f]?286/);
    await expect(panel(page)).toContainText('House prices in central Italy: +5.5% in a year');
    await expect(panel(page)).toContainText('Q2 2026; all of Italy: +3.0%');
    // buyer's costs: which taxes apply, never an amount (no live source for Italian rates)
    const apply = panel(page).locator('.apply li');
    await expect(apply).toHaveCount(5);
    await expect(apply.first()).toHaveText('Registration tax, lower for a first home');
    expect((await panel(page).locator('.apply').innerText())).not.toMatch(/\d/);
    // v21: repayment and insurance from the country's live parameters, computed in the browser (only ?country= is sent)
    const sec = panel(page).locator('#gr-apply').locator('..');
    await expect(sec).toContainText('Mortgage repayment');
    await expect(sec).toContainText('Home insurance');
    await expect(sec).toContainText('Debt balance insurance');
    await expect(sec).toContainText(/€\s?3[.,]035 per month/);   // 640,000 at 3 % over 25 years
    expect(abroadCalls.at(-1)).toBe(ABROAD + '?country=IT');
    await star(page).click();
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const e = (await sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []))[0];
    expect(e).toMatchObject({ id: 'idealistait:96000001', url: u, price: 800000, living_area: 350 });
    // v21: the repayment and insurance shown are saved too, marked indicative
    expect(e.estimate).toMatchObject({ country: 'IT', indicative: true, price: 800000, loan: 640000, rate_pct: 3, years: 25 });
    expect(e.estimate.items.map((i: any) => i.key)).toEqual(['mortgage_payment', 'home_insurance', 'loan_insurance']);
    expect(e.estimate.monthly_total).toBe(3035 + Math.round((150 + e.estimate.items[2].amount) / 12));
    expect(JSON.stringify(e)).not.toContain('SECRET');
    expect(trend.calls).toEqual([TREND_IT]);
    expect(api.calls).toHaveLength(0);
    expect(others).toEqual([]);
  });

  test('Immobiliare.it in English: the labelled feature list; Rome gets its own series; rentals get no panel', async ({ context, page }) => {
    const u = 'https://www.immobiliare.it/en/annunci/196000002/';
    await context.route(u + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: imm('en', 'Apartment via Inventata, Centro Storico, Rome',
      [['Type', 'Apartment | Full ownership'], ['Contract', 'Sale'], ['Surface', '80 m²'], ['Surface', '80.0 m²'], ['Price', '€ 400,000'], ['Price per m²', '5,000 €/m²']]) }));
    await page.goto(u);
    await expect(panel(page).locator('.chip')).toHaveText(/5[.,\s\u202f]?000/);
    await expect(panel(page)).toContainText('House prices in Rome: +7.0% in a year');
    const rent = 'https://www.immobiliare.it/en/annunci/196000003/';
    await context.route(rent + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: imm('en', 'Apartment via Inventata, Rome',
      [['Type', 'Apartment'], ['Contract', 'Rent'], ['Surface', '80 m²'], ['Price', '€ 1,200/month']]) }));
    await page.goto(rent);
    await page.waitForTimeout(800);
    await expect(panel(page)).toHaveCount(0);
  });

  test('Immobiliare.it new-build project (many units, a price range): the project note, no trend', async ({ context, page, trend }) => {
    const u = 'https://www.immobiliare.it/en/annunci/196000006/';
    await context.route(u + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: imm('en', 'New build Apartments in Milan',
      [['Type', 'Project'], ['Contract', 'Sale - Download brochure'], ['Unit', '264 residential'], ['Price', '€ 368,500 - € 1,351,500']]) }));
    await page.goto(u);
    await expect(panel(page)).toContainText('New-build project');
    await page.waitForTimeout(500);
    expect(trend.calls).toEqual([]);
  });

  test('Immobiliare.it in Italian: Italian panel; an area without its own figure falls back to Italy', async ({ context, page }) => {
    const u = 'https://www.immobiliare.it/annunci/196000004/';
    await context.route(u + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: imm('it', 'Villa bifamiliare via Inventata, Frazione Finta, Lecce',
      [['Tipologia', 'Villa bifamiliare | Intera proprietà'], ['Contratto', 'Vendita'], ['Superficie', '150 m²'], ['Prezzo', '€ 300.000'], ['Prezzo al m²', '2.000 €/m²']]) }));
    await page.goto(u);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'it');
    await expect(panel(page).locator('.chip')).toHaveText(/2[.,\s\u202f]?000/);
    await expect(panel(page)).toContainText('Italia: +3,0%');   // Lecce = south; no south figure in the mock, so Italy
  });

  test('ISTAT unreachable: no number, the plain note', async ({ context, page, trend }) => {
    trend.handle(route => json(route, 503, { detail: 'ISTAT is not reachable' }));
    const u = 'https://www.idealista.it/en/immobile/96000005/';
    await context.route(u + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: idIt('en', 'Flat for sale in Via Inventata', 'Centro, Milano', '250,000 €', '70 m²', 'Milano Milano') }));
    await page.goto(u);
    await expect(panel(page)).toContainText('No going rate for Italy');
    await page.waitForTimeout(500);
    await expect(panel(page).locator('.msg')).not.toContainText('%');
  });

  test('Italian places: province named last wins, Rome/Milan/Turin only for the comune itself', async () => {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const sb: Obj = { URL, Intl, setInterval: () => 0, setTimeout: () => 0, location: { href: 'https://example.test/' }, document: {} };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(readFileSync(resolve(EXT, 'src', 'i18n.js'), 'utf8'), sb);
    Object.assign(sb, { GoingRatePanel: {}, GoingRateWatchlist: null, GoingRateSettings: { onChange() {}, get: () => new Promise(() => {}) } });
    vm.runInContext(readFileSync(resolve(EXT, 'src', 'spain.js'), 'utf8'), sb);
    const Sp = sb.GoingRateSpain;
    expect(['Location Via del Prato District Pueblo Lucca Lucca', 'Bergamo', 'Venezia', 'Firenze', 'Palermo', "L’Aquila", 'Tuscany', 'Lake Como', 'Paese Ficticio']
      .map(t => Sp.regionOf([t], 'IT'))).toEqual(['CE', 'NW', 'NE', 'CE', 'SI', 'SI', 'CE', 'NW', null]);
    expect(['Centro Storico, Roma', 'Trastevere, Rome', 'Navigli, Milano', 'Torino', 'Fiumicino, Roma Capitale', 'Via Roma, Lucca']
      .map(t => Sp.cityOf(t))).toEqual(['ROMA', 'ROMA', 'MILANO', 'TORINO', null, null]);
    expect(['Appartamento in vendita in Via X', 'Attico in vendita in X', 'Villa bifamiliare', 'Casa indipendente in vendita in X', 'Terreno edificabile in vendita in X', 'Mansarda in vendita in X']
      .map(t => Sp.typeOf(t))).toEqual(['apartment', 'apartment', 'house', 'house', 'land', 'apartment']);
    expect(Sp.countryOf('https://www.immobiliare.it/annunci/1234567/')).toBe('IT');
    expect(Sp.countryOf('https://www.idealista.com/inmueble/1234567/')).toBe('ES');
  });
});

// The other Belgian sites (extension 1.17): SYNTHETIC pages, invented homes, with the structure of the real sites (checked on
// 26 Dec 2026). Each ends with another home under a "similar" heading: none of its facts may end up in the request.
test.describe('belgium', () => {
  const doc = (body: string, title = 'Synthetic', ld: Obj | null = null, lang = 'nl') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title>
${ld ? `<script type="application/ld+json">${JSON.stringify(ld)}</script>` : ''}</head><body><nav><a href="#">Te koop</a></nav><main>${body}<p>SECRET-BE-DESCRIPTION</p></main></body></html>`;
  const others_ = (h: string) => `<section><h2>${h}</h2><div>€ 999.000</div><div>8888 Elders</div><dl><dt>Bewoonbare oppervlakte</dt><dd>999 m²</dd><dt>Bouwjaar</dt><dd>1666</dd></dl></section>`;
  const dl = (p: [string, string][]) => `<dl>${p.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const rows = (p: [string, string][]) => `<table><tbody>${p.map(([k, v]) => `<tr><td class="name">${k}</td><td class="value">${v}</td></tr>`).join('')}</tbody></table>`;
  const serve = (context: BrowserContext, url: string, body: string) =>
    context.route(url + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));

  const CASES: { name: string; url: string; html: string; sent: Obj }[] = [
    { name: 'Immoscoop', url: 'https://www.immoscoop.be/te-koop/2999-testdorp/1ABCD',
      html: doc(`<h1>Huis te koop</h1><div>€ 439.000</div>${dl([['Type pand', 'Eengezinswoning'], ['Bewoonbare oppervlakte', '199 m²'], ['Perceeloppervlakte', '541 m²'], ['Bouwjaar', '1974'], ['EPC-score', '417 kWh/(m² jaar)'], ['EPC-label', 'E'], ['Kadastraal inkomen', '€ 1.550']])}${others_('Vergelijkbare panden')}`,
        'Huis te koop', { '@type': 'House', address: { streetAddress: 'Voorbeeldstraat 58', postalCode: '2999', addressLocality: 'Testdorp' }, geo: { latitude: 50.9, longitude: 4.7 } }),
      sent: { property_type: 'house', asking_price: 439000, postcode: '2999', locality: 'Testdorp', street: 'Voorbeeldstraat', number: '58', living_area: 199, plot_area: 541, build_year: 1974, epc: 'E', sale_type: 'private', lat: 50.9, lon: 4.7, epc_kwh_m2: 417, cadastral_income: 1550 } },
    { name: 'Biddit (auction)', url: 'https://www.biddit.be/nl/catalog/detail/999001',
      html: doc(`<h1>Huis te koop - 4 kamer(s)</h1><p>2999 Testdorp- Voorbeeldstraat 9</p><p>Openbare verkoop</p><div>Huidig bod</div><div>€ 211.000</div>${dl([['Bouwjaar', '1930'], ['Oppervlakte grond', '196 m²'], ['Aantal gevels', '2'], ['Staat van het gebouw', 'Te renoveren']])}`),
      sent: { property_type: 'house', asking_price: 211000, postcode: '2999', locality: 'Testdorp', street: 'Voorbeeldstraat', number: '9', plot_area: 196, facades: 2, build_year: 1930, sale_type: 'auction', condition: 'to_renovate' } },
    { name: 'Immo Notaire (French, EPC from the picture, total kWh ignored)', url: 'https://immo.notaire.be/fr/testville-maison/a-vendre/1-rue-inventee-4999-testville/999002',
      html: doc(`<h1>Maisons</h1><div>115 000 €</div><p>Rue Inventée 146, 4999 Testville</p>${dl([['Type de bien', 'Maison'], ['Surface habitable', '120 m²'], ['Revenu cadastral', '525 €'], ['Consommation totale', '50 658 kWh/an'], ['Consommation spécifique', '307 kWh/m2/an']])}<img src="/assets/PEB_D.png" alt="">`, 'Maison à vendre', null, 'fr'),
      sent: { property_type: 'house', asking_price: 115000, postcode: '4999', locality: 'Testville', street: 'Rue Inventée', number: '146', living_area: 120, epc: 'D', sale_type: 'private', epc_kwh_m2: 307, cadastral_income: 525 } },
    { name: 'Realo (English, label in the EPC value)', url: 'https://www.realo.be/en/voorbeeldstraat-7-2999-testdorp/9990003',
      html: doc(`<h1 class="address">Voorbeeldstraat 7, 2999 Testdorp</h1><p>House for sale</p><ul><li><div class="title">Asking price</div><div class="value"><span hidden>495000</span> € 495.000</div></li></ul>${rows([['Property type', 'House'], ['Habitable area', '140m<sup>2</sup>'], ['Lot size', '60m<sup>2</sup>'], ['EPC value <span></span>', '60kWh/(m<sup>2</sup>/year) (A)'], ['P-Score <a href="#"><i></i></a>', 'B: low'], ['G-Score', 'C: medium']])}`, 'Voorbeeldstraat 7', null, 'en'),
      sent: { property_type: 'house', asking_price: 495000, postcode: '2999', locality: 'Testdorp', street: 'Voorbeeldstraat', number: '7', living_area: 140, plot_area: 60, epc: 'A', sale_type: 'private', flood_p: 'B', flood_g: 'C', epc_kwh_m2: 60 } },
    { name: 'ERA (price in the page data only)', url: 'https://www.era.be/nl/te-koop/testdorp/huis/testdorp-woning-met-tuin',
      html: doc(`<h1>Woning met tuin</h1>${dl([['Bewoonbare oppervlakte', '132 m²'], ['Perceeloppervlakte', '140 m²'], ['Bouwjaar', 'van 1919 tot 1930'], ['Kadastraal inkomen', '€376,00'], ['Verwarmingsmateriaal', 'Gas'], ['EPC', 'E']])}${others_('Andere panden in de buurt')}`,
        'Woning met tuin', { '@type': 'Residence', address: { streetAddress: 'Voorbeeldstraat 67', postalCode: '2999', addressLocality: 'Testdorp' }, offers: { price: 135000 } }),
      sent: { property_type: 'house', asking_price: 135000, postcode: '2999', locality: 'Testdorp', street: 'Voorbeeldstraat', number: '67', living_area: 132, plot_area: 140, build_year: 1930, epc: 'E', sale_type: 'private', heating: 'gas', cadastral_income: 376 } },
    { name: 'Century 21 (values before their labels)', url: 'https://www.century21.be/nl/pand/te-koop/huis/testdorp/aBcDeFgHiJkLmNoP',
      html: doc(`<h1>Huis te koop in TESTDORP</h1><div>€ 150.000</div><div><div>2</div><div>Gevels</div><div>130 m²</div><div>Oppervlakte grond</div></div><div><div><span>Bewoonbare oppervlakte</span></div><div><span>340 m²</span></div></div><div>Staat</div><div>Te renoveren</div>`,
        'Huis te koop', { '@type': 'RealEstateListing', address: { streetAddress: 'Voorbeeldstraat 69', postalCode: '2999', addressLocality: 'TESTDORP' }, offers: { price: ' 150.000' } }),
      sent: { property_type: 'house', asking_price: 150000, postcode: '2999', locality: 'TESTDORP', street: 'Voorbeeldstraat', number: '69', living_area: 340, plot_area: 130, facades: 2, sale_type: 'private', condition: 'to_renovate' } },
    { name: 'Trevi (a flat never gets the plot of the building)', url: 'https://www.trevi.be/fr/bien/9990005/1/appartement/Testville',
      html: doc(`<h1>Appartement 3 chambres 320.000 €</h1>${dl([['Superficie habitable', '102 m²'], ['Superficie terrain', '37.18 ares'], ['Code postal', '1999 Testville']])}<img src="/img/peb_d.svg"><img src="/img/peb_d.svg">`, 'Appartement', null, 'fr'),
      sent: { property_type: 'apartment', asking_price: 320000, postcode: '1999', locality: 'Testville', living_area: 102, epc: 'D', sale_type: 'private' } },
  ];

  for (const c of CASES) {
    test(`${c.name}: full panel, exactly these facts are sent, watchlist`, async ({ context, page, api, others }) => {
      await serve(context, c.url, c.html);
      await page.goto(c.url);
      await expect(panel(page).locator('.chip')).toHaveText(/^−12\s?%$/, { timeout: 15_000 });
      expect(api.calls).toHaveLength(1);
      expect(api.calls[0].body).toEqual(c.sent);
      expect(JSON.stringify(api.calls[0])).not.toContain('SECRET-BE');
      expect(others.filter(u => !/\/(assets|img)\//.test(u))).toEqual([]);
      const sw = context.serviceWorkers()[0];
      const read = () => sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []);
      await panel(page).locator('button.watch').click();
      await expect.poll(async () => (await read() as Obj[]).map(e => [e.url, e.price])).toEqual([[c.url, c.sent.asking_price]]);
    });
  }

  test('homes for rent, search pages and the rest of these sites get no panel; a refusal page gets no price talk', async ({ context, page, api }) => {
    const rent = 'https://www.trevi.be/fr/bien/9990006/1/appartement/Testville';
    await serve(context, rent, doc('<h1>Appartement à louer 950 €</h1><p>1999 Testville</p>', 'Appartement à louer', null, 'fr'));
    const search = 'https://www.realo.be/en/search/house/for-sale/testdorp-2999';
    await serve(context, search, doc('<h1>Houses for sale</h1><div>€ 300.000</div><div>2999 Testdorp</div>', 'Search'));
    for (const u of [rent, search]) { await page.goto(u); await page.waitForTimeout(1500); await expect(panel(page), u).toHaveCount(0); }
    const blocked = 'https://www.realo.be/en/voorbeeldstraat-8-2999-testdorp/9990008';
    await serve(context, blocked, '<!doctype html><title>403</title><h1>403 Forbidden</h1>');
    await page.goto(blocked);
    await expect(panel(page)).toContainText('Listing details not found', { timeout: 15_000 });
    expect(api.calls).toHaveLength(0);
  });

  test('a page that fills in late, then moves to another listing without loading: each is read once it is there', async ({ context, page, api }) => {
    const a = 'https://www.biddit.be/nl/catalog/detail/999010', b = 'https://www.biddit.be/nl/catalog/detail/999011';
    const home = (price: string) => `<h1>Huis te koop</h1><p>2999 Testdorp- Voorbeeldstraat 9</p><p>Uit de hand</p><div>${price}</div><div>Bewoonbare oppervlakte</div><div>120 m²</div>`;
    await serve(context, a, `<!doctype html><html><head><title>Biddit</title></head><body><main></main><script>setTimeout(() => { document.querySelector('main').innerHTML = ${JSON.stringify(home('€ 300.000'))}; }, 1200)</script></body></html>`);
    await page.goto(a);
    await expect.poll(() => api.calls.map(c => c.body.asking_price), { timeout: 15_000 }).toEqual([300000]);
    await page.evaluate(([url, html]) => { history.pushState({}, '', url); setTimeout(() => { document.querySelector('main')!.innerHTML = html; }, 1200); }, [b, home('€ 410.000')]);
    await expect.poll(() => api.calls.map(c => c.body.asking_price), { timeout: 15_000 }).toEqual([300000, 410000]);
  });

  test('reading numbers and areas', async () => {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const box: Obj = {};
    for (const f of ['extract', 'belgium']) vm.runInNewContext(readFileSync(resolve(EXT, 'src', `${f}.js`), 'utf8'), { globalThis: box, URL });
    const B = box.GoingRateBelgium;
    for (const [s, v] of [['1.234', 1234], ['50 658', 50658], ['376,00', 376], ['132.00', 132], ['1.250.000', 1250000], ['12.5', 12.5], ['x', null]] as const) expect(B.number(s), s).toBe(v);
    for (const [s, v] of [['199 m²', 199], ['140m2', 140], ['ca. 3724 m²', 3724], ['37.18 ares', 3718], ['5a 41ca', 541], ['1 ha 20 a', 12000], ['1.074 m²', 1074], ['18.7 m', null], ['541', null], ['3 slaapkamers', null]] as const) expect(B.area(s), s).toBe(v);
    expect(B.parseListingUrl('https://www.immoscoop.be/zoeken/te-koop')).toBeNull();
    expect(B.parseListingUrl('https://www.some-agency.be/te-koop/huis/1')).toBeNull();   // only after a click
  });

  test('"Score this page": any other Belgian site, after a click, that page only', async ({}, testInfo) => {
    // The browser gives access to the tab in front when the user clicks the toolbar button (activeTab). A test cannot click
    // there, so this copy of the extension gets that access from its manifest; everything else is the real thing.
    const fs = await import('node:fs');
    const dir = testInfo.outputPath('ext');
    fs.cpSync(EXT, dir, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(resolve(dir, 'manifest.json'), 'utf8'));
    manifest.host_permissions = ['https://*/*'];
    fs.writeFileSync(resolve(dir, 'manifest.json'), JSON.stringify(manifest));
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), { channel: EXT_CHANNEL, headless: true,
      args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] });
    try {
      await agree(context);
      const sent: Obj[] = [];
      await context.route(u => u.protocol === 'https:', r => r.abort());
      await context.route(isApi, r => { sent.push(r.request().postDataJSON()); return json(r, 200, scored()); });
      const home = doc(`<h1>€849.000</h1><p>€865.980 incl. 2% registratierechten</p><p>€950.880 incl. 12% registratierechten</p><p>Voorbeeldstraat 2, 2999 TESTDORP</p>
        <p>Bouwjaar 2024</p><p>Grond Oppervlakte 547m²</p><p>Totale Oppervlakte 366m²</p><p>Verwarming Warmtepomp</p><p>EPC Label A</p><p>Energieprestatie 8 kWh/m²jaar</p><p>Overstromingsgevoeligheid P Score Klasse B</p>`, 'Huis te koop in Testdorp');
      const list = doc([1, 2, 3, 4].map(i => `<h2>Huis ${i}</h2><div>€ ${i}50.000</div><div>2999 Testdorp</div><div>${i}00 m² bewoonbaar</div>`).join(''), 'Te koop');
      const dutch = doc('<h1>Huis te koop</h1><div>€ 400.000</div><p>Voorbeeldstraat 2, 1234 AB Testdam</p><p>Woonoppervlakte 100 m²</p>', 'Huis te koop');
      const pages: Obj = { 'https://www.agency-invented.be/kopen/huis-1': home, 'https://www.agency-invented.be/kopen': list, 'https://www.makelaar-invented.nl/huis': dutch };
      for (const [u, h] of Object.entries(pages)) await context.route(u, r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: h }));
      const [sw] = context.serviceWorkers().length ? context.serviceWorkers() : [await context.waitForEvent('serviceworker')];
      const ask = async (url: string) => {
        const page = await context.newPage();
        await page.goto(url);
        await page.waitForTimeout(1200);
        await expect(panel(page)).toHaveCount(0);                       // nothing before the click
        const tab = await sw.evaluate(async u => { const t = (await (globalThis as any).chrome.tabs.query({})).find((x: any) => x.url === u); return { id: t.id, url: t.url }; }, url);
        const pop = await context.newPage();
        await pop.addInitScript(t => { const c = (globalThis as any).chrome; if (c?.tabs) c.tabs.query = (_: unknown, cb: (x: unknown[]) => void) => cb([t]); }, tab);
        await pop.goto(`chrome-extension://${new URL(sw.url()).host}/popup/popup.html`);
        await Promise.all([pop.waitForEvent('close'), pop.getByRole('button', { name: 'Score this page' }).click()]);
        return page;
      };
      const page = await ask('https://www.agency-invented.be/kopen/huis-1');
      await expect(panel(page).locator('.chip')).toHaveText(/^−12\s?%$/, { timeout: 15_000 });
      await expect(panel(page)).toContainText('onder de marktprijs');   // the page is Dutch
      expect(sent).toEqual([{ property_type: 'house', asking_price: 849000, postcode: '2999', locality: 'TESTDORP', street: 'Voorbeeldstraat', number: '2', living_area: 366,
        plot_area: 547, build_year: 2024, epc: 'A', sale_type: 'private', flood_p: 'B', epc_kwh_m2: 8, heating: 'heat_pump' }]);
      await page.evaluate(() => history.pushState({}, '', '/kopen/huis-2'));
      await expect(panel(page)).toHaveCount(0);                         // the click was for that page only
      for (const u of ['https://www.agency-invented.be/kopen', 'https://www.makelaar-invented.nl/huis']) {
        await expect(panel(await ask(u)), u).toContainText('Gegevens niet gevonden', { timeout: 15_000 });
      }
      expect(sent).toHaveLength(1);
    } finally { await context.close(); }
  });
});

// The other euro countries (extension 1.15): SYNTHETIC pages with the structure of the real sites (checked live on 25 Dec 2026;
// Idealista.pt could not be opened then and uses the page structure of Idealista in Spain and Italy).
test.describe('europe', () => {
  const page_ = (body: string, title = 'Synthetic', ld: Obj[] = []) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
${ld.map(j => `<script type="application/ld+json">${JSON.stringify(j)}</script>`).join('')}</head><body><main>${body}<p>SECRET-EU-DESCRIPTION</p></main></body></html>`;
  const crumbs = (...names: string[]) => ({ '@type': 'BreadcrumbList', itemListElement: names.map((name, i) => ({ '@type': 'ListItem', position: i + 1, name })) });
  const dl = (pairs: [string, string][]) => `<dl>${pairs.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const serve = (context: BrowserContext, url: string, body: string) =>
    context.route(url + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
  const saved = async (context: BrowserContext) => {
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    return (await sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || [])) as Obj[];
  };
  test.beforeEach(() => { euCalls.length = 0; abroadCalls.length = 0; euDown.on = false; });

  test('a robot check or error page is never called "price on request"', async ({ page, context }) => {
    const url = 'https://www.immobilienscout24.de/expose/960000099';
    await serve(context, url, page_('<h1>Ich bin kein Roboter</h1>', 'Ich bin kein Roboter'));
    await page.goto(url);
    await expect(panel(page)).toContainText('Angaben zum Inserat nicht gefunden', { timeout: 20_000 });
    await expect(panel(page)).not.toContainText(/auf Anfrage|Kein Angebotspreis/);
    const kv = 'https://www.kv.ee/9600098';   // refused visitors get a page with only a heading
    await serve(context, kv, page_('<h1>Sorry, you have been blocked</h1>', 'Blocked'));
    await page.goto(kv);
    await expect(panel(page)).toContainText('Listing details not found', { timeout: 20_000 });
    await expect(panel(page)).not.toContainText('No asking price');
  });

  const FR = 'https://www.bienici.com/annonce/vente/saint-fictif/maison/5pieces/agence-1-96000001';
  const frHtml = (h1 = 'Achat maison 5 pièces 100 m²24999 Saint-Fictif (Centre-ville)', price = '150 000 €') => page_(
    `<div class="detailedSheetFirstBlock"><div class="titleInside"><h1>${h1}</h1></div></div>
     <div class="ad-price"><div class="ad-price__price ad-price__price--big"><span class="ad-price__the-price">${price}</span></div></div>
     <div class="allDetails"><div class="labelInfo"><span>9 190 m² de terrain</span></div></div>`);

  test('France: official median, expected rent, yield and letting rule; only the department number is sent', async ({ context, page, others, api }) => {
    await serve(context, FR, frHtml());
    await page.goto(FR);
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'fr');
    await expect(big(page)).toHaveText('25 % sous la médiane à Saint-Fictif');
    await expect(panel(page).locator('.score')).toHaveClass(/under/);
    await expect(panel(page)).toContainText('Sans correction pour la taille');     // never a bare bargain
    await expect(panel(page)).toContainText('120 ventes');
    const let_ = panel(page).locator('#gr-let').locator('..');
    await expect(let_).toContainText(/1[.\s\u00a0\u202f]?000\s€ par mois/);          // 10 €/m² x 100 m²
    await expect(let_).toContainText(/8,0\s%/);                                       // 12,000 / 150,000
    await expect(let_).toContainText('classés G');
    await expect(let_).toContainText('administration fiscale belge');
    await expect(let_).toContainText('Loyer moins coût mensuel');
    expect(euCalls.sort()).toEqual([EU + 'local?country=FR&dep=24', EU + 'market?country=FR']);
    expect(abroadCalls).toEqual([ABROAD + '?country=FR']);
    expect(api.calls).toHaveLength(0);
    expect(others).toEqual([]);
    await panel(page).getByRole('button', { name: /suivi/i }).click();
    await expect.poll(async () => (await saved(context)).length).toBe(1);
    const e = (await saved(context))[0];
    expect(e).toMatchObject({ id: 'bienici:agence-1-96000001', url: FR, price: 150000, living_area: 100, plot_area: 9190 });
    expect(e.estimate).toMatchObject({ country: 'FR', indicative: true, loan: 120000 });
    expect(JSON.stringify(e)).not.toContain('SECRET');
  });

  test('France: too few sales or an unknown commune gives no rate, the national trend instead', async ({ context, page }) => {
    await serve(context, FR, frHtml('Achat appartement 3 pièces 60 m²24999 Saint-Fictif'));
    await page.goto(FR);
    await expect(panel(page)).toContainText('Prix des logements, France : +2,5');     // 9 flats sold: below the floor of 16
    await expect(panel(page).locator('.big')).toHaveCount(0);
    await expect(panel(page).locator('#gr-let').locator('..')).toContainText('Loyer attendu');   // the rent is published
    const other = FR.replace('96000001', '96000002');
    await serve(context, other, frHtml('Achat maison 5 pièces 100 m²24998 Ailleurs'));
    await page.goto(other);
    await expect(panel(page)).toContainText('Prix des logements, France');
    await expect(panel(page)).not.toContainText('Loyer attendu');
  });

  test('a page that fills in later is read once the listing is there; moving to another listing reads the new one', async ({ context, page }) => {
    const inner = frHtml().replace(/^[\s\S]*<main>|<\/main>[\s\S]*$/g, '');
    await serve(context, FR, `<!doctype html><html><body><main></main><script>setTimeout(() => { document.querySelector('main').innerHTML = ${JSON.stringify(inner)}; }, 1500)</script></body></html>`);
    await page.goto(FR);
    await expect(panel(page).locator('.chip')).toHaveText(/1[.\s\u00a0\u202f]?500/, { timeout: 8000 });
    await page.evaluate(() => {
      history.pushState({}, '', '/annonce/vente/saint-fictif/maison/5pieces/agence-1-96000099');
      setTimeout(() => { document.querySelector('.ad-price__the-price')!.textContent = '300 000 €'; }, 700);
    });
    await expect(panel(page).locator('.chip')).toHaveText(/3[.\s\u00a0\u202f]?000/, { timeout: 8000 });
  });

  test('sources down: price per m² and the plain note, no other number', async ({ context, page }) => {
    euDown.on = true;
    await serve(context, FR, frHtml());
    await page.goto(FR);
    await expect(panel(page)).toContainText('Pas de prix du marché pour ce pays (France)');
    await expect(panel(page).locator('.chip')).toHaveText(/1[.\s\u00a0\u202f]?500\s€\/m²/);
    await expect(panel(page).locator('.big')).toHaveCount(0);
  });

  const PT = 'https://www.imovirtual.com/pt/anuncio/moradia-inventada-ID1zzZz';
  const ptHtml = (title: string) => page_('<h1 data-cy="adPageAdTitle">Moradia inventada</h1><strong data-cy="adPageHeaderPrice">67 500 €</strong>', title,
    [{ '@graph': [{ '@type': ['Product', 'House'], offers: { price: 67500 }, additionalProperty: [{ name: 'Área', value: '99 m²' }] }] }]);
  test('Portugal: the municipality before the district is compared; rentals get no panel', async ({ context, page }) => {
    await serve(context, PT, ptHtml('T3, moradia para comprar - Aldeia, Vila Fictícia, Bragança - 96000003 • www.imovirtual.com'));
    await page.goto(PT);
    await expect(big(page)).toHaveText('36% over the median in Vila Fictícia');     // 682 / 500, not Bragança's 900
    await expect(panel(page)).toContainText('12 months to Q2 2026');   // INE's Portuguese period, in the panel's language
    await expect(panel(page).locator('#gr-let').locator('..')).toContainText(/€\s?396 per month/);
    expect(euCalls).toContain(EU + 'local?country=PT');
    const rent = PT.replace('zzZz', 'yyYy');
    await serve(context, rent, ptHtml('T3, moradia para arrendar - Aldeia, Vila Fictícia, Bragança - 96000004 • www.imovirtual.com'));
    await page.goto(rent);
    await page.waitForTimeout(600);
    await expect(panel(page)).toHaveCount(0);
  });

  // One page per other site: what is read, and that only the country code is asked for.
  type Case = { name: string; url: string; html: string; country: string; site: string; facts: Obj; chip: RegExp; de?: boolean; noRate?: boolean };
  const CASES: Case[] = [
    { name: 'Idealista.pt', country: 'PT', site: 'idealistapt', url: 'https://www.idealista.pt/imovel/96000005/', chip: /1\.?000/,
      html: page_('<h1><span class="main-info__title-main">Moradia à venda em Rua Inventada</span><span class="main-info__title-minor">Aldeia, Vila Fictícia</span></h1><span class="info-data-price">100.000 €</span><div class="info-features"><span>100 m² área bruta</span></div>'),
      facts: { property_type: 'house', price: 100000, living_area: 100 } },
    { name: 'Funda', country: 'NL', site: 'funda', url: 'https://www.funda.nl/en/detail/koop/fictiestad/huis-verzonnenlaan-1/96000006/', chip: /3\.?000/,
      html: page_('<h1>Verzonnenlaan 1</h1>' + dl([['Original asking price', '€ 500,000 kosten koper'], ['Asking price', '€ 420,000 kosten koper'], ['Asking price per m²', '€ 3,000'], ['Living area', '140 m²'], ['Plot size', '248 m²'], ['Area', '211 m²']]), 'x', [{ '@type': ['House', 'Product'], address: { addressLocality: 'Fictiestad' } }]),
      facts: { property_type: 'house', price: 420000, living_area: 140, plot_area: 248, locality: 'Fictiestad' } },
    { name: 'atHome', country: 'LU', site: 'athome', url: 'https://www.athome.lu/en/buy/apartment/fictiveville/id-96000007.html', chip: /10\.?000/,
      html: page_('<h1>Apartment 1 bedroom in Fictiveville</h1><span class="property-card-price"><span>€600,000</span></span>', 'x', [{ '@type': 'RealEstateListing', about: { '@type': 'Apartment', floorSize: { value: 59.63 }, address: { addressLocality: 'Fictiveville', postalCode: '9999' } } }]),
      facts: { property_type: 'apartment', price: 600000, living_area: 60, locality: 'Fictiveville' } },
    { name: 'Daft.ie', country: 'IE', site: 'daft', url: 'https://www.daft.ie/for-sale/1-invented-street-testtown-co-test/96000008', chip: /2\.?500/,
      html: page_('<h1 data-testid="address">1 Invented Street, Testtown</h1><div data-testid="price"><h2>€500,000</h2></div><p data-testid="property-type">End of Terrace</p><span data-testid="floor-area"><span>200 m²</span></span>', 'x', [{ '@type': 'Residence', address: { addressLocality: 'Testtown', addressRegion: 'Test' } }]),
      facts: { property_type: 'house', price: 500000, living_area: 200, locality: 'Testtown, Test' } },
    { name: 'ImmoScout24.de', de: true, country: 'DE', site: 'scoutde', url: 'https://www.immobilienscout24.de/expose/960000009', chip: /825/,
      html: page_('<h1>Erfundenes Haus</h1><span class="address-text">Weg 2, 09999 Teststadt, Test (Kreis)</span><dl><dt class="is24qa-haustyp-label">Typ</dt><dd class="is24qa-haustyp">Doppelhaushälfte</dd><dd class="is24qa-wohnflaeche-ca">120 m²</dd><dd class="is24qa-nutzflaeche-ca">230 m²</dd><dd class="is24qa-grundstueck-ca">480 m²</dd><dd class="is24qa-kaufpreis">99.000 €</dd></dl>'),
      facts: { property_type: 'house', price: 99000, living_area: 120, plot_area: 480, locality: 'Teststadt, Test (Kreis)' } },
    { name: 'ImmoScout24.at', de: true, country: 'AT', site: 'scoutat', url: 'https://www.immobilienscout24.at/expose/6a9e6f6eb90b0a16dd75d000', chip: /5\.?000/,
      html: page_('<h1>Erfundenes Penthouse</h1><div data-testid="primary-price">400.000 €</div><div data-testid="costs-row">Kaufpreis400.000 €</div>', 'x', [{ '@graph': [{ '@type': 'RealEstateListing', floorSize: { value: 80 }, address: { addressLocality: 'Teststadt', addressRegion: 'Wien', postalCode: '1999' } }] }]),
      facts: { property_type: 'apartment', price: 400000, living_area: 80, locality: 'Teststadt, Wien' } },
    { name: 'Spitogatos', country: 'GR', site: 'spitogatos', url: 'https://www.spitogatos.gr/en/property/1196000010', chip: /3\.?800/,
      html: page_('<h1>Maisonette, 100m²</h1>' + dl([['Price', '€380,000 Explore mortgage options'], ['Price per m²', '€3,800'], ['Surface', '100m²'], ['Plot surface', '1016m²']]), 'Sale, Maisonette, 100m² Testchori', [crumbs('Homes for sale', 'Test Prefecture', 'Testchori')]),
      facts: { property_type: 'house', price: 380000, living_area: 100, plot_area: 1016, locality: 'Testchori, Test Prefecture' } },
    { name: 'Imot.bg', country: 'BG', site: 'imot', url: 'https://www.imot.bg/obiava-1c960000000000011-prodava-tristaen-apartament-grad-test', chip: /2\.?000/,
      html: page_('<h1>Продава 3-СТАЕН град Тест</h1><div class="price"><div class="cena">220 000 €</div><span>(2 000 €/m2)</span></div>', 'Продава 3-СТАЕН в град Тест - 110 кв.м / 220 000 €', [crumbs('Imot.bg', 'Продажби', 'град Тест', 'Център')]),
      facts: { property_type: 'apartment', price: 220000, living_area: 110, locality: 'Център, град Тест' } },
    { name: 'Crozilla', country: 'HR', site: 'crozilla', noRate: true, url: 'https://www.crozilla.com/nekretnina/96000021', chip: /2\.?500/,
      html: page_('<h1 class="property__title">Kuća 500m² na prodaju</h1>' + dl([['Cijena', '€1.250.000'], ['Cijena po m²', '€2.500'], ['Površina', '500m²']]), 'x',
        [{ '@type': 'BreadcrumbList', itemListElement: ['Kuće na prodaju', 'Izmišljena županija', 'Testgrad'].map((name, i) => ({ '@type': 'ListItem', position: i + 1, item: { '@id': '/x', name } })) }]),
      facts: { property_type: 'house', price: 1250000, living_area: 500, locality: 'Testgrad, Izmišljena županija' } },
    { name: 'Nehnuteľnosti.sk', country: 'SK', site: 'nehnutelnosti', noRate: true, url: 'https://www.nehnutelnosti.sk/detail/JuTest1_AbC/vymysleny-dom', chip: /2\.?100/,
      html: page_('<div id="main-detail-content"><h1>Vymyslený dom</h1><h2>Rodinný dom na predaj</h2><p>Plocha pozemku:</p><p>417,6 m²</p></div>', 'x', [{ '@graph': [
        { '@type': 'Offer', '@id': 'https://x/#listing-JuOther_XyZ', priceSpecification: { price: 999999, priceCurrency: 'EUR' } },
        { '@type': 'Offer', '@id': 'https://x/#listing-JuTest1_AbC', businessFunction: { '@id': 'http://purl.org/goodrelations/v1#Sell' }, priceSpecification: { price: 315000, priceCurrency: 'EUR' } },
        { '@type': 'Accommodation', floorSize: { value: 150 } }, crumbs('Domy', 'Domy Testovce')] }]),
      facts: { property_type: 'house', price: 315000, living_area: 150, plot_area: 418, locality: 'Testovce' } },
    { name: 'Etuovi', country: 'FI', site: 'etuovi', url: 'https://www.etuovi.com/kohde/w96023', chip: /1\.?948/,
      html: page_('<h1>Keksittykatu 1, Testilä</h1><div><h2>Hinta</h2></div><div><h3>150 000 €</h3></div><div><h2>Koko</h2></div><div><h3>76,5 m²</h3></div><p>Tontin koko</p><p>1 636 m²</p>',
        'Keksittykatu 1 - Myydään Kerrostalo - 3 h, k - Keski-Testi, 99999 Testilä - Etuovi.com w96023'),
      facts: { property_type: 'apartment', price: 150000, living_area: 77, plot_area: 1636, locality: 'Keski-Testi, Testilä' } },
    { name: 'KV.ee', country: 'EE', site: 'kvee', url: 'https://www.kv.ee/valjamoeldud-maja-9600024', chip: /3\.?000/,
      html: page_('<h1>Väljamõeldud tn 5, Testla, Harjumaa</h1><div class="price-outer"><div>432&nbsp;000&nbsp;€ <small>3&nbsp;000 €/m²</small></div><div class="label">Kuumakse 1 999 €</div></div><div class="meta-table"><table><tr><th colspan="2">Müüa maja</th></tr><tr><th>Tube</th><td>5</td></tr><tr><th>Üldpind</th><td>144.4 m²</td></tr><tr><th>Krundi pind</th><td>1489 m²</td></tr></table></div>'),
      facts: { property_type: 'house', price: 432000, living_area: 144, plot_area: 1489, locality: 'Testla, Harjumaa' } },
    { name: 'SS.com', country: 'LV', site: 'sscom', url: 'https://www.ss.com/msg/en/real-estate/homes-summer-residences/riga-region/testmala/aabcd.html', chip: /2\.?000/,
      html: page_('<h2 class="headtitle">Houses, summer residences / Riga region / Testmala / Sell</h2><table><tr><td class="ads_opt_name">Area:</td><td class="ads_opt">150 m²</td></tr><tr><td class="ads_opt_name">Land area:</td><td class="ads_opt">2500 m²</td></tr><tr><td class="ads_opt_name_big">Price:</td><td class="ads_price" id="tdo_8">300 000 € (2 000 €/m²)</td></tr></table>'),
      facts: { property_type: 'house', price: 300000, living_area: 150, plot_area: 2500, locality: 'Testmala, Riga region' } },
    { name: 'BuySell Cyprus', country: 'CY', site: 'buysellcyprus', url: 'https://www.buysellcyprus.com/property-for-sale/test-district/testiou/3-bedroom-detached-house-9600026.html', chip: /2\.?000/,
      html: page_('<ul><li><span>Total covered area: 138 sqm</span></li><li><span>Plot: 203 sqm</span></li></ul>', '3 Bedroom Detached house for sale in Testiou (ID:9600026) - €276,000 - BuySellCyprus.com'),
      facts: { property_type: 'house', price: 276000, living_area: 138, plot_area: 203, locality: 'Testiou' } },
    { name: 'PropertyMarket Malta', country: 'MT', site: 'propertymarket', url: 'https://www.propertymarket.com.mt/view/2-bedroom-apartment-for-sale-testwieni-96000027000000/', chip: /3\.?500/,
      html: page_('<article><h1 class="entry-title">2 Bedroom Apartment For Sale in Testwieni</h1><div id="myListingDetailsPrice">€350,000</div><p><span><strong>Size:</strong> 100sqm</span></p></article><div id="mrResult">€1,500 per month*</div>'),
      facts: { property_type: 'apartment', price: 350000, living_area: 100, locality: 'Testwieni' } },
    { name: 'Kyero in Portugal', country: 'PT', site: 'kyero', url: 'https://www.kyero.com/en/property/96000028-villa-for-sale-testinha', chip: /2\.?500/,
      html: page_('<h1>4 bedroom villa for sale in Testinha</h1>' + dl([['Bedrooms', '4'], ['Build size', '200 m²'], ['Plot size', '1,016 m²']]), 'Villa for sale in Testinha - € 500,000 | Ref: 123', [crumbs('Home', 'Portugal', 'Algarve', 'Testinha')]),
      facts: { property_type: 'house', price: 500000, living_area: 200, plot_area: 1016, locality: 'Testinha, Algarve' } },
  ];
  for (const c of CASES) {
    test(`${c.name}: facts, national trend, letting section, watchlist; only the country code is sent`, async ({ context, page, others }) => {
      await serve(context, c.url, c.html);
      await page.goto(c.url);
      await expect(panel(page).locator('.chip')).toHaveText(c.chip);
      await expect(panel(page)).toContainText(c.de ? /\+2,5\s% in einem Jahr/ : '+2.5% in a year');
      const let_ = panel(page).locator('#gr-let').locator('..'), costs = panel(page).locator('#gr-apply').locator('..');
      await expect(let_).toContainText(c.de ? /\+3,1\s%/ : '+3.1%');
      if (c.noRate) {
        await expect(costs).toContainText('no live mortgage rate for this country');
        await expect(costs).not.toContainText('Mortgage repayment');
      } else {
        await expect(let_).toContainText(c.de ? 'Miete, die die monatlichen Kosten deckt' : 'Rent that covers the monthly cost');
        await expect(costs).toContainText(c.de ? 'Kreditrate' : 'Mortgage repayment');
      }
      for (const u of [...euCalls, ...abroadCalls]) expect(u).toMatch(new RegExp(`\\?country=${c.country}$`));
      expect(others).toEqual([]);
      await panel(page).getByRole('button', { name: /watchlist|merkliste/i }).click();
      await expect.poll(async () => (await saved(context)).length).toBe(1);
      const e = (await saved(context))[0];
      expect(e).toMatchObject({ site: c.site, url: c.url, ...c.facts });
      if (c.noRate) expect(e.estimate || null).toBeNull(); else expect(e.estimate.country).toBe(c.country);
      expect(JSON.stringify(e)).not.toContain('SECRET');
    });
  }

  // Kyero covers four countries: the page says which one, and each gets that country's own figures.
  const kyero = (lang: string, slug: string, names: string[], price = '€ 200,000') => ({ url: `https://www.kyero.com/${lang}/property/${slug}`,
    html: page_(`<h1>Invented home</h1>${dl([['a', '3'], ['b', '100 m²'], ['c', '500 m²']])}`, `Invented - ${price} | Ref: 1`, [crumbs('Home', ...names)]) });
  test('Kyero: Spain and Italy get their regional trend, France its official median by department name', async ({ context, page, others }) => {
    const es = kyero('en', '96000031-country-house-for-sale-pueblo-ficticio', ['Spain', 'Andalucia', 'Cordoba province', 'Pueblo Ficticio']);
    await serve(context, es.url, es.html);
    await page.goto(es.url);
    await expect(panel(page).locator('.chip')).toHaveText(/2\.?000/);
    await expect(panel(page)).toContainText('House prices in Andalusia: +12.5% in a year');
    const it = kyero('it', '96000032-villa-in-vendita-paese-finto', ['Italia', 'Toscana', 'Lucca', 'Paese Finto'], '€ 200.000');
    await serve(context, it.url, it.html);
    await page.goto(it.url);
    await expect(panel(page)).toContainText('Italia centrale');
    const fr = kyero('fr', '96000033-maison-a-vendre-saint-fictif', ['France', 'Nouvelle-Aquitaine', 'Dordogne', 'Saint-Fictif'], '200 000 €');
    await serve(context, fr.url, fr.html);
    await page.goto(fr.url);
    await expect(big(page)).toHaveText('Proche de la médiane à Saint-Fictif');     // 2,000 / 2,000
    expect(euCalls).toContain(EU + 'local?country=FR&dep=24');
    expect(others).toEqual([]);
  });
  test('Kyero: a page that names no known country, or a price in pounds, gets no figures', async ({ context, page }) => {
    const none = kyero('en', '96000034-villa-for-sale-nowhere', ['Atlantis', 'Nowhere']);
    await serve(context, none.url, none.html);
    await page.goto(none.url);
    await expect(panel(page)).toContainText('Listing details not found', { timeout: 20_000 });
    const gbp = kyero('en', '96000035-villa-for-sale-testinha', ['Portugal', 'Testinha'], '£ 170,000');
    await serve(context, gbp.url, gbp.html);
    await page.goto(gbp.url);
    await expect(panel(page)).toContainText('Listing details not found', { timeout: 20_000 });
    await expect(panel(page)).not.toContainText('No asking price');
  });
  test('homes for rent on the new sites get no panel', async ({ context, page }) => {
    const pages: [string, string][] = [
      ['https://www.crozilla.com/nekretnina/96000041', page_('<h1>Stan 50m² za najam</h1>' + dl([['Cijena', '€900'], ['Površina', '50m²']]))],
      ['https://www.etuovi.com/kohde/96000042', page_('<h1>Keksittykatu 2</h1><h2>Hinta</h2><h3>1 900 €</h3>', 'Keksittykatu 2 - Vuokrataan Kerrostalo - 1 h - Testi, 99999 Testilä - Etuovi.com 96000042')],
      ['https://www.kv.ee/en/invented-flat-9600043', page_('<h1>Invented 1, Testla</h1><div class="price-outer"><div>1 200 €</div></div><div class="meta-table"><table><tr><th>Apartment for rent</th></tr></table></div>')],
      ['https://www.ss.com/msg/en/real-estate/flats/riga/centre/aabce.html', page_('<h2 class="headtitle">Flats / Riga / Centre / Hand over for rent</h2><table><tr><td class="ads_price" id="tdo_8">1 100 €/mon. (20 €/m²)</td></tr></table>')],
    ];
    for (const [url, html] of pages) {
      await serve(context, url, html);
      await page.goto(url);
      await page.waitForTimeout(800);
      await expect(panel(page), url).toHaveCount(0);
    }
  });

  test('rental pages and rental addresses get no panel', async ({ context, page }) => {
    const de = 'https://www.immobilienscout24.de/expose/960000012';
    await serve(context, de, page_('<h1>Erfundene Wohnung</h1><dl><dd class="is24qa-kaltmiete">900 €</dd></dl>'));
    await page.goto(de);
    await page.waitForTimeout(600);
    await expect(panel(page)).toHaveCount(0);
    const lu = 'https://www.athome.lu/en/rent/apartment/fictiveville/id-96000013.html';
    await serve(context, lu, page_('<h1>Apartment</h1><span class="property-card-price">€2,000</span>'));
    await page.goto(lu);
    await page.waitForTimeout(600);
    await expect(panel(page)).toHaveCount(0);
  });
});

test.describe('guards', () => {
  test('background refuses requests from other extension pages (only the watchlist page may batch)', async ({ context, api, batch }) => {
    const p = await openPopup(context);
    const answers = await p.evaluate(async () => {
      const c = (globalThis as any).chrome;
      const send = (msg: any) => new Promise(res => c.runtime.sendMessage(msg, (r: any) => { void c.runtime.lastError; res(r === undefined ? 'refused' : r); }));
      return [await send({ type: 'goingrate:score', body: { asking_price: 1, postcode: '2999' } }),
        await send({ type: 'goingrate:batch', items: [{ key: 'k', asking_price: 1, postcode: '2999' }] })];
    });
    expect(answers).toEqual(['refused', 'refused']);
    expect(api.calls).toHaveLength(0);
    expect(batch.calls).toHaveLength(0);
  });

  test('a full watchlist (200) refuses one more and says so', async ({ context, page, open, api }) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await sw.evaluate(async () => {
      const list = Array.from({ length: 200 }, (_, i) => ({ id: `immoweb:${i + 1}`, url: `https://www.immoweb.be/en/classified/house/for-sale/x/1000/${i + 1}`, title: `House ${i}`, saved_at: '2026-11-01T00:00:00.000Z' }));
      await (globalThis as any).chrome.storage.local.set({ watchlist: list });
    });
    await open(HOUSE_URL, listing());
    const star = panel(page).getByRole('button', { name: /watchlist/i });
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(panel(page).locator('[role="status"]')).toHaveText(/watchlist is full \(200 listings\)/);
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    expect(await sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist).length)).toBe(200);
  });

  test('a failed save is reported, not swallowed', async ({ context }) => {
    const p = await openPopup(context);
    const out = await p.evaluate(async () => {
      const c = (globalThis as any).chrome, W = (globalThis as any).GoingRateWatchlist;
      c.storage.local.set = () => { throw new Error('quota'); };
      try { await W.add({ id: 'immoweb:1', url: 'https://www.immoweb.be/en/classified/house/for-sale/a/1000/1' }); return 'saved'; }
      catch (e: any) { return e.message; }
    });
    expect(out).toBe('Could not save the watchlist');
  });
});

// ------------------------------------------------------------------ 1.5: Fotocasa (same as Idealista: price per m² + watchlist)
test.describe('fotocasa spain', () => {
  const URL_FC = 'https://www.fotocasa.es/es/comprar/vivienda/pueblo-ficticio/no-amueblado/190000009/d';
  const fcHtml = (price = '55.000 €') => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Synthetic</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Jaén"},{"@type":"ListItem","position":2,"name":"Comarca Ficticia"},{"@type":"ListItem","position":3,"name":"Pueblo Ficticio"},{"@type":"ListItem","position":4,"name":"Centro"}]}</script></head>
<body><main><h1 class="text-x font-bold">Casa o chalet en venta en Calle Inventada, Centro</h1>
<section aria-label="Precio del inmueble"><span>${price}</span></section>
<ul><li><span>3 habs.</span></li><li><span>152 m²</span></li><li><span>122 m² terreno</span></li></ul><p>SECRET-FC-DESCRIPTION</p></main></body></html>`;
  const star = (page: Page) => panel(page).getByRole('button', { name: /watchlist|seguimiento|suivi|volglijst/i });

  test('price per m² from the labelled price and the area, watchlist with breadcrumb town, no API', async ({ context, page, api, others }) => {
    let html = fcHtml();
    await context.route(URL_FC + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(URL_FC + '?from=list');
    await expect(panel(page).locator('.chip')).toHaveText(/362\s€\/m²/);
    await expect(panel(page)).toContainText('Precio de la vivienda en Andalucía');
    await star(page).click();
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const list = async () => sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []);
    const e = (await list())[0];
    expect(e).toMatchObject({ id: 'fotocasa:190000009', site: 'fotocasa', url: URL_FC, title: 'Casa · Calle Inventada, Centro, Pueblo Ficticio', price: 55000, living_area: 152 });
    expect(JSON.stringify(e)).not.toContain('SECRET');
    html = fcHtml('49.500 €');
    await page.reload();
    await expect(panel(page).locator('.watchinfo .down')).toHaveText(/49\.500\s€ \(−10%\)/);
    expect(api.calls).toHaveLength(0);
    expect(others).toEqual([]);
  });
});

test.describe('zimmo international spain', () => {
  const URL_ZI = 'https://www.zimmo.be/international/fr/a-vendre/maison/espagne/pueblo-ficticio/ZBI-TEST1';
  const ziHtml = (price = '€ 120.000') => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Synthetic</title></head>
<body><h1 class="pand-title">Maison à vendre à Pueblo Ficticio, Espagne pour ${price}<span>(Code Zimmo: ZBI-TEST1)</span></h1>
<div class="section-features"><p>04999 Pueblo Ficticio Code Zimmo: ZBI-TEST1</p>
<ul class="main-features"><li><strong class="feature-label">Prix</strong><span class="feature-value">${price}</span></li>
<li><strong class="feature-label">Type</strong><span class="feature-value">Maison</span></li>
<li><strong class="feature-label">Surface habitable</strong><span class="feature-value">100 m²</span></li>
<li><strong class="feature-label">Superficie du terrain</strong><span class="feature-value">400 m²</span></li></ul></div>
<p>SECRET-ZI-DESCRIPTION</p></body></html>`;
  const star = (page: Page) => panel(page).getByRole('button', { name: /watchlist|seguimiento|suivi|volglijst/i });

  test('Spanish listing: price per m² from the feature list, watchlist, no API', async ({ context, page, api, others }) => {
    let html = ziHtml();
    await context.route(URL_ZI + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(URL_ZI);
    await expect(panel(page).locator('.chip')).toHaveText(/1\s200\s€\/m²/);   // a /fr/ page: French panel
    await expect(panel(page)).toContainText(`Prix des logements, Espagne : +11,9 % sur un an`);   // no region on the page: Spain
    await star(page).click();
    await expect(star(page)).toHaveAttribute('aria-pressed', 'true');
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const e = (await sw.evaluate(async () => ((await (globalThis as any).chrome.storage.local.get('watchlist')).watchlist) || []))[0];
    expect(e).toMatchObject({ id: 'zimmo:ZBI-TEST1', site: 'zimmo', url: URL_ZI, price: 120000, living_area: 100 });
    expect(JSON.stringify(e)).not.toContain('SECRET');
    html = ziHtml('108 000 €');
    await page.reload();
    await expect(panel(page).locator('.watchinfo .down')).toHaveText(/108\s000\s€ \(−10\s%\)/);
    expect(api.calls).toHaveLength(0);
    expect(others).toEqual([]);
  });

  test('listings outside Spain get no panel', async ({ context, page }) => {
    const URL_FR = 'https://www.zimmo.be/international/fr/a-vendre/maison/france/nice/ZBI-TEST2';
    await context.route(URL_FR + '**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: ziHtml().replace(/Espagne/g, 'France') }));
    await page.goto(URL_FR);
    await page.waitForTimeout(800);
    await expect(panel(page)).toHaveCount(0);
  });
});

// ------------------------------------------------------------------ 1.6: languages (page language for content, UI language for the popup)
// ------------------------------------------------------------------ 1.14: money at a glance, costs grouped
test.describe('1.14 cost layout', () => {
  // Synthetic costs.extra for a dear house, so the widest amounts are tested in the tiles.
  const extra = { items: [
    { key: 'mortgage_duty', period: 'once', amount: 11000, loan: 1000000, ltv: 0.8 },
    { key: 'mortgage_deed', period: 'once', amount: 5311, fee: 1200, admin: 855, vat: 432, mortgage_fee: 3300, disbursements: 40 },
    { key: 'renovation', period: 'within_6_years', amount: 7268, per_m2: 48.45, area: 150, epc: 'E' },
    { key: 'energy', period: 'year', amount: 1538, kwh_m2: 90, kwh_source: 'listing', epc: 'A', area: 320, fuel: 'gas' },
    { key: 'property_tax', period: 'year', amount: 1252, cadastral_income: 1150, tax_year: 2026 },
    { key: 'mortgage_payment', period: 'month', amount: 5207, loan: 1000000, rate_pct: 3.87, years: 25, total_interest: 562056, rate_period: '2026-10' },
  ], once_total: 23579, yearly_total: 2790, monthly_total: 5440, not_included: ['upkeep'],
  all_in: { scenario: 'own_home', total: 1297077, per_m2: 4053, loan: 1000000, cash_needed: 297077 } };

  test('three tiles right under the score, with the loan and duty rate they assume', async ({ page, api, open }) => {
    api.handle(route => json(route, 200, scored({ costs: { extra } })));
    await open(HOUSE_URL, listing());
    await expect(big(page)).toHaveText('12% under the going rate');
    const sum = panel(page).locator('.sum');
    await expect(sum).toHaveAttribute('aria-label', 'What this home costs you');
    await expect(sum.locator('dt')).toHaveText(['At signing', 'Per month', 'All-in']);
    await expect(sum.locator('.v')).toHaveText(['€ 297.077', '€ 5.440', '€ 1.297.077']);
    await expect(sum.locator('.s')).toHaveText(['own money', 'loan + costs', '€ 4.053/m²']);
    await expect(sum.locator('.note')).toHaveText('Loan of € 1.000.000 over 25 years at 3.87 %; duties: Only home, reduced rate.');
    // order: score, tiles, flags, duties, breakdown
    const order = await panel(page).evaluate(el => [...el.shadowRoot!.querySelector('.view')!.children].map(c => c.className || c.querySelector('h3')?.id || c.tagName));
    expect(order.indexOf('sum')).toBe(order.indexOf('score under') + 1);
    expect(order.indexOf('sum')).toBeLessThan(order.indexOf('top'));
    // every amount fits its tile, also the seven-figure one
    const overflow = await sum.locator('.tile').evaluateAll(els => els.map(e => e.scrollWidth - e.clientWidth));
    expect(overflow).toEqual([0, 0, 0]);
  });

  test('the breakdown is grouped by when it is paid, with subtotals; the totals are not repeated', async ({ page, api, open }) => {
    api.handle(route => json(route, 200, scored({ costs: { extra } })));
    await open(HOUSE_URL, listing());
    const ex = panel(page).locator('table.extra');
    await expect(ex.locator('.grp th')).toHaveText(['One-off', 'Every month', 'Every year']);
    // one-off includes the renovation due within 6 years; a group of one has no subtotal
    await expect(ex.locator('.grp td')).toHaveText(['€ 23.579', '', '€ 2.790 per year']);
    await expect(ex.locator('.grp-once tr:not(.grp) th')).toHaveText([/^Mortgage duty/, /^Mortgage deed/, /^Renovation to EPC D/]);
    await expect(ex.locator('.grp-month tr:not(.grp) td')).toHaveText(['€ 5.207']);
    await expect(ex.locator('.grp-year tr:not(.grp) th')).toHaveText([/^Energy/, /^Property tax/]);
    await expect(ex.locator('.cost-total')).toHaveCount(0);
    await expect(panel(page)).not.toContainText('Own money needed at signing');
  });

  test('partial answers: only the tiles the API gives; none without all_in or monthly total', async ({ page, api, open }) => {
    const noRate = { ...extra, items: extra.items.filter(i => i.key !== 'mortgage_payment'), monthly_total: undefined };
    api.handle(route => json(route, 200, scored({ costs: { extra: noRate } })));
    await open(HOUSE_URL, listing());
    const sum = panel(page).locator('.sum');
    await expect(sum.locator('dt')).toHaveText(['At signing', 'All-in']);
    await expect(sum.locator('.note')).toHaveText('Loan of € 1.000.000; duties: Only home, reduced rate.');
    await expect(panel(page).locator('table.extra .grp th')).toHaveText(['One-off', 'Every year']);

    const bare = { items: [{ key: 'energy', period: 'year', amount: 1538, kwh_m2: 90, kwh_source: 'listing', epc: 'A', area: 320, fuel: 'gas' }] };
    api.handle(route => json(route, 200, scored({ costs: { extra: bare } })));
    await open(HOUSE_URL.replace('90000001', '90000009'), listing({ id: 90000009 }));
    await expect(big(page)).toHaveText('12% under the going rate');
    await expect(panel(page).locator('.sum')).toHaveCount(0);
    await expect(panel(page).locator('table.extra .grp th')).toHaveText(['Every year']);
    await expect(panel(page).locator('table.extra .grp td')).toHaveText(['']);
  });

  test('a starting bid: the tiles say the costs use the going rate; Dutch page in Dutch', async ({ page, api, open }) => {
    api.handle(route => json(route, 200, scored({ costs: { basis: 'expected', extra } })));
    await open(APT_URL, listing({ id: 90000002 }));
    await expect(big(page)).toHaveText('12% onder de marktprijs');
    const sum = panel(page).locator('.sum');
    await expect(sum.locator('dt')).toHaveText(['Bij de akte', 'Per maand', 'Alles samen']);
    await expect(sum.locator('.note')).toContainText('Lening van € 1.000.000 over 25 jaar aan 3,87 %');
    await expect(sum.locator('.note')).toContainText('Gebaseerd op de marktprijs');
    await expect(panel(page).locator('table.extra .grp th')).toHaveText(['Eenmalig', 'Elke maand', 'Elk jaar']);
    await expect(panel(page).locator('table.extra .grp-month td').last()).toHaveText('€ 5.207');
  });
});

test.describe('languages', () => {
  const FR_HOUSE = 'https://www.immoweb.be/fr/annonce/maison/a-vendre/exempleville/3999/90000011';
  const NL_SEARCH = 'https://www.immoweb.be/nl/zoeken/huis/te-koop?provincie=TEST&page=1';

  test('i18n: every language has every key with the same placeholders; language from the page URL', async () => {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const sandbox: Obj = {};
    vm.runInNewContext(readFileSync(resolve(EXT, 'src', 'i18n.js'), 'utf8'), { globalThis: sandbox, URL, Intl });
    const I = sandbox.GoingRateI18n;
    expect(I.lang).toBe('en');                                     // no page: English
    const keys = Object.keys(I.DICT.en).sort();
    const vars = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join(',');
    for (const l of ['nl', 'fr', 'es', 'it', 'de']) {
      expect(Object.keys(I.DICT[l]).sort()).toEqual(keys);
      for (const k of keys) expect(vars(I.DICT[l][k]), `${l} ${k}`).toBe(vars(I.DICT.en[k]));
    }
    expect(I.langFromUrl('https://www.immoweb.be/nl/zoeken/huis/te-koop')).toBe('nl');
    expect(I.langFromUrl('https://www.immoweb.be/fr/annonce/maison/a-vendre/x/1000/1')).toBe('fr');
    expect(I.langFromUrl('https://www.immoweb.be/en/classified/house/for-sale/x/1000/1')).toBe('en');
    expect(I.langFromUrl('https://www.idealista.com/inmueble/123456/')).toBe('es');
    expect(I.langFromUrl('https://www.fotocasa.es/ca/comprar/vivienda/x/y/123456/d')).toBe('es');
    expect(I.langFromUrl('https://www.zimmo.be/international/nl/te-koop/huis/spanje/x/ZBI-1')).toBe('nl');
    expect(I.langFromUrl('https://www.zimmo.be/international/en/for-sale/house/spain/x/ZBI-1')).toBe('en');
    expect(I.langFromUrl('https://www.immobilienscout24.at/expose/6a9e6f6eb90b0a16dd75d000')).toBe('de');
    expect(I.langFromUrl('https://www.athome.lu/de/kaufen/wohnung/x/id-96000007.html')).toBe('de');
    expect(I.langFromUrl('https://www.kyero.com/nl/property/96000001-huis')).toBe('nl');
    expect(I.langFromUrl('https://www.kyero.com/sv/property/96000001-hus')).toBe('en');
    expect(I.langFromUrl('https://www.etuovi.com/kohde/96000001')).toBe('en');
    expect(I.pct(0.054, false, 'de')).toMatch(/^5,4\s%$/);
    expect(I.langFromUrl('https://www.immoscoop.be/te-koop/3500-x/1ABCD')).toBe('nl');
    expect(I.langFromUrl('https://www.realo.be/fr/rue-x-1-1000-bruxelles/1')).toBe('fr');
    expect(I.langFromUrl('https://immo.notaire.be/de/x/zu-verkaufen/y/1')).toBe('de');
    expect(I.langFromUrl('https://example.test/fr/')).toBeNull();
    expect(I.guideUrl('en')).toBe(SITE);
    expect(I.guideUrl('nl')).toBe(`${SITE}?lang=nl`);
    expect(I.mapUrl('#m-11002')).toBe(`${SITE}map/#m-11002`);
    expect(I.t('sentence.under', { p: 12 }, 'xx')).toBe('12% under the going rate');   // unknown code: English
  });

  test('a French listing shows a French panel and asks the API with lang=fr', async ({ page, api, open }) => {
    await open(FR_HOUSE, listing({ id: 90000011, flags: { isAnInteractiveSale: false } }));
    const p = panel(page);
    await expect(big(page)).toHaveText(/^12\s%\ssous le prix du marché$/);
    await expect(p.locator('.chip')).toHaveText('−12%');
    await expect(p.locator('.gr')).toHaveAttribute('lang', 'fr');
    const rows = p.locator('.score tbody tr');
    await expect(rows.nth(0)).toContainText('Prix demandé');
    await expect(rows.nth(0)).toContainText(/300\s000\s€/);
    await expect(rows.nth(0)).toContainText(/2\s000\s€\/m²/);
    await expect(rows.nth(1)).toContainText('Prix du marché');
    await expect(p.locator('.conf')).toHaveText('Fiabilité moyenne · 84 ventes locales · Testdorp');
    await p.getByRole('tab', { name: 'Risques 4' }).click();
    await expect(p.getByRole('heading', { name: 'Signaux de risque (4)' })).toBeVisible();
    await expect(p.locator('.flag em').first()).toHaveText('élevé');
    await p.getByRole('tab', { name: 'Achat' }).click();
    await expect(p.getByRole('heading', { name: 'Prix avec droits et notaire' })).toBeVisible();
    await expect(p.locator('.cost-total').nth(0)).toContainText(/\(\+3,0\s%\)/);
    await expect(p.locator('.cost-total').nth(0)).toContainText('Only home, reduced rate');   // API text, passed through as is
    await expect(p.getByRole('link', { name: 'Comment c’est calculé' })).toHaveAttribute('href', `${SITE}?lang=fr`);
    await expect(p.getByRole('button', { name: 'Masquer les détails de Going Rate' })).toBeVisible();
    await expect(p.getByRole('button', { name: 'Ajouter à la liste de suivi' })).toBeVisible();
    await expect(p.getByRole('status')).toHaveText(/Going Rate\s:\s12\s%\ssous le prix du marché/);
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0].lang).toBe('fr');
    // The language is not stored anywhere: storage holds what it held before.
    await p.getByRole('button', { name: 'Ajouter à la liste de suivi' }).click();
    await expect(p.locator('.watchinfo')).toContainText('Dans votre liste de suivi depuis le');
  });

  test('French error texts; English listings keep English and ask with lang=en', async ({ page, api, open }) => {
    api.handle(route => json(route, 400, { detail: 'Problème inventé' }));
    await open(FR_HOUSE, listing({ id: 90000011 }));
    await expect(panel(page).locator('.msg-title')).toHaveText('Impossible d’obtenir un score');
    await expect(panel(page)).toContainText('Going Rate ne peut pas évaluer cette annonce\u00a0: Problème inventé');
    expect(api.calls[0].lang).toBe('fr');
    api.handle(route => json(route, 200, scored()));
    await open(HOUSE_URL, listing());
    await expect(big(page)).toHaveText('12% under the going rate');
    await expect(panel(page).getByRole('link', { name: 'How this is calculated' })).toHaveAttribute('href', SITE);
    expect(api.calls[1].lang).toBe('en');
  });

  test('a Dutch search page shows Dutch badges and details, asks with lang=nl, and the badges do not move the price', async ({ page, context, batch }) => {
    batch.handle((route, body) => json(route, 200, { results: body.items.map(batchAnswer) }));
    await openSearch(context, page, [
      { id: 93000001, price: '€ 300.000' }, { id: 93000002, price: '€ 291.000' }, { id: 93000003, price: '€ 400.000' },
      { id: 93000004, price: '€ 500.000' }, { id: 93000005, price: '€ 610.000' }, { id: 93000006, price: 'Prijs op aanvraag' },
    ], NL_SEARCH);
    await expect(badge(page, 93000001)).toHaveText('−12% onder');
    await expect(badge(page, 93000002)).toHaveText('≈ marktprijs');
    await expect(badge(page, 93000003)).toHaveText('+8% boven');
    await expect(badge(page, 93000004)).toHaveText('niet vergelijkbaar');
    await expect(badge(page, 93000005)).toHaveText('geen score');
    await expect(badge(page, 93000006)).toHaveText('geen score');
    await expect(badge(page, 93000001)).toHaveAttribute('aria-label', 'Going Rate: 12% onder de marktprijs. Details tonen');
    await expect(live(page)).toHaveText('Going Rate: 5 resultaten gescoord');
    expect(batch.calls).toHaveLength(1);
    expect(batch.calls[0].lang).toBe('nl');

    await badge(page, 93000001).click();
    const p = pop(page, 93000001);
    await expect(p.locator('.verdict')).toHaveText('12% onder de marktprijs');
    await expect(p.locator('tr').nth(0)).toContainText('Marktprijs');
    await expect(p.locator('.conf')).toHaveText('Gemiddelde betrouwbaarheid · Testdorp');
    await expect(p.locator('.legend')).toHaveText(/onder\s*marktprijs\s*boven\s*niet vergelijkbaar/);
    await expect(p.getByRole('link', { name: 'Marktprijs in Testdorp' })).toHaveAttribute('href', `${SITE}map/#m-99999`);
    await expect(p.getByRole('link', { name: 'Zo wordt dit berekend' })).toHaveAttribute('href', `${SITE}?lang=nl`);
    await expect(p.getByRole('button', { name: '☆ Toevoegen aan volglijst' })).toBeVisible();
    await badge(page, 93000006).click();
    await expect(pop(page, 93000006)).toContainText('Prijs op aanvraag: niets te vergelijken.');
    await page.keyboard.press('Escape');

    // Longer Dutch words: the badge still sits inside the price line without moving it or the card.
    const geo = () => page.evaluate(() => {
      const c = document.querySelector('#result_93000004')!;
      const pr = c.querySelector('.card--result__price span')!.getBoundingClientRect();
      const n = document.querySelector('#result_93000005')!.getBoundingClientRect();
      return { px: pr.x, py: pr.y, cardH: c.getBoundingClientRect().height, nextY: n.y };
    });
    const withBadges = await geo();
    await page.evaluate(() => document.querySelectorAll('.goingrate-badge').forEach(h => (h as HTMLElement).style.setProperty('display', 'none', 'important')));
    expect(await geo()).toEqual(withBadges);
    await page.evaluate(() => document.querySelectorAll('.goingrate-badge').forEach(h => (h as HTMLElement).style.removeProperty('display')));
    for (const id of [93000001, 93000002, 93000003, 93000004, 93000005]) {
      expect(await lowContrast(page.locator(`#result_${id} .goingrate-badge`), 'button.b')).toEqual([]);
    }
  });

  test('a Dutch listing shows a Dutch panel', async ({ page, api, open }) => {
    await open(APT_URL, listing({ id: 90000002 }));
    await expect(big(page)).toHaveText('12% onder de marktprijs');
    await expect(panel(page).locator('.score tbody tr').nth(0)).toContainText('Vraagprijs');
    await panel(page).getByRole('tab', { name: 'Aankoop' }).click();
    await expect(panel(page).getByRole('heading', { name: 'Prijs met registratierechten en notaris' })).toBeVisible();
    await expect(panel(page)).toContainText('Geen beleggingsadvies');
    expect(api.calls[0].lang).toBe('nl');
  });

  test('popup and watchlist page follow the browser UI language', async ({}, testInfo) => {
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile-fr'), {
      channel: EXT_CHANNEL, headless: true, locale: 'fr-BE',
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=fr'],
    });
    try {
      const w = await welcomeTab(context);
      expect(await w.evaluate(() => (globalThis as any).chrome.runtime.getManifest().name)).toBe('Going Rate pour l’immobilier belge');
      await expect(w.getByRole('heading', { name: 'Activer Going Rate ?' })).toBeVisible();
      await expect(w.getByRole('link', { name: 'Lire la politique de confidentialité' })).toHaveAttribute('href', `${SITE}privacy/?lang=fr`);
      await agree(context);
      await context.route(url => url.protocol !== 'chrome-extension:', route => route.abort());
      let [sw] = context.serviceWorkers();
      if (!sw) sw = await context.waitForEvent('serviceworker');
      const id = new URL(sw.url()).host;
      const p = await context.newPage();
      await p.goto(`chrome-extension://${id}/popup/popup.html`);
      expect(await p.evaluate(() => (globalThis as any).chrome.i18n.getUILanguage())).toMatch(/^fr/);
      await expect(p.locator('html')).toHaveAttribute('lang', 'fr');
      await expect(p.locator('#status')).toHaveText('Ouvrez une annonce ou une recherche Immoweb');
      await expect(p.getByRole('switch', { name: /Going Rate sur les sites immobiliers/ })).toBeChecked();
      await expect(p.getByRole('link', { name: 'Carte Going Rate' })).toHaveAttribute('href', `${SITE}map/`);
      await expect(p.getByRole('link', { name: 'Comment c’est calculé' })).toHaveAttribute('href', `${SITE}?lang=fr`);
      await expect(p.locator('#wl-empty')).toContainText('Cliquez sur ☆');
      await p.goto(`chrome-extension://${id}/watchlist/watchlist.html`);
      await expect(p).toHaveTitle('Liste de suivi Going Rate');
      await expect(p.getByRole('button', { name: 'Actualiser les prix du marché' })).toBeVisible();
      await expect(p.locator('#empty')).toContainText('Votre liste de suivi est vide.');
      await expect(p.getByRole('link', { name: 'Comment le prix du marché est calculé' })).toHaveAttribute('href', `${SITE}?lang=fr`);
      await expect(p.getByRole('link', { name: 'Confidentialité' })).toHaveAttribute('href', `${SITE}privacy/?lang=fr`);
    } finally {
      await context.close();
    }
  });
});

// ------------------------------------------------------------------ screen formats
// The extension runs in desktop Chrome and Edge only (mobile Chrome and Safari on iOS take no extensions), so the
// formats are the most used desktop/laptop screens, as the page area left inside the browser window
// (screen minus taskbar, tabs and address bar, about 127 px), plus a half-screen snapped window.
const FORMATS = [
  { name: 'Full HD 1920×1080', width: 1920, height: 953 },
  { name: 'Full HD at 125% scaling (1536×864)', width: 1536, height: 737 },
  { name: 'HD laptop 1366×768', width: 1366, height: 641 },
  { name: 'MacBook Air 1440×900', width: 1440, height: 789 },
  { name: 'HD at 150% scaling (1280×720)', width: 1280, height: 593 },
  { name: 'QHD 2560×1440', width: 2560, height: 1313 },
  { name: 'Half-screen window on Full HD', width: 960, height: 953 },
];
const inside = (b: { x: number; y: number; width: number; height: number }, w: number, h: number) => {
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(w);
  expect(b.y + b.height).toBeLessThanOrEqual(h);
};

test.describe('screen formats', () => {
  for (const f of FORMATS) {
    test(`listing panel loads and fits: ${f.name}`, async ({ page, open }) => {
      await page.setViewportSize({ width: f.width, height: f.height });
      await open(HOUSE_URL, listing());
      const p = panel(page);
      await expect(p.locator('.chip')).toHaveText('−12%');
      const startsCollapsed = f.width < 1024 || f.height < 700;
      const toggle = p.getByRole('button', { name: startsCollapsed ? 'Show Going Rate details' : 'Hide Going Rate details' });
      await expect(toggle).toHaveAttribute('aria-expanded', String(!startsCollapsed));
      inside((await p.locator('.card').boundingBox())!, f.width, f.height);
      if (startsCollapsed) await toggle.click();
      await expect(big(page)).toHaveText('12% under the going rate');
      // Opened, the whole card stays on screen (its body scrolls) and in the bottom-right corner.
      const box = (await p.locator('.card').boundingBox())!;
      inside(box, f.width, f.height);
      expect(box.x + box.width).toBeGreaterThan(f.width - 40);
      expect(box.width).toBeLessThanOrEqual(342);
      // The last part of the panel can be scrolled into view and the page's own button stays clickable.
      const disclaimer = p.getByText('Not investment advice');
      await disclaimer.scrollIntoViewIfNeeded();
      inside((await disclaimer.boundingBox())!, f.width, f.height);
      await page.locator('#contact').click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });

    test(`search badges load and popovers fit: ${f.name}`, async ({ page, context, batch }) => {
      await page.setViewportSize({ width: f.width, height: f.height });
      const ids = [91000031, 91000032, 91000033];
      await openSearch(context, page, ids.map(id => ({ id, price: '€ 300.000' })));
      for (const id of ids) await expect(badge(page, id)).toHaveText('−12% under');
      expect(batch.calls.length).toBeGreaterThanOrEqual(1);
      for (const id of ids) {
        const b = (await badge(page, id).boundingBox())!, card = (await page.locator(`#result_${id}`).boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(card.x);
        expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width + 1);
      }
      const last = ids[ids.length - 1];
      await badge(page, last).scrollIntoViewIfNeeded();
      await badge(page, last).click();
      await expect(pop(page, last)).toBeVisible();
      inside((await pop(page, last).boundingBox())!, f.width, f.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }
});

// guide screenshots (synthetic pages only): written to site/img/guide/ when GUIDE_SHOTS=1
test('guide screenshots', async ({ context, page, api, open }) => {
  test.skip(!process.env.GUIDE_SHOTS, 'only when rendering the guide images');
  const fs = await import('node:fs');
  fs.mkdirSync(resolve(EXT, '..', 'site', 'img', 'guide'), { recursive: true });
  // Synthetic cost answer, so the guide shows the money-at-a-glance row (1.14).
  const flags = [   // the wording of real flags, on an invented house
    { code: 'renovation', level: 'high', title: 'Renovation obligation (EPC E)', detail: 'A buyer must renovate it to label D or better within 6 years of the deed.' },
    { code: 'flood_score', level: 'medium', title: 'Flood score C', detail: 'Parcel score C, building score B.' },
    { code: 'age', level: 'low', title: 'Built in 1975', detail: 'Budget for roof, wiring and asbestos checks.' },
  ];
  api.handle(route => json(route, 200, scored({ flags, costs: { extra: {
    items: [{ key: 'mortgage_payment', period: 'month', amount: 1250, loan: 240000, rate_pct: 3.87, years: 25, total_interest: 135000, rate_period: '2026-10' }],
    once_total: 5112, yearly_total: 2804, monthly_total: 1484,
    all_in: { scenario: 'own_home', total: 314212, per_m2: 2095, loan: 240000, cash_needed: 74212 } } } })));
  await open(HOUSE_URL, listing());
  await expect(big(page)).toHaveText('12% under the going rate');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.addStyleTag({ content: 'header, main { visibility: hidden }' });
  // The panel with an even margin around it, so its shadow is not cut off.
  const box = (await panel(page).locator('.gr').boundingBox())!;
  await page.screenshot({ path: resolve(EXT, '..', 'site', 'img', 'guide', 'panel-en.png'), clip: { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 } });
  // Search results with badges (synthetic cards, mocked scores), for the guide.
  const SEARCH = 'https://www.immoweb.be/en/search/house/for-sale?province=TEST&page=2';
  await openSearch(context, page, [{ id: 91000021, price: '€ 300.000', area: '150' }],
    SEARCH, 'body{background:#f6f5f1;margin:0} .card__description,.sr-only{display:none} article.card--result{background:#fff;border:0;margin:0;padding:16px 20px;width:520px;height:auto;font:15px/1.4 system-ui,sans-serif} .media,.agency{display:none} .card__title{font-size:18px;margin:0 0 6px} .card__title a{color:#1d2024;text-decoration:none} .card__information,.card--result__price{margin:4px 0}');
  await page.locator('#result_91000021 .card__title a').evaluate(a => { a.textContent = 'House with garden'; });
  await expect(page.locator('#result_91000021 .goingrate-badge button.b')).toHaveText(/12%/);
  await page.setViewportSize({ width: 560, height: 220 });
  await page.locator('#result_91000021').screenshot({ path: resolve(EXT, '..', 'site', 'img', 'guide', 'badges-en.png') });
});

// ------------------------------------------------------------------ 1.18: nothing is read or sent before the user agrees
test.describe('first use', () => {
  test.use({ fresh: true });
  const SPAIN = 'https://www.idealista.com/inmueble/99000001/';
  const badgeText = async (context: BrowserContext) => (context.serviceWorkers()[0] || await context.waitForEvent('serviceworker'))
    .evaluate(() => (globalThis as any).chrome.action.getBadgeText({}) as Promise<string>);
  const quiet = async (page: Page, api: Fixtures['api'], batch: Fixtures['batch'], trend: Fixtures['trend'], others: string[], before: number[]) => {
    await page.waitForTimeout(1500);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('.goingrate-badge')).toHaveCount(0);
    expect([api.calls.length, batch.calls.length, trend.calls.length, others.length, abroadCalls.length, euCalls.length]).toEqual(before);
  };

  test('before an answer: a tab asks, the icon reminds, no page is touched and no request leaves', async ({ context, page, open, api, batch, trend, others }) => {
    const before = [0, 0, 0, 0, abroadCalls.length, euCalls.length];
    const w = await welcomeTab(context);
    await expect(w.getByRole('heading', { level: 1 })).toHaveText('Turn on Going Rate?');
    await expect(w.locator('#answer')).toBeHidden();                 // nothing chosen in advance
    await expect.poll(() => badgeText(context)).toBe('!');
    await open(HOUSE_URL, listing());
    await quiet(page, api, batch, trend, others, before);
    await openSearch(context, page, [{ id: 99000011 }, { id: 99000012 }]);
    await quiet(page, api, batch, trend, others, before);
    await context.route(SPAIN, r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<title>Casa en venta en Pueblo</title><h1>Casa en venta en Pueblo</h1><span class="info-data-price">147.000 €</span><div class="info-features"><span>59 m²</span></div>' }));
    await page.goto(SPAIN);
    await quiet(page, api, batch, trend, others, before);
    // The background worker refuses by itself too, whoever asks.
    const refused = await (context.serviceWorkers()[0]).evaluate(async () => {
      const g = globalThis as any;
      return [await g.score({ property_type: 'house', asking_price: 1 }, 'en'), await g.scoreBatch([{ key: 'k1' }], 'en'), await g.trend('ES'), await g.plainGet('eu/market?country=NL')].map((r: any) => r.status);
    });
    expect(refused).toEqual([403, 403, 403, 403]);
    expect(api.calls.length + batch.calls.length + trend.calls.length).toBe(0);
  });

  test('agreeing turns it on at once in an open tab; withdrawing stops it again', async ({ context, page, open, api }) => {
    const w = await welcomeTab(context);
    await open(HOUSE_URL, listing());
    await page.waitForTimeout(1000);
    expect(api.calls).toHaveLength(0);
    await w.getByRole('button', { name: 'Agree and turn on' }).click();
    await expect(w.getByRole('status')).toContainText('Going Rate is on');
    await expect(big(page)).toHaveText('12% under the going rate');
    expect(api.calls).toHaveLength(1);
    await expect.poll(() => badgeText(context)).toBe('');
    await w.reload();                                                // the answer is remembered
    await expect(w.getByRole('status')).toContainText('Going Rate is on');
    await w.getByRole('button', { name: 'Withdraw and turn off' }).click();
    await expect(w.getByRole('status')).toContainText('Going Rate is off');
    await expect(panel(page)).toHaveCount(0);
    await page.reload();
    await page.waitForTimeout(1000);
    await expect(panel(page)).toHaveCount(0);
    expect(api.calls).toHaveLength(1);
  });

  test('"Not now" keeps it off; the popup shows only the question and leads back to it', async ({ context, page, open, api }) => {
    const w = await welcomeTab(context);
    await w.waitForLoadState();                                       // the buttons only work once the page's scripts have run
    await w.getByRole('button', { name: 'Not now' }).click();
    await expect(w.getByRole('status')).toContainText('Going Rate is off');
    await expect.poll(() => badgeText(context)).toBe('');             // answered: no more reminder
    await open(HOUSE_URL, listing());
    await page.waitForTimeout(1000);
    expect(api.calls).toHaveLength(0);
    const p = await openPopup(context);
    await expect(p.locator('#consent')).toContainText('Going Rate is not on yet');
    await expect(p.getByRole('switch')).toHaveCount(0);
    await expect(p.getByRole('button', { name: 'Score this page' })).toHaveCount(0);
    const [again] = await Promise.all([context.waitForEvent('page'), p.getByRole('link', { name: 'See and choose' }).click()]);
    await again.waitForURL(/\/welcome\/welcome\.html$/);            // waits for the load too
    await again.getByRole('button', { name: 'Agree and turn on' }).click();
    await expect(p.getByRole('switch', { name: /Going Rate on listing sites/ })).toBeVisible();
    await expect(p.getByRole('link', { name: 'Your agreement' })).toBeVisible();
    await expect(big(page)).toHaveText('12% under the going rate');
  });

  test('an answer to an older question does not count, and a broken one neither', async ({ context }) => {
    await welcomeTab(context);
    const sw = context.serviceWorkers()[0];
    const read = (consent: unknown) => sw.evaluate(async c => { const g = globalThis as any; await g.chrome.storage.local.set({ consent: c }); return g.GoingRateSettings.consent(); }, consent);
    expect(await read({ v: 0, agreed: true })).toBeNull();
    expect(await read({ v: 1, agreed: 'yes' })).toBeNull();
    expect(await read(true)).toBeNull();
    expect(await read({ v: 1, agreed: true })).toBe(true);
  });

  test('watchlist from an older version: refreshing asks first and sends nothing', async ({ context, batch }) => {
    await welcomeTab(context);
    const sw = context.serviceWorkers()[0];
    await sw.evaluate(async () => { await (globalThis as any).chrome.storage.local.set({ watchlist: [{ id: 'immoweb:1', site: 'immoweb', url: 'https://www.immoweb.be/en/classified/house/for-sale/testdorp/2999/1',
      title: 'House', price: 300000, saved_price: 300000, saved_at: '2026-12-01T10:00:00.000Z', seen_at: '2026-12-01T10:00:00.000Z', history: [], facts: { property_type: 'house', asking_price: 300000, postcode: '2999' } }] }); });
    const p = await context.newPage();
    await p.goto(`chrome-extension://${new URL(sw.url()).host}/watchlist/watchlist.html`);
    await expect(p.locator('.item')).toHaveCount(1);
    const [w] = await Promise.all([context.waitForEvent('page'), p.locator('#refresh').click()]);
    await expect(w.getByRole('heading', { level: 1 })).toHaveText('Turn on Going Rate?');
    expect(batch.calls).toHaveLength(0);
  });

  test('the screen: WCAG AA in both themes, keyboard, 320 px, and every language says the same', async ({ context }) => {
    const w = await welcomeTab(context);
    for (const colorScheme of ['light', 'dark'] as const) {
      await w.emulateMedia({ colorScheme });
      const r = await new AxeBuilder({ page: w }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice']).analyze();
      expect(r.violations.map(v => `${colorScheme} ${v.id}`)).toEqual([]);
    }
    await w.setViewportSize({ width: 320, height: 640 });
    expect(await w.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await w.getByRole('button', { name: 'Not now' }).focus();
    await w.keyboard.press('Shift+Tab');
    await w.keyboard.press('Enter');
    await expect(w.getByRole('status')).toContainText('Going Rate is on');
    await expect(w.getByRole('button', { name: 'Withdraw and turn off' })).toBeFocused();
  });
});

// ------------------------------------------------------------------ 1.19: whole popups, light or dark, language flags
test.describe('1.19', () => {
  const full = (): Obj => scored({
    flags: [   // the service's own, longest usual texts
      { code: 'renovation', level: 'high', title: 'Renovation obligation (EPC F)', detail: 'A buyer of a home with label E or F must renovate it to label D or better within 6 years of the deed (fines of €500–5,000).' },
      { code: 'flood', level: 'medium', title: 'In a flood-prone area', detail: 'The VMM flood map marks this spot as flood-prone from rivers, heavy rain. Ask for the flood report (P- and G-score), check insurance and past floods.' },
      { code: 'zoning', level: 'medium', title: 'Zoning not checked', detail: 'Look up the zoning plan before relying on building rights.' },
      { code: 'age', level: 'low', title: 'Built in 1930', detail: 'Budget for roof, wiring and asbestos checks.' },
      { code: 'location', level: 'low', title: 'Approximate location', detail: 'The pin shows the street or municipality, not the exact address.' }],
    costs: { note: 'Estimate. The own-home rate is 3 % for sales agreements from 1 Jan 2027 (2 % if signed before) and needs conditions (only home, full ownership, live there). New builds pay VAT instead.',
      scenarios: [{ key: 'duties_standard', label: 'Standard rate (12 %)', total: 339621, extra_pct: 0.1321 }, { key: 'duties_own_home', label: 'Only own home (3 %)', total: 312467, extra_pct: 0.0416 }],
      extra: { items: [
        { key: 'mortgage_duty', period: 'once', amount: 2640, loan: 240000, ltv: 0.8 }, { key: 'mortgage_deed', period: 'once', amount: 2472, fee: 500, admin: 855, vat: 285, mortgage_fee: 792 },
        { key: 'renovation', period: 'within_6_years', amount: 7268, per_m2: 48, area: 150, epc: 'F' }, { key: 'energy', period: 'year', amount: 2804, kwh_m2: 350, kwh_source: 'listing', epc: 'F', area: 150, fuel: 'gas' },
        { key: 'property_tax', period: 'year', amount: 1252, cadastral_income: 1150, tax_year: new Date().getFullYear() - 1 },
        { key: 'mortgage_payment', period: 'month', amount: 1250, loan: 240000, rate_pct: 3.87, years: 25, total_interest: 135000, rate_period: '2026-10' },
        { key: 'home_insurance', period: 'year', amount: 763, survey_year: 2020 }, { key: 'loan_insurance', period: 'year', amount: 328, age: 35, total: 8205 }],
      once_total: 12380, yearly_total: 5147, monthly_total: 1679, not_included: ['general_renovation', 'upkeep'],
      all_in: { scenario: 'duties_own_home', total: 324847, per_m2: 2166, loan: 240000, cash_needed: 84847 } } } });
  const tabs = (page: Page) => panel(page).getByRole('tab');
  const prefs = (page: Page) => panel(page).getByRole('button', { name: /Language and colours|Taal en kleuren|Sprache und Farben/ });
  const ink = (page: Page) => panel(page).locator('.card').evaluate(el => getComputedStyle(el).backgroundColor);

  test('the panel shows every view whole, on a laptop screen, in every language', async ({ page, api, open }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    api.handle(route => json(route, 200, full()));
    await open(HOUSE_URL, listing());
    await expect(tabs(page)).toHaveText(['Overview', 'Risks 5', 'Buying', 'Running']);
    await prefs(page).click();
    for (const lang of ['en', 'nl', 'fr', 'es', 'it', 'de']) {
      await panel(page).locator(`[data-lang=${lang}]`).click();
      await expect(panel(page).locator('.gr')).toHaveAttribute('lang', lang);
      for (let i = 0; i < 4; i++) {
        await tabs(page).nth(i).click();
        await expect(tabs(page).nth(i)).toHaveAttribute('aria-selected', 'true');
        await expect(panel(page).getByRole('tabpanel')).toHaveCount(1);
        const m = await panel(page).locator('.card').evaluate(c => { const b = c.querySelector('.body')!, r = c.getBoundingClientRect(), t = c.querySelector('.tabs')!;
          return { hidden: b.scrollHeight - b.clientHeight, side: t.scrollWidth - t.clientWidth, top: r.top, share: r.width * r.height / (innerWidth * innerHeight) }; });
        expect(m.hidden, `${lang} view ${i} scrolls`).toBeLessThanOrEqual(0);
        expect(m.side).toBeLessThanOrEqual(0);
        expect(m.top).toBeGreaterThanOrEqual(0);
        expect(m.share).toBeLessThan(0.25);   // most of the page stays free
      }
    }
    expect(api.calls).toHaveLength(1);        // another language asks nothing new
  });

  test('risks, costs and reasons of the service are shown in the chosen language', async ({ page, api, open }) => {
    api.handle(route => json(route, 200, full()));
    await open(HOUSE_URL, listing());
    await prefs(page).click();
    for (const [lang, risk, flood, duty] of [['nl', 'Renovatieplicht (EPC F)', 'rivieren, hevige regen', 'Enige eigen woning (3 %)'], ['de', 'Sanierungspflicht (EPC F)', 'Flüsse, Starkregen', 'Einziges Eigenheim (3 %)'], ['en', 'Renovation obligation (EPC F)', 'rivers, heavy rain', 'Only own home (3 %)']]) {
      await panel(page).locator(`[data-lang=${lang}]`).click();
      await tabs(page).nth(1).click();
      await expect(panel(page).getByRole('tabpanel')).toContainText(risk);
      await expect(panel(page).getByRole('tabpanel')).toContainText(flood);
      await tabs(page).nth(2).click();
      await expect(panel(page).getByRole('tabpanel')).toContainText(duty);
    }
  });

  test('tabs: arrow keys, the same place under the pointer, and WCAG AA in both colours', async ({ page, api, open }) => {
    api.handle(route => json(route, 200, full()));
    await open(HOUSE_URL, listing());
    const y = (await tabs(page).first().boundingBox())!.y;
    await tabs(page).first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs(page).nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(tabs(page).nth(3)).toBeFocused();
    await expect(panel(page).getByRole('tabpanel')).toContainText(new Date().getFullYear() + ' not complete yet');
    await page.keyboard.press('ArrowRight');
    await expect(tabs(page).first()).toBeFocused();
    await tabs(page).nth(3).click();
    expect(Math.abs((await tabs(page).first().boundingBox())!.y - y)).toBeLessThanOrEqual(1);
    await prefs(page).click();
    for (const theme of ['light', 'dark']) {
      await panel(page).locator(`[data-theme=${theme}]`).click();
      await expect.poll(() => ink(page)).toBe(theme === 'dark' ? 'rgb(22, 26, 32)' : 'rgb(255, 255, 255)');
      for (let i = 0; i < 4; i++) {
        await tabs(page).nth(i).click();
        const r = await new AxeBuilder({ page }).include('#goingrate-extension').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
        expect(r.violations.map(v => `${theme} ${i} ${v.id} ${v.nodes[0].target}`)).toEqual([]);
      }
    }
  });

  test('light or dark: picked in the panel, kept everywhere, whatever the browser says', async ({ page, context, open }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(HOUSE_URL, listing());
    await expect(big(page)).toBeVisible();
    expect(await ink(page)).toBe('rgb(22, 26, 32)');               // auto follows the browser
    await prefs(page).click();
    await panel(page).getByRole('button', { name: 'Light', exact: true }).click();
    await expect.poll(() => ink(page)).toBe('rgb(255, 255, 255)');
    const pop = await openPopup(context);
    await pop.emulateMedia({ colorScheme: 'dark' });
    await expect(pop.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const body = () => pop.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(await body()).toBe('rgb(255, 255, 255)');
    await pop.emulateMedia({ colorScheme: 'light' });
    await pop.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect.poll(body).toBe('rgb(22, 26, 32)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => ink(page)).toBe('rgb(22, 26, 32)');    // the open panel follows at once
    await pop.reload();
    await expect.poll(body).toBe('rgb(22, 26, 32)');
  });

  test('language: a flag in the panel or popup changes everything at once, "page" goes back', async ({ page, context, api, open }) => {
    await open(APT_URL, listing({ id: 90000002 }));
    await expect(big(page)).toHaveText('12% onder de marktprijs');
    await prefs(page).click();
    await panel(page).getByRole('button', { name: 'Deutsch' }).click();
    await expect(panel(page).locator('.gr')).toHaveAttribute('lang', 'de');
    await expect(panel(page).getByRole('button', { name: 'Deutsch' })).toBeFocused();
    await expect(panel(page).getByRole('button', { name: 'Deutsch' })).toHaveAttribute('aria-pressed', 'true');
    const pop = await openPopup(context);
    await expect(pop.locator('html')).toHaveAttribute('lang', 'de');
    await expect(pop.locator('#wl-title')).toContainText('Merkliste');
    await pop.getByRole('button', { name: 'English' }).click();
    await expect(pop.locator('#wl-title')).toContainText('Watchlist');
    await expect(big(page)).toHaveText('12% under the going rate');
    await pop.getByRole('button', { name: 'Language of the page' }).click();
    await expect(big(page)).toHaveText('12% onder de marktprijs');
    expect(api.calls).toHaveLength(1);
  });

  test('search badges and their details follow the language and the dark choice', async ({ page, context, batch }) => {
    await openSearch(context, page, [{ id: 92900001, price: '€ 300.000' }, { id: 92900002, price: 'Prijs op aanvraag' }]);
    await expect(badge(page, 92900001)).toHaveText(/under|onder/);
    const calls = batch.calls.length;
    const sw = context.serviceWorkers()[0];
    await sw.evaluate(() => (globalThis as any).GoingRateSettings.set({ lang: 'de', theme: 'dark' }));
    await expect(badge(page, 92900001)).toHaveText(/unter/);
    await badge(page, 92900001).click();
    const host = page.locator('#result_92900001 .goingrate-badge');
    await expect(host.locator('.pop')).toContainText('Marktpreis');
    expect(await host.locator('.pop').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(22, 26, 32)');
    expect(await lowContrast(host, '.pop h3, .pop p, .pop th, .pop td, .pop a, .pop li, .pop button')).toEqual([]);
    const b = (await host.locator('.pop').boundingBox())!, v = page.viewportSize()!;
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width && b.y + b.height <= v.height).toBe(true);
    expect(batch.calls.length).toBe(calls);
  });

  test('only known choices are saved; anything else reads as auto', async ({ context }) => {
    const sw = context.serviceWorkers()[0];
    const r = await sw.evaluate(async () => { const g = globalThis as any;
      await g.GoingRateSettings.set({ theme: 'pink', lang: 'xx' }); const a = await g.chrome.storage.sync.get(null);
      await g.chrome.storage.sync.set({ theme: 'pink', lang: 7 }); const b = await g.GoingRateSettings.get(); return [a, b.theme, b.lang]; });
    expect(r).toEqual([{}, 'auto', 'auto']);
  });

  test('the toolbar popup stays under the 600 px a browser allows, in every language', async ({ context }) => {
    const p = await openPopup(context);
    await p.setViewportSize({ width: 800, height: 600 });
    await p.evaluate(async () => { const W = (globalThis as any).GoingRateWatchlist;
      for (let i = 0; i < 8; i++) await W.add(W.entryFrom({ id: `immoweb:9100000${i}`, url: `https://www.immoweb.be/en/classified/house/for-sale/testdorp/2999/9100000${i}`, title: `House ${i}`, body: { property_type: 'house', asking_price: 300000, living_area: 150 }, data: {} })); });
    await expect(p.locator('#wl-count')).toHaveText('(8)');
    for (const name of ['English', 'Nederlands', 'Français', 'Español', 'Italiano', 'Deutsch']) {
      await p.getByRole('button', { name }).click();
      await expect(p.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
      for (const ask of [false, true]) {
        await expect(async () => {     // the popup may still be drawing itself in the new language
          await p.evaluate(async a => { const g = globalThis as any; document.getElementById('ask')!.hidden = !a; g.GoingRatePopup.renderWatchlist(await g.GoingRateWatchlist.list()); }, ask);
          expect(await p.locator('#ask').isVisible()).toBe(ask);
          const shown = await p.locator('.wl-item').count();       // one fewer where the system font is wide
          expect(shown).toBeLessThanOrEqual(ask ? 2 : 3);
          expect(shown).toBeGreaterThanOrEqual(ask ? 1 : 2);
          expect(await p.locator('#wl-open').innerText()).toContain(String(8 - shown));
        }).toPass({ timeout: 5000 });
        expect(await p.evaluate(() => document.querySelector('main')!.offsetHeight), `${name} ${ask}`).toBeLessThanOrEqual(600);
        expect(await p.evaluate(() => document.body.scrollWidth - document.body.clientWidth)).toBeLessThanOrEqual(0);
      }
    }
  });

  test.describe('first-use screen', () => {
    test.use({ fresh: true });
    test('fits a laptop window without scrolling, in every language', async ({ context }) => {
      const w = await welcomeTab(context);
      await w.setViewportSize({ width: 1366, height: 650 });
      for (const name of ['English', 'Nederlands', 'Français', 'Español', 'Italiano', 'Deutsch']) {
        await w.getByRole('button', { name }).click();
        await expect(w.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
        expect(await w.evaluate(() => document.documentElement.scrollHeight - innerHeight), name).toBeLessThanOrEqual(0);
      }
      await expect(w.getByRole('button', { name: 'Zustimmen und einschalten' })).toBeVisible();   // still a question: nothing was agreed
    });
  });
});

// store screenshots (synthetic pages only): 1280x800 pictures for the Chrome Web Store and Edge Add-ons, written to store/images/ when
// STORE_SHOTS=1. Invented homes on an invented site; the panel, badges and watchlist are the real extension.
test.describe('store screenshots', () => {
  test.skip(() => !process.env.STORE_SHOTS, 'only when rendering the store images');
  test.use({ viewport: { width: 1280, height: 800 } });
  const file = (n: string) => resolve(EXT, '..', 'store', 'images', n);
  const house = (wall: string, roof: string, sky: string, wide = false) => `<svg viewBox="0 0 400 240" preserveAspectRatio="${wide ? 'xMidYMax meet' : 'xMidYMax slice'}" style="overflow:visible" aria-hidden="true"><rect x="-40" width="480" height="240" fill="${sky}"/>
    <rect x="-40" y="196" width="480" height="44" fill="#7f9a6b"/><path d="M96 112L200 48l104 64z" fill="${roof}"/><rect x="112" y="110" width="176" height="92" fill="${wall}"/>
    <rect x="184" y="146" width="32" height="56" fill="#3f4650"/><g fill="#dfe9f2" stroke="#fff" stroke-width="4"><rect x="130" y="132" width="36" height="34"/><rect x="234" y="132" width="36" height="34"/></g></svg>`;
  const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f3ef;color:#23272d;font:16px/1.5 "Segoe UI",system-ui,sans-serif}
    .bar{height:56px;background:#fff;border-bottom:1px solid #dcd9d0;padding:0 32px;display:flex;align-items:center;font-weight:600;color:#565c66}
    .col{width:860px;padding:24px 32px}.pic{height:460px;border-radius:10px;overflow:hidden}.pic svg{width:100%;height:100%;display:block}
    h1{font-size:28px;margin:20px 0 2px}.price{font-size:26px;font-weight:700;margin:0 0 12px}dl{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:0}
    dl div{background:#fff;border:1px solid #e2dfd6;border-radius:8px;padding:10px 14px}dt{font-size:13px;color:#5e646e}dd{margin:0;font-weight:600}`;
  const listingHtml = (title: string, price: string, facts: [string, string][], pic: string, extra = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
    <style>${CSS}</style>${extra}</head><body><div class="bar">Example property site</div><div class="col"><div class="pic">${pic}</div>
    <h1>${title}</h1><p class="price">${price}</p><dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div></body></html>`;
  const flags = [
    { code: 'flood_score', level: 'medium', title: 'Flood score C', detail: 'Parcel score C, building score B.' },
    { code: 'epc', level: 'low', title: 'EPC D', detail: 'No renovation obligation, but energy costs are above average.' },
  ];
  const PLACE = { nis: '99999', name: 'Voorbeelddorp', province: 'Antwerpen' };
  const answer = (over: Obj = {}) => scored({ municipality: PLACE, flags, risk_level: 'medium', costs: {   // what the scorer answers for this home from 1 January 2027
    note: 'Estimate. The own-home rate is 3 % for sales agreements from 1 Jan 2027 (2 % if signed before) and needs conditions (only home, full ownership, live there). New builds pay VAT instead.',
    scenarios: [{ key: 'duties_standard', label: 'Standard rate (12 %)', rate: 0.12, duties: 36000, notary: { total: 3621 }, total: 339621, extra_pct: 0.1321 },
      { key: 'duties_own_home', label: 'Only own home (3 %)', rate: 0.03, duties: 9000, notary: { total: 3467 }, total: 312467, extra_pct: 0.0416 }],
    extra: {
    items: [{ key: 'mortgage_duty', period: 'once', amount: 2640, loan: 240000, ltv: 0.8 },
      { key: 'mortgage_deed', period: 'once', amount: 2472, fee: 500, admin: 855, vat: 285, mortgage_fee: 792, disbursements: 40 },
      { key: 'energy', period: 'year', amount: 2804, kwh_m2: 350, kwh_source: 'listing', epc: 'D', area: 150, fuel: 'gas' },
      { key: 'mortgage_payment', period: 'month', amount: 1250, loan: 240000, rate_pct: 3.87, years: 25, total_interest: 135000, rate_period: '2026-10' }],
    once_total: 5112, yearly_total: 2804, monthly_total: 1484,
    all_in: { scenario: 'duties_own_home', total: 317579, per_m2: 2117, loan: 240000, cash_needed: 77579 } } }, ...over });
  const openHome = async (context: BrowserContext, page: Page) => {
    const c = listing({ property: { location: { locality: 'Voorbeelddorp' } }, transaction: { certificates: { epcScore: 'D', primaryEnergyConsumptionPerSqm: 350 } } });
    const html = listingHtml('House with garden in Voorbeelddorp', '€ 300.000', [['Living area', '150 m²'], ['Plot', '400 m²'], ['EPC label', 'D'], ['Built in', '1975']],
      house('#e9dcc6', '#a4553f', '#cfe0ea', true), `<script>window.classified = ${JSON.stringify(c)};</script>`);
    await context.route(HOUSE_URL, r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(HOUSE_URL);
    await expect(big(page)).toHaveText('12% under the going rate');
  };

  test('1 the panel, 2 the costs', async ({ context, page, api }) => {
    api.handle(route => json(route, 200, answer()));
    await openHome(context, page);
    await page.screenshot({ path: file('1-panel.png') });
    await panel(page).getByRole('tab', { name: 'Buying' }).click();
    await page.screenshot({ path: file('2-costs.png') });
  });

  test('3 search results', async ({ context, page, batch }) => {
    batch.handle((route, body) => json(route, 200, { results: body.items.map((it: Obj) => {
      const a = batchAnswer(it);
      return a.covered ? { ...a, municipality: PLACE, flags } : a;
    }) }));
    const homes = [['House with garden', '#e9dcc6', '#a4553f', '#cfe0ea'], ['Terraced house', '#c98f73', '#4b525d', '#dde6e4'], ['Villa', '#f3f1ea', '#5d6b57', '#c6d9e6'], ['Town house', '#b9c3c9', '#7a3f35', '#e6e2d6']];
    await openSearch(context, page, [{ id: 91000041, price: '€ 300.000', place: 'Voorbeelddorp' }, { id: 91000042, price: '€ 291.000', place: 'Voorbeelddorp', area: '140' },
      { id: 91000043, price: '€ 400.000', place: 'Voorbeelddorp', slug: 'villa', area: '185' }, { id: 91000044, price: '€ 291.000', place: 'Voorbeelddorp', area: '135' }], SEARCH_URL,
      `${CSS} main{padding:84px 32px 24px!important} main::before{content:"Example property site";position:absolute;inset:0 0 auto;height:56px;line-height:56px;padding:0 32px;background:#fff;border-bottom:1px solid #dcd9d0;font-weight:600;color:#565c66}
       article.card--result{position:relative;width:820px;height:158px;margin:0 0 14px;padding:16px 20px 16px 250px;background:#fff;border:1px solid #e2dfd6;border-radius:10px}
       .media{position:absolute;left:0;top:0;width:230px;height:156px;overflow:hidden;border-radius:9px 0 0 9px}.media svg{width:100%;height:100%;display:block}.fake-photo,.card__description,.agency{display:none}
       .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}h2{margin:0;font-size:20px}h2 a{color:inherit;text-decoration:none}p{margin:4px 0}.card--result__price{font-size:20px;font-weight:700}`);
    for (const [i, [title, ...c]] of homes.entries()) {
      const card = page.locator(`#result_${91000041 + i}`);
      await card.locator('.card__title a').evaluate((a, x) => { a.textContent = x; }, title);
      await card.locator('.media').evaluate((m, x) => { m.innerHTML = x; }, house(c[0], c[1], c[2]));
      await expect(card.locator('.goingrate-badge button.b')).toHaveText(/under|fair|over/);
    }
    await badge(page, 91000041).click();
    await expect(pop(page, 91000041)).toBeVisible();
    await page.screenshot({ path: file('3-search-results.png') });
  });

  test('4 the watchlist', async ({ context }) => {
    const [sw] = context.serviceWorkers().length ? context.serviceWorkers() : [await context.waitForEvent('serviceworker')];
    const home = (n: number, title: string, saved: number, price: number, score: Obj, extra: Obj = {}) => ({ id: `immoweb:9100005${n}`, title, property_type: 'house', postcode: '2999', locality: 'Voorbeelddorp',
      url: `https://www.immoweb.be/en/classified/house/for-sale/voorbeelddorp/2999/9100005${n}`, living_area: 150, epc: 'D', saved_at: `2026-1${n > 2 ? 1 : 2}-0${n}T10:00:00.000Z`, saved_price: saved, price,
      seen_at: '2026-12-20T10:00:00.000Z', history: [{ at: '2026-11-01T10:00:00.000Z', price: saved }, ...(price !== saved ? [{ at: '2026-12-20T10:00:00.000Z', price }] : [])],
      score: { municipality: 'Voorbeelddorp', nis: '99999', at: '2026-12-20T10:00:00.000Z', ...score }, facts: { property_type: 'house', asking_price: price, postcode: '2999' }, note: '', ...extra });
    await sw.evaluate(async l => { await (globalThis as any).chrome.storage.local.set({ watchlist: l }); }, [
      home(2, 'House · Voorbeelddorp (2999)', 315000, 300000, { band: 'under', score: 0.12, expected_price: 340000 }, { note: 'Viewing on Saturday. Ask about the roof.' }),
      home(1, 'House · Testdorp (2998)', 291000, 291000, { band: 'fair', score: -0.03, expected_price: 282000 }, { living_area: 140 }),
      home(3, 'House · Modeldorp (2997)', 390000, 400000, { band: 'over', score: -0.08, expected_price: 370000 }, { living_area: 185, epc: 'B' })]);
    const p = await context.newPage();
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.goto(`chrome-extension://${new URL(sw.url()).host}/watchlist/watchlist.html`);
    await expect(p.locator('.item')).toHaveCount(3);
    await p.screenshot({ path: file('4-watchlist.png') });
  });

  test('5 a listing abroad', async ({ context, page }) => {
    const url = 'https://www.kyero.com/en/property/96000041-house-for-sale-saint-fictif';
    const crumbs = { '@type': 'BreadcrumbList', itemListElement: ['Home', 'France', 'Nouvelle-Aquitaine', 'Dordogne', 'Saint-Fictif'].map((name, i) => ({ '@type': 'ListItem', position: i + 1, name })) };
    const html = listingHtml('Country house in Saint-Fictif', '€ 160,000', [['Bedrooms', '3'], ['Living area', '100 m²'], ['Plot', '900 m²'], ['Country', 'France']],
      house('#e6d3ae', '#8a5a3c', '#d6e4ea', true), `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>`).replace(/<title>.*?<\/title>/, '<title>Country house - € 160,000 | Ref: 1</title>');
    await context.route(url, r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(url);
    await expect(big(page)).toContainText('Saint-Fictif');
    await expect(panel(page).locator('#gr-let')).toBeAttached();
    await page.waitForTimeout(500);
    await page.screenshot({ path: file('5-abroad.png') });
  });
});
