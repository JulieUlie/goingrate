// Going Rate on Spanish listings (Idealista /inmueble/<id>/, Fotocasa /comprar/.../<id>/d and Zimmo International
// /international/<lang>/<for-sale>/<type>/<spain>/<town>/ZBI-<code>), content script. Reads only the
// listing page the user opened, from its visible text: price, built area, type and place. There is no
// official going rate for Spain that can be loaded live yet, so the panel shows the price per m² and
// the watchlist star; nothing is sent to any server.
(function () {
  'use strict';
  if (globalThis.__goingRateSpainLoaded) return;
  globalThis.__goingRateSpainLoaded = true;

  const P = globalThis.GoingRatePanel;
  const S = globalThis.GoingRateSettings;
  const W = globalThis.GoingRateWatchlist;
  const t = globalThis.GoingRateI18n.t;
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  const IDEALISTA = /^https:\/\/www\.idealista\.com\/inmueble\/(\d{4,12})\/?/i;
  const FOTOCASA = /^https:\/\/www\.fotocasa\.es\/[a-z]{2}\/comprar\/[^/?#]+\/[^/?#]+\/[^/?#]+\/(\d{5,12})\/d\b/i;
  // Zimmo International: only Spanish listings (Spanje / Espagne / Spain), in Dutch, French or English.
  const ZIMMO = /^https:\/\/www\.zimmo\.be\/international\/(?:nl|fr|en)\/(?:te-koop|a-vendre|for-sale)\/([a-z-]+)\/(?:spanje|espagne|spain)\/[^/?#]+\/(ZBI-[A-Z0-9]{3,12})\/?(?:[?#]|$)/i;
  function listingId(href) {
    const z = ZIMMO.exec(href || '');
    if (z) return z[2].toUpperCase();
    const m = IDEALISTA.exec(href || '') || FOTOCASA.exec(href || '');
    return m ? m[1] : null;
  }

  // Zimmo International: the "main features" list of label/value pairs, in the page's language.
  const ZIMMO_TYPE = { huis: 'house', maison: 'house', house: 'house', villa: 'house', appartement: 'apartment', apartment: 'apartment',
    grond: 'land', terrain: 'land', land: 'land', bouwgrond: 'land' };
  function zimmo(doc, id, href) {
    const title = text(doc.querySelector('h1'));
    const pairs = [...doc.querySelectorAll('.main-features .feature-label')]
      .map(l => [text(l).toLowerCase(), text(l.nextElementSibling)]);
    if (!title || !pairs.length) return { status: 'unreadable', id };
    const get = re => (pairs.find(([k]) => re.test(k)) || [])[1] || '';
    const priceText = get(/^(prijs|prix|price)$/);
    const asking = /€/.test(priceText) ? amount(priceText) : null;
    if (!asking || asking < 1000) return { status: 'price_on_request', id };
    const living = amount(get(/^(woonopp|bewoonbare opp|surface habitable|superficie habitable|living area|habitable)/));
    const plot = amount(get(/^(grondopp|superficie du terrain|surface du terrain|plot|land area)/));
    const slug = (ZIMMO.exec(href) || [])[1] || '';
    const type = ZIMMO_TYPE[slug.toLowerCase()] || ZIMMO_TYPE[get(/^type$/).toLowerCase()] || 'other';
    const place = text(doc.querySelector('.section-features > :first-child')).replace(/(Zimmo code|Code Zimmo).*$/i, '').trim();
    return { status: 'ok', id, body: { property_type: type, asking_price: asking, locality: place.slice(0, 80) || null,
      living_area: type === 'land' ? null : living, plot_area: plot } };
  }

  // Fotocasa: classes are generated, so read by meaning: the labelled price region, the h1, the first
  // "N m²" item (not "N m² terreno") and the municipality from the page's breadcrumb data.
  function fotocasa(doc, id) {
    const title = text(doc.querySelector('main h1') || doc.querySelector('h1'));
    if (!title) return { status: 'unreadable', id };
    const priceText = text(doc.querySelector('[aria-label="Precio del inmueble"]'));
    const asking = /€/.test(priceText) ? amount(priceText) : null;
    if (!asking || asking < 1000) return { status: 'price_on_request', id };
    const areaEl = [...doc.querySelectorAll('main li, main span')].find(e => /^\s*\d[\d.]*\s*m²\s*$/.test(e.textContent));
    const area = areaEl ? amount(areaEl.textContent) : null;
    let town = null;
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent);
        if (j && j['@type'] === 'BreadcrumbList' && Array.isArray(j.itemListElement)) {
          const named = j.itemListElement.filter(i => i && typeof i.name === 'string');
          town = named.length >= 3 ? named[2].name : named.length ? named[named.length - 1].name : null;
        }
      } catch { /* not JSON */ }
    }
    const type = typeOf(title);
    const zone = (title.match(/\ben venta en (.+)$/i) || [])[1] || '';
    const locality = [zone, town].filter(Boolean).join(', ').slice(0, 80) || null;
    return { status: 'ok', id, body: { property_type: type, asking_price: asking, locality,
      living_area: type === 'land' ? null : area, plot_area: type === 'land' ? area : null } };
  }

  // "Dúplex en venta en San Bartolomé" -> apartment; casa/chalet/finca -> house; terreno/solar -> land.
  function typeOf(title) {
    const t = title.toLowerCase();
    if (/^(piso|apartamento|[aá]tico|d[uú]plex|estudio|loft)\b/.test(t)) return 'apartment';
    if (/^(casa|chalet|finca|cortijo|masia|mas[ií]a|villa|caser[ií]o|bungalow|adosado|pareado)\b/.test(t)) return 'house';
    if (/^(terreno|solar|parcela)\b/.test(t)) return 'land';
    return 'other';
  }
  // "147.000 €", "€ 454.000" or "454 000 €" (French, with a normal, no-break or thin space).
  const amount = s => { const m = (s || '').match(/\d{1,3}(?:[.\s\u00a0\u202f]\d{3})+|\d+/); return m ? Number(m[0].replace(/[.\s\u00a0\u202f]/g, '')) : null; };

  // -> {status:'ok', id, body} | {status:'price_on_request'|'unreadable'|'not_for_sale', id}
  function extract(doc, href) {
    const id = listingId(href);
    if (!id) return { status: 'not_listing' };
    if (ZIMMO.test(href)) return zimmo(doc, id, href);
    if (FOTOCASA.test(href)) return fotocasa(doc, id);
    const title = text(doc.querySelector('.main-info__title-main') || doc.querySelector('h1'));
    if (!title) return { status: 'unreadable', id };
    if (/\balquiler\b/i.test(title)) return { status: 'not_for_sale', id };
    const priceText = text(doc.querySelector('.info-data-price'));
    const asking = /€/.test(priceText) ? amount(priceText) : null;
    if (!asking || asking < 1000) return { status: 'price_on_request', id };
    const feats = [...doc.querySelectorAll('.info-features span')].map(text);
    const areaText = feats.find(f => /m²/.test(f)) || '';
    const area = amount(areaText);
    const type = typeOf(title);
    const minor = text(doc.querySelector('.main-info__title-minor'));
    const zone = (title.match(/\ben venta en (.+)$/i) || [])[1] || '';
    const locality = [zone, minor].filter(Boolean).join(', ').slice(0, 80) || null;
    return {
      status: 'ok', id,
      body: {
        property_type: type, asking_price: asking, locality,
        living_area: type === 'land' ? null : area,
        plot_area: type === 'land' ? area : null,
      },
    };
  }

  let panel = null, current = null, enabled = null, lastHref = null, busy = false;

  async function refreshWatch() {
    const c = current;
    if (!c || !panel || !W) return;
    let entry = await W.get(c.wid);
    if (entry && c.ex.status === 'ok' && !c.observed) {
      c.observed = true;
      entry = (await W.observe(c.wid, { body: c.ex.body }).catch(() => null)) || entry;
    }
    if (current !== c || !panel) return;
    panel.setWatch({ available: !!entry || c.ex.status === 'ok', saved: !!entry, busy, entry, change: W.priceChange(entry) });
  }

  async function toggleWatch(add) {
    const c = current;
    if (!c || busy) return;
    busy = true;
    try {
      if (add) {
        const res = await W.add(W.entryFrom({ id: c.wid, url: c.url, title: W.titleFor(c.ex.body), body: c.ex.body, data: null }));
        panel && panel.watchMessage(res && res.full ? t('watch.full', { max: W.MAX_ENTRIES }) : t('watch.added'));
      } else {
        await W.remove(c.wid);
        panel && panel.watchMessage(t('watch.removed'));
      }
    } catch {
      panel && panel.watchMessage(t('watch.failed'));
    } finally {
      busy = false;
      refreshWatch();
    }
  }

  function run() {
    lastHref = location.href;
    if (!enabled) { if (panel) panel.destroy(); panel = null; current = null; return; }
    const ex = extract(document, lastHref);
    if (ex.status === 'not_listing' || ex.status === 'not_for_sale') { if (panel) panel.destroy(); panel = null; current = null; return; }
    if (!panel || !panel.host.isConnected) panel = P.create(document, { onRetry: run, onReload: () => location.reload(), onWatch: toggleWatch });
    const loc = W && W.cleanUrl(lastHref);
    current = loc ? { wid: W.idFor(loc.site, ex.id), url: loc.url, ex, observed: false } : null;
    if (ex.status === 'ok') panel.basic(ex.body, {
      title: t('spain.title'),
      text: t('spain.text'),
    });
    else panel.message(ex.status);
    refreshWatch();
  }

  // Single-page navigation (Fotocasa): re-read on a URL change, and again once the new listing is on screen.
  setInterval(() => { if (enabled && location.href !== lastHref) { run(); setTimeout(() => { if (enabled) run(); }, 1500); } }, 1000);
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'goingrate:ping' || sender.id !== chrome.runtime.id) return false;
      if (!listingId(location.href)) return false;
      sendResponse({ page: 'listing', enabled: !!enabled });
      return false;
    });
  } catch { /* no runtime */ }
  if (W) W.onChange(() => refreshWatch());
  function apply(s) { if (s.enabled === enabled) return; enabled = s.enabled; run(); }
  S.onChange(apply);
  S.get().then(apply);
  globalThis.GoingRateSpain = { extract, typeOf };
})();
