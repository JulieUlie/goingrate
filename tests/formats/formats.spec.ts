// The site around the extension and the map fit the most used screens (see formats.ts).
import { test, expect } from '@playwright/test';
import { FORMATS, expectFits, watchErrors } from './formats';

for (const f of FORMATS) {
  test.describe(f.name, () => {
    test.use({ ...f.use, reducedMotion: 'reduce' });
    test('home page and map fit the screen', async ({ page, baseURL }) => {
      const errors = watchErrors(page);
      // fonts, map tiles and overlays from other servers are not part of the layout
      await page.route(u => u.origin !== new URL(baseURL!).origin, r => r.abort());
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectFits(page, f.touch, 'home page');
      await page.goto('/map/');
      await expect(page.locator('#fb-count')).toContainText('showing');
      await expectFits(page, f.touch, 'map');
      expect(errors).toEqual([]);
    });
  });
}
