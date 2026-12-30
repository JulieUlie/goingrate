// Draws the store pictures that are not screenshots, into store/images/ (from apps/goingrate): node scripts/store-images.mjs
//   promo-440x280.png   small promo tile (Chrome Web Store and Edge); works without reading it, also at half size
//   icon-store-128.png  the icon as the Chrome Web Store wants it: 96x96 with 16 px of transparent room around it
//   logo-edge-300.png   the logo for Edge Add-ons
// The screenshots come from the extension tests: STORE_SHOTS=1 npx playwright test --project=extension -g "store screenshots"
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'store', 'images');
mkdirSync(out, { recursive: true });
const icon = '<rect width="32" height="32" rx="8" fill="#1f4fd1"/><path d="M8 20l6-6 4 4 7-8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
const home = (x, w, h, wall, roof) => `<path d="M${x - 8} ${280 - h}l${w / 2 + 8} -34l${w / 2 + 8} 34z" fill="${roof}"/><rect x="${x}" y="${280 - h}" width="${w}" height="${h}" fill="${wall}"/>
  <rect x="${x + w / 2 - 8}" y="248" width="16" height="32" fill="${roof}"/><rect x="${x + 12}" y="${292 - h}" width="16" height="18" fill="#1f4fd1"/><rect x="${x + w - 28}" y="${292 - h}" width="16" height="18" fill="#1f4fd1"/>`;
// Four homes, the going rate as a line over their roofs, and the one home that lies under it.
const promo = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280" viewBox="0 0 440 280"><rect width="440" height="280" fill="#1f4fd1"/>
  ${home(28, 82, 74, '#dfe7fb', '#12307f')}${home(134, 82, 92, '#dfe7fb', '#12307f')}${home(240, 82, 52, '#ffd166', '#7a4a00')}${home(346, 82, 108, '#dfe7fb', '#12307f')}
  <path d="M30 138L148 92L250 116L404 40" fill="none" stroke="#fff" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M281 128v44" stroke="#ffd166" stroke-width="7" stroke-linecap="round" stroke-dasharray="1 14"/></svg>`;
const pictures = [
  ['promo-440x280.png', 440, 280, promo, false],
  ['icon-store-128.png', 128, 128, `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><svg x="16" y="16" width="96" height="96" viewBox="0 0 32 32">${icon}</svg></svg>`, true],
  ['logo-edge-300.png', 300, 300, `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 32 32">${icon}</svg>`, true],
];
const browser = await chromium.launch();
await Promise.all(pictures.map(async ([name, width, height, svg, transparent]) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
  await page.screenshot({ path: resolve(out, name), omitBackground: transparent });
}));
await browser.close();
console.log(`store/images: ${pictures.map(p => p[0]).join(', ')}`);
