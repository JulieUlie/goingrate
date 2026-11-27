import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.pin').first()).toBeVisible();
});

test('map shows one pin per listing and the disclaimer', async ({ page, request }) => {
  const { count } = await (await request.get('/api/listings')).json();
  await expect(page.locator('.pin')).toHaveCount(count);
  await expect(page.locator('#notice')).toContainText('Not investment advice');
  await expect(page.locator('.foot')).toContainText('Statbel (CC BY 4.0)');
});

test('opening a listing shows score, flags, costs and the going-rate breakdown', async ({ page }) => {
  await page.locator('.item').first().click();
  const detail = page.locator('#detail');
  await expect(detail).toBeVisible();
  await expect(detail.locator('.scorecard .big')).toHaveText(/going rate|Not comparable/);
  await expect(detail.locator('.flag').first()).toBeVisible();
  await expect(detail.getByRole('heading', { name: 'Total cost to buy' })).toBeVisible();
  await expect(page).toHaveURL(/#S\d{4}$/);
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
});

test('a low price is never shown without its flags', async ({ page }) => {
  await page.locator('#sort').selectOption('score');
  await page.locator('.item').first().click();
  const card = page.locator('.scorecard');
  await expect(card).toHaveClass(/under/);
  await expect(page.locator('.flag')).not.toHaveCount(0);
  await expect(card.locator('.warn-line')).toContainText('high-risk');
});

test('filters update the map and the list', async ({ page }) => {
  const before = await page.locator('.pin').count();
  await page.locator('label:has(input[value=apartment])').click();
  await page.locator('label:has(input[value=land])').click();
  await expect.poll(() => page.locator('.pin').count()).toBeLessThan(before);
  await page.locator('input[name=min_discount]').fill('20');
  await expect.poll(async () => {
    const texts = await page.locator('.item .pill [aria-hidden]').allInnerTexts();
    return texts.every(t => /^−\d+%$/.test(t) && parseInt(t.slice(1)) >= 20);
  }).toBe(true);
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(() => page.locator('.pin').count()).toBe(before);
});

test('deep link opens the listing', async ({ page }) => {
  const id = await page.locator('.item').first().getAttribute('data-id');
  await page.goto(`/#${id}`);
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator(`.item[data-id="${id}"]`)).toHaveAttribute('aria-current', 'true');
});

test('about explains the method and lists sources with their status', async ({ page }) => {
  await page.getByRole('button', { name: /About/ }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Not investment, legal or tax advice');
  await expect(dlg.locator('.sources li')).toHaveCount(13);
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
