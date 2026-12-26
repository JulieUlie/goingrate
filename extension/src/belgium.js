// Going Rate on the other Belgian listing sites: which pages they are and how to read the ONE page the user opened.
//   By itself on Immoscoop, Biddit, Immo Notaris / Immo Notaire, Realo, ERA, Century 21 and Trevi (SITES);
//   on any other property page only after a click on "Score this page" in the toolbar popup (popup.js).
// content.js uses this file in place of extract.js there: same answers, same allow-list, same API as on Immoweb.
//
// These sites all show the facts the law makes them publish as "label, value" pairs in Dutch, French or English.
// So one reader looks for those labels, helped by the page's JSON-LD where there is any. A value counts only when it
// has the right shape (an area needs a unit, a label one letter): a wrong fact is worse than a missing one.
(function (root) {
  'use strict';
  if (root.GoingRateBelgium) return;
  const E = root.GoingRateExtract;

  const SITES = [
    { site: 'immoscoop', re: /^https:\/\/www\.immoscoop\.be\/(?:[a-z]{2}\/)?(?:te-koop|a-vendre|for-sale)\/\d{4}-[^/?#]+\/(\w{4,12})\/?(?:[?#]|$)/i },
    { site: 'biddit', re: /^https:\/\/www\.biddit\.be\/(?:[a-z]{2}\/)?catalog\/detail\/(\d{4,9})(?:[/?#]|$)/i },
    { site: 'immonotaris', re: /^https:\/\/immo\.nota(?:ris|ire)\.be\/[a-z]{2}\/[^/?#]+\/(?:te-koop|a-vendre|for-sale|zu-verkaufen)\/[^/?#]+\/(\d{4,9})\/?(?:[?#]|$)/i },
    { site: 'realo', re: /^https:\/\/www\.realo\.be\/[a-z]{2}\/[^/?#]+-\d{4}-[^/?#]+\/(\d{4,12})(?:[/?#]|$)/i },
    { site: 'era', re: /^https:\/\/www\.era\.be\/[a-z]{2}\/(?:te-koop|a-vendre|for-sale)\/[^/?#]+\/[^/?#]+\/([^/?#]{3,120})\/?(?:[?#]|$)/i },
    { site: 'century21', re: /^https:\/\/www\.century21\.be\/[a-z]{2}\/(?:pand\/te-koop|bien\/a-vendre|property\/for-sale)\/[^/?#]+\/[^/?#]+\/([\w-]{12,40})\/?(?:[?#]|$)/i, before: true },
    { site: 'trevi', re: /^https:\/\/www\.trevi\.be\/[a-z]{2}\/(?:bien|pand|property)\/(\d{4,12})\//i },
  ];
  // The address of the page the user asked to score, set by the popup before it injects this file. Only that page:
  // when the site moves on to another one without a page load, the panel goes and nothing is read until a new click.
  const page = href => String(href || '').replace(/[?#].*$/, '');
  const asked = href => !!root.__goingRateAsked && page(root.__goingRateAsked) === page(href);

  function parseListingUrl(href) {
    for (const s of SITES) { const m = s.re.exec(href || ''); if (m) return { site: s.site, id: m[1].slice(-60), before: !!s.before }; }
    if (!asked(href)) return null;
    try { const u = new URL(href); return u.protocol === 'https:' ? { site: null, id: `${u.hostname}${u.pathname}`.slice(-60), before: false } : null; } catch { return null; }
  }

  // ---- the page as lines of text, one per block; what follows a "similar properties" heading is about other homes
  const INLINE = new Set(['SPAN', 'A', 'B', 'STRONG', 'EM', 'I', 'SUP', 'SUB', 'SMALL', 'FONT', 'MARK', 'ABBR', 'U']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'NAV', 'FOOTER', 'SELECT', 'TEXTAREA', 'BUTTON', 'IFRAME']);
  const OTHERS = /^(andere panden|vergelijkbare|gelijkaardige|soortgelijke|ook interessant|gerelateerde|biens? similaires?|d.autres biens|autres biens|vous aimerez|vous pourriez|biens à vendre à|te koop in|similar|other properties|you may also|related)/i;
  const tidy = s => s.replace(/[\s\u00a0\u202f\u2009]+/g, ' ').trim();
  function linesOf(doc) {
    const out = [];
    let cur = '';
    const flush = () => { const s = tidy(cur); if (s) out.push(s); cur = ''; };
    (function walk(node) {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { cur += n.nodeValue; continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.tagName.toUpperCase();
        if (SKIP.has(tag) || n.id === 'goingrate-extension') { if (tag === 'BUTTON') flush(); continue; }
        if (tag === 'BR') { flush(); continue; }
        // Two inline elements side by side are a label and its value ("<span>Gevels</span><span>2</span>").
        if (INLINE.has(tag)) { if (tag !== 'SUP' && tag !== 'SUB') cur += ' '; walk(n); if (tag !== 'SUP' && tag !== 'SUB') cur += ' '; }
        else { flush(); walk(n); flush(); }
      }
    })(doc.body || doc.documentElement);
    flush();
    const h1 = tidy((doc.querySelector('h1') || {}).textContent || '');
    let at = h1 ? out.findIndex(l => l.startsWith(h1.slice(0, 40)) || h1.startsWith(l) && l.length > 12) : -1;
    if (at < 0) at = 0;
    const end = out.findIndex((l, i) => i > at + 3 && l.length < 80 && OTHERS.test(l));
    return { lines: end > 0 ? out.slice(0, end) : out, at, h1 };
  }

  // A page the user asked for has to be about Belgium: a Dutch or Danish postcode also starts with four digits.
  const belgian = (doc, href) => /^https:\/\/[^/]+\.(be|brussels|vlaanderen|gent)(?=[:/]|$)/i.test(href)
    || /kadastraal inkomen|revenu cadastral|\bPEB\b/i.test((doc.body || {}).textContent || '');

  // ---- values
  // "1.234", "50 658", "376,00", "132.00": a separator counts as thousands only before exactly three digits.
  function number(s) {
    const m = /(\d{1,3}(?:[., ]\d{3}(?!\d))+|\d+)(?:[.,](\d{1,2})(?!\d))?/.exec(s || '');
    return m ? Number(m[1].replace(/\D/g, '') + (m[2] ? `.${m[2]}` : '')) : null;
  }
  const euro = s => (/€|\bEUR\b/i.test(s || '') ? number((/(?:€|EUR)\s*(\d[\d., ]*)/i.exec(s) || /(\d[\d., ]*)\s*(?:€|EUR)/i.exec(s) || [])[1]) : null);
  
  // "199 m²", "140m2", "37.18 ares", "5a 41ca", "1 ha 20 a"; null without a unit.
  function area(s) {
    const v = s || '';
    if (/^[±ca. ]*\d[\d., ]*\s*m\s?(?:²|2)(?!\d)/i.test(v)) return Math.round(number(v)) || null;
    const p = re => { const m = re.exec(v); return m ? Number(m[1].replace(',', '.')) : 0; };
    if (!/^[\d., ]+\s*(ha|a|ca|ares?|hectares?)\b/i.test(v)) return null;
    const n = p(/(\d+(?:[.,]\d+)?)\s*(?:ha|hectares?)\b/i) * 10000 + p(/(\d+(?:[.,]\d+)?)\s*(?:a|ares?)\b/i) * 100 + p(/(\d+(?:[.,]\d+)?)\s*ca\b/i);
    return Math.round(n) || null;
  }
  const letter = s => { const m = /^([A-G]\+{0,2})\s*-?$/i.exec(tidy(s || '')); return m ? m[1].toUpperCase() : null; };

  const LABEL = {
    living: /^(netto |totale )?(bewoonbare|bewoonbaar|woon)[- ]?opp(ervlakte|\.)?|^(surface|superficie)( nette)? habitable( nette)?|^(net )?(habitable|living) (surface|area|space)|^habitable$/i,
    plot: /^(perceel|grond|terrein)s?[- ]?oppervlakte|^(totale )?oppervlakte (van )?(het |de )?(grond|perceel|terrein)|^(surface|superficie)( totale)?( du| de la)? (terrain|parcelle)|^(lot|plot|land|ground) (size|area|surface)|^terrain$/i,
    epc: /^(epc|peb)([- ]?(label|klasse|classe|class))?$|^(energie|energy|label)[- ]?(label|klasse|class(ification)?|[ée]nerg[ée]tique)$|^classe [ée]nerg[ée]tique$/i,
    kwh: /^(epc|peb)([- ]?(score|waarde|value|index|kengetal))?\b|^consommation sp[ée]cifique|^primair energie|^sp[ée]cifi(c|ek)|^energie(verbruik|prestatie)|^e-?spec/i,
    facades: /^(aantal )?gevels$|^(nombre de |nbre de )?fa[cç]ades$|^(number of )?(facades|frontages)$/i,
    year: /^bouwjaar$|^ann[ée]e de construction$|^(construction|building) year$|^year (of construction|built)$|^built in$/i,
    ki: /^(niet[- ]ge[ïi]ndexeerd )?(kadastraal inkomen|k\.?i\.?)( \(.*\))?$|^revenu cadastral( \(.*\))?$|^(r\.?c\.?)$|^cadastral income$/i,
    heating: /^(type |soort )?(verwarming|chauffage|heating)(smateriaal|sbron|stype)?( \(.*\))?$|^type de chauffage$|^(energiebron|brandstof|combustible)$/i,
    condition: /^(algemene )?staat( van het (gebouw|goed|pand))?$|^[ée]tat( g[ée]n[ée]ral)?( du (b[âa]timent|bien))?$|^(building |general )?condition$/i,
    p: /^(overstromings(gevoeligheid|kans perceel) )?\(?p[- ]?score\)?( klasse)?$/i, g: /^(overstromings(gevoeligheid|kans gebouw) )?\(?g[- ]?score\)?( klasse)?$/i,
    total: /^totale oppervlakte$|^(surface|superficie) totale$/i,
    type: /^(type (pand|woning|goed|de bien|vastgoed)|subtype|soort (woning|pand)|property type)$/i,
    postcode: /^(postcode|code postal|postal code|zip)( .*)?$/i,
  };
  // The first value of a label that has the right shape: on the same line ("Gevels: 2") or on the next one (or, on
  // Century 21's summary, on the line before).
  function valueOf(page, re, parse, before) {
    for (let i = 0; i < page.lines.length; i++) {
      const l = page.lines[i];
      if (l.length > 160) continue;
      const whole = l.replace(/\s*:\s*$/, '');
      if (re.test(whole)) {
        const v = parse(page.lines[i + 1] || '');
        if (v != null) return v;
        if (before && i) { const b = parse(page.lines[i - 1]); if (b != null) return b; }
      }
      // Same line: the longest label that still leaves a value behind it.
      const words = l.split(' ');
      for (let k = Math.min(words.length - 1, 6); k > 0; k--) {
        if (!re.test(words.slice(0, k).join(' ').replace(/\s*:\s*$/, ''))) continue;
        const v = parse(words.slice(k).join(' ').replace(/^:\s*/, ''));
        if (v != null) return v;
      }
    }
    return null;
  }

  function ld(doc) {
    const out = [];
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try { const j = JSON.parse(s.textContent); for (const n of [].concat(j['@graph'] || j)) if (n && typeof n === 'object') out.push(n); } catch { /* not JSON */ }
    }
    // Never the agency's own address.
    return out.filter(n => ![].concat(n['@type'] || []).some(x => /Agent|Organization|Business|Person|WebSite|WebPage/i.test(x)));
  }

  const OTHER_TYPE = /opbrengst|immeuble de rapport|immeuble mixte|handels|commerc|kantoor|bureau|office|garage|parking|staanplaats|magazijn|entrep[oô]t|warehouse|industri|bedrijf|horeca|kasteel|ch[âa]teau|castle|bos\b|weiland|landbouw|agricole|studentenkamer|\bkot\b|serviceflat|assistentie|appartementsgebouw|apartment block/i;
  const FLAT_TYPE = /appartement|apartment|studio|penthouse|duplex|triplex|\bloft\b|\bflat\b|gelijkvloers|rez-de-chauss/i;
  const HOUSE_TYPE = /huis|woning|villa|maison|house|bungalow|fermette|hoeve|boerderij|\bferme\b|chalet|cottage/i;
  const LAND_TYPE = /grond|terrain|\bland\b|perceel|\bplot\b/i;
  function typeIn(s) {
    if (!s) return null;
    // The word that comes first: "Villa with office" is a house, "appartementsgebouw" is a building, not a flat.
    let type = null, first = Infinity;
    for (const [re, k] of [[OTHER_TYPE, 'other'], [FLAT_TYPE, 'apartment'], [HOUSE_TYPE, 'house'], [LAND_TYPE, 'land']]) {
      const i = s.search(re);
      if (i >= 0 && i < first) { first = i; type = k; }
    }
    return type;
  }
  const HEAT = [[/warmtepomp|pompe [àa] chaleur|heat pump/i, 'HEAT_PUMP'], [/\bgas|\bgaz|aardgas/i, 'GAS'], [/mazout|stookolie|fuel|\boil\b/i, 'FUELOIL'],
    [/pellet/i, 'PELLET'], [/hout|\bbois\b|wood/i, 'WOOD'], [/elektri|[ée]lectri|electric/i, 'ELECTRIC']];
  const STATE = [[/te restaureren|[àa] restaurer|to restore/i, 'TO_RESTORE'], [/te renoveren|[àa] r[ée]nover|to (be )?renovate/i, 'TO_RENOVATE'], [/op te frissen|[àa] rafra[iî]chir|to be done up|refresh/i, 'TO_BE_DONE_UP'],
    [/nieuw|\bneuf|as new|\bnew\b/i, 'AS_NEW'], [/gerenoveerd|r[ée]nov[ée]|renovated/i, 'JUST_RENOVATED'], [/goed|instapklaar|direct bewoonbaar|\bbon\b|good|excellent|uitstekend/i, 'GOOD']];
  const among = list => s => (list.find(([re]) => re.test(s)) || [])[1] || null;

  // "Klipperstraat 7, 9000 Ghent", "9040 Sint-Amandsberg- Cécile Cautermanstraat 9", "1030 Schaerbeek".
  function placeIn(s) {
    let m = /^(.{3,90}?)[ ,]+(\d{1,4}\s?[a-z]?(?:\s?(?:bus|bte|\/)\s?\w+)?)\s*[,-]\s*([1-9]\d{3})\s+(\p{Lu}[\p{L}'’\- ]{1,50})/u.exec(s);
    if (m) return { street: m[1].trim(), number: m[2].trim(), postcode: m[3], locality: m[4].trim() };
    m = /^([1-9]\d{3})\s+(\p{Lu}[\p{L}'’ -]*?)\s*(?:- ([^\d,]{3,80}?)\s+(\d{1,4}\s?[a-z]?))?$/u.exec(s);
    if (m) return { postcode: m[1], locality: m[2].replace(/-$/, '').trim(), street: m[3] || null, number: m[4] || null };
    m = /(?:^|,\s*|\s)([1-9]\d{3})\s+(\p{Lu}[\p{L}'’\-]+(?: \p{Lu}[\p{L}'’\-]+)*)/u.exec(s);
    return m && s.length < 90 ? { postcode: m[1], locality: m[2] } : null;
  }

  function facts(doc, href, info) {
    const page = linesOf(doc), nodes = ld(doc);
    const head = page.lines.slice(Math.max(0, page.at - 6), page.at + 45);   // the summary around the title
    const url = decodeURIComponent(href.replace(/[?#].*$/, '')).toLowerCase();
    const title = `${page.h1} ${doc.title || ''}`;
    const get = (k, parse) => valueOf(page, LABEL[k], parse, info.before);

    // price
    const offer = nodes.map(n => [].concat(n.offers || [])[0]).find(o => o && o.price != null) || {};
    const ldPrice = typeof offer.price === 'number' ? offer.price : number(String(offer.price || '').trim());
    const prices = head.map(euro).filter(v => v >= 10000);
    const asking = prices[0] || (ldPrice >= 10000 ? ldPrice : null) || (v => (v >= 10000 ? v : null))(euro(doc.title));

    // place
    const an = nodes.map(n => n.address).find(a => a && typeof a === 'object' && /^[1-9]\d{3}$/.test(String(a.postalCode || '').trim()));
    let place = null;
    if (an) {
      const st = /^(.*?)[ ,]+(\d{1,4}\s?[a-z]?(?:\s?(?:bus|bte|\/)\s?\w+)?)$/i.exec(tidy(String(an.streetAddress || '')));
      place = { postcode: String(an.postalCode).trim(), locality: an.addressLocality, street: st ? st[1] : an.streetAddress, number: st && st[2] };
    }
    const shown = head.map(placeIn).filter(Boolean);
    if (!place) place = shown.find(p => p.street) || shown[0] || null;
    if (!place) { const pc = get('postcode', s => placeIn(s) || (/^[1-9]\d{3}$/.test(s) ? { postcode: s } : null)); if (pc) place = pc; }
    if (!place) { const m = /[-/]([1-9]\d{3})-([a-z][a-z-]+)(?:\/|$)/.exec(url); if (m) place = { postcode: m[1], locality: m[2].replace(/-/g, ' ') }; }
    place = place || {};
    if (head.some(l => /adres op aanvraag|adresse sur demande|address on request/i.test(l))) { place.street = null; place.number = null; }
    const geo = (nodes.find(n => n.geo && n.geo.latitude) || {}).geo || {};

    // what it is
    const type = typeIn(get('type', s => (s.length < 40 && typeIn(s) ? s : null))) || typeIn((/\/(?:te-koop|a-vendre|for-sale|\d+\/1)\/(?:[^/]+\/)?([a-z-]+)(?:\/|$)/.exec(url) || [])[1]) || typeIn(page.h1) || typeIn(doc.title) || typeIn(new URL(href).pathname.replace(/[-_/]+/g, ' ')) || 'other';
    const plot = type === 'apartment' ? null : get('plot', area);
    const near = head.filter(l => l.length < 40);
    const auction = info.site === 'biddit' ? /openbare verkoop|vente publique|public sale/i.test((head.find(l => /openbare verkoop|vente publique|public sale|uit de hand|de gr[ée] [àa] gr[ée]|private sale/i.test(l)) || ''))
      : page.lines.some(l => l.length < 60 && /^(openbare verkoop|vente publique|public sale|instelprijs|mise [àa] prix|pas d.ench[èe]re|biedingsstap|minimum bod)/i.test(l));

    // energy: the label as text, else from the label picture ("PEB_D.png") when all pictures agree
    let epc = get('epc', letter);
    // Realo: "60kWh/(m2/year) (A)".
    if (!epc) epc = get('kwh', s => (/kwh/i.test(s) && (/\(([A-G]\+{0,2})\)/.exec(s) || [])[1]) || null);
    if (!epc) {
      const pics = new Set([...doc.querySelectorAll('img')].map(i => /(?:^|[\/_-])(?:peb|epc)[_-]?([a-g](?:\+|plus|p){0,2})[_-]?(?:\.\w+)?(?:$|\?)/i.exec(i.getAttribute('src') || '')).filter(Boolean).map(m => m[1].toUpperCase().replace(/PLUS|P/g, '+')));
      if (pics.size === 1) epc = [...pics][0];
    }
    const kwhText = s => { const m = /(-?\d[\d., ]*)\s*kwh\s*\/?\s*\(?\s*m/i.exec(s); return m ? number(m[1]) : null; };
    const kwh = get('kwh', s => kwhText(s) ?? (/^\d{1,3}([.,]\d+)?$/.test(s) ? number(s) : null));
    const heating = get('heating', among(HEAT));
    const inHead = re => { const l = head.find(x => re.test(x)); return l ? area(re.exec(l)[1]) : null; };
    const flood = s => { const m = /^([A-D])(?=$|[\s:(])/.exec(s); return m ? m[1] : null; };

    return {
      known: !!(page.h1 || nodes.length) && (asking || an || shown.length > 0), many: shown.length > 2 && new Set(prices).size > 2,
      facts: {
        notForSale: /te huur|[àa] louer|for rent|to let/i.test(title) && !/te koop|[àa] vendre|for sale/i.test(title),
        project: /nieuwbouwproject|projet (neuf|immobilier)|new development/i.test(title),
        sold: near.some(l => /^(verkocht|vendue?|sold)!?$/i.test(l)),
        lifeAnnuity: /lijfrente|viager|life annuity/i.test(title) || near.some(l => /^(verkoop op )?(lijfrente|viager)/i.test(l)),
        asking, postcodes: [place.postcode], locality: place.locality, street: place.street, number: place.number,
        property_type: type,
        living_area: get('living', area) || inHead(/(\d[\d., ]*\s*m\s?(?:²|2))\s*(?:wonen|woonopp|bewoonb|habitable|living)/i)
          // "Total area" is the home only when the page gives the plot under its own name, or for a flat.
          || (type === 'apartment' || (type === 'house' && plot) ? get('total', area) : null),
        plot_area: type === 'apartment' ? null : plot || inHead(/(\d[\d., ]*\s*m\s?(?:²|2))\s*(?:grond|perceel|terrain|terrein|land\b|plot)/i),
        facades: get('facades', s => (/^[1-4]$/.test(s) ? Number(s) : null)),
        build_year: get('year', s => { const m = /(1[5-9]\d\d|20\d\d)\)?$/.exec(s); return m && s.length < 24 ? Number(m[1]) : null; }),
        epc, epc_kwh_m2: kwh, heating: heating === 'HEAT_PUMP' ? null : heating, heat_pump: heating === 'HEAT_PUMP',
        condition: get('condition', s => (s.length < 60 ? among(STATE)(s) : null)),
        cadastral_income: get('ki', s => (/^(€|EUR)?\s*\d[\d., ]*\s*(€|EUR)?$/i.test(s) ? number(s) : null)),
        auction, flood_p: get('p', flood), flood_g: get('g', flood),
        lat: Number(geo.latitude) || null, lon: Number(geo.longitude) || null,
      },
    };
  }

  function extract(doc, href) {
    const info = parseListingUrl(href);
    if (!info) return { status: 'not_listing' };
    if (!info.site && !belgian(doc, href)) return { status: 'unreadable', listingId: info.id };
    const r = facts(doc, href, info), f = r.facts;
    if (!r.known) return { status: 'unreadable', listingId: info.id };
    // A page the user asked for may be a list of homes, or no home at all: then no guess.
    if (!info.site && !f.notForSale && (!f.asking || !f.postcodes[0] || r.many)) return { status: 'unreadable', listingId: info.id };
    return Object.assign({ listingId: info.id }, E.fromFacts(f));
  }

  // These sites build the page after loading it, and some change listings without a page load: wait until the page
  // gives the same answer twice, and no longer the answer of the listing before it.
  let last = null;
  async function settle(doc, href) {
    let prev = null, ex = null;
    for (let i = 0; i < 16; i++) {
      ex = extract(doc, href);
      const key = JSON.stringify([ex.status, ex.body]);
      const old = last && last.id !== ex.listingId && last.key === key && i < 10;
      if (ex.status === 'not_listing' || (ex.status !== 'unreadable' && key === prev && !old)) { last = { id: ex.listingId, key }; return ex; }
      prev = key;
      await new Promise(res => setTimeout(res, 400));
    }
    return ex;
  }

  root.GoingRateBelgium = { SITES, parseListingUrl, extract, settle, toRequest: E.toRequest, number, area };
})(typeof globalThis !== 'undefined' ? globalThis : this);
