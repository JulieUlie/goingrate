import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { LIVE, needs, DEFAULTS, centreOn } from './live-data';

test.beforeEach(async ({ page }) => {
  await page.goto('/map/');
  await expect(page.locator('#fb-count')).toContainText('showing');
});

// Most UI tests need every pin: lift the default filters (EPC A/B or land, 55 m²).
async function showAll(page) {
  await page.locator('#fb-all').click();
  await expect(page.locator('#fb-title')).toHaveText('No filters');
  await expect(page.locator('#map .pin').first()).toBeVisible();
}

test('entry applies the default filters and says so', async ({ page, request }) => {
  const all = (await (await request.get('/api/listings')).json()).count;
  const { count } = await (await request.get('/api/listings', { params: DEFAULTS })).json();
  if (!LIVE) expect(count).toBeLessThan(all);
  await expect(page.locator('#map .pin')).toHaveCount(count);
  const bar = page.locator('#filterbar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Default filters on');
  await expect(bar).toContainText(`showing ${count} of ${all} listings`);
  await expect(bar.getByRole('button', { name: /EPC A\+\+, A\+, A, B or no label/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: /At least 55 m²/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: /Houses, Apartments/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: /No neighbours above or below/ })).toBeVisible();
  await bar.getByRole('button', { name: `Show all ${all}` }).click();
  await expect(page.locator('#map .pin')).toHaveCount(all);
  await expect(bar).toContainText('No filters');
  await page.getByRole('button', { name: 'Default filters' }).click();
  await expect(page.locator('#map .pin')).toHaveCount(count);
});

test('removing one filter chip widens the results', async ({ page, request }) => {
  const { epc, ...rest } = DEFAULTS;
  const before = (await (await request.get('/api/listings', { params: DEFAULTS })).json()).count;
  const after = (await (await request.get('/api/listings', { params: rest })).json()).count;
  if (!LIVE) expect(after).toBeGreaterThan(before);   // on live the label can hide nothing today
  await expect(page.locator('#map .pin')).toHaveCount(before);
  await page.getByRole('button', { name: /Remove filter: EPC/ }).click();
  await expect(page.locator('#fb-title')).toHaveText('Filters on');
  await expect(page.locator('#map .pin')).toHaveCount(after);
  await expect(page.getByRole('button', { name: /Remove filter: EPC/ })).toHaveCount(0);
  await expect(page.locator('input[name=epc][value=E]')).toBeChecked();
});

