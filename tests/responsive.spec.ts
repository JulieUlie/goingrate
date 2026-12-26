import { test, expect } from '@playwright/test';
import { needs, centreOn } from './live-data';

// Runs as "tablet" (820 px) and "phone" (Pixel 7): filters live in a drawer or sheet.
test.beforeEach(async ({ page }) => {
  await page.goto('/map/');
  await expect(page.locator('#fb-count')).toContainText('showing');
});

test('no sideways scrolling', async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('default filters are visible on entry without opening the drawer', async ({ page }) => {
  const bar = page.locator('#filterbar');
  await expect(bar).toBeInViewport();
  await expect(bar).toContainText('Default filters on');
  await expect(bar).toContainText('At least 55 m²');
  await expect(page.locator('#filter-count')).toHaveText('4');
});

test('filters open in a drawer and show the result count', async ({ page }) => {
  await expect(page.locator('#sidebar')).not.toBeInViewport();
  await page.getByRole('button', { name: /Filters/ }).click();
  await expect(page.locator('#sidebar')).toBeInViewport();
  await page.locator('input[name=min_discount]').fill('15');
  await expect(page.locator('#filter-count')).toHaveText('5');
  await expect(page.locator('#filters-apply')).toContainText(/\d+ listings?/);
  await page.locator('#filters-apply').click();
  await expect(page.locator('#sidebar')).not.toBeInViewport();
});

test('a shared link zooms the map to its listing', async ({ page, request }) => {
  const [it] = (await (await request.get('/api/listings')).json()).items;
  needs(it ? [it] : [], 'listing');
  await page.goto('about:blank'); // a real page load, not only a hash change
  await page.goto(`/map/#${it.id}`);
  await expect(page.locator('#detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).goingRateMap.getZoom())).toBeGreaterThanOrEqual(13);
  const inView = await page.evaluate(([lat, lon]) => (window as any).goingRateMap.getBounds().contains([lat, lon]), [it.lat, it.lon]);
  expect(inView).toBe(true);
});

test('picking a listing from the list opens its details over the map', async ({ page, request, isMobile }) => {
  const flagged = (await (await request.get('/api/listings')).json()).items.filter((i: any) => i.flag_count);
  needs(flagged, 'listing with a flag');
  await page.locator('#fb-all').click();
  await expect(page.locator('#map .pin').first()).toBeVisible();
  await centreOn(page, flagged[0]);
  if (isMobile) await page.getByRole('button', { name: 'List', exact: true }).click();
  else await page.getByRole('button', { name: /Filters/ }).click();
  await page.locator(`.item[data-id="${flagged[0].id}"]`).click();
  const detail = page.locator('#detail');
  await expect(detail).toBeVisible();
  await expect(page.locator('#sidebar')).not.toBeInViewport();
  await expect(detail.locator('.flag').first()).toBeVisible();
  if (isMobile) {
    const half = (await detail.boundingBox())!.height;
    await page.locator('#detail-grip').click();
    await expect.poll(async () => (await detail.boundingBox())!.height).toBeGreaterThan(half + 100);
  }
  await page.locator('#detail-close').click();
  await expect(detail).toBeHidden();
});

test('tap targets are large enough', async ({ page }) => {
  for (const sel of ['#btn-filters', '#btn-layers', '#btn-about', '#btn-sources', '#btn-munis']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(40);
  }
});

test('header buttons fit on one line', async ({ page }) => {
  const top = (await page.locator('header.top').boundingBox())!;
  for (const sel of ['#btn-filters', '#btn-layers', '#btn-munis', '#btn-sources', '#btn-theme', '#btn-about']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(top.width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(top.y + top.height + 0.5);
  }
  const brand = (await page.locator('.brand').boundingBox())!;
  const actions = (await page.locator('.top-actions').boundingBox())!;
  expect(brand.x + brand.width).toBeLessThanOrEqual(actions.x + 0.5);
});

test('unchecking a source counts as a filter', async ({ page }) => {
  test.skip(!!process.env.BASE_URL, 'needs the local test fixture, not live data');
  await page.getByRole('button', { name: /Filters/ }).click();
  await page.locator('#source-chips label:has(input[value=test])').click();
  await expect(page.locator('#filter-count')).toHaveText('5');
  await page.locator('#filters-apply').click();
  await expect(page.locator('#filterbar')).toContainText('Source:');
});

test('Sources dialog fits the screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Sources' });
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.src-list li[data-source]').first()).toBeVisible();
  const box = (await dlg.boundingBox())!;
  const vw = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw);
  const inner = await dlg.locator('.about-inner').evaluate(el => el.scrollWidth - el.clientWidth);
  expect(inner).toBeLessThanOrEqual(0);
});

test('municipality panel from a deep link, then "Show listings here"', async ({ page, isMobile }) => {
  await page.goto('/map/#m-44021');
  const panel = page.getByRole('complementary', { name: 'Municipality going rates' });
  await expect(panel.locator('.d-title')).toHaveText('Gent');
  await expect(panel).toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await panel.getByRole('button', { name: 'Show listings here' }).click();
  if (isMobile) await expect(panel).toBeHidden();     // the sheet would cover the map
  await expect.poll(() => page.evaluate(() => (window as any).goingRateMap.getZoom())).toBeGreaterThanOrEqual(10);
});

test('municipality picker works with the keyboard', async ({ page }) => {
  await page.getByRole('button', { name: 'Municipalities' }).click();
  const dlg = page.getByRole('dialog', { name: 'Municipalities' });
  await dlg.getByLabel('Search by name or province').fill('hasselt');
  // The list fills once the municipalities have loaded; ArrowDown before that has nowhere to go.
  await expect(dlg.locator('#muni-select option').first()).toHaveText(/Hasselt/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Municipality going rates' }).locator('.d-title')).toHaveText('Hasselt');
});

test.describe('small phone (375 px)', () => {
  test.use({ viewport: { width: 375, height: 760 } });
  test('header fits without overlap or sideways scroll', async ({ page }) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const logo = (await page.locator('.brand svg').boundingBox())!;
    const first = (await page.locator('#btn-filters').boundingBox())!;
    expect(logo.x + logo.width).toBeLessThanOrEqual(first.x);
    const last = (await page.locator('#btn-about').boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(375);
    await expect(page.getByRole('button', { name: /Filters/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Going Rate/ })).toBeVisible();
  });
});

test.describe('languages on a 375 px phone', () => {
  test.use({ viewport: { width: 375, height: 760 } });
  test('header and filter bar fit in every language', async ({ page }) => {
    for (const code of ['nl', 'fr', 'es', 'it', 'de']) {
      await page.goto(`/map/?lang=${code}`);
      await expect(page.locator('html')).toHaveAttribute('lang', code);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const last = (await page.locator('#btn-about').boundingBox())!;
      expect(last.x + last.width).toBeLessThanOrEqual(375);
    }
  });
});

test('no sideways scrolling in any language', async ({ page }) => {
  const select = page.locator('#lang-select');
  for (const code of ['nl', 'fr', 'es', 'it', 'de']) {
    if (await select.isVisible()) await select.selectOption(code);
    else await page.locator(`#lang-switch button[data-lang=${code}]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', code);
    await expect(page.locator('#fb-count')).not.toContainText('showing');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
