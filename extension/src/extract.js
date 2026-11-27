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
    'plot_area', 'facades', 'build_year', 'epc', 'sale_type', 'price_kind', 'lat', 'lon', 'flood_p', 'flood_g'];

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

  // Turn one listing object into either {status:'ok', body, info} or {status:<reason>}.
  // `urlInfo` (from parseListingUrl) only fills a missing postcode; the URL itself is never sent.
  function fromClassified(c, urlInfo) {
    if (!c || typeof c !== 'object' || !c.property) return { status: 'unreadable' };
    const p = c.property, t = c.transaction || {}, f = c.flags || {}, sale = t.sale || {};
    const loc = p.location || {}, building = p.building || {}, land = p.land || {}, permit = p.constructionPermit || {};
    const cert = t.certificates || {}, price = c.price || {};

    if (t.type && !/SALE/i.test(t.type)) return { status: 'not_for_sale' };
    if (/_GROUP$/i.test(p.type || '') || /project|projet/i.test((urlInfo && urlInfo.typeSlug) || '')) return { status: 'project' };
    if (f.isSoldOrRented === true) return { status: 'sold' };
    if (f.isLifeAnnuitySale === true || sale.lifeAnnuity || /LIFE_ANNUITY/i.test(`${t.subtype || ''} ${price.type || ''}`)) {
      return { status: 'life_annuity' };
    }
    const asking = posNum(sale.price) || posNum(price.mainValue);
    if (price.hidePrice === true || t.hidePrice === true || !asking) return { status: 'price_on_request' };

    const postcode = [loc.postalCode, urlInfo && urlInfo.postcode].map(v => (v == null ? '' : String(v).trim()))
      .find(v => /^[1-9]\d{3}$/.test(v));   // Belgian postcodes run 1000-9999
    if (!postcode) return { status: 'no_postcode' };

    const lat = typeof loc.latitude === 'number' ? loc.latitude : null;
    const lon = typeof loc.longitude === 'number' ? loc.longitude : null;
    const inBelgium = lat !== null && lon !== null && lat > 49.4 && lat < 51.6 && lon > 2.4 && lon < 6.5;
    const year = posNum(building.constructionYear);
    const facades = posNum(building.facadeCount);
    const type = propertyType(p.type, p.subtype);
    const auction = isAuction(c);
    const startingBid = !auction && isInteractiveSale(c) && sale.hasStartingPrice === true;

    const body = {
      property_type: type,
      asking_price: asking,
      postcode,
      locality: str(loc.locality, 80) || (urlInfo ? str(decodeURIComponent(urlInfo.localitySlug).replace(/-/g, ' '), 80) : null),
      street: str(loc.street, 120),
      number: str(loc.number == null ? null : String(loc.number), 20),
      living_area: type === 'land' ? null : posNum(p.netHabitableSurface),
      plot_area: posNum(land.surface),
      facades: facades && facades <= 4 ? Math.round(facades) : null,
      build_year: year && year >= 1500 && year <= new Date().getFullYear() + 5 ? Math.round(year) : null,
      epc: type === 'land' ? null : normEpc(cert.epcScore),
      sale_type: auction ? 'auction' : 'private',
      price_kind: startingBid ? 'starting_bid' : null,
      lat: inBelgium ? lat : null,
      lon: inBelgium ? lon : null,
      flood_p: floodScore(permit.pScore),
      flood_g: floodScore(permit.gScore),
    };
    return {
      status: 'ok',
      body: toRequest(body),
      info: { startingPrice: sale.hasStartingPrice === true, subjectToVat: sale.isSubjectToVat === true },
    };
  }

  // Fields with a fixed set of values; anything else is dropped.
  const ENUMS = { sale_type: ['private', 'auction'], price_kind: ['asking', 'starting_bid'] };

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

  root.GoingRateExtract = { ALLOWED_FIELDS, isAuction, isInteractiveSale, parseListingUrl, readClassified, fromClassified, propertyType, normEpc, toRequest, extract };
})(typeof globalThis !== 'undefined' ? globalThis : this);