test('real listings link to their government source', async ({ page, request }) => {
  const { items } = await (await request.get('/api/listings')).json();
  const gov = items.filter((i: any) => /Finimmoweb|Vastgoedtransacties/.test(i.source_name || ''));
  needs(gov, 'government sale');
  await page.goto(`/map/#${gov[0].id}`);
  const detail = page.locator('#detail');
  await expect(detail.locator('.d-kicker')).toContainText('Real listing');
  const link = detail.getByRole('link', { name: /Open the listing there/ });
  await expect(link).toHaveAttribute('href', /^https:\/\/(www\.finimmoweb\.be|vastgoedtransacties\.be)\//);
});

test('map shows the disclaimer and sources', async ({ page }) => {
  await expect(page.locator('#notice')).toContainText('Not investment advice');
  await expect(page.locator('.foot')).toContainText('Statbel (CC BY 4.0)');
});

test('opening a listing shows score, flags, costs and the going-rate breakdown', async ({ page, request }) => {
  const flagged = (await (await request.get('/api/listings')).json()).items.filter((i: any) => i.flag_count);
  needs(flagged, 'listing with a flag');
  await showAll(page);
  await centreOn(page, flagged[0]);
  await page.locator(`.item[data-id="${flagged[0].id}"]`).click();
  const detail = page.locator('#detail');
  await expect(detail).toBeVisible();
  await expect(detail.locator('.scorecard .big')).toHaveText(/going rate|Not comparable/);
  await expect(detail.locator('.flag').first()).toBeVisible();
  await expect(detail.locator('.flag')).toHaveCount(flagged[0].flag_count);
  await expect(detail.getByRole('heading', { name: 'Total cost to buy' })).toBeVisible();
  await expect(page).toHaveURL(/#[\w-]+$/);
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
});

test('a low price is never shown without its flags', async ({ page }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  await showAll(page);
  await page.locator('#sort').selectOption('score');
  await page.locator('.item').first().click();
  const card = page.locator('.scorecard');
  await expect(card).toHaveClass(/under/);
  await expect(page.locator('.flag')).not.toHaveCount(0);
  await expect(card.locator('.warn-line')).toContainText('high-risk');
});

test('filters update the map and the list', async ({ page, request }) => {
  const count = async (params = {}) => (await (await request.get('/api/listings', { params })).json()).count;
  const all = await count(), fewer = await count({ type: 'house,other' });
  if (!LIVE) expect(fewer).toBeLessThan(all);
  await showAll(page);
  await expect(page.locator('#map .pin')).toHaveCount(all);
  await page.locator('label:has(input[name=type][value=apartment])').click();
  await page.locator('label:has(input[name=type][value=land])').click();
  await expect(page.locator('#map .pin')).toHaveCount(fewer);
  await page.locator('input[name=min_discount]').fill('20');
  await expect(page.locator('#map .pin')).toHaveCount(await count({ type: 'house,other', min_discount: 20 }));
  await expect.poll(async () => {
    const texts = await page.locator('.item .pill [aria-hidden]').allInnerTexts();
    return texts.every(t => /^−\d+%$/.test(t) && parseInt(t.slice(1)) >= 20);
  }).toBe(true);
  await page.locator('#filters-clear').click();
  await expect(page.locator('#map .pin')).toHaveCount(all);
});

test('deep link opens the listing', async ({ page }) => {
  await showAll(page);
  const id = await page.locator('.item').first().getAttribute('data-id');
  await page.goto(`/map/#${id}`);
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator(`.item[data-id="${id}"]`)).toHaveAttribute('aria-current', 'true');
});

test('about explains the method and lists sources with their status', async ({ page, request }) => {
  const meta = await (await request.get('/api/meta')).json();
  expect(meta.sources.length).toBeGreaterThanOrEqual(14);
  await page.getByRole('button', { name: /About/ }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Not investment, legal or tax advice');
  await expect(dlg.locator('.sources li')).toHaveCount(meta.sources.length);
  await expect(dlg).toContainText('West-Vlaanderen is not included yet');
});

test('map layers load the real overlays', async ({ page }) => {
  await page.getByRole('button', { name: /Map layers/ }).click();
  await page.getByLabel(/Going rate per municipality/).check();
  await expect(page.locator('#ramp')).toContainText('median house price');
  // Where the map starts depends on the listings; municipalities outside the view are drawn empty.
  await expect(page.locator('.leaflet-overlay-pane path').filter({ visible: true }).first()).toBeVisible();
});

// The map library and data come from our own site; fonts, tiles and overlays from others may be missing.
for (const outage of ['refuse', 'never answer'] as const) {
  test(`the map works when all outside servers ${outage}`, async ({ page, request, baseURL }) => {
    const { count } = await (await request.get('/api/listings', { params: DEFAULTS })).json();
    await page.route(url => url.host !== new URL(baseURL!).host, route => { if (outage === 'refuse') return route.abort(); });
    await page.goto('about:blank');
    await page.goto('/map/', { waitUntil: 'commit' });
    await expect(page.locator('#fb-count')).toContainText('showing');
    await expect(page.locator('#map .pin')).toHaveCount(count);
    await page.getByRole('button', { name: /Map layers/ }).click();
    await page.getByLabel(/Going rate per municipality/).check();
    await expect(page.locator('.leaflet-overlay-pane path').filter({ visible: true }).first()).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
}

test('no serious accessibility violations', async ({ page }) => {
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});

test('Immoweb dialog offers the extension download and explains what it sends', async ({ page }) => {
  await page.getByRole('button', { name: /Use on Immoweb/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Going Rate on Immoweb' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('link', { name: /Download the extension/ })).toHaveAttribute('href', '../downloads/going-rate-immoweb.zip');
  await expect(dlg).toContainText('To score a Belgian listing it sends Going Rate only these facts');
  await expect(dlg).toContainText('street and house number');
});

test('no invented listings anywhere', async ({ page, request }) => {
  await showAll(page);
  await expect(page.locator('.tag.sample')).toHaveCount(0);
  await expect(page.locator('input[name=source][value=sample], input[name=source][value=real]')).toHaveCount(0);
  const meta = await (await request.get('/api/meta')).json();
  expect(meta.counts.sample ?? 0).toBe(0);
});

test('"no neighbours above or below" is on by default, hides apartments and can be switched off', async ({ page, request }) => {
  const all = (await (await request.get('/api/listings')).json()).count;
  const apts = (await (await request.get('/api/listings', { params: { type: 'apartment' } })).json()).count;
  if (!LIVE) expect(apts).toBeGreaterThan(0);
  await expect(page.locator('input[name=no_stacked]')).toBeChecked();
  await showAll(page);
  await expect(page.locator('input[name=no_stacked]')).not.toBeChecked();
  await expect(page.locator('#map .pin')).toHaveCount(all);
  await page.getByRole('button', { name: /Filters|Edit filters/ }).first().click().catch(() => {});
  await page.locator('label.check:has(input[name=no_stacked])').click();
  await expect(page.locator('#map .pin')).toHaveCount(all - apts);
  await expect(page.getByRole('button', { name: /Remove filter: No neighbours above or below/ })).toBeVisible();
});

test('dark mode by default, light mode on request and remembered', async ({ page }) => {
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(darkBg);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('no serious accessibility violations in light mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});

test('a deep link opens a listing even when the default filters hide it', async ({ page, request }) => {
  const all = (await (await request.get('/api/listings')).json()).items;
  const shown = (await (await request.get('/api/listings', { params: DEFAULTS })).json()).items.map((i: any) => i.id);
  const hidden = all.filter((i: any) => !shown.includes(i.id));
  needs(hidden, 'listing hidden by the default filters');
  await page.goto(`/map/#${hidden[0].id}`);
  await expect(page.locator('#detail .d-title')).toHaveText(hidden[0].title);
  await expect(page.locator('#map .pin')).toHaveCount(shown.length);
});

// ---------------------------------------------------------------- sources
test('source filter is built from the data and changes the pins', async ({ page, request }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const { items } = await (await request.get('/api/listings')).json();
  const ids = [...new Set(items.map((i: any) => i.source))];
  expect(ids.length).toBeGreaterThan(1);
  await showAll(page);
  const chips = page.locator('#source-chips input[name=source]');
  for (const id of ids) await expect(page.locator(`#source-chips input[value="${id}"]`)).toBeChecked();
  expect(await chips.count()).toBeGreaterThanOrEqual(ids.length);
  // All sources checked is not a filter.
  await expect(page.locator('#fb-chips button', { hasText: 'Source' })).toHaveCount(0);
  const all = await page.locator('#map .pin').count();
  const testCount = items.filter((i: any) => i.source === 'test').length;
  await page.locator('#source-chips label:has(input[value=test])').click();
  await expect(page.locator('#map .pin')).toHaveCount(all - testCount);
  await expect(page.locator('#fb-title')).toHaveText('Filters on');
  const chip = page.getByRole('button', { name: /Remove filter: Source: .*Finimmoweb/ });
  await expect(chip).toBeVisible();
  await expect(chip).not.toContainText('Test fixture');
  // The list shows only listings inside the current map view.
  await expect.poll(() => page.locator('#list .item').count()).toBeGreaterThan(0);
  expect(await page.locator('#list .item').count()).toBeLessThanOrEqual(all - testCount);
  await chip.click();
  await expect(page.locator('#map .pin')).toHaveCount(all);
  await expect(page.locator('#source-chips input[value=test]')).toBeChecked();
  await expect(page.locator('#fb-title')).toHaveText('No filters');
});

test('the default filters reset the source filter too', async ({ page }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const before = await page.locator('#map .pin').count();
  await page.locator('#source-chips label:has(input[value=test])').click();
  await expect.poll(() => page.locator('#map .pin').count()).toBeLessThan(before);
  await page.getByRole('button', { name: 'Default filters' }).click();
  await expect(page.locator('#map .pin')).toHaveCount(before);
  await expect(page.locator('#fb-title')).toHaveText('Default filters on');
});

test('Sources dialog lists each listing source with counts and the blocked sources', async ({ page, request }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const { items } = await (await request.get('/api/listings')).json();
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Sources' });
  await expect(dlg).toBeVisible();
  for (const id of ['finimmoweb', 'vastgoedtransacties', 'test']) {
    const row = dlg.locator(`.src-list li[data-source="${id}"]`);
    await expect(row).toBeVisible();
    const total = items.filter((i: any) => i.source === id || i.also_on_sources.includes(id)).length;
    await expect(row.locator('.src-total')).toHaveText(String(total));
  }
  await expect(dlg.locator('li[data-source=finimmoweb]')).toContainText('FOD Financiën');
  // Default filters hide both government test listings (EPC C and D).
  await expect(dlg.locator('li[data-source=finimmoweb] .src-shown')).toHaveText('0');
  const blocked = dlg.locator('#src-blocked li');
  await expect(blocked.filter({ hasText: 'Immoweb' })).toContainText('Do not scrape');
  await expect(blocked.filter({ hasText: 'Biddit' })).toBeVisible();
  await expect(dlg).toContainText('Not investment advice');
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
});

test('Sources dialog shows the collection report per source', async ({ page }) => {
  await page.route('**/api/meta*', async route => {
    const res = await route.fetch();
    const meta = await res.json();
    meta.etl = [{ source: 'finimmoweb', seen: 40, kept: 12, outside: 20, sold: 5, removed: 1, no_price: 2, failed: 0 },
                { source: 'vastgoedtransacties', seen: 30, kept: 9, outside: 18, sold: 2, removed: 0, no_price: 1, failed: 0 }];
    await route.fulfill({ response: res, json: meta });
  });
  await page.reload();
  await expect(page.locator('#fb-count')).toContainText('showing');
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const table = page.getByRole('dialog', { name: 'Sources' }).locator('table.etl');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.getByRole('row', { name: /Finimmoweb/ })).toContainText('40');
  await expect(table.locator('thead')).toContainText('No price');
  const results = await new AxeBuilder({ page }).include('#sources').analyze();
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});

// ---------------------------------------------------------------- municipalities
test('municipality panel opens from the searchable select', async ({ page }) => {
  await page.getByRole('button', { name: 'Municipalities' }).click();
  const dlg = page.getByRole('dialog', { name: 'Municipalities' });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel('Search by name or province').fill('leuven');
  const select = dlg.getByRole('listbox', { name: /Municipality/ });
  await expect(select.locator('option', { hasText: 'Leuven (Vlaams-Brabant)' })).toHaveCount(1);
  await select.selectOption({ label: 'Leuven (Vlaams-Brabant)' });
  await dlg.getByRole('button', { name: 'Show going rates' }).click();
  await expect(dlg).toBeHidden();
  const panel = page.getByRole('complementary', { name: 'Municipality going rates' });
  await expect(panel.locator('.d-title')).toHaveText('Leuven');
  await expect(panel.locator('#detail-title')).toBeFocused();
  await expect(page).toHaveURL(/#m-24062$/);
  for (const h of ['Houses, 2–3 facades', 'Detached houses (4 facades)', 'All houses', 'Apartments']) {
    await expect(panel.getByRole('heading', { name: h })).toBeVisible();
  }
  const house = panel.locator('.rate[data-key=house_23]');
  await expect(house).toContainText('Going rate (median)');
  await expect(house).not.toContainText('Median sale price');
  await expect(house).toContainText('Price per m²');
  await expect(house).toContainText('Sales used');
  await expect(house).toContainText(/confidence/);
  await expect(house).toContainText(/own sales data|nearby municipalities|the province/);
  await expect(house).toContainText(/Periods used: .*20\d\d/);
  await expect(house).toContainText(/[+−]\d+\.\d% \/ quarter/);
  await expect(panel).toContainText('Statbel publishes no going rate for building land');
  await expect(panel).toContainText('Not investment advice');
});

test('a #m-<nis> deep link opens the municipality and "Show listings here" only zooms', async ({ page, request }) => {
  const m = await (await request.get('/api/municipalities/11002')).json();
  await page.goto('/map/#m-11002');
  const panel = page.getByRole('complementary', { name: 'Municipality going rates' });
  await expect(panel.locator('.d-title')).toHaveText(m.name);
  await expect(panel.locator('.rate[data-key=apartment]')).toContainText(new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 }).format(m.apartment.n));
  const pins = await page.locator('#map .pin').count();
  const chips = await page.locator('#fb-chips li').count();
  // Start from all of Flanders: with one listing in Antwerp the map would already be at this zoom.
  const zoom = await page.evaluate(() => (window as any).goingRateMap.setView([51.03, 4.45], 8, { animate: false }).getZoom());
  await panel.getByRole('button', { name: 'Show listings here' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).goingRateMap.getZoom())).toBeGreaterThan(zoom);
  await expect(page.locator('#map .pin')).toHaveCount(pins);
  await expect(page.locator('#fb-chips li')).toHaveCount(chips);
  await expect(page.locator('#fb-title')).toHaveText('Default filters on');
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  await page.locator('#detail-close').click();
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/#m-/);
});

test('clicking a municipality on the going-rate layer opens its panel', async ({ page }) => {
  await page.getByRole('button', { name: /Map layers/ }).click();
  await page.getByLabel(/Going rate per municipality/).check();
  const path = page.locator('.leaflet-overlay-pane path').filter({ visible: true }).first();
  await expect(path).toBeVisible();
  await path.dispatchEvent('click');
  await expect(page.getByRole('complementary', { name: 'Municipality going rates' }).locator('.d-title')).not.toHaveText('');
  await expect(page).toHaveURL(/#m-\d{5}$/);
});

test('a municipality without local sales says the estimate comes from the province', async ({ page, request }) => {
  // Voeren: Statbel has no local sales for some types, so the model uses the province.
  const m = await (await request.get('/api/municipalities/73109')).json();
  const keys = ['house_23', 'house_4', 'house', 'apartment'];
  const prov = keys.find(k => m[k]?.fallback === 'province' && !m[k].n)!;
  const own = keys.find(k => m[k]?.fallback === 'none' && m[k].prior_weight > 0.05)!;
  expect(prov && own).toBeTruthy();
  await page.goto('/map/#m-73109');
  const panel = page.getByRole('complementary', { name: 'Municipality going rates' });
  await expect(panel.locator('.d-title')).toHaveText(m.name);
  await expect(panel.locator(`.rate[data-key=${prov}] .conf`)).toContainText('No local sales: estimate from the province');
  await expect(panel.locator(`.rate[data-key=${prov}]`)).toContainText('Going rate (median)');
  await expect(panel.locator(`.rate[data-key=${own}] .conf`))
    .toContainText(`own sales data (${Math.round(m[own].prior_weight * 100)} % pooled with nearby data)`);
});

test('a #m- link without a 5-digit code says so and loads no listing', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', r => { if (r.url().includes('/api/listings/')) asked.push(r.url()); });
  await page.goto('/map/#m-abc');
  await expect(page.locator('#detail')).toContainText('Not a valid municipality code');
  await page.goto('/map/#m-123456');
  await expect(page.locator('#detail')).toContainText('Not a valid municipality code');
  expect(asked).toEqual([]);
});

test('a merged listing counts for both sources and links to both', async ({ page, request }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  const { items } = await (await request.get('/api/listings')).json();
  const fiTotal = items.filter((i: any) => i.source === 'finimmoweb' || i.also_on_sources.includes('finimmoweb')).length;
  expect(fiTotal).toBe(items.filter((i: any) => i.source === 'finimmoweb').length + 1);
  await showAll(page);
  await expect(page.locator('#source-chips label:has(input[value=finimmoweb]) .n')).toHaveText(String(fiTotal));
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Sources' });
  await expect(dlg.locator('li[data-source=finimmoweb] .src-shown')).toHaveText(String(fiTotal));
  await expect(dlg.locator('li[data-source=finimmoweb] .src-total')).toHaveText(String(fiTotal));
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  // Unchecking Vastgoedtransacties keeps the twin: it is also on Finimmoweb.
  await page.locator('#source-chips label:has(input[value=vastgoedtransacties])').click();
  await expect(page.locator('#map .pin')).toHaveCount(items.filter((i: any) => i.source !== 'vastgoedtransacties' || i.also_on_sources.length).length);
  await page.goto('/map/#VT-tweeling');
  await expect(page.locator('#detail .d-title')).toHaveText('Woning op twee sites (voorbeeld)');
  await expect(page.locator('#detail a.goto.also')).toHaveText(/Also listed on Finimmoweb/);
});

test('a regulated price is labelled and not scored as a deal', async ({ page }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  await page.goto('/map/#T11');
  const panel = page.locator('#detail');
  await expect(panel.locator('.d-title')).toHaveText('Test listing 11');
  await expect(panel.locator('.figs')).toContainText('Regulated price');
  await expect(panel.locator('.scorecard')).toContainText('Not comparable with the going rate');
});

test('listing text from the data is escaped and only web links are rendered', async ({ page }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  await page.route('**/api/listings/T02*', async route => {
    const res = await route.fetch();
    const d = await res.json();
    Object.assign(d, { source_url: 'javascript:alert(1)', build_year: '<img src=x id=xss1>', facades: '<img src=x id=xss2>',
      also_on: [{ source_name: 'Elsewhere', source_url: 'data:text/html,hi' }] });
    await route.fulfill({ response: res, json: d });
  });
  await page.goto('/map/#T02');
  await expect(page.locator('#detail .d-title')).toHaveText('Test listing 2');
  await expect(page.locator('#detail')).toContainText('<img src=x id=xss1>');
  await expect(page.locator('#xss1, #xss2')).toHaveCount(0);
  await expect(page.locator('#goto-listing, #detail a.goto.also')).toHaveCount(0);
  await expect(page.locator('#detail a[href^="javascript:"], #detail a[href^="data:"]')).toHaveCount(0);
});

test('municipal and housing sources in meta get a filter chip', async ({ page }) => {
  await page.route('**/api/meta*', async route => {
    const res = await route.fetch();
    const meta = await res.json();
    meta.sources.push(
      { id: 'test-municipal', kind: 'municipal', access: 'open', name: 'Gemeente Voorbeeld – municipal property sales (fictitious)', terms: 'Test source.' },
      { id: 'test-housing', kind: 'housing', access: 'open', name: 'Woonmaatschappij Voorbeeld – social housing sales (fictitious)', terms: 'Test source.' },
      { id: 'test-map', kind: 'map', access: 'open', name: 'Not a listing source', terms: 'Test source.' });
    await route.fulfill({ response: res, json: meta });
  });
  await page.reload();
  await expect(page.locator('#fb-count')).toContainText('showing');
  for (const id of ['test-municipal', 'test-housing']) {
    await expect(page.locator(`#source-chips input[value="${id}"]`)).toBeChecked();
  }
  await expect(page.locator('#source-chips input[value="test-map"]')).toHaveCount(0);
  // Every open municipal or housing source in the real meta gets a chip too.
  const meta = await (await page.request.get('/api/meta')).json();
  for (const src of meta.sources.filter((x: any) => x.access === 'open' && ['municipal', 'housing'].includes(x.kind))) {
    await expect(page.locator(`#source-chips input[value="${src.id}"]`)).toHaveCount(1);
  }
  await expect(page.locator('#source-chips label:has(input[value=test-housing])')).toContainText('Woonmaatschappij Voorbeeld');
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  await expect(page.locator('#src-list li[data-source=test-municipal]')).toContainText('Municipal property sales');
});

// ---------------------------------------------------------------- languages (EN NL FR ES IT DE)
const LANG_TEXT: Record<string, { fType: string; fbEdit: string; sortPrice: string }> = {
  nl: { fType: 'Type woning', fbEdit: 'Filters aanpassen', sortPrice: 'Laagste prijs' },
  fr: { fType: 'Type de bien', fbEdit: 'Modifier les filtres', sortPrice: 'Prix le plus bas' },
  es: { fType: 'Tipo de inmueble', fbEdit: 'Editar filtros', sortPrice: 'Precio más bajo' },
  it: { fType: 'Tipo di immobile', fbEdit: 'Modifica i filtri', sortPrice: 'Prezzo più basso' },
  de: { fType: 'Art der Immobilie', fbEdit: 'Filter ändern', sortPrice: 'Niedrigster Preis' },
};

test('switching language re-renders the texts and sets html lang', async ({ page }) => {
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'en');
  for (const code of ['nl', 'fr', 'es', 'it', 'de']) {
    const want = LANG_TEXT[code];
    const button = page.locator(`#lang-switch button[data-lang=${code}]`);
    const apiLang = page.waitForRequest(r => r.url().includes('/api/') && r.url().includes(`lang=${code}`));
    await button.click();
    await apiLang;
    await expect(html).toHaveAttribute('lang', code);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#filters legend').first()).toHaveText(want.fType);
    await expect(page.locator('#fb-edit')).toHaveText(want.fbEdit);
    await expect(page.locator('#sort option[value=price]')).toHaveText(want.sortPrice);
  }
  await page.locator('#lang-switch button[data-lang=en]').click();
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(page.locator('#fb-edit')).toHaveText('Edit filters');
  await expect(page.locator('#filters legend').first()).toHaveText('Property type');
});

test('the chosen language is kept after a reload', async ({ page }) => {
  await page.locator('#lang-switch button[data-lang=fr]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('#fb-edit')).toHaveText('Modifier les filtres');
  await expect(page.locator('#lang-switch button[data-lang=fr]')).toHaveAttribute('aria-pressed', 'true');
});

test('?lang=fr selects French', async ({ page }) => {
  await page.goto('/map/?lang=fr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('#fb-edit')).toHaveText('Modifier les filtres');
  await expect(page.locator('#lang-switch button[data-lang=fr]')).toHaveAttribute('aria-pressed', 'true');
});
