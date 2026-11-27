// Renders the 1200x630 share banner from the running dev server (launch config "goingrate", port 8133).
//   node scripts/og.mjs site/og-YYYYMMDD.png        (from apps/goingrate)
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';

const out = resolve(process.argv[2] || 'site/og.png');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:8133/', { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.addStyleTag({ content: `
  .notice, .sidebar, .foot, .legend, .top, .leaflet-control-container { display: none !important; }
  .layout { grid-template-columns: 1fr !important; }
  .og { position: absolute; left: 40px; top: 40px; z-index: 2000; width: 500px; background: rgba(255,255,255,.97);
    border-radius: 18px; padding: 30px 32px; box-shadow: 0 20px 50px rgba(20,24,31,.25); font-family: "IBM Plex Sans", sans-serif; }
  .og .og-brand { display: flex; align-items: center; gap: 12px; color: #1d2024; }
  .og svg { width: 44px; height: 44px; stroke-width: 0; }
  .og svg path { stroke: #fff !important; stroke-width: 3 !important; }
  .og h1 { margin: 0; font-size: 46px; line-height: 1; letter-spacing: -.02em; }
  .og p { margin: 16px 0 0; font-size: 22px; line-height: 1.4; color: #4a5059; }
  .og .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
  .og .chips span { display: inline-flex; align-items: center; gap: 7px; border: 1px solid #cfccc3; border-radius: 99px; padding: 5px 12px; font-size: 16px; color: #1d2024; }
  .og .chips i { width: 11px; height: 11px; border-radius: 50%; display: inline-block; }
  .og small { display: block; margin-top: 16px; font-size: 15px; color: #6b717b; }
` });
await page.evaluate(() => {
  const d = document.createElement('div');
  d.className = 'og';
  d.innerHTML = `<div class="og-brand"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1f4fd1"/><path d="M8 20l6-6 4 4 7-8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><h1>Going Rate</h1></div>
    <p>Every Flemish listing next to the going rate from real Statbel sale prices, with the risks a low price can hide.</p>
    <div class="chips"><span><i style="background:#1f8a4c"></i>under</span><span><i style="background:#8b9099"></i>fair</span><span><i style="background:#cf3f3f"></i>over</span><span>▲ risk flags on every score</span></div>
    <small>Statbel · Digitaal Vlaanderen · VMM · sample listings · not investment advice</small>`;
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
