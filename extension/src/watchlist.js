// Going Rate watchlist: listings the user chose to keep an eye on, saved ONLY in this browser
// (chrome.storage.local: not synced). Only "Refresh going rates" on the watchlist page sends anything: the
// allow-listed facts of the saved Belgian listings, to score them again. Each entry keeps the facts shown at the
// moment of saving plus the prices seen on later visits to that same listing, so the user can see
// price changes. Nothing is fetched in the background: prices update only when the user opens the
// listing again (or a search page that shows it). Used by both content scripts, the popup and the
// watchlist page.
(function (root) {
  'use strict';

  const KEY = 'watchlist';
  const MAX_ENTRIES = 200;
  const MAX_HISTORY = 24;
  const MAX_NOTE = 300;
  const SITES = { immoweb: /^https:\/\/www\.immoweb\.be\//i,
    // The other Belgian sites (belgium.js)
    immoscoop: /^https:\/\/www\.immoscoop\.be\//i, biddit: /^https:\/\/www\.biddit\.be\//i, immonotaris: /^https:\/\/immo\.nota(?:ris|ire)\.be\//i,
    realo: /^https:\/\/www\.realo\.be\//i, era: /^https:\/\/www\.era\.be\//i, century21: /^https:\/\/www\.century21\.be\//i, trevi: /^https:\/\/www\.trevi\.be\//i,
    idealista: /^https:\/\/www\.idealista\.com\/(?:[a-z]{2}\/)?inmueble\//i, fotocasa: /^https:\/\/www\.fotocasa\.es\/[a-z]{2}\/(?:comprar|buy)\//i,
    idealistait: /^https:\/\/www\.idealista\.it\/(?:[a-z]{2}\/)?immobile\//i, immobiliare: /^https:\/\/www\.immobiliare\.it\/(?:[a-z]{2}\/)?annunci\//i,
    zimmo: /^https:\/\/www\.zimmo\.be\/international\//i,
    bienici: /^https:\/\/www\.bienici\.com\/annonce\/vente\//i, imovirtual: /^https:\/\/www\.imovirtual\.com\/(?:[a-z]{2}\/)?anuncio\//i,
    idealistapt: /^https:\/\/www\.idealista\.pt\/(?:[a-z]{2}\/)?imovel\//i, funda: /^https:\/\/www\.funda\.nl\/(?:en\/)?detail\/koop\//i,
    athome: /^https:\/\/www\.athome\.lu\/[^?#]*id-\d+\.html/i, daft: /^https:\/\/www\.daft\.ie\/for-sale\//i,
    scoutde: /^https:\/\/www\.immobilienscout24\.de\/expose\//i, scoutat: /^https:\/\/www\.immobilienscout24\.at\/expose\//i,
    spitogatos: /^https:\/\/www\.spitogatos\.gr\/(?:en\/property|aggelia)\//i, imot: /^https:\/\/www\.imot\.bg\/obiava-/i,
    kyero: /^https:\/\/www\.kyero\.com\/[a-z]{2}\/property\/\d/i, crozilla: /^https:\/\/www\.crozilla\.com\/(?:[a-z]{2}\/)?nekretnina\//i,
    nehnutelnosti: /^https:\/\/www\.nehnutelnosti\.sk\/detail\//i, etuovi: /^https:\/\/www\.etuovi\.com\/kohde\//i,
    kvee: /^https:\/\/www\.kv\.ee\/(?:(?:en|ru)\/)?(?:[^/?#]*-)?\d{6,8}(?:[?#]|$)/i, sscom: /^https:\/\/www\.ss\.com\/msg\/(?:en|lv|ru)\/real-estate\//i,
    buysellcyprus: /^https:\/\/www\.buysellcyprus\.com\/property-for-sale\//i, propertymarket: /^https:\/\/www\.propertymarket\.com\.mt\/view\//i };
  const COUNTRIES = ['BE', 'ES', 'IT', 'FR', 'PT', 'NL', 'LU', 'IE', 'DE', 'AT', 'GR', 'BG', 'HR', 'SK', 'FI', 'EE', 'LV', 'CY', 'MT'];

  function area() {
    try { return (root.chrome && chrome.storage && chrome.storage.local) || null; } catch { return null; }
  }

  const str = (v, n) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, n) : null);
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const pos = v => { const n = num(v); return n !== null && n > 0 ? n : null; };
  const BANDS = ['under', 'fair', 'over', 'not_comparable'];
  // Type labels from i18n.js when it is loaded (not in the background worker).
  const label = (key, fallback) => (root.GoingRateI18n ? root.GoingRateI18n.t(`type.${key}`) : fallback);

  // A listing URL without query string or hash, only for the sites the extension knows.
  function cleanUrl(href) {
    let u;
    try { u = new URL(href); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    const site = Object.keys(SITES).find(k => SITES[k].test(u.href));
    if (!site) return null;
    return { site, url: `${u.origin}${u.pathname}` };
  }

  // The cost estimate as shown at the moment of saving (figures only, from the Going Rate API answer):
  // all-in total, own money at signing, monthly cost, the mortgage rate of that day and every cost line.
  const EST_KEYS = ['mortgage_duty', 'mortgage_deed', 'renovation', 'energy', 'property_tax', 'mortgage_payment', 'home_insurance', 'loan_insurance'];
  const EST_PERIODS = ['once', 'within_6_years', 'year', 'month'];
  function sanitizeEstimate(x) {
    if (!x || typeof x !== 'object') return null;
    const items = (Array.isArray(x.items) ? x.items : [])
      .filter(i => i && EST_KEYS.includes(i.key) && EST_PERIODS.includes(i.period) && num(i.amount) !== null)
      .slice(0, EST_KEYS.length)
      .map(i => ({ key: i.key, period: i.period, amount: num(i.amount) }));
    const est = {
      at: str(x.at, 30), price: pos(x.price), duties: num(x.duties), notary: num(x.notary), rate: num(x.rate),
      all_in: pos(x.all_in), per_m2: pos(x.per_m2), cash_needed: num(x.cash_needed), loan: num(x.loan),
      once_total: num(x.once_total), yearly_total: num(x.yearly_total), monthly_total: num(x.monthly_total),
      rate_pct: num(x.rate_pct), rate_period: str(x.rate_period, 10), years: num(x.years), items,
      country: COUNTRIES.includes(x.country) ? x.country : 'BE',
      indicative: x.indicative === true,
    };
    // Abroad there is no all-in total (taxes without amounts): repayment and insurance only.
    return est.at && (est.all_in || (est.country !== 'BE' && est.monthly_total !== null)) ? est : null;
  }

  // Build that snapshot from an /api/score answer; null when it has no cost estimate.
  function estimateFrom(d, at) {
    const c = d && d.costs, x = c && c.extra, a = x && x.all_in;
    if (!a || !Array.isArray(c.scenarios)) return null;
    const sc = c.scenarios.find(s => s.key === a.scenario) || {};
    const pay = (x.items || []).find(i => i && i.key === 'mortgage_payment') || {};
    return sanitizeEstimate({
      at, price: c.price, duties: sc.duties, notary: sc.notary && sc.notary.total, rate: sc.rate,
      all_in: a.total, per_m2: a.per_m2, cash_needed: a.cash_needed, loan: a.loan,
      once_total: x.once_total, yearly_total: x.yearly_total, monthly_total: x.monthly_total,
      rate_pct: pay.rate_pct, rate_period: pay.rate_period, years: pay.years, items: x.items, country: 'BE',
      // Insurance lines are averages and risk premiums, not offers: the estimate is then indicative.
      indicative: (x.items || []).some(i => i && (i.key === 'home_insurance' || i.key === 'loan_insurance')),
    });
  }

  // Keep only known fields with sane values: the storage never holds page HTML or free page text
  // beyond a short title and locality.
  function sanitize(e) {
    if (!e || typeof e !== 'object') return null;
    const loc = cleanUrl(e.url);
    const id = str(e.id, 80);
    if (!loc || !id) return null;
    const history = (Array.isArray(e.history) ? e.history : [])
      .map(p => ({ at: str(p && p.at, 30), price: pos(p && p.price) }))
      .filter(p => p.at && p.price)
      .slice(-MAX_HISTORY);
    const score = e.score && typeof e.score === 'object' ? {
      band: BANDS.includes(e.score.band) ? e.score.band : 'not_comparable',
      score: num(e.score.score),
      expected_price: pos(e.score.expected_price),
      municipality: str(e.score.municipality, 80),
      nis: typeof e.score.nis === 'string' && /^\d{5}$/.test(e.score.nis) ? e.score.nis : null,
      at: str(e.score.at, 30),
    } : null;
    const facts = {};
    if (e.facts && typeof e.facts === 'object' && root.GoingRateExtract) {
      Object.assign(facts, root.GoingRateExtract.toRequest(e.facts));
    }
    return {
      id,
      site: loc.site,
      url: loc.url,
      title: str(e.title, 120) || label('listing', 'Listing'),
      property_type: str(e.property_type, 20),
      postcode: str(e.postcode, 12),
      locality: str(e.locality, 80),
      living_area: pos(e.living_area),
      plot_area: pos(e.plot_area),
      epc: str(e.epc, 4),
      saved_at: str(e.saved_at, 30) || new Date().toISOString(),
      saved_price: pos(e.saved_price),
      price: pos(e.price),
      seen_at: str(e.seen_at, 30),
      gone: e.gone === true,
      history,
      score,
      facts,
      estimate: sanitizeEstimate(e.estimate),
      note: str(e.note, MAX_NOTE) || '',
    };
  }

  function readAll() {
    const s = area();
    if (!s) return Promise.resolve([]);
    return new Promise(resolve => {
      try {
        s.get({ [KEY]: [] }, v => {
          let err = null;
          try { err = chrome.runtime.lastError; } catch { /* context gone */ }
          const list = !err && v && Array.isArray(v[KEY]) ? v[KEY] : [];
          resolve(list.map(sanitize).filter(Boolean));
        });
      } catch { resolve([]); }
    });
  }

  function writeAll(list) {
    const s = area();
    if (!s) return Promise.resolve(false);
    const clean = list.map(sanitize).filter(Boolean).slice(0, MAX_ENTRIES);
    return new Promise(resolve => {
      try {
        s.set({ [KEY]: clean }, () => {
          let err = null;
          try { err = chrome.runtime.lastError; } catch { /* context gone */ }
          resolve(!err);
        });
      } catch { resolve(false); }
    });
  }

  // Writes are serialised so two quick clicks (or two tabs in this page) never lose an update.
  let chain = Promise.resolve();
  function mutate(fn) {
    const next = chain.then(async () => {
      const list = await readAll();
      const out = fn(list);
      const result = out && out.result;
      const ok = await writeAll(out ? out.list : list);
      return ok ? result : Promise.reject(new Error('Could not save the watchlist'));
    });
    chain = next.catch(() => {});
    return next;
  }

  const list = () => readAll();
  const get = id => readAll().then(l => l.find(e => e.id === id) || null);

  // Build an entry from what the panel or a search badge knows. `ex` is extract()'s {body}, `data` the
  // API answer (may be null when no score is available).
  function entryFrom({ id, url, title, body, data, now }) {
    const b = body || {};
    const d = data && typeof data === 'object' && data.covered !== false && !data.error ? data : null;
    const at = now || new Date().toISOString();
    const price = pos(b.asking_price);
    return {
      id, url, title,
      property_type: b.property_type, postcode: b.postcode, locality: b.locality,
      living_area: b.living_area, plot_area: b.plot_area, epc: b.epc,
      saved_at: at, saved_price: price, price, seen_at: at,
      history: price ? [{ at, price }] : [],
      score: d ? { band: d.band, score: d.score, expected_price: d.expected_price,
        municipality: d.municipality && d.municipality.name, nis: d.municipality && d.municipality.nis, at } : null,
      facts: b,
      estimate: estimateFrom(d, at),
    };
  }

  function add(entry) {
    const e = sanitize(entry);
    if (!e) return Promise.reject(new Error('This listing cannot be saved'));
    return mutate(l => {
      const rest = l.filter(x => x.id !== e.id);
      if (rest.length >= MAX_ENTRIES) return { list: l, result: { added: false, full: true } };
      return { list: [e, ...rest], result: { added: true, entry: e } };
    });
  }

  const remove = id => mutate(l => ({ list: l.filter(x => x.id !== id), result: true }));
  const clear = () => mutate(() => ({ list: [], result: true }));

  function setNote(id, note) {
    return mutate(l => ({ list: l.map(x => (x.id === id ? Object.assign({}, x, { note: str(note, MAX_NOTE) || '' }) : x)), result: true }));
  }

  // The user opened this listing again (or saw it in search results): record its current price and
  // score. Only for entries already on the list; returns the updated entry, or null.
  function observe(id, { body, data, gone, now } = {}) {
    return mutate(l => {
      const i = l.findIndex(x => x.id === id);
      if (i < 0) return { list: l, result: null };
      const at = now || new Date().toISOString();
      const e = Object.assign({}, l[i], { seen_at: at, gone: gone === true });
      const price = body ? pos(body.asking_price) : null;
      if (price) {
        const last = e.history.length ? e.history[e.history.length - 1].price : null;
        if (last !== price) e.history = [...e.history, { at, price }].slice(-MAX_HISTORY);
        e.price = price;
        if (body) e.facts = body;
      }
      const d = data && typeof data === 'object' && data.covered !== false && !data.error ? data : null;
      if (d) e.score = { band: d.band, score: d.score, expected_price: d.expected_price,
        municipality: d.municipality && d.municipality.name, nis: d.municipality && d.municipality.nis, at };
      // The saved estimate stays as it was; it is only added, or completed when it had no monthly repayment yet.
      if (d && (!e.estimate || e.estimate.monthly_total === null)) e.estimate = estimateFrom(d, at) || e.estimate;
      const next = l.slice();
      next[i] = e;
      return { list: next, result: sanitize(e) };
    });
  }

  // A short title built from the facts only (never from the page's own free text), in the language of
  // the page where the listing was saved.
  const TYPE_LABEL = { house: 'House', apartment: 'Apartment', land: 'Building land', other: 'Property' };
  function titleFor(body) {
    const b = body || {};
    const where = [str(b.locality, 60), str(b.postcode, 12) ? `(${b.postcode})` : null].filter(Boolean).join(' ');
    const type = TYPE_LABEL[b.property_type] ? b.property_type : 'other';
    return [label(type, TYPE_LABEL[type]), where].filter(Boolean).join(' · ');
  }
  const idFor = (site, listingId) => (listingId ? `${site}:${String(listingId).slice(0, 60)}` : null);

  // Price change since saving: {from, to, diff, pct} or null when unchanged/unknown.
  function priceChange(e) {
    if (!e || !e.saved_price || !e.price || e.saved_price === e.price) return null;
    return { from: e.saved_price, to: e.price, diff: e.price - e.saved_price, pct: (e.price - e.saved_price) / e.saved_price };
  }

  function onChange(cb) {
    try {
      chrome.storage.onChanged.addListener((changes, name) => {
        if (name !== 'local' || !(KEY in changes)) return;
        const v = changes[KEY].newValue;
        cb((Array.isArray(v) ? v : []).map(sanitize).filter(Boolean));
      });
    } catch { /* no storage: nothing to watch */ }
  }

  // CSV for spreadsheets. Cells that start with = + - @ are prefixed so a spreadsheet never runs them.
  function toCSV(entries) {
    const cols = ['title', 'locality', 'postcode', 'property_type', 'living_area', 'plot_area', 'epc',
      'saved_price', 'price', 'change_pct', 'going_rate', 'score_band', 'under_going_rate_pct', 'saved_at', 'seen_at',
      'all_in', 'cash_needed', 'monthly_cost', 'mortgage_rate_pct', 'estimate_at', 'note', 'url'];
    const cell = v => {
      if (v === null || v === undefined) return '';
      let s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = entries.map(e => {
      const ch = priceChange(e);
      const x = e.estimate;
      return [e.title, e.locality, e.postcode, e.property_type, e.living_area, e.plot_area, e.epc,
        e.saved_price, e.price, ch ? (ch.pct * 100).toFixed(1) : '',
        e.score && e.score.expected_price, e.score && e.score.band,
        e.score && e.score.score != null ? (e.score.score * 100).toFixed(1) : '',
        e.saved_at, e.seen_at, x && x.all_in, x && x.cash_needed, x && x.monthly_total, x && x.rate_pct, x && x.at,
        e.note, e.url].map(cell).join(',');
    });
    return [cols.join(','), ...rows].join('\r\n');
  }

  root.GoingRateWatchlist = { KEY, titleFor, idFor, MAX_ENTRIES, MAX_NOTE, cleanUrl, sanitize, sanitizeEstimate, entryFrom, estimateFrom, list, get, add, remove, clear, setNote, observe, priceChange, onChange, toCSV };
})(typeof globalThis !== 'undefined' ? globalThis : this);
