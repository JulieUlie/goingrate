// Going Rate on listing sites in the rest of the euro area: which pages they are, how to read the ONE page the user
// opened, and what the panel says there. spain.js runs the panel and calls this file for every site listed here.
//   France: Bien'ici · Portugal: Imovirtual, Idealista.pt · Netherlands: Funda · Luxembourg: atHome ·
//   Ireland: Daft.ie · Germany and Austria: ImmoScout24 · Greece: Spitogatos · Bulgaria: Imot.bg
// France and Portugal publish an official median price per m² per municipality, and a local rent per m²; the others only
// have the national trend (Eurostat). The listing itself never leaves the page: for France only the department number is
// sent, for the others only the country code; the municipality is looked up here.
(function (root) {
  'use strict';
  if (root.GoingRateEurope) return;
  const I = root.GoingRateI18n, t = I.t;
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  // "249 000 €", "€ 465,000", "67.500 €", "2.990.000 €"; a separator counts only before exactly three digits.
  const amount = s => { const m = (s || '').match(/\d{1,3}(?:[.,\s\u00a0\u202f]\d{3}(?!\d))+|\d+/); return m ? Number(m[0].replace(/[.,\s\u00a0\u202f]/g, '')) : null; };
  const euro = s => (/€|EUR/.test(s || '') ? amount(s) : null);
  const pos = v => { const n = typeof v === 'string' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null; };

  const SITES = [
    { country: 'FR', re: /^https:\/\/www\.bienici\.com\/annonce\/vente\/(?:[^/?#]+\/)*([\w-]*\d[\w-]*)\/?(?:[?#]|$)/i, read: bienici },
    { country: 'PT', re: /^https:\/\/www\.imovirtual\.com\/(?:[a-z]{2}\/)?anuncio\/[^/?#]*-(ID\w{4,10})(?:[/?#]|$)/i, read: imovirtual },
    { country: 'PT', re: /^https:\/\/www\.idealista\.pt\/(?:[a-z]{2}\/)?imovel\/(\d{4,12})\/?/i, read: idealistaPt },
    { country: 'NL', re: /^https:\/\/www\.funda\.nl\/(?:en\/)?detail\/koop\/[^/?#]+\/([a-z]+-[^/?#]+\/\d{5,12})(?:[/?#]|$)/i, read: funda },
    { country: 'LU', re: /^https:\/\/www\.athome\.lu\/(?!(?:[a-z]{2}\/)?(?:rent|location|mieten|miete)\/)(?:[^?#]+\/)id-(\d{5,12})\.html/i, read: athome },
    { country: 'IE', re: /^https:\/\/www\.daft\.ie\/for-sale\/[^/?#]+\/(\d{5,12})(?:[/?#]|$)/i, read: daft },
    { country: 'DE', re: /^https:\/\/www\.immobilienscout24\.de\/expose\/(\d{6,12})(?:[/?#]|$)/i, read: scoutDe },
    { country: 'AT', re: /^https:\/\/www\.immobilienscout24\.at\/expose\/([0-9a-f]{16,32})(?:[/?#]|$)/i, read: scoutAt },
    { country: 'GR', re: /^https:\/\/www\.spitogatos\.gr\/(?:en\/property|aggelia)\/(\d{6,14})(?:[/?#]|$)/i, read: spitogatos },
    { country: 'BG', re: /^https:\/\/www\.imot\.bg\/obiava-(\w{12,24})-prodava-/i, read: imot },
  ];
  function siteOf(href) {
    for (const s of SITES) { const m = s.re.exec(href || ''); if (m) return { country: s.country, id: m[1].replace(/^.*\//, ''), read: s.read }; }
    return null;
  }

  // ---- reading helpers
  function ldNodes(doc) {
    const out = [];
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try { const j = JSON.parse(s.textContent); for (const n of Array.isArray(j) ? j : j['@graph'] || [j]) if (n && typeof n === 'object') out.push(n); } catch { /* not JSON */ }
    }
    return out;
  }
  const isType = (n, re) => [].concat(n['@type'] || []).some(x => re.test(x));
  const dts = doc => [...doc.querySelectorAll('dt')].map(d => [text(d).toLowerCase(), text(d.nextElementSibling)]);
  const pick = (pairs, re) => (pairs.find(([k]) => re.test(k)) || [])[1] || '';
  // Facts -> the same answer as the readers in spain.js, plus `places`: place names from small to large.
  function answer(f) {
    if (f.rent) return { status: 'not_for_sale' };
    if (!f.title) return { status: 'unreadable' };
    if (f.project) return { status: 'project' };
    // No price and no other fact either: not a listing (a robot check, an error page), so never call it "price on request".
    if (!f.price && !f.area && !f.plot && !(f.places || []).some(Boolean)) return { status: 'unreadable' };
    if (!f.price || f.price < 1000) return { status: 'price_on_request' };
    const type = f.type || 'other', land = type === 'land';
    return { status: 'ok', places: (f.places || []).filter(Boolean), postcode: f.postcode || null, body: {
      property_type: type, asking_price: f.price, locality: (f.locality || (f.places || []).filter(Boolean).join(', ')).slice(0, 80) || null,
      living_area: land ? null : pos(f.area), plot_area: pos(f.plot) || (land ? pos(f.area) : null) } };
  }

  // Bien'ici changes listings without a page load and may keep the old JSON-LD, so only the visible sheet counts.
  // h1: "Achat maison 5 pièces 142 m²24100 Bergerac (Centre-ville)".
  function bienici(doc) {
    const h1 = text(doc.querySelector('.detailedSheetFirstBlock h1'));
    const price = euro(text(doc.querySelector('.ad-price__price--big .ad-price__the-price')));
    const m = /(\d{5})\s+([^()\d]+(?:\d+e(?:r)?)?)/.exec(h1.replace(/^.*?m²\s*/, ''));
    const plot = [...doc.querySelectorAll('.allDetails .labelInfo')].map(text).find(s => /m² de terrain/i.test(s));
    const head = h1.slice(0, 40).toLowerCase();
    return answer({ title: h1, price, rent: /^location/.test(head), project: /programme/.test(head),
      type: /maison|villa|ch[âa]teau|ferme|propri[ée]t[ée]/.test(head) ? 'house' : /appartement|studio|loft|duplex/.test(head) ? 'apartment' : /terrain/.test(head) ? 'land' : 'other',
      area: amount((/(\d[\d\s\u00a0\u202f]*)\s*m²/.exec(h1) || [])[1]), plot: amount(plot), postcode: m && m[1], places: m ? [m[2].trim()] : [] });
  }
  // Imovirtual: price from the page, facts from the listing's JSON-LD; the title ends with "- parish, municipality, district - number".
  function imovirtual(doc) {
    const n = ldNodes(doc).find(x => x.offers && isType(x, /Product|House|Apartment/)) || {};
    const title = doc.title || '';
    const prop = re => ((Array.isArray(n.additionalProperty) ? n.additionalProperty : []).find(p => p && re.test(p.name || '')) || {}).value;
    const m = /para comprar\s*[-–]\s*(.+?)\s*[-–]\s*\d+/i.exec(title);
    const num = v => { const x = /\d+(?:[.,]\d+)?/.exec(String(v || '').replace(/(\d)[\s\u00a0](?=\d{3})/g, '$1')); return x ? Math.round(Number(x[0].replace(',', '.'))) : null; };
    const head = title.slice(0, 60);
    return answer({ title: text(doc.querySelector('h1')), rent: /para arrendar/i.test(title), price: euro(text(doc.querySelector('[data-cy="adPageHeaderPrice"]'))),
      type: /moradia|quinta|vivenda/i.test(head) ? 'house' : /apartamento|est[úu]dio/i.test(head) ? 'apartment' : /terreno/i.test(head) ? 'land' : 'other',
      area: num(prop(/^área( \(m²\)| útil| bruta)?$/i)), plot: num(prop(/^área (do )?terreno/i)), places: m ? m[1].split(',').map(s => s.trim()) : [] });
  }
  // Idealista.pt: the same page as Idealista in Spain and Italy.
  function idealistaPt(doc) {
    const S = root.GoingRateSpain, title = text(doc.querySelector('.main-info__title-main') || doc.querySelector('h1'));
    const feats = [...doc.querySelectorAll('.info-features span')].map(text);
    const area = amount(feats.find(f => /m²/.test(f)) || '');
    const minor = text(doc.querySelector('.main-info__title-minor'));
    const map = [...doc.querySelectorAll('#headerMap li')].map(text).filter(Boolean);
    return answer({ title, rent: /arrendar|arrendamento|for rent|to rent|à louer|en alquiler|zu vermieten|in affitto|te huur/i.test(title), price: euro(text(doc.querySelector('.info-data-price'))),
      type: S ? S.typeOf(title) : 'other', area, places: map.length ? map.flatMap(s => s.split(',')).map(s => s.trim()) : minor.split(',').map(s => s.trim()), locality: minor });
  }
  // Funda: the labelled list, in Dutch or English; the type is in the address of the page (huis-, appartement-, bouwgrond-).
  function funda(doc, href) {
    const p = dts(doc), slug = (/\/koop\/([^/]+)\/([a-z]+)-/i.exec(href) || []);
    const n = ldNodes(doc).find(x => x.address && x.address.addressLocality) || {};
    const kind = (slug[2] || '').toLowerCase();
    return answer({ title: text(doc.querySelector('h1')), price: euro(pick(p, /^(asking price|vraagprijs)$/)),
      type: { huis: 'house', appartement: 'apartment', bouwgrond: 'land' }[kind] || 'other',
      area: amount(pick(p, /^(living area|wonen)$/)), plot: amount(pick(p, /^(plot size|perceel)$/)),
      places: [(n.address && n.address.addressLocality) || (slug[1] || '').replace(/-/g, ' ')] });
  }
  function athome(doc) {
    const n = ldNodes(doc).find(x => isType(x, /RealEstateListing/)) || {}, a = n.about || {}, ad = a.address || {};
    return answer({ title: text(doc.querySelector('h1')), project: !n.about && /\/(new-property|projet-neuf|neubau)/i.test(n.url || ''),
      price: euro(text(doc.querySelector('.property-card-price'))),
      type: isType(a, /Apartment/) ? 'apartment' : isType(a, /House|Residence/) ? 'house' : 'other',
      area: Math.round(pos(a.floorSize && a.floorSize.value) || 0), places: [ad.addressLocality], postcode: ad.postalCode });
  }
  function daft(doc) {
    const q = id => text(doc.querySelector(`[data-testid="${id}"]`)), kind = q('property-type');
    const n = ldNodes(doc).find(x => x.address && x.address.addressLocality && isType(x, /Residence|House|Apartment/)) || {};
    return answer({ title: q('address') || text(doc.querySelector('h1')), price: euro(q('price')),
      type: /apartment|studio|duplex|flat/i.test(kind) ? 'apartment' : /site|land/i.test(kind) ? 'land' : /detached|terrace|house|bungalow|townhouse/i.test(kind) ? 'house' : 'other',
      area: amount(q('floor-area')), places: n.address ? [n.address.addressLocality, n.address.addressRegion] : [] });
  }
  // ImmoScout24.de: labelled values; only a page with a "Kaufpreis" is a home for sale.
  function scoutDe(doc) {
    const q = k => text(doc.querySelector(`.is24qa-${k}`)), price = q('kaufpreis');
    const addr = /(\d{5})\s+([^,]+)(?:,\s*(.+))?$/.exec(text(doc.querySelector('.address-text, .address-block'))) || [];
    const flat = q('wohnungstyp') || q('etage'), house = q('haustyp');
    return answer({ title: text(doc.querySelector('h1')), rent: !price && !!q('kaltmiete'), price: euro(price),
      type: house ? 'house' : flat ? 'apartment' : q('wohnflaeche-ca') ? 'other' : q('grundstueck-ca') ? 'land' : 'other',
      area: amount(q('wohnflaeche-ca')), plot: amount(q('grundstueck-ca')), postcode: addr[1], places: [addr[2], addr[3]] });
  }
  function scoutAt(doc) {
    const ns = ldNodes(doc), l = ns.find(x => isType(x, /RealEstateListing/)) || {}, ad = l.address || {};
    const rows = [...doc.querySelectorAll('[data-testid="costs-row"]')].map(text), title = text(doc.querySelector('h1'));
    const priceText = text(doc.querySelector('[data-testid="primary-price"]'));
    const S = root.GoingRateSpain;
    return answer({ title, rent: rows.some(r => /miete/i.test(r)) && !rows.some(r => /^Kaufpreis/i.test(r)), project: /^ab\s/i.test(priceText),
      price: euro(priceText), type: S ? S.typeOf(title) : 'other', area: pos(l.floorSize && l.floorSize.value),
      postcode: ad.postalCode, places: [ad.addressLocality, ad.addressRegion] });
  }
  function spitogatos(doc) {
    const p = dts(doc), h1 = text(doc.querySelector('h1'));
    const crumb = ldNodes(doc).find(x => isType(x, /BreadcrumbList/)) || {};
    const names = (crumb.itemListElement || []).map(i => (i && ((i.item && i.item.name) || i.name)) || '').slice(1).reverse();
    return answer({ title: h1, rent: /^\s*(rent|rental|ενοικ)/i.test(doc.title || ''), price: euro(pick(p, /^(price|τιμή)$/)),
      type: /apartment|studio|flat|loft|διαμέρισμα|γκαρσονιέρα/i.test(h1) ? 'apartment' : /land|plot|parcel|οικόπεδο|αγροτεμάχιο/i.test(h1) ? 'land'
        : /house|maisonette|villa|building|μονοκατοικία|μεζονέτα|βίλα/i.test(h1) ? 'house' : 'other',
      area: amount(pick(p, /^(surface|εμβαδόν?)$/)), plot: amount(pick(p, /^(plot surface|εμβαδόν? οικοπέδου)$/)), places: names });
  }
  function imot(doc, href) {
    const crumb = ldNodes(doc).find(x => isType(x, /BreadcrumbList/)) || {};
    const names = (crumb.itemListElement || []).map(i => (i && i.name) || '');
    const kind = (/-prodava-([a-z0-9-]+)/i.exec(href) || [])[1] || '';
    return answer({ title: text(doc.querySelector('h1')), price: euro(text(doc.querySelector('.cena'))),
      type: /apartament|mezonet|atelie/.test(kind) ? 'apartment' : /kashta|vila/.test(kind) ? 'house' : /parcel|zemedelska/.test(kind) ? 'land' : 'other',
      area: amount((/(\d[\d\s]*)\s*кв\.?\s*м/i.exec(doc.title || '') || [])[1]), places: names.slice(2, 4).reverse() });
  }
  function extract(doc, href) {
    const s = siteOf(href);
    if (!s) return { status: 'not_listing' };
    return { id: s.id, ...s.read(doc, href) };
  }

  // ---- local figures (France, Portugal)
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(st|ste)\b/g, x => (x === 'st' ? 'saint' : 'sainte')).trim();
  // French department from the postcode (Corsica has two; overseas three digits).
  function depOf(pc) {
    if (!/^\d{5}$/.test(pc || '')) return null;
    if (/^20/.test(pc)) return pc < '20200' ? '2A' : '2B';
    return /^97/.test(pc) ? pc.slice(0, 3) : pc.slice(0, 2);
  }
  const DISTRICTS = new Set(['aveiro', 'beja', 'braga', 'braganca', 'castelo branco', 'coimbra', 'evora', 'faro', 'guarda', 'leiria', 'lisboa',
    'portalegre', 'porto', 'santarem', 'setubal', 'viana do castelo', 'vila real', 'viseu', 'ilha da madeira', 'ilha de sao miguel', 'ilha terceira']);
  // The municipality of this listing in the official list, or null: never a guess.
  function findPlace(places, ex, country) {
    const by = new Map((places || []).map(p => [norm(p.name), p]));
    if (country === 'FR') {
      const town = norm(ex.places[0]), big = /^(paris|lyon|marseille)\b/.exec(town);
      if (big && ex.postcode) { const n = Number(ex.postcode.slice(3)); return by.get(`${big[1]} ${n}${n === 1 ? 'er' : 'e'} arrondissement`) || by.get(big[1]) || null; }
      return by.get(town) || null;
    }
    // Portugal: "parish, municipality, district". Many districts carry the name of their capital, so the name before the
    // district is the municipality; a line that does not end with a district is not trusted.
    const list = ex.places.map(norm);
    if (list.length < 2 || !DISTRICTS.has(list[list.length - 1])) return null;
    return by.get(list[list.length - 2]) || null;
  }
  const MIN_SALES = 16;   // the same floor as Statbel uses for a published median
  // -> { m2, n, rent_m2, name } for this type of home; null when the place has no figure.
  function localFigures(place, type) {
    if (!place || type === 'land') return null;
    const k = type === 'house' ? 'house' : type === 'apartment' ? 'flat' : null;
    const m2 = place.all || (k && place[`${k}_n`] >= MIN_SALES ? place[k] : null) || null;
    const rent = place.rent_all || (k ? place[`rent_${k}`] : null) || null;
    return m2 || rent ? { name: place.name, m2, n: k ? place[`${k}_n`] || null : null, rent_m2: rent } : null;
  }

  // ---- what the panel says
  const signed = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${I.pct(v / 100, true)}`;
  function countryName(c) { if (c === 'NL' && I.lang === 'en') return 'the Netherlands'; try { return new Intl.DisplayNames([I.lang], { type: 'region' }).of(c); } catch { return c; } }
  function period(p) {
    const q = /^(\d{4})-Q([1-4])$/.exec(p || ''), m = /^(\d{4})-(\d{2})$/.exec(p || '');
    const pt = /^([1-4])\.º Trimestre de (\d{4})$/.exec(p || '');   // INE Portugal
    if (pt) return t('spain.quarter', { q: pt[1], y: pt[2] });
    return q ? t('spain.quarter', { q: q[2], y: q[1] }) : m ? `${m[2]}/${m[1]}` : p || '';
  }
  function baseNote(c) { return { title: t('eu.title', { country: countryName(c) }), text: t('eu.text') }; }
  function trendNote(market, c) {
    const p = market && market.price;
    if (!p || typeof p.annual !== 'number') return null;
    const eu = market.price_eu && market.price_eu.period === p.period ? market.price_eu : null;
    return { title: t('eu.trendTitle', { country: countryName(c), pct: signed(p.annual) }),
      text: t(eu ? 'eu.trendText' : 'eu.trendTextAlone', { q: period(p.period), eu: eu ? signed(eu.annual) : '' }) };
  }
  const NEAR = 0.15;   // a plain median, not adjusted for size or condition: only a clear difference counts
  function rateNote(body, fig, c, data) {
    const area = body.living_area;
    if (!fig || !fig.m2 || !area) return null;
    const diff = body.asking_price / area / fig.m2 - 1, p = Math.round(Math.abs(diff) * 100);
    const band = diff < -NEAR ? 'under' : diff > NEAR ? 'over' : 'fair';
    const eur = I.eurFormat(), int = I.intFormat();
    return { band, sentence: t(`eu.rate.${band}`, { p, place: fig.name }), m2: fig.m2,
      text: `${c === 'FR' ? t('eu.rateFR', { place: fig.name, m2: eur.format(fig.m2), sales: int.format(fig.n) })
        : t('eu.ratePT', { place: fig.name, m2: eur.format(fig.m2), period: period(data.price_period) })} ${t('eu.rateCaveat')}` };
  }
  const RULES = ['AT', 'DE', 'ES', 'FR', 'GR', 'IE', 'IT', 'LU', 'NL', 'PT'];
  // For who wants to let the home: expected rent and gross yield (only with an official local rent), the rent that covers
  // the monthly cost, how rents move, and the country's main letting rule.
  function landlord(body, c, { market, fig, data, monthly } = {}) {
    if (body.property_type === 'land') return null;
    const eur = I.eurFormat(), rows = [];
    const rent = fig && fig.rent_m2 && body.living_area ? Math.round(fig.rent_m2 * body.living_area) : null;
    if (rent) {
      const m2 = new Intl.NumberFormat(I.lang === 'en' ? 'en-GB' : I.lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(fig.rent_m2);
      rows.push({ label: t('eu.rent'), value: t('x.perMonth', { v: eur.format(rent) }), sub: t(c === 'FR' ? 'eu.rentFR' : 'eu.rentPT', { place: fig.name, m2, year: period(data && data.rent_period) }) });
      rows.push({ label: t('eu.yield'), value: I.pct(rent * 12 / body.asking_price, true), sub: t('eu.yieldSub') });
    }
    if (monthly) rows.push({ label: t('eu.cover'), value: t('x.perMonth', { v: eur.format(monthly) }), sub: t('eu.coverSub') });
    if (rent && monthly) rows.push({ label: t('eu.left'), value: t('x.perMonth', { v: `${rent < monthly ? '−' : '+'}${eur.format(Math.abs(rent - monthly))}` }), sub: t('eu.leftSub'), cls: 'cost-total' });
    const r = market && market.rent;
    if (r && typeof r.annual === 'number') rows.push({ label: t('eu.rents', { country: countryName(c) }), value: signed(r.annual), sub: t('eu.rentsSub', { period: period(r.period) }) });
    return { title: t('eu.letting'), rows, texts: [RULES.includes(c) ? t(`eu.rule.${c}`) : null, t('eu.ruleBE')].filter(Boolean) };
  }
  function costsNote() {
    return { title: t('costs.applyTitle'), items: ['transfer', 'second', 'notary', 'agency', 'newBuild'].map(k => t(`eu.cost.${k}`)), text: t('eu.costNote') };
  }

  root.GoingRateEurope = { SITES, siteOf, extract, depOf, findPlace, localFigures, baseNote, trendNote, rateNote, landlord, costsNote };
})(globalThis);
