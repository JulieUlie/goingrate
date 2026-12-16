// Going Rate for Immoweb: read the scoring facts of the ONE listing page the user has open.
//
// Immoweb renders each listing as an inline script `window.classified = {...};` in the page HTML.
// We parse that JSON from the DOM (no page-world script needed) and keep only the attributes the
// Going Rate API scores on. Nothing else (no id, URL, photos, description or contact data) leaves
// this file: `toRequest()` builds the request body from an allow-list.
(function (root) {
  'use strict';

  // /nl/zoekertje/<type>/te-koop/<locality>/<postcode>/<id>, /fr/annonce/<type>/a-vendre/..., /en/classified/<type>/for-sale/...
  const LISTING_PATH = /^\/(nl|fr|en)\/(zoekertje|annonce|classified)\/([^/]+)\/(te-koop|a-vendre|for-sale)\/([^/]+)\/(\d{4})\/(\d+)\/?$/i;

  // The only fields ever sent to the Going Rate API.
  const ALLOWED_FIELDS = ['property_type', 'asking_price', 'postcode', 'locality', 'street', 'number', 'living_area',
    'plot_area', 'facades', 'build_year', 'epc', 'sale_type', 'price_kind', 'lat', 'lon', 'flood_p', 'flood_g',
    'epc_kwh_m2', 'heating', 'condition', 'cadastral_income'];

  // Immoweb subtypes (property.subtype) -> Going Rate property_type.
  const HOUSE = new Set(['HOUSE', 'VILLA', 'BUNGALOW', 'CHALET', 'COUNTRY_COTTAGE', 'FARMHOUSE', 'MANOR_HOUSE', 'MANSION',
    'TOWN_HOUSE', 'PAVILION']);
  const APARTMENT = new Set(['APARTMENT', 'DUPLEX', 'TRIPLEX', 'FLAT_STUDIO', 'GROUND_FLOOR', 'PENTHOUSE', 'LOFT']);
  const LAND = new Set(['LAND', 'BUILDING_LAND']);
  // Everything else (CASTLE, EXCEPTIONAL_PROPERTY, APARTMENT_BLOCK, MIXED_USE_BUILDING*, OTHER_PROPERTY, KOT,
  // SERVICE_FLAT, FOREST, MEADOW, GARAGE, OFFICE, ...) is "other": not comparable with a house or flat median.

  function parseListingUrl(href) {
    let u;
    try { u = new URL(href); } catch { return null; }
    if (!/(^|\.)immoweb\.be$/i.test(u.hostname)) return null;
    const m = u.pathname.match(LISTING_PATH);
    if (!m) return null;
    return { lang: m[1].toLowerCase(), typeSlug: m[3].toLowerCase(), localitySlug: m[5], postcode: m[6], id: m[7] };
  }

  // Index of the brace that closes the object opening at `start` (string-aware), or -1.
  function closingBrace(text, start) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return i;
    }
    return -1;
  }

  // The listing object from the inline `window.classified = {...};` script, or null.
  function readClassified(doc) {
    for (const s of doc.querySelectorAll('script:not([src])')) {
      const text = s.textContent || '';
      const at = text.search(/window\.classified\s*=\s*\{/);
      if (at < 0) continue;
      const start = text.indexOf('{', at);
      const end = closingBrace(text, start);
      if (end < 0) continue;
      try { return JSON.parse(text.slice(start, end + 1)); } catch { /* try the next script */ }
    }
    return null;
  }

  const posNum = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

  function normEpc(v) {
    if (typeof v !== 'string') return null;
    const s = v.toUpperCase().replace(/\s+/g, '').replace(/_?PLUS/g, '+');
    const m = s.match(/^(A\+\+|A\+|[A-G])(?=$|[_\-/])/);
    return m ? m[1] : null;
  }
  // Immoweb heating types and building conditions -> the API's values (extra costs: energy, renovation).
  const HEATING = { GAS: 'gas', ELECTRIC: 'electric', FUELOIL: 'fuel_oil', PELLET: 'pellet', WOOD: 'wood', SOLAR: 'other', CARBON: 'other' };
  const CONDITION = { AS_NEW: 'new', JUST_RENOVATED: 'good', GOOD: 'good', TO_BE_DONE_UP: 'to_be_done_up', TO_RENOVATE: 'to_renovate',
    TO_RESTORE: 'to_restore' };
  function heatingOf(type, heatPump) {
    if (heatPump === true) return 'heat_pump';
    return HEATING[String(type || '').toUpperCase()] || null;
  }
  const conditionOf = v => CONDITION[String(v || '').toUpperCase()] || null;
  const kwhM2 = v => (typeof v === 'number' && Number.isFinite(v) && v > -1000 && v < 5000 ? Math.round(v) : null);
  const floodScore = v => (typeof v === 'string' && /^[A-D]$/i.test(v.trim()) ? v.trim().toUpperCase() : null);

  function propertyType(type, subtype) {
    const sub = String(subtype || '').toUpperCase();
    const typ = String(type || '').toUpperCase();
    if (HOUSE.has(sub)) return 'house';
    if (APARTMENT.has(sub)) return 'apartment';
    if (LAND.has(sub)) return 'land';
    if (!sub) {
      if (typ === 'HOUSE') return 'house';
      if (typ === 'APARTMENT') return 'apartment';
      if (typ === 'LAND') return 'land';
    }
    return 'other';
  }

  // A real notarial public sale (openbare verkoop / vente publique): an auction with a starting bid.
  function isAuction(c) {
    const f = c.flags || {}, t = c.transaction || {}, sale = t.sale || {};
    if (f.isPublicSale === true || sale.publicSale) return true;
    return /PUBLIC_SALE|AUCTION/i.test(`${t.subtype || ''} ${(c.price && c.price.type) || ''}`);
  }

  // An Immoweb "interactive sale": an agency-run online offer round on an ordinary private sale, not
  // an auction. Its price is only a starting bid when Immoweb marks it as a starting price.
  function isInteractiveSale(c) {
    const f = c.flags || {}, t = c.transaction || {};
    if (f.isAnInteractiveSale === true) return true;
    return /INTERACTIVE/i.test(`${t.subtype || ''} ${(c.price && c.price.type) || ''}`);
  }

  // Shared mapping, used by listing pages (window.classified) and search result cards: normalised facts
  // -> either {status:'ok', body, info} or {status:<reason>}. `f` holds only scoring facts.
  function fromFacts(f) {
    if (f.notForSale) return { status: 'not_for_sale' };
    if (f.project) return { status: 'project' };
    if (f.sold) return { status: 'sold' };
    if (f.lifeAnnuity) return { status: 'life_annuity' };
    const asking = posNum(f.asking);
    if (f.hidePrice || !asking) return { status: 'price_on_request' };
    const postcode = (f.postcodes || []).map(v => (v == null ? '' : String(v).trim())).find(v => /^[1-9]\d{3}$/.test(v));
    if (!postcode) return { status: 'no_postcode' };   // Belgian postcodes run 1000-9999

    const lat = typeof f.lat === 'number' ? f.lat : null;
    const lon = typeof f.lon === 'number' ? f.lon : null;
    const inBelgium = lat !== null && lon !== null && lat > 49.4 && lat < 51.6 && lon > 2.4 && lon < 6.5;
    const year = posNum(f.build_year);
    const facades = posNum(f.facades);
    const type = f.property_type;
    const body = {
      property_type: type,
      asking_price: asking,
      postcode,
      locality: str(f.locality, 80),
      street: str(f.street, 120),
      number: str(f.number == null ? null : String(f.number), 20),
      living_area: type === 'land' ? null : posNum(f.living_area),
      plot_area: posNum(f.plot_area),
      facades: facades && facades <= 4 ? Math.round(facades) : null,
      build_year: year && year >= 1500 && year <= new Date().getFullYear() + 5 ? Math.round(year) : null,
      epc: type === 'land' ? null : normEpc(f.epc),
      sale_type: f.auction ? 'auction' : 'private',
      price_kind: !f.auction && f.startingBid ? 'starting_bid' : null,
      lat: inBelgium ? lat : null,
      lon: inBelgium ? lon : null,
      flood_p: floodScore(f.flood_p),
      flood_g: floodScore(f.flood_g),
      epc_kwh_m2: type === 'land' ? null : kwhM2(f.epc_kwh_m2),
      heating: type === 'land' ? null : heatingOf(f.heating, f.heat_pump),
      condition: type === 'land' ? null : conditionOf(f.condition),
      cadastral_income: posNum(f.cadastral_income) && f.cadastral_income < 1000000 ? Math.round(f.cadastral_income) : null,
    };
    return { status: 'ok', body: toRequest(body), info: { startingPrice: f.startingPrice === true, subjectToVat: f.subjectToVat === true } };
  }

  // Turn one listing object into either {status:'ok', body, info} or {status:<reason>}.
  // `urlInfo` (from parseListingUrl) only fills a missing postcode; the URL itself is never sent.
  function fromClassified(c, urlInfo) {
    if (!c || typeof c !== 'object' || !c.property) return { status: 'unreadable' };
    const p = c.property, t = c.transaction || {}, f = c.flags || {}, sale = t.sale || {};
    const loc = p.location || {}, building = p.building || {}, land = p.land || {}, permit = p.constructionPermit || {};
    const cert = t.certificates || {}, price = c.price || {}, energy = p.energy || {};
    const auction = isAuction(c);
    return fromFacts({
      notForSale: !!(t.type && !/SALE/i.test(t.type)),
      project: /_GROUP$/i.test(p.type || '') || /project|projet/i.test((urlInfo && urlInfo.typeSlug) || ''),
      sold: f.isSoldOrRented === true,
      lifeAnnuity: f.isLifeAnnuitySale === true || !!sale.lifeAnnuity || /LIFE_ANNUITY/i.test(`${t.subtype || ''} ${price.type || ''}`),
      asking: posNum(sale.price) || posNum(price.mainValue),
      hidePrice: price.hidePrice === true || t.hidePrice === true,
      postcodes: [loc.postalCode, urlInfo && urlInfo.postcode],
      locality: str(loc.locality, 80) || (urlInfo ? decodeURIComponent(urlInfo.localitySlug).replace(/-/g, ' ') : null),
      street: loc.street, number: loc.number,
      property_type: propertyType(p.type, p.subtype),
      living_area: p.netHabitableSurface, plot_area: land.surface,
      facades: building.facadeCount, build_year: building.constructionYear,
      epc: cert.epcScore,
      epc_kwh_m2: cert.primaryEnergyConsumptionPerSqm,
      heating: energy.heatingType, heat_pump: energy.hasHeatPump,
      condition: building.condition,
      cadastral_income: sale.cadastralIncome ?? p.cadastralIncome,
      auction,
      startingBid: !auction && isInteractiveSale(c) && sale.hasStartingPrice === true,
      startingPrice: sale.hasStartingPrice === true, subjectToVat: sale.isSubjectToVat === true,
      lat: loc.latitude, lon: loc.longitude, flood_p: permit.pScore, flood_g: permit.gScore,
    });
  }

  // ---------------------------------------------------------------- search result pages
  // /nl/zoeken/..., /fr/recherche/..., /en/search/... (list and map variants).
  const SEARCH_PATH = /^\/(nl|fr|en)\/(zoeken|recherche|search)([-/]|$)/i;
  function isSearchUrl(href) {
    let u;
    try { u = new URL(href); } catch { return false; }
    return /(^|\.)immoweb\.be$/i.test(u.hostname) && SEARCH_PATH.test(u.pathname);
  }

  // Immoweb URL type slugs (nl / fr / en) -> Immoweb subtype; unknown slugs count as "other".
  const SLUG_SUBTYPE = {
    huis: 'HOUSE', maison: 'HOUSE', house: 'HOUSE', villa: 'VILLA', bungalow: 'BUNGALOW', chalet: 'CHALET',
    herenhuis: 'TOWN_HOUSE', 'maison-de-maitre': 'TOWN_HOUSE', 'town-house': 'TOWN_HOUSE', mansion: 'MANSION',
    landhuis: 'COUNTRY_COTTAGE', 'maison-de-campagne': 'COUNTRY_COTTAGE', 'country-cottage': 'COUNTRY_COTTAGE',
    hoeve: 'FARMHOUSE', boerderij: 'FARMHOUSE', ferme: 'FARMHOUSE', farmhouse: 'FARMHOUSE',
    manoir: 'MANOR_HOUSE', 'manor-house': 'MANOR_HOUSE', paviljoen: 'PAVILION', pavillon: 'PAVILION', pavilion: 'PAVILION',
    appartement: 'APARTMENT', apartment: 'APARTMENT', duplex: 'DUPLEX', triplex: 'TRIPLEX', penthouse: 'PENTHOUSE', loft: 'LOFT',
    studio: 'FLAT_STUDIO', 'flat-studio': 'FLAT_STUDIO', gelijkvloers: 'GROUND_FLOOR', 'rez-de-chaussee': 'GROUND_FLOOR',
    'ground-floor': 'GROUND_FLOOR', bouwgrond: 'BUILDING_LAND', 'terrain-a-batir': 'BUILDING_LAND', 'building-land': 'BUILDING_LAND',
    grond: 'LAND', terrain: 'LAND', land: 'LAND',
  };
  const AUCTION_TEXT = /openbare verkoop|vente publique|public sale|veiling|ench[eè]re|auction/i;
  const ANNUITY_TEXT = /lijfrente|viager|life annuity/i;
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  // The scoring facts of one result card the user sees, read from that card's own markup only.
  // Returns {status, body?, cardId}; cardId (from the card link) stays in the page, for de-duplication.
  function fromCard(card) {
    const link = card.querySelector('a.card__title-link, a[href*="/zoekertje/"], a[href*="/annonce/"], a[href*="/classified/"]');
    const urlInfo = link ? parseListingUrl(link.href) : null;
    if (!urlInfo) return { status: 'unreadable' };
    const priceEl = card.querySelector('.card--result__price');
    const priceText = priceEl ? text(priceEl.querySelector('.sr-only')) || text(priceEl) : '';
    const amounts = (priceText.match(/\d[\d.\s]*\d|\d/g) || []).map(s => Number(s.replace(/[.\s]/g, ''))).filter(n => n >= 1000);
    const range = amounts.length > 1;
    const flagText = [...card.querySelectorAll('.flag-list__item')].map(text).join(' | ');
    const info = text(card.querySelector('.card__information--property'));
    const area = info.match(/(\d[\d.]*)\s*(?:-\s*\d[\d.]*\s*)?m²/);
    const areaRange = /\d\s*-\s*\d[\d.]*\s*m²/.test(info);
    const locText = text(card.querySelector('.card--results__information--locality, .card--result__information--locality'));
    const locM = locText.match(/^([1-9]\d{3})\s+(.+)$/);
    const epcImg = card.querySelector('img.card__certificate');
    const epcM = epcImg ? String(epcImg.getAttribute('alt') || '').match(/:\s*([A-G](?:\+\+|\+)?)/i) : null;
    const slug = urlInfo.typeSlug;
    const res = fromFacts({
      project: /project|projet/i.test(slug) || range || areaRange,
      lifeAnnuity: ANNUITY_TEXT.test(flagText),
      asking: range ? null : amounts[0],
      hidePrice: amounts.length === 0,
      postcodes: [locM && locM[1], urlInfo.postcode],
      locality: (locM && locM[2]) || decodeURIComponent(urlInfo.localitySlug).replace(/-/g, ' '),
      property_type: propertyType(null, SLUG_SUBTYPE[slug] || 'OTHER_PROPERTY'),
      living_area: area ? Number(area[1].replace(/\./g, '')) : null,
      epc: epcM ? epcM[1] : null,
      auction: AUCTION_TEXT.test(flagText),
    });
    return Object.assign({ cardId: urlInfo.id, cardUrl: link.href }, res);   // both stay in the page
  }

  // Fields with a fixed set of values; anything else is dropped.
  const ENUMS = { sale_type: ['private', 'auction'], price_kind: ['asking', 'starting_bid'],
    heating: ['gas', 'electric', 'heat_pump', 'fuel_oil', 'wood', 'pellet', 'other'],
    condition: ['new', 'good', 'to_be_done_up', 'to_renovate', 'to_restore'] };

  // Copy only allow-listed, non-empty fields. This is the last gate before anything is sent.
  function toRequest(obj) {
    const out = {};
    for (const k of ALLOWED_FIELDS) {
      const v = obj[k];
      if (v === null || v === undefined || v === '') continue;
      if (typeof v !== 'string' && typeof v !== 'number') continue;
      if (ENUMS[k] && !ENUMS[k].includes(v)) continue;
      out[k] = v;
    }
    return out;
  }

  // Everything the content script needs for the page currently shown.
  function extract(doc, href) {
    const urlInfo = parseListingUrl(href);
    if (!urlInfo) return { status: 'not_listing' };
    const c = readClassified(doc);
    if (!c) return { status: 'unreadable', listingId: urlInfo.id };
    // After an in-page (SPA) navigation the inline data can belong to the previous listing.
    if (c.id != null && String(c.id) !== urlInfo.id) return { status: 'stale', listingId: urlInfo.id };
    return Object.assign({ listingId: urlInfo.id }, fromClassified(c, urlInfo));
  }

  root.GoingRateExtract = { ALLOWED_FIELDS, fromFacts, fromCard, isSearchUrl, isAuction, isInteractiveSale, parseListingUrl, readClassified, fromClassified, propertyType, normEpc, toRequest, extract };
})(typeof globalThis !== 'undefined' ? globalThis : this);
