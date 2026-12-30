// Going Rate, background service worker. Its only job: forward the scoring facts from
// the content script to the Going Rate API. The extension's host permission means no CORS and no
// page referrer, so the API only ever sees the allow-listed facts. Nothing is stored here (the two
// on/off switches live in chrome.storage.sync; the watchlist in chrome.storage.local, this browser only).
importScripts('extract.js', 'settings.js');

// ---- The user's agreement. Asked once in a tab of its own, on installation and on the first update that brings the
// question; a "!" on the toolbar icon reminds as long as there is no answer. Every request below checks it again.
const S = self.GoingRateSettings;
const REFUSED = { status: 403, data: null };      // a 4xx, so it is never retried
const agreed = async () => (await S.consent()) === true;
async function remind() {
  const open = (await S.consent()) === null;
  chrome.action.setBadgeBackgroundColor({ color: '#b86a12' });
  chrome.action.setBadgeText({ text: open ? '!' : '' });
  return open;
}
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if ((await remind()) && (reason === 'install' || reason === 'update')) chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
});
chrome.runtime.onStartup.addListener(remind);
chrome.storage.onChanged.addListener((changes, name) => { if (name === 'local' && 'consent' in changes) remind(); });

const API = 'https://goingrate.julietous.workers.dev/api/score';
const TIMEOUT_MS = 15000;

const BATCH_API = API + '/batch';
const MAX_BATCH = 60;
// The API translates the texts it writes (flags, cost scenarios, reasons, errors): ?lang= with the
// language of the page (or of the watchlist page). Only these four codes; anything else (Italian, German) is English.
const LANGS = ['en', 'nl', 'fr', 'es'];
const langOf = v => (LANGS.includes(v) ? v : 'en');

// Search result pages: up to 60 cards per request, each item only allow-listed facts plus the
// page-local opaque key (a counter, not the listing number).
async function scoreBatch(items, lang) {
  if (!Array.isArray(items)) return { status: 400, data: null };
  const clean = items.slice(0, MAX_BATCH).map(it => Object.assign(
    { key: String((it && it.key) || '').slice(0, 40) }, self.GoingRateExtract.toRequest(it || {})));
  return post(`${BATCH_API}?lang=${langOf(lang)}`, { items: clean });
}

async function score(body, lang) {
  return post(`${API}?lang=${langOf(lang)}`, self.GoingRateExtract.toRequest(body || {}));   // allow-list again, here too
}

async function post(url, payload) {
  if (!(await agreed())) return REFUSED;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'omit',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    // Retry-After (429/503) lets the content script wait as long as the service asks before its one retry.
    return { status: res.status, data, retryAfter: res.headers.get('retry-after') };
  } catch (e) {
    return { networkError: true };
  } finally {
    clearTimeout(timer);
  }
}

// Listings abroad: the regional house price trend (INE for Spain, ISTAT for Italy, via the Going Rate API).
// A plain GET without any listing data; the content script picks the region itself.
const TREND_API = { ES: 'https://goingrate.julietous.workers.dev/api/es/trend', IT: 'https://goingrate.julietous.workers.dev/api/it/trend' };
const ABROAD_SITES = /^https:\/\/www\.(idealista\.com|fotocasa\.es|zimmo\.be|idealista\.it|immobiliare\.it|bienici\.com|imovirtual\.com|idealista\.pt|funda\.nl|athome\.lu|daft\.ie|immobilienscout24\.de|immobilienscout24\.at|spitogatos\.gr|imot\.bg|kyero\.com|crozilla\.com|nehnutelnosti\.sk|etuovi\.com|kv\.ee|ss\.com|buysellcyprus\.com|propertymarket\.com\.mt)\//;
const ABROAD = ['ES', 'IT', 'FR', 'PT', 'NL', 'LU', 'IE', 'DE', 'AT', 'GR', 'BG', 'HR', 'SK', 'FI', 'EE', 'LV', 'CY', 'MT'];
async function trend(country) {
  if (!(await agreed())) return REFUSED;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(TREND_API[country === 'IT' ? 'IT' : 'ES'], { credentials: 'omit', signal: ctrl.signal });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  } catch { return { networkError: true }; } finally { clearTimeout(timer); }
}
async function plainGet(path) {
  if (!(await agreed())) return REFUSED;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`https://goingrate.julietous.workers.dev/api/${path}`, { credentials: 'omit', signal: ctrl.signal });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  } catch { return { networkError: true }; } finally { clearTimeout(timer); }
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'goingrate:abroadCosts' || sender.id !== chrome.runtime.id) return false;
  if (!sender.url || !ABROAD_SITES.test(sender.url)) return false;
  if (!ABROAD.includes(msg.country)) return false;
  plainGet(`abroad/costs?country=${msg.country}`).then(sendResponse);
  return true;
});
// The national market (Eurostat) and the official local prices and rents (France per department, Portugal): only a country
// code and, for France, a department number leave the browser.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || (msg.type !== 'goingrate:market' && msg.type !== 'goingrate:local') || sender.id !== chrome.runtime.id) return false;
  if (!sender.url || !ABROAD_SITES.test(sender.url) || !ABROAD.includes(msg.country)) return false;
  if (msg.type === 'goingrate:market') plainGet(`eu/market?country=${msg.country}`).then(sendResponse);
  else if (msg.country === 'PT') plainGet('eu/local?country=PT').then(sendResponse);
  else if (msg.country === 'FR' && /^(\d{2,3}|2[AB])$/.test(msg.dep || '')) plainGet(`eu/local?country=FR&dep=${msg.dep}`).then(sendResponse);
  else return false;
  return true;
});
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'goingrate:trend' || sender.id !== chrome.runtime.id) return false;
  if (!sender.url || !ABROAD_SITES.test(sender.url)) return false;
  trend(msg.country).then(sendResponse);
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || (msg.type !== 'goingrate:score' && msg.type !== 'goingrate:batch') || sender.id !== chrome.runtime.id) return false;
  // One listing: from our own content script, which runs only on the listing sites in the manifest or on a page the
  // user asked to score. A batch: from Immoweb's results, or the extension's own watchlist page ("Refresh going rates").
  const ownPage = sender.url && sender.url.startsWith(chrome.runtime.getURL('watchlist/')) && msg.type === 'goingrate:batch';
  const from = msg.type === 'goingrate:batch' ? /^https:\/\/www\.immoweb\.be\// : /^https:\/\//;
  if (!ownPage && (!sender.tab || !sender.url || !from.test(sender.url))) return false;
  (msg.type === 'goingrate:batch' ? scoreBatch(msg.items, msg.lang) : score(msg.body, msg.lang)).then(sendResponse);
  return true;   // answer asynchronously
});
