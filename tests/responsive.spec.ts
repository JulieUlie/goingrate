import { test, expect } from '@playwright/test';

// Runs as "tablet" (820 px) and "phone" (Pixel 7): filters live in a drawer or sheet.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.pin').first()).toBeVisible();
});

test('no sideways scrolling', async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('filters open in a drawer and show the result count', async ({ page }) => {
  await expect(page.locator('#sidebar')).not.toBeInViewport();
  await page.getByRole('button', { name: /Filters/ }).click();
  await expect(page.locator('#sidebar')).toBeInViewport();
  await page.locator('input[name=min_discount]').fill('15');
  await expect(page.locator('#filter-count')).toHaveText('1');
  await expect(page.locator('#filters-apply')).toContainText(/\d+ listings/);
  await page.locator('#filters-apply').click();
  await expect(page.locator('#sidebar')).not.toBeInViewport();
});

test('picking a listing from the list opens its details over the map', async ({ page, isMobile }) => {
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
