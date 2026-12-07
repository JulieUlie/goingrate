// Renders the 1200x630 share banner from a running Going Rate site (default: the live site, so the
// pins are the real government sales of that moment).
//   node scripts/og.mjs site/og-YYYYMMDD.png [url]        (from apps/goingrate)
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';

const out = resolve(process.argv[2] || 'site/og.png');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(process.argv[3] || 'https://goingrate.julietous.workers.dev/map/', { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.click('#fb-all');                       // banner shows every listing
await page.waitForTimeout(600);
await page.addStyleTag({ content: `
  .notice, .sidebar, .foot, .legend, .top, .filterbar, .leaflet-control-container { display: none !important; }
  .layout { grid-template-columns: 1fr !important; }
  .og { position: absolute; left: 40px; top: 40px; z-index: 2000; width: 500px; background: rgba(22,26,32,.96); border: 1px solid #3b434e; color: #e8eaed;
    border-radius: 18px; padding: 30px 32px; box-shadow: 0 20px 50px rgba(0,0,0,.55); font-family: "IBM Plex Sans", sans-serif; }
  .og .og-brand { display: flex; align-items: center; gap: 12px; color: #e8eaed; }
  .og svg { width: 44px; height: 44px; stroke-width: 0; }
  .og svg path { stroke: #fff !important; stroke-width: 3 !important; }
  .og h1 { margin: 0; font-size: 46px; line-height: 1; letter-spacing: -.02em; }
  .og p { margin: 16px 0 0; font-size: 22px; line-height: 1.4; color: #b6bcc6; }
  .og .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
  .og .chips span { display: inline-flex; align-items: center; gap: 7px; border: 1px solid #3b434e; background: #10141a; border-radius: 99px; padding: 5px 12px; font-size: 16px; color: #e8eaed; }
  .og .chips .pin { display: inline-flex; }
  .og .chips .pin i { width: 14px; height: 14px; box-sizing: border-box; border-width: 1.5px; }
  .og small { display: block; margin-top: 16px; font-size: 15px; color: #8e96a2; }
` });
await page.evaluate(() => {
  const d = document.createElement('div');
  d.className = 'og';
  d.innerHTML = `<div class="og-brand"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1f4fd1"/><path d="M8 20l6-6 4 4 7-8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><h1>Going Rate</h1></div>
    <p>Flemish listings next to the going rate from real Statbel sale prices, on the map and on Immoweb, with the risks a low price can hide.</p>
    <div class="chips"><span><span class="pin under"><i></i></span>under</span><span><span class="pin fair"><i></i></span>fair</span><span><span class="pin over"><i></i></span>over</span><span><span class="pin not_comparable"><i></i></span>not comparable</span><span>▲ risk flags on every score</span></div>
    <small>Statbel · Digitaal Vlaanderen · VMM · live public-sector sales · not investment advice</small>`;
  document.querySelector('.map-wrap').appendChild(d);
});
await page.evaluate(() => window.dispatchEvent(new Event('resize')));
await page.waitForTimeout(400);
// Frame all listings to the right of the card.
await page.evaluate(() => {
  const m = window.goingRateMap;
  const pts = [];
  m.eachLayer(l => { if (l.getLatLng && l.options.icon) pts.push(l.getLatLng()); });
  m.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [560, 30], paddingBottomRight: [30, 30], animate: false });
});
await page.mouse.move(1190, 620);
await page.waitForTimeout(1500);
await page.screenshot({ path: out, type: out.endsWith('.jpg') ? 'jpeg' : 'png', quality: out.endsWith('.jpg') ? 88 : undefined });
await browser.close();
console.log('wrote', out);
