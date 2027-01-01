// The pages around the data: the guide (home page), the head of both pages, the 404 page and the header on phones.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const LANGS = ['en', 'nl', 'fr', 'es', 'it', 'de'];
const PORTAL = 'https://apps.julietous.workers.dev/';
const RULES = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'];
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

async function violations(page: Page) {
  // Leaflet's own controls and tiles are not ours.
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').withTags(RULES).analyze();
  return results.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(' | ')}`);
}
const ready = async (page: Page, path: string) => {
  await page.goto(path);
  if (path.startsWith('/map/')) await expect(page.locator('#fb-count')).toContainText('showing');
};

for (const [path, name] of [['/', 'guide'], ['/map/', 'map']] as const) {
  test(`${name}: head tags for search, sharing and the home screen`, async ({ page, request }) => {
    await ready(page, path);
    const meta = (key: string) => page.locator(`meta[name="${key}"], meta[property="${key}"]`).getAttribute('content');
    const description = (await meta('description'))!;
    expect(description.length).toBeGreaterThanOrEqual(70);
    expect(description.length).toBeLessThanOrEqual(200);
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `https://goingrate.julietous.workers.dev${path}`);
    expect(await meta('og:url')).toBe(`https://goingrate.julietous.workers.dev${path}`);
    expect(await meta('og:image:alt')).toBeTruthy();
    const icon = await request.get('/apple-touch-icon.png');
    expect(icon.headers()['content-type']).toBe('image/png');
    const size = await icon.body();
    expect([size.readUInt32BE(16), size.readUInt32BE(20)]).toEqual([180, 180]);
    await expect(page.locator('link[rel=apple-touch-icon]')).toHaveCount(1);
  });

  test(`${name}: the browser bar colour follows the theme`, async ({ page }) => {
    await ready(page, path);
    const bar = page.locator('meta[name=theme-color]');
    const dark = await bar.getAttribute('content');
    await page.getByRole('button', { name: 'Switch to light mode' }).click();
    await expect(bar).toHaveAttribute('content', '#f6f5f1');
    expect(dark).not.toBe('#f6f5f1');
    await page.reload();
    await expect(bar).toHaveAttribute('content', '#f6f5f1');
  });
}

