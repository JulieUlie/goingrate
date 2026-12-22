import { test, expect, type Page } from '@playwright/test';

// The same tests run on the local fixture and, with BASE_URL set, on the live site. The fixture has
// a case for every test; the live listings change daily and can be few, or all minimum bids. So a
// test compares with what /api/listings returns right now, never with an assumed count.
export const LIVE = !!process.env.BASE_URL;

/** The fixture must have this case (a failure if not). On live its absence only means there is no
 *  such listing today: the test is then skipped with that reason, instead of passing on nothing. */
export function needs(found: unknown[], what: string) {
  if (LIVE) test.skip(!found.length, `no ${what} in the live data today`);
  expect(found.length, `the fixture needs a ${what}`).toBeGreaterThan(0);
}

export const epcKey = (i: any): string => (i.property_type === 'land' ? 'land' : i.epc ?? 'none');
export const idsOf = (items: any[]): string[] => items.map(i => i.id).sort();

/** What the map shows on entry: houses, EPC B or better (or no label), at least 55 m² or unknown. */
export const DEFAULTS = { type: 'house', epc: 'A++,A+,A,B,none,land', min_area: 55 };

/** Puts the map on one listing, so the list (which only shows what is in view) includes it. */
export async function centreOn(page: Page, it: any) {
  await page.evaluate(([lat, lon]) => (window as any).goingRateMap.setView([lat, lon], 12, { animate: false }), [it.lat, it.lon]);
  await expect(page.locator(`.item[data-id="${it.id}"]`)).toHaveCount(1);
}
