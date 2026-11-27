import { test, expect } from '@playwright/test';

// Runs as "tablet" (820 px) and "phone" (Pixel 7): filters live in a drawer or sheet.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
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
  await expect(page.locator('#filter-count')).toHaveText('2');
});

test('filters open in a drawer and show the result count', async ({ page }) => {
  await expect(page.locator('#sidebar')).not.toBeInViewport();
  await page.getByRole('button', { name: /Filters/ }).click();
  await expect(page.locator('#sidebar')).toBeInViewport();
  await page.locator('input[name=min_discount]').fill('15');
  await expect(page.locator('#filter-count')).toHaveText('3');
  await expect(page.locator('#filters-apply')).toContainText(/\d+ listings?/);
  await page.locator('#filters-apply').click();
  await expect(page.locator('#sidebar')).not.toBeInViewport();
});

test('picking a listing from the list opens its details over the map', async ({ page, isMobile }) => {
  await page.locator('#fb-all').click();
  await expect(page.locator('.pin').first()).toBeVisible();
  if (isMobile) await page.getByRole('button', { name: 'List', exact: true }).click();
  else await page.getByRole('button', { name: /Filters/ }).click();
  await page.locator('.item').first().click();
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
  for (const sel of ['#btn-filters', '#btn-layers', '#btn-about']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(40);
  }
});
