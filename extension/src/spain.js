// Going Rate on Spanish listings (Idealista /inmueble/<id>/, Fotocasa /comprar/.../<id>/d and Zimmo International
// /international/<lang>/<for-sale>/<type>/<spain>/<town>/ZBI-<code>), content script. Reads only the
// listing page the user opened, from its visible text: price, built area, type and place, in any of the
// sites' languages (Idealista /en/, /fr/, /de/... too). There is no official Spanish price per m² that may be
// loaded live, so the panel shows the price per m², the watchlist star and the regional house price trend
// from INE, loaded live through the Going Rate API. Nothing about the listing is sent: the API returns the
// figures for every region, and the region is recognised here, in the page.
(function () {
  'use strict';
  if (globalThis.__goingRateSpainLoaded) return;
  globalThis.__goingRateSpainLoaded = true;

  const P = globalThis.GoingRatePanel;
  const S = globalThis.GoingRateSettings;
  const W = globalThis.GoingRateWatchlist;
  const E = globalThis.GoingRateEurope;   // the other euro countries (europe.js)
  const t = globalThis.GoingRateI18n.t;
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  // Idealista in Spanish (/inmueble/) or another language (/en/inmueble/, /fr/, /de/, /it/, /pt/, /ca/, /nl/...).
  const IDEALISTA = /^https:\/\/www\.idealista\.com\/(?:[a-z]{2}\/)?inmueble\/(\d{4,12})\/?/i;
  const FOTOCASA = /^https:\/\/www\.fotocasa\.es\/[a-z]{2}\/(?:comprar|buy|acheter|kopen|kaufen|comprare)\/[^/?#]+\/[^/?#]+\/[^/?#]+\/(\d{5,12})\/d\b/i;
  // Zimmo International: only Spanish listings (Spanje / Espagne / Spain), in Dutch, French or English.
  const ZIMMO = /^https:\/\/www\.zimmo\.be\/international\/(?:nl|fr|en)\/(?:te-koop|a-vendre|for-sale)\/([a-z-]+)\/(?:spanje|espagne|spain)\/[^/?#]+\/(ZBI-[A-Z0-9]{3,12})\/?(?:[?#]|$)/i;
  // Italy (1.8): Idealista.it /immobile/<id>/ (also /en/immobile/...) and Immobiliare.it /annunci/<id>/ (also /en/annunci/...).
  const IDEALISTA_IT = /^https:\/\/www\.idealista\.it\/(?:[a-z]{2}\/)?immobile\/(\d{4,12})\/?/i;
  const IMMOBILIARE = /^https:\/\/www\.immobiliare\.it\/(?:[a-z]{2}\/)?annunci\/(\d{5,12})\/?/i;
  function listingId(href) {
    const eu = E && E.siteOf(href);
    if (eu) return eu.id;
    const z = ZIMMO.exec(href || '');
    if (z) return z[2].toUpperCase();
    const m = IDEALISTA.exec(href || '') || FOTOCASA.exec(href || '') || IDEALISTA_IT.exec(href || '') || IMMOBILIARE.exec(href || '');
    return m ? m[1] : null;
  }
  const countryOf = href => (E && E.siteOf(href) ? E.siteOf(href).country : IDEALISTA_IT.test(href || '') || IMMOBILIARE.test(href || '') ? 'IT' : 'ES');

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
    const priceText = text(doc.querySelector('[aria-label="Precio del inmueble"]')
      || [...doc.querySelectorAll('main [aria-label]')].find(e => /prec|price|prix|preu|prijs|preis|prezzo|pre[çc]o/i.test(e.getAttribute('aria-label'))));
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
    const zone = zoneOf(title);
    const locality = [zone, town].filter(Boolean).join(', ').slice(0, 80) || null;
    return { status: 'ok', id, body: { property_type: type, asking_price: asking, locality,
      living_area: type === 'land' ? null : area, plot_area: type === 'land' ? area : null } };
  }

  // Immobiliare.it: class names are generated, so read the labelled feature list (dt/dd) by its labels, in the
  // page's language: Tipologia/Type, Contratto/Contract, Superficie/Surface, Prezzo/Price. The h1 is
  // "<type> <street>, <zone>, <comune>".
  function immobiliare(doc, id) {
    const title = text(doc.querySelector('h1'));
    const pairs = [...doc.querySelectorAll('dt')].map(d => [text(d).toLowerCase(), text(d.nextElementSibling)]);
    if (!title || !pairs.length) return { status: 'unreadable', id };
    const get = re => (pairs.find(([k]) => re.test(k)) || [])[1] || '';
    const contract = get(/^(contratto|contract|contrat|contrato|vertrag)$/);
    if (contract && !/vendita|sale|vente|venta|verkauf|venda/i.test(contract)) return { status: 'not_for_sale', id };
    const priceText = get(/^(prezzo|price|prix|precio|preis|pre[çc]o)$/);
    const typeText = get(/^(tipologia|type|typ|tipo)$/);
    // New-build projects group many units under one page ("Type: Project", "€ 368,500 - € 1,351,500").
    if (/^(progetto|project|projet|proyecto|projekt)\b/i.test(typeText) || /€[^€]*\d\s*[-–]\s*€?\s*\d/.test(priceText)) return { status: 'project', id };
    const asking = /€/.test(priceText) ? amount(priceText) : null;
    if (!asking || asking < 1000) return { status: 'price_on_request', id };
    const area = amount(get(/^(superficie|surface|fl[äa]che|area)$/));
    const type = typeOf(typeText.split('|')[0]);
    const locality = title.split(',').slice(1).map(s => s.trim()).filter(Boolean).join(', ').slice(0, 80) || null;
    return { status: 'ok', id, body: { property_type: type, asking_price: asking, locality,
      living_area: type === 'land' ? null : area, plot_area: type === 'land' ? area : null } };
  }

  // The title names the type first, in the site's language: "Dúplex en venta en ...", "Detached house for
  // sale in ...", "Appartement à vendre à ...", "Wohnung zu verkaufen in ...". Only the words before the
  // "for sale" phrase count, so a street name cannot change the type. \b does not work next to accented
  // letters, so words are matched between start/space/punctuation.
  const W_ = (words) => new RegExp(`(?:^|[\\s/,(·-])(?:${words})(?:e?s)?(?=$|[\\s/,)·.-])`, 'i');
  const SALE = /(en venta|for sale|à vendre|a vendre|en vente|te koop|zu verkaufen|zum verkauf|in vendita|à venda|a venda|en venda)/i;
  const RENT = /(alquiler|for rent|to rent|à louer|a louer|en location|te huur|zu vermieten|zur miete|in affitto|para alugar|arrendamento|lloguer)/i;
  const APARTMENT = W_('piso|apartamento|[aá]tico|d[uú]plex|estudio|loft|flat|apartment|penthouse|studio|appartement|attique|wohnung|etagenwohnung|dachgeschosswohnung|maisonette|appartamento|attico|monolocale|bilocale|trilocale|cobertura|est[uú]dio|pis|apartament|[aà]tic|estudi|mansarda|quadrilocale|open space');
  const HOUSE = W_('casa|chalet|finca|cortijo|masia|mas[ií]a|villa|caser[ií]o|bungalow|adosado|pareado|house|detached|semi-detached|terraced|country house|maison|propri[ée]t[ée]|huis|woning|vrijstaande woning|rijwoning|haus|einfamilienhaus|reihenhaus|doppelhaush[aä]lfte|landhaus|villetta|rustico|casale|moradia|vivenda|quinta|xalet|casa indipendente|farmhouse|townhouse|cottage|baita|masseria|trullo|dimora');
  const LAND = W_('terreno|solar|parcela|land|plot|terrain|grond|bouwgrond|perceel|grundst[uü]ck|baugrundst[uü]ck|terreny');
  function typeOf(title) {
    const t = String(title || '');
    const m = SALE.exec(t);
    const head = (m ? t.slice(0, m.index) : t).slice(0, 60);
    if (APARTMENT.test(head)) return 'apartment';   // "Penthouse", "Dúplex": apartments, before the house words
    if (HOUSE.test(head)) return 'house';
    if (LAND.test(head)) return 'land';
    return 'other';
  }
  // "Piso en venta en Calle X" / "Flat for sale in Calle X" / "Maison à vendre à X" -> "Calle X".
  function zoneOf(title) {
    const m = /(?:en venta en|for sale in|à vendre à|a vendre a|en vente à|te koop in|zu verkaufen in|in vendita in|à venda em|a venda em|en venda a|en venda en)\s+(.+)$/i.exec(title || '');
    return m ? m[1] : '';
  }
  // Region (comunidad autónoma, ISO 3166-2:ES code) from place names on the page: provinces, regions, islands
  // and coasts, in Spanish, the regional languages, English, French and Dutch. Facts of geography only.
  const PLACES = {
    AN: 'andalucía|andalucia|andalusia|andalousie|andalusië|almería|almeria|cádiz|cadiz|córdoba|cordoba|granada|huelva|jaén|jaen|málaga|malaga|sevilla|seville|séville|costa del sol|costa de la luz|costa tropical|costa de almería|costa de almeria|marbella',
    AR: 'aragón|aragon|huesca|teruel|zaragoza|saragossa|saragosse',
    AS: 'asturias|asturies|principado de asturias|oviedo|gijón|gijon',
    IB: 'illes balears|islas baleares|baleares|balearic islands|baléares|balearen|mallorca|majorca|majorque|menorca|minorca|minorque|ibiza|eivissa|formentera|palma de mallorca',
    CN: 'canarias|canary islands|canaries|canarische eilanden|islas canarias|las palmas|santa cruz de tenerife|tenerife|gran canaria|lanzarote|fuerteventura|la palma|la gomera|el hierro',
    CB: 'cantabria|cantabrie|santander',
    CL: 'castilla y león|castilla y leon|castile and león|castile and leon|ávila|avila|burgos|león|leon|palencia|salamanca|segovia|soria|valladolid|zamora',
    CM: 'castilla-la mancha|castilla - la mancha|castilla la mancha|castile-la mancha|albacete|ciudad real|cuenca|guadalajara|toledo',
    CT: 'cataluña|catalunya|catalonia|catalogne|catalonië|barcelona|barcelone|girona|gerona|lleida|lérida|lerida|tarragona|costa brava|costa dorada|costa daurada|costa del maresme|costa de garraf|sitges',
    VC: 'comunitat valenciana|comunidad valenciana|valencian community|valencia|valència|valence|alicante|alacant|castellón|castellon|castelló|costa blanca|costa del azahar|benidorm|torrevieja|orihuela costa|jávea|javea|xàbia|dénia|denia',
    EX: 'extremadura|estrémadure|badajoz|cáceres|caceres',
    GA: 'galicia|galiza|galice|galicië|a coruña|la coruña|coruña|corunna|lugo|ourense|orense|pontevedra|vigo|santiago de compostela',
    MD: 'comunidad de madrid|madrid',
    MC: 'región de murcia|region de murcia|murcia|murcie|costa cálida|costa calida|cartagena|mar menor',
    NC: 'navarra|navarre|nafarroa|pamplona|iruña',
    PV: 'país vasco|pais vasco|euskadi|basque country|pays basque|baskenland|álava|alava|araba|gipuzkoa|guipúzcoa|guipuzcoa|bizkaia|vizcaya|biscay|bilbao|san sebastián|donostia',
    RI: 'la rioja|rioja|logroño|logrono',
    CE: 'ceuta',
    ML: 'melilla',
  };
  // Italy: ISTAT publishes the trend per macro-area (Nord-ovest, Nord-est, Centro, Sud e Isole) and for the
  // comuni of Rome, Milan and Turin. Regions and provinces, in Italian and English.
  const PLACES_IT = {
    NW: "piemonte|piedmont|valle d'aosta|vallée d'aoste|aosta valley|aosta|liguria|lombardia|lombardy|torino|turin|vercelli|novara|cuneo|asti|alessandria|biella|verbano-cusio-ossola|verbania|imperia|savona|genova|genoa|la spezia|varese|como|lake como|lago di como|sondrio|milano|milan|bergamo|brescia|pavia|cremona|mantova|mantua|lecco|lodi|monza e della brianza|monza|brianza|lago maggiore|lake maggiore|riviera ligure|cinque terre",
    NE: "trentino-alto adige|trentino alto adige|trentino|alto adige|südtirol|south tyrol|trento|bolzano|bozen|veneto|verona|vicenza|belluno|treviso|venezia|venice|padova|padua|rovigo|friuli-venezia giulia|friuli venezia giulia|friuli|udine|gorizia|trieste|pordenone|emilia-romagna|emilia romagna|piacenza|parma|reggio emilia|reggio nell'emilia|modena|bologna|ferrara|ravenna|forlì-cesena|forli-cesena|forlì|cesena|rimini|dolomiti|dolomites",
    CE: "toscana|tuscany|massa-carrara|massa carrara|massa|carrara|lucca|pistoia|firenze|florence|livorno|pisa|arezzo|siena|grosseto|prato|versilia|chianti|maremma|umbria|perugia|terni|marche|the marches|pesaro e urbino|pesaro|urbino|ancona|macerata|ascoli piceno|fermo|lazio|latium|viterbo|rieti|roma|rome|latina|frosinone",
    SI: "abruzzo|abruzzi|l'aquila|teramo|pescara|chieti|molise|campobasso|isernia|campania|caserta|benevento|napoli|naples|avellino|salerno|costiera amalfitana|amalfi coast|puglia|apulia|foggia|bari|taranto|brindisi|lecce|barletta-andria-trani|salento|basilicata|potenza|matera|calabria|cosenza|catanzaro|reggio calabria|reggio di calabria|crotone|vibo valentia|sicilia|sicily|trapani|palermo|messina|agrigento|caltanissetta|enna|catania|ragusa|siracusa|syracuse|sardegna|sardinia|sassari|nuoro|cagliari|oristano|sud sardegna|gallura|olbia",
  };
  const listOf = places => Object.entries(places).flatMap(([code, words]) => words.split('|').map(w => [norm(w).trim(), code]))
    .sort((a, b) => b[0].length - a[0].length);   // longest first: "castilla y león" before "león", "la palma" before "palma"
  const norm = s => ` ${String(s || '').toLowerCase().replace(/[’`]/g, "'").replace(/[\s_/,;:()·|>»-]+/g, ' ').trim()} `;
  const LISTS = { ES: listOf(PLACES), IT: listOf(PLACES_IT) };
  // The first text that names a known place decides; within a text the place named LAST wins (pages end with
  // the province: "… Costa del Sol, Malaga", "… Sant'Anna Lucca Lucca"), so a street such as "Via del Prato"
  // earlier in the line does not count. Longest name first at the same position.
  function regionOf(texts, country) {
    const list = LISTS[country] || LISTS.ES;
    for (const raw of texts) {
      const s = norm(raw);
      if (s.trim() === '') continue;
      let best = null;
      for (const [w, code] of list) {
        const i = s.lastIndexOf(` ${w} `);
        if (i >= 0 && (!best || i + w.length > best.end || (i + w.length === best.end && w.length > best.len))) best = { end: i + w.length, len: w.length, code };
      }
      if (best) return best.code;
    }
    return null;
  }
  // Rome, Milan and Turin have their own ISTAT series: only for the comune itself (the last part of the place line).
  function cityOf(locality) {
    const comune = norm(String(locality || '').split(',').pop()).trim();
    return { roma: 'ROMA', rome: 'ROMA', milano: 'MILANO', milan: 'MILANO', torino: 'TORINO', turin: 'TORINO' }[comune] || null;
  }
  // Where a page names its place: the title's "in X" part, the locality line, breadcrumbs, the URL path.
  function placeTexts(doc, href, ex) {
    const out = [];
    if (ex && ex.body && ex.body.locality) out.push(ex.body.locality);
    for (const el of doc.querySelectorAll('nav[aria-label*="read" i], .breadcrumb, [class*="breadcrumb" i], #headerMap, .main-info__title-minor')) out.push(text(el));
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent);
        if (j && j['@type'] === 'BreadcrumbList' && Array.isArray(j.itemListElement)) out.push(j.itemListElement.map(i => (i && i.name) || '').join(', '));
      } catch { /* not JSON */ }
    }
    try { out.push(decodeURIComponent(new URL(href).pathname).replace(/-/g, ' ')); } catch { /* bad URL */ }
    return out;
  }

  // "147.000 €", "€ 454.000", "454 000 €" (French, with a normal, no-break or thin space) or "€380,000"
  // (English pages). A separator counts only before exactly three digits, so "59,5 m²" stays 59.
  const amount = s => { const m = (s || '').match(/\d{1,3}(?:[.,\s\u00a0\u202f]\d{3}(?!\d))+|\d+/); return m ? Number(m[0].replace(/[.,\s\u00a0\u202f]/g, '')) : null; };

  // -> {status:'ok', id, body} | {status:'price_on_request'|'unreadable'|'not_for_sale', id}
  function extract(doc, href) {
    const id = listingId(href);
    if (!id) return { status: 'not_listing' };
    if (E && E.siteOf(href)) return E.extract(doc, href);
    if (ZIMMO.test(href)) return zimmo(doc, id, href);
    if (IMMOBILIARE.test(href)) return immobiliare(doc, id);
    if (FOTOCASA.test(href)) return fotocasa(doc, id);
    const title = text(doc.querySelector('.main-info__title-main') || doc.querySelector('h1'));
    if (!title) return { status: 'unreadable', id };
    if (RENT.test(title)) return { status: 'not_for_sale', id };
    const priceText = text(doc.querySelector('.info-data-price'));
    const asking = /€/.test(priceText) ? amount(priceText) : null;
    if (!asking || asking < 1000) return { status: 'price_on_request', id };
    const feats = [...doc.querySelectorAll('.info-features span')].map(text);
    const areaText = feats.find(f => /m²/.test(f)) || '';
    const area = amount(areaText);
    const type = typeOf(title);
    const minor = text(doc.querySelector('.main-info__title-minor'));
    const zone = zoneOf(title);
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

  let panel = null, current = null, enabled = null, lastHref = null, busy = false, waits = 0;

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
        const entry = W.entryFrom({ id: c.wid, url: c.url, title: W.titleFor(c.ex.body), body: c.ex.body, data: null });
        if (c.estimate) entry.estimate = c.estimate;   // repayment and insurance as shown, indicative
        const res = await W.add(entry);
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
    // Bien'ici and others fill the page after it has loaded: look again for up to 10 seconds before saying it cannot be read.
    if (ex.status === 'unreadable' && E && E.siteOf(lastHref) && waits < 10) {
      waits++;
      const href = lastHref;
      setTimeout(() => { if (enabled && location.href === href) run(); }, 1000);
      return;
    }
    if (!panel || !panel.host.isConnected) panel = P.create(document, { onRetry: run, onReload: () => location.reload(), onWatch: toggleWatch });
    const loc = W && W.cleanUrl(lastHref);
    current = loc ? { wid: W.idFor(loc.site, ex.id), url: loc.url, ex, observed: false } : null;
    if (ex.status === 'ok') {
      const country = ex.country || countryOf(lastHref);   // Kyero: the page says which country
      if (country !== 'ES' && country !== 'IT') { runEurope(ex, country); refreshWatch(); return; }
      const P_ = country === 'IT' ? 'italy' : 'spain';
      const costs = costsNote(country);
      panel.basic(ex.body, { title: t(`${P_}.title`), text: t(`${P_}.text`), costs });
      const texts = placeTexts(document, lastHref, ex);
      const region = country === 'IT'
        ? cityOf(ex.body.locality) || cityOf(ex.places && ex.places[0]) || regionOf(texts, 'IT') || 'IT'
        : regionOf(texts, 'ES') || 'ES';
      const c = current;
      let note = { title: t(`${P_}.title`), text: t(`${P_}.text`) };
      let market = null;
      const redraw = () => { if (current === c && panel && enabled) panel.basic(ex.body, { ...note, costs,
        landlord: E ? E.landlord(ex.body, country, { market, monthly: c && c.estimate && c.estimate.monthly_total }) : null }); };
      ask('market', { country }).then(d => { market = d; if (d) redraw(); });
      loadTrend(country).then(trend => {
        if (current !== c || !panel || !enabled) return;
        const tn = trendNote(trend, region, country);
        if (tn) { note = tn; redraw(); }
        refreshWatch();
      });
      loadAbroadCosts(country).then(d => {
        const amounts = abroadAmounts(ex.body.asking_price, d);
        if (!amounts.length) return;
        costs.amounts = amounts;
        c.estimate = amounts.estimate;
        redraw();
      });
    } else panel.message(ex.status);
    refreshWatch();
  }

  // The other euro countries: the official local median and rent where the country publishes them (France, Portugal), else
  // the national Eurostat trend; plus the letting section and the repayment and insurance for that country.
  function runEurope(ex, country) {
    const c = current, body = ex.body, costs = E.costsNote();
    let note = E.baseNote(country), rate = null, market = null, fig = null, data = null;
    const redraw = () => {
      if (current !== c || !panel || !enabled) return;
      panel.basic(body, { ...note, rate, costs, landlord: E.landlord(body, country, { market, fig, data, monthly: c && c.estimate && c.estimate.monthly_total }) });
    };
    redraw();
    ask('market', { country }).then(d => { market = d; if (d && !rate) note = E.trendNote(d, country) || note; if (d) redraw(); });
    const dep = country === 'FR' ? E.depOf(ex.postcode) || ex.dep : '';
    if (country === 'PT' || dep) {
      ask('local', { country, dep }).then(d => {
        if (!d || !Array.isArray(d.places)) return;
        data = d;
        fig = E.localFigures(E.findPlace(d.places, ex, country), body.property_type);
        rate = E.rateNote(body, fig, country, d);
        if (rate) note = { title: '', text: rate.text };
        if (fig) redraw();
      });
    }
    loadAbroadCosts(country).then(d => {
      const amounts = abroadAmounts(body.asking_price, d);
      if (d && !(d.rate && d.rate.rate)) { costs.text = t('eu.costNoteNoRate'); redraw(); }   // Croatia, Slovakia
      if (!amounts.length || !c) return;
      costs.amounts = amounts;
      c.estimate = amounts.estimate;
      redraw();
    });
  }

  // One plain GET through the background script, remembered per question; null when it cannot be answered.
  const asked = {};
  function ask(kind, q) {
    const key = [kind, q.country, q.dep || ''].join(' ');
    if (!asked[key]) {
      const p = new Promise(resolve => {
        try {
          chrome.runtime.sendMessage({ type: `goingrate:${kind}`, ...q }, r => {
            void chrome.runtime.lastError;
            resolve(r && r.status === 200 && r.data && typeof r.data === 'object' ? r.data : null);
          });
        } catch { resolve(null); }
      });
      asked[key] = p;
      p.then(d => { if (!d) delete asked[key]; });
    }
    return asked[key];
  }

  // The regional trend, live from INE (Spain) or ISTAT (Italy) through the Going Rate API (the background
  // script fetches it; one request per page, the same answer for every listing). null when it cannot be
  // loaded: then the panel keeps the plain "no going rate" note and shows no number at all.
  // Mortgage rate (ECB), home insurance and life table (Eurostat) for the country, through the Going Rate API:
  // a plain GET without any listing data; the amounts are computed below from the price on this page.
  const costPromises = {};
  function loadAbroadCosts(country) {
    if (!costPromises[country]) {
      const p = new Promise(resolve => {
        try {
          chrome.runtime.sendMessage({ type: 'goingrate:abroadCosts', country }, r => {
            void chrome.runtime.lastError;
            resolve(r && r.status === 200 && r.data && typeof r.data === 'object' ? r.data : null);
          });
        } catch { resolve(null); }
      });
      costPromises[country] = p;
      p.then(d => { if (!d) delete costPromises[country]; });
    }
    return costPromises[country];
  }
  // Same formulas as the worker (mortgage-rate.js, insurance.js): annuity, and the risk premium of a debt
  // balance cover (outstanding balance x probability of dying, per year of the loan).
  function abroadAmounts(price, d) {
    const out = [];
    const ok = v => typeof v === 'number' && Number.isFinite(v);
    if (!d || !ok(price) || price <= 0) return out;
    const eur = I.eurFormat();
    const years = ok(d.years) ? d.years : 25, ltv = ok(d.ltv) ? d.ltv : 0.8;
    const loan = Math.round(price * ltv);
    const rate = d.rate && ok(d.rate.rate) ? d.rate.rate : null;
    let monthly = 0, yearly = 0, pay = null;
    const items = [];
    if (rate) {
      const r = rate / 1200, n = years * 12;
      pay = loan * r / (1 - (1 + r) ** -n);
      monthly = Math.round(pay);
      items.push({ key: 'mortgage_payment', period: 'month', amount: monthly });
      out.push({ label: t('x.payment'), value: t('x.perMonth', { v: eur.format(monthly) }),
        sub: t('x.paymentBasisAbroad', { loan: eur.format(loan), years, rate: String(rate), period: d.rate.period || '' }) });
    }
    const ins = d.insurance;
    if (ins && ins.home && ok(ins.home.amount)) {
      yearly += ins.home.amount;
      items.push({ key: 'home_insurance', period: 'year', amount: ins.home.amount });
      out.push({ label: t('x.homeInsurance'), value: t('x.perYear', { v: eur.format(ins.home.amount) }),
        sub: t('x.homeInsuranceBasis', { year: ins.home.survey_year || '' }) });
    }
    if (pay && ins && ins.qx && typeof ins.qx === 'object') {
      const r = rate / 1200, age = ok(ins.age) ? ins.age : 35;
      let bal = loan, total = 0, complete = true;
      for (let y = 0; y < years; y++) {
        const q = ins.qx[age + y];
        if (!ok(q)) { complete = false; break; }
        total += bal * q;
        for (let m = 0; m < 12; m++) bal = bal * (1 + r) - pay;
      }
      if (complete) {
        const perYear = Math.round(total / years);
        yearly += perYear;
        items.push({ key: 'loan_insurance', period: 'year', amount: perYear });
        out.push({ label: t('x.loanInsurance'), value: t('x.perYear', { v: eur.format(perYear) }),
          sub: t('x.loanInsuranceBasis', { age, total: eur.format(Math.round(total)) }) });
      }
    }
    if (monthly) out.push({ label: t('x.monthly'), value: t('x.perMonth', { v: eur.format(monthly + Math.round(yearly / 12)) }),
      sub: t('x.monthlyBasis'), cls: 'cost-total' });
    out.estimate = monthly ? { at: new Date().toISOString(), price, loan, items, yearly_total: yearly,
      monthly_total: monthly + Math.round(yearly / 12), rate_pct: rate, rate_period: d.rate.period || null, years,
      country: d.country, indicative: true } : null;
    return out;
  }

  const trendPromises = {};
  function loadTrend(country) {
    if (!trendPromises[country]) {
      const p = new Promise(resolve => {
        try {
          chrome.runtime.sendMessage({ type: 'goingrate:trend', country }, r => {
            void chrome.runtime.lastError;
            const d = r && r.status === 200 && r.data;
            const areas = d && (d.regions || d.areas);
            resolve(areas && d.period ? { period: d.period, areas, stale: !!d.stale } : null);
          });
        } catch { resolve(null); }
      });
      trendPromises[country] = p;
      p.then(d => { if (!d) delete trendPromises[country]; });   // try again on the next listing
    }
    return trendPromises[country];
  }
  const I = globalThis.GoingRateI18n;
  const signed = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${I.pct(v / 100, true)}`;
  // Buyer's costs: which taxes and fees apply, without amounts. Spain and Italy publish their rates only in law
  // texts, not as a source that can be loaded live, so no figure is shown (Julie, 16 Dec 2026: only live, else nothing).
  function costsNote(country) {
    const P_ = country === 'IT' ? 'italy' : 'spain';
    const keys = country === 'IT' ? ['registration', 'cadastral', 'notary', 'agency', 'newBuild'] : ['transfer', 'notary', 'registry', 'agency', 'newBuild'];
    return { title: t('costs.applyTitle'), items: keys.map(k => t(`${P_}.cost.${k}`)), text: t('costs.applyNote') };
  }

  function trendNote(trend, region, country = 'ES') {
    if (!trend) return null;
    const it = country === 'IT', NAT = it ? 'IT' : 'ES', P_ = it ? 'italy' : 'spain';
    const p = trend.period, areas = trend.areas || trend.regions || {}, all = areas[NAT];
    const r = areas[region] ? region : NAT;
    const v = areas[r];
    if (!v || typeof v.annual !== 'number' || !p || !all) return null;
    const name = t(it ? `italy.area.${r}` : `spain.region.${r}`);
    const vars = { region: name, area: name, pct: signed(v.annual), es: signed(all.annual), it: signed(all.annual), q: t('spain.quarter', { q: p.quarter, y: p.year }) };
    const textKey = r === NAT ? (it ? 'italy.trendTextIt' : 'spain.trendTextEs') : `${P_}.trendText`;
    return {
      title: t(`${P_}.trendTitle`, vars),
      text: [t(textKey, vars), trend.stale ? t(`${P_}.trendStale`) : ''].filter(Boolean).join(' '),
    };
  }

  // Single-page navigation (Fotocasa): re-read on a URL change, and again once the new listing is on screen.
  setInterval(() => {
    if (!enabled || location.href === lastHref) return;
    waits = 0;
    if (E && E.siteOf(location.href)) {
      // The old listing can still be on screen: read only after a pause, so its price is never saved for the new one.
      lastHref = location.href;
      if (panel) panel.destroy();
      panel = null; current = null;
    } else run();
    setTimeout(() => { if (enabled) run(); }, 1500);
  }, 1000);
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'goingrate:ping' || sender.id !== chrome.runtime.id) return false;
      if (!listingId(location.href)) return false;
      sendResponse({ page: 'listing', enabled: !!enabled });
      return false;
    });
  } catch { /* no runtime */ }
  if (W) W.onChange(() => refreshWatch());
  function apply(s) { 
    const on = s.enabled && s.agreed;
    const other = P.choose(s);   // another language: draw the panel again
    if (on === enabled && !(other && on)) return;
    enabled = on;
    if (other && panel) { panel.destroy(); panel = null; current = null; }
    run();
  }
  S.onChange(apply);
  S.get().then(apply);
  globalThis.GoingRateSpain = { extract, typeOf, regionOf, cityOf, countryOf, trendNote, costsNote, abroadAmounts };
})();
