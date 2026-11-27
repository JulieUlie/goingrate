import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#fb-count')).toContainText('showing');
});

// Most UI tests need every pin: lift the default filters (EPC A/B or land, 55 m²).
async function showAll(page) {
  await page.locator('#fb-all').click();
  await expect(page.locator('#fb-title')).toHaveText('No filters');
  await expect(page.locator('.pin').first()).toBeVisible();
}

test('entry applies the default filters and says so', async ({ page, request }) => {
  const all = (await (await request.get('/api/listings')).json()).count;
  const { count } = await (await request.get('/api/listings', { params: { epc: 'A,B,land', min_area: 55 } })).json();
  expect(count).toBeLessThan(all);
  await expect(page.locator('.pin')).toHaveCount(count);
  const bar = page.locator('#filterbar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Default filters on');
  await expect(bar).toContainText(`showing ${count} of ${all} listings`);
  await expect(bar.getByRole('button', { name: /EPC A\+\+, A\+, A, B or land/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: /At least 55 m²/ })).toBeVisible();
  await bar.getByRole('button', { name: `Show all ${all}` }).click();
  await expect(page.locator('.pin')).toHaveCount(all);
  await expect(bar).toContainText('No filters');
  await page.getByRole('button', { name: 'Default filters' }).click();
  await expect(page.locator('.pin')).toHaveCount(count);
});

test('removing one filter chip widens the results', async ({ page }) => {
  const before = await page.locator('.pin').count();
  await page.getByRole('button', { name: /Remove filter: EPC/ }).click();
  await expect.poll(() => page.locator('.pin').count()).toBeGreaterThan(before);
  await expect(page.locator('#fb-title')).toHaveText('Filters on');
  await expect(page.locator('input[name=epc][value=E]')).toBeChecked();
});

test('real listings link to their government source', async ({ page, request }) => {
  const { items } = await (await request.get('/api/listings')).json();
  const gov = items.find((i: any) => i.source_name && /Finimmoweb|Vastgoedtransacties/.test(i.source_name));
  expect(gov).toBeTruthy();
  await page.goto(`/#${gov.id}`);
  const detail = page.locator('#detail');
  await expect(detail.locator('.d-kicker')).toContainText('Real listing');
  const link = detail.getByRole('link', { name: /Open the listing there/ });
  await expect(link).toHaveAttribute('href', /^https:\/\/(www\.finimmoweb\.be|vastgoedtransacties\.be)\//);
});

test('map shows the disclaimer and sources', async ({ page }) => {
  await expect(page.locator('#notice')).toContainText('Not investment advice');
  await expect(page.locator('.foot')).toContainText('Statbel (CC BY 4.0)');
});

test('opening a listing shows score, flags, costs and the going-rate breakdown', async ({ page }) => {
  await showAll(page);
  await page.locator('.item').first().click();
  const detail = page.locator('#detail');
  await expect(detail).toBeVisible();
  await expect(detail.locator('.scorecard .big')).toHaveText(/going rate|Not comparable/);
  await expect(detail.locator('.flag').first()).toBeVisible();
  await expect(detail.getByRole('heading', { name: 'Total cost to buy' })).toBeVisible();
  await expect(page).toHaveURL(/#[\w-]+$/);
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
});

test('a low price is never shown without its flags', async ({ page }) => {
  await showAll(page);
  await page.locator('#sort').selectOption('score');
  await page.locator('.item').first().click();
  const card = page.locator('.scorecard');
  await expect(card).toHaveClass(/under/);
  await expect(page.locator('.flag')).not.toHaveCount(0);
  await expect(card.locator('.warn-line')).toContainText('high-risk');
});

test('filters update the map and the list', async ({ page }) => {
  await showAll(page);
  const before = await page.locator('.pin').count();
  await page.locator('label:has(input[name=type][value=apartment])').click();
  await page.locator('label:has(input[name=type][value=land])').click();
  await expect.poll(() => page.locator('.pin').count()).toBeLessThan(before);
  await page.locator('input[name=min_discount]').fill('20');
  await expect.poll(async () => {
    const texts = await page.locator('.item .pill [aria-hidden]').allInnerTexts();
    return texts.every(t => /^−\d+%$/.test(t) && parseInt(t.slice(1)) >= 20);
  }).toBe(true);
  await page.locator('#filters-clear').click();
  await expect.poll(() => page.locator('.pin').count()).toBe(before);
});

test('deep link opens the listing', async ({ page }) => {
  await showAll(page);
  const id = await page.locator('.item').first().getAttribute('data-id');
  await page.goto(`/#${id}`);
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator(`.item[data-id="${id}"]`)).toHaveAttribute('aria-current', 'true');
});

test('about explains the method and lists sources with their status', async ({ page }) => {
  await page.getByRole('button', { name: /About/ }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Not investment, legal or tax advice');
  await expect(dlg.locator('.sources li')).toHaveCount(14);
  await expect(dlg).toContainText('West-Vlaanderen is not included yet');
});

test('map layers load the real overlays', async ({ page }) => {
  await page.getByRole('button', { name: /Map layers/ }).click();
  await page.getByLabel(/Going rate per municipality/).check();
  await expect(page.locator('#ramp')).toContainText('median house price');
  await expect(page.locator('.leaflet-overlay-pane path').first()).toBeVisible();
});

test('no serious accessibility violations', async ({ page }) => {
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});

test('Immoweb dialog offers the extension download and explains what it sends', async ({ page }) => {
  await page.getByRole('button', { name: /Use on Immoweb/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Going Rate on Immoweb' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('link', { name: /Download the extension/ })).toHaveAttribute('href', 'downloads/going-rate-immoweb.zip');
  await expect(dlg).toContainText('never copies, stores or publishes Immoweb listings');
});

test('no invented listings anywhere', async ({ page, request }) => {
  await showAll(page);
  await expect(page.locator('.tag.sample')).toHaveCount(0);
  await expect(page.locator('input[name=source]')).toHaveCount(0);
  const meta = await (await request.get('/api/meta')).json();
  expect(meta.counts.sample ?? 0).toBe(0);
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
  const { items } = await (await request.get('/api/listings', { params: { epc: 'E,F' } })).json();
  await page.goto(`/#${items[0].id}`);
  await expect(page.locator('#detail .d-title')).toHaveText(items[0].title);
});