for (const [label, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  for (const theme of ['dark', 'light']) {
    test(`no accessibility violations, best practice included: ${label}, ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(t => localStorage.setItem('gr-theme', t), theme);
      for (const path of ['/', '/map/', '/privacy/', '/no-such-page']) {
        await ready(page, path);
        await expect(page.locator('h1')).toHaveCount(1);
        expect(await violations(page), path).toEqual([]);
      }
    });
  }
}

test('an unknown address answers 404 with the way back, in the chosen language', async ({ page, request }) => {
  const res = await page.goto('/map/no-such-page');
  expect(res!.status()).toBe(404);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is nothing at this address');
  await page.getByRole('link', { name: 'To the extension' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.evaluate(() => localStorage.setItem('gr-lang', 'nl'));
  await page.goto('/no-such-page');
  await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
  await page.getByRole('link', { name: 'Kaart van Vlaanderen' }).click();
  await expect(page).toHaveURL(/\/map\/$/);
  expect((await request.get('/api/no-such-route')).status()).toBe(404);
});

test('pages carry the basic security headers', async ({ request }) => {
  for (const path of ['/', '/map/', '/no-such-page']) {
    const headers = (await request.get(path)).headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  }
});

test('phone header stays on one row in every language', async ({ page }) => {
  for (const width of [320, 360, 390, 600]) {
    await page.setViewportSize({ width, height: 800 });
    for (const lang of LANGS) {
      await page.goto(`/?lang=${lang}`);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      const top = (await page.locator('header.top').boundingBox())!;
      expect(top.height, `${lang} at ${width}px`).toBeLessThanOrEqual(64);
      const last = (await page.locator('#theme').boundingBox())!;
      expect(last.x + last.width, `${lang} at ${width}px`).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
  }
});

test('phone: the language menu switches the page, the address and the map link', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  const menu = page.getByRole('combobox', { name: 'Language' });
  await expect(menu).toHaveValue('en');
  await expect(page.getByRole('group', { name: 'Language' })).toBeHidden();
  await menu.selectOption('fr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page).toHaveURL(/\?lang=fr$/);
  await expect(page.getByRole('combobox', { name: 'Langue' })).toHaveValue('fr');
  await expect(page.getByRole('link', { name: 'Carte', exact: true })).toHaveAttribute('href', 'map/?lang=fr');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('en');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Map', exact: true })).toHaveAttribute('href', 'map/');
});

test('desktop: the language buttons work as before and the map link follows', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#lang-select')).toBeHidden();
  await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'Deutsch' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByRole('link', { name: 'Karte von Flandern' })).toHaveAttribute('href', 'map/?lang=de');
  await expect(page.locator('.langs [data-lang=de]')).toHaveAttribute('aria-pressed', 'true');
});

test('a link to more apps on the guide and in the map\'s About window, in every language', async ({ page }) => {
  const names = { en: 'More apps', nl: 'Meer apps', fr: 'Plus d’applis', es: 'Más aplicaciones', it: 'Altre app', de: 'Weitere Apps' };
  for (const [lang, name] of Object.entries(names)) {
    await page.goto(`/?lang=${lang}`);
    const link = page.getByRole('contentinfo').getByRole('link', { name });
    await expect(link).toHaveAttribute('href', PORTAL);
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    await page.goto(`/map/?lang=${lang}`);
    await page.locator('#btn-about').click();
    const inAbout = page.locator('#about').getByRole('link', { name });
    await expect(inAbout).toHaveAttribute('href', PORTAL);
    expect((await inAbout.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  }
});

test('the guide pictures are sharp and never stretched', async ({ page }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    for (const img of await page.locator('figure img').all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      expect(await img.evaluate((i: HTMLImageElement) => i.clientWidth / i.naturalWidth)).toBeLessThanOrEqual(1);
    }
  }
});

test('privacy policy: linked from the guide, complete in every language, with the Limited Use statement', async ({ page }) => {
  const names = { en: 'Privacy policy', nl: 'Privacybeleid', fr: 'Politique de confidentialité', es: 'Política de privacidad', it: 'Informativa sulla privacy', de: 'Datenschutzerklärung' };
  const seen = new Map<string, string>();
  for (const [lang, name] of Object.entries(names)) {
    await page.goto(`/?lang=${lang}`);
    await expect(page.locator('#privacy a')).toHaveAttribute('href', lang === 'en' ? 'privacy/' : `privacy/?lang=${lang}`);
    await page.getByRole('contentinfo').getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(lang === 'en' ? /\/privacy\/$/ : new RegExp(`/privacy/\\?lang=${lang}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page).toHaveTitle(`${name} · Going Rate`);
    await expect(page.getByRole('main')).toContainText('Limited Use');
    // No text left in another language: every translated element differs from the other languages.
    for (const [key, text] of await page.locator('main [data-i18n], main [data-i18n-html]').evaluateAll(els => els.map(e =>
      [(e as HTMLElement).dataset.i18n || (e as HTMLElement).dataset.i18nHtml!, e.textContent!]))) {
      expect(seen.get(key + text), `${key} in ${lang}`).toBeUndefined();
      seen.set(key + text, lang);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});

test('privacy policy: names every fact the extension can send', async ({ page }) => {
  const words: Record<string, string> = { property_type: 'property type', asking_price: 'asking price', postcode: 'postcode', locality: 'municipality', street: 'street',
    number: 'house number', living_area: 'living area', plot_area: 'plot area', facades: 'facades', build_year: 'building year', epc: 'EPC label', sale_type: 'sale type',
    price_kind: 'kind of price', lat: 'map position', lon: 'map position', flood_p: 'P and G flood scores', flood_g: 'P and G flood scores', epc_kwh_m2: 'energy use per m²',
    heating: 'heating', condition: 'condition', cadastral_income: 'cadastral income' };
  const source = readFileSync(new URL('../extension/src/extract.js', import.meta.url), 'utf8');
  const fields = /ALLOWED_FIELDS = \[([^\]]+)\]/.exec(source)![1].match(/\w+/g)!;
  expect(fields.length).toBeGreaterThan(15);
  await page.goto('/privacy/');
  const text = (await page.locator('[data-i18n-html=s_be]').textContent())!;
  for (const f of fields) {
    expect(words[f], `${f} is new: name it on the privacy page, in the guide and in extension/README.md`).toBeTruthy();
    expect(text, f).toContain(words[f]);
  }
});

test('map: the skip link jumps past the menu and leaves the address alone', async ({ page }) => {
  await ready(page, '/map/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to the listings' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page).toHaveURL(/\/map\/$/);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the map says it needs JavaScript and the guide still reads', async ({ page }) => {
    await page.goto('/map/');
    await expect(page.locator('.noscript')).toBeVisible();
    await expect(page.locator('.noscript')).toContainText('The map needs JavaScript.');
    await page.locator('.noscript a').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('See the going rate while you browse property listings');
  });
});
