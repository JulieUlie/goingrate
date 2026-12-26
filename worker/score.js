// Going Rate deal score in plain JavaScript: a line-by-line port of backend/goingrate/scoring
// (score.py, flags.py, costs.py, hedonic.py) so the Worker can score any property on request.
// The Python code stays the source of truth; tests/score.spec.ts checks this port against
// tests/fixtures/parity.json (listings scored by Python). Numbers come from model.json
// (meta.method + the rolled-forward baselines per municipality); only texts live here.
// Pure ES module, no dependencies, no I/O: a score costs well under a millisecond of CPU.

const UNBUILDABLE_ZONES = {
  agricultural: 'agricultural area',
  forest: 'forest area',
  nature: 'nature area',
  park: 'park area',
  recreation: 'recreation area',
  industrial: 'business or industrial area',
  community: 'area for public facilities',
  infrastructure: 'infrastructure area',
};
const ZONING_NOTE = 'From the gewestplan/RUP map of Departement Omgeving; informative, not legally binding.';
const PRIORITY = ['scam', 'zoning', 'ownership', 'regulated', 'forced_sale', 'flood', 'flood_score', 'renovation', 'auction',
  'low_price', 'public_sale', 'deadline', 'vacancy', 'epc'];
const LEVEL_ORDER = { info: 0, low: 1, medium: 2, high: 3 };
const BIDDIT_PHASES = ['announced', 'bidding', 'closed'];   // phases of a notarial online auction (Biddit)
const SCAM_WORDS = /whats\s?app|western union|moneygram|deposit before|voorschot|crypto|abroad|buitenland/i;
const REF_PLOT = 400.0;                       // hedonic.REF_PLOT, used when a key has no typical plot
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86400000;

// Python's round(): correctly rounded on the exact binary value, ties to even.
export function pyRound(x, nd = 0) {
  if (!Number.isFinite(x)) return x;
  const ax = Math.abs(x);
  let r = Number(ax.toFixed(nd));                      // exact value, ties away from zero
  const exact = ax.toFixed(Math.min(100, nd + 60));    // enough digits to see a true tie
  const dot = exact.indexOf('.');
  const tail = exact.slice(dot + 1 + nd);
  if (/^50*$/.test(tail)) {
    const kept = exact.slice(0, nd ? dot + 1 + nd : dot);
    if (Number(kept[kept.length - 1]) % 2 === 0) r = Number(kept);
  }
  return x < 0 ? -r : r;
}

// ---------------------------------------------------------------- dates
// Deadlines arrive as ISO strings. Like the Python adapters, a time without an offset is read
// as UTC and a bare date as 23:59 UTC. The wall time is kept for the texts (Python formats the
// datetime in its own offset).
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

export function parseDeadline(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    return { ms, y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
  }
  const m = ISO.exec(String(value).trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dateOnly = m[4] === undefined;
  const h = dateOnly ? 23 : +m[4], mi = dateOnly ? 59 : +m[5], s = m[6] ? +m[6] : 0;
  const frac = m[7] ? Number('0.' + m[7]) * 1000 : 0;
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null;
  const local = Date.UTC(y, mo - 1, d, h, mi, s);
  if (new Date(local).getUTCDate() !== d) return null;            // 31 Feb and friends
  let offMin = 0;
  const tz = m[8];
  if (tz && tz.toUpperCase() !== 'Z') {
    const sign = tz[0] === '-' ? -1 : 1;
    const digits = tz.slice(1).replace(':', '');
    offMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || 0));
  }
  return { ms: local - offMin * 60000 + frac, y, mo, d, h, mi };
}

// flanders, brussels or wallonia, from the first digits of the NIS code (geo.py region_of).
export const regionOf = nis => (/^21/.test(nis) ? 'brussels' : /^(25|[5689])/.test(nis) ? 'wallonia' : 'flanders');

const pad = n => String(n).padStart(2, '0');
const fmtDate = t => `${pad(t.d)} ${MONTHS[t.mo - 1]} ${t.y}`;                // %d %b %Y
const fmtDateTime = t => `${fmtDate(t)} ${pad(t.h)}:${pad(t.mi)}`;          // %d %b %Y %H:%M
const nowMs = now => (typeof now === 'number' ? now : (parseDeadline(now)?.ms ?? Date.now()));

// ---------------------------------------------------------------- hedonic.py
export function ageBand(year) {
  if (year === null || year === undefined) return null;
  if (year < 1946) return '<1946';
  if (year <= 1970) return '1946-1970';
  if (year <= 1990) return '1971-1990';
  if (year <= 2005) return '1991-2005';
  if (year <= 2015) return '2006-2015';
  return '>2015';
}

function adjustment(ptype, area, epc, buildYear, plot, coefs, refArea, refPlot) {
  const parts = {};
  parts.size = Math.exp(coefs.size[ptype] * Math.log(area / refArea));
  if (ptype !== 'land') {
    if (epc != null && Object.prototype.hasOwnProperty.call(coefs.epc, epc)) parts.epc = Math.exp(coefs.epc[epc]);
    const band = ageBand(buildYear);
    if (band) parts.age = Math.exp(coefs.age[band]);
  }
  if (ptype === 'house' && plot) parts.plot = Math.exp(coefs.plot * Math.log(plot / (refPlot || REF_PLOT)));
  let factor = 1.0;
  const rounded = {};
  for (const [k, v] of Object.entries(parts)) { factor *= v; rounded[k] = pyRound(v, 4); }
  return { factor, parts: rounded };
}

// ---------------------------------------------------------------- costs.py
function notaryFee(price, scale, rules, scales = rules.notary_scale, breaks = rules.breaks) {
  const sc = scales[scale];
  let fee = sc.fixed, lower = 0.0;
  const n = Math.min(breaks.length, sc.rates.length);
  for (let i = 0; i < n; i++) {
    const upper = breaks[i], rate = sc.rates[i];
    const top = upper === null ? price : Math.min(price, upper);
    if (top > lower) fee += (top - lower) * rate;
    if (upper === null || price <= upper) break;
    lower = upper;
  }
  return fee;
}

function notaryCosts(price, scale, rules) {
  const fee = notaryFee(price, scale, rules);
  const admin = rules.notary_admin_costs;
  const vat = (fee + admin) * rules.vat;
  const parts = { fee: pyRound(fee), admin: pyRound(admin), vat: pyRound(vat), disbursements: pyRound(rules.disbursements_estimate) };
  return { scale, ...parts, total: parts.fee + parts.admin + parts.vat + parts.disbursements };
}

// 2 % for sales agreements before 1 Jan 2027, 3 % from then on (announced, SP 26021).
function ownHomeRate(today, rules) {
  if (today && today >= rules.own_home_2027_from) return rules.duties_own_home_2027;
  return rules.duties_own_home;
}

const pctText = rate => `${pyRound(rate * 100, 4)} %`;
// Wallonia and Brussels: [key, label, notary scale, rate, duty-free part] rows and the note under them.
function regionalScenarios(price, propertyType, region, r) {
  const std = r.duties_standard;
  const rows = [['duties_standard', `Standard rate (${pctText(std)})`, 'J', std, 0]];
  if (region === 'wallonia') {
    rows.push(['duties_own_home', `Only own home (${pctText(r.duties_own_home)})`, 'Jbis', r.duties_own_home, 0]);
    return [rows, 'Estimate. The 3 % rate needs conditions (only home, full ownership, live there for 3 years); it also '
      + 'covers building land for that home. New builds pay VAT instead.'];
  }
  const [free, limit] = r.abatement[propertyType === 'land' ? 'land' : 'home'];
  const eur = n => `€${n.toLocaleString('en-US')}`;
  if (price <= limit) rows.push(['duties_own_home', `Own home (${pctText(std)}, first ${eur(free)} free)`, 'Jbis', std, free]);
  return [rows, `Estimate. In Brussels the first ${eur(free)} is free of duty for your own home, up to a price of ${eur(limit)} `
    + 'and with conditions (only home, live there). New builds pay VAT instead.'];
}

export function totalCost(price, propertyType, saleType = 'private', statedPct = null, rules, today = null, region = 'flanders') {
  const regional = (rules.regions || {})[region];
  const verified = regional ? rules.regions_verified : rules.verified;
  const standard = regional ? regional.duties_standard : rules.duties_standard;
  const scenarios = [];
  if (statedPct) {
    scenarios.push({ key: 'stated', label: `Cost provision stated by the seller (${pyRound(statedPct * 100)} %)`,
      rate: statedPct, duties: null, notary: null, total: pyRound(price * (1 + statedPct)), extra_pct: statedPct });
  }
  if ((saleType === 'auction' || saleType === 'forced_sale') && !statedPct) {
    const extra = pyRound(price * rules.public_sale_extra);
    scenarios.push({ key: 'public_sale', label: 'Public sale, standard rate', rate: standard,
      duties: null, notary: null, total: pyRound(price + extra), extra_pct: rules.public_sale_extra });
    const note = `Public sales cost more than private ones: roughly 15 % on top at the ${pctText(standard)} rate. `
      + 'The sale conditions give the exact percentage.';
    return { price: pyRound(price), scenarios, note, verified };
  }
  if (regional) {
    const [rows, note] = regionalScenarios(price, propertyType, region, regional);
    for (const [key, label, scale, rate, free] of rows) {
      const notary = notaryCosts(price, scale, rules);
      const duties = pyRound(Math.max(0, price - free) * rate);
      scenarios.push({ key, label, rate, duties, notary, total: pyRound(price + duties + notary.total),
        extra_pct: pyRound((duties + notary.total) / price, 4) });
    }
    return { price: pyRound(price), scenarios, note, verified };
  }
  const own = ownHomeRate(today, rules);
  for (const [key, label, scale, rate] of [['duties_standard', 'Standard rate (12 %)', 'J', rules.duties_standard],
    ['duties_own_home', `Only own home (${pyRound(own * 100)} %)`, 'Jbis', own]]) {
    if (key === 'duties_own_home' && propertyType === 'land') continue;   // building land never gets the reduced rate
    const notary = notaryCosts(price, scale, rules);
    const duties = pyRound(price * rate);
    scenarios.push({ key, label, rate, duties, notary, total: pyRound(price + duties + notary.total),
      extra_pct: pyRound((duties + notary.total) / price, 4) });
  }
  let note = own === rules.duties_own_home
    ? 'Estimate. The 2 % rate needs conditions (only home, full ownership, live there). Sales agreements '
      + 'signed from 1 Jan 2027 are announced to pay 3 %. New builds pay VAT instead.'
    : 'Estimate. The own-home rate is 3 % for sales agreements from 1 Jan 2027 (2 % if signed before) and '
      + 'needs conditions (only home, full ownership, live there). New builds pay VAT instead.';
  if (propertyType === 'land') note = 'Estimate. Building land always pays 12 %; the reduced rate does not apply.';
  return { price: pyRound(price), scenarios, note, verified: rules.verified };
}

const HEATING_FUEL = { gas: 'gas', electric: 'electricity', heat_pump: 'electricity' };
const RENOVATE_CONDITIONS = ['to_renovate', 'to_restore'];
const fixed = (x, nd) => pyRound(x, nd).toFixed(nd);

// Costs beyond duties and notary, scaled by the property's own facts (costs.py extra_costs).
export function extraCosts(propertyType, price, livingArea, facades, epc, epcKwhM2, heating, condition, rules, region = 'flanders') {
  const items = [];
  const loan = price * rules.mortgage_ltv;
  const secured = loan * (1 + rules.mortgage_accessories);
  items.push({ key: 'mortgage_duty', period: 'once', amount: pyRound(secured * rules.mortgage_duty),
    loan: pyRound(loan), ltv: rules.mortgage_ltv, rate: rules.mortgage_duty,
    label: 'Mortgage registration duty (1 %)',
    basis: `On a loan of ${fixed(rules.mortgage_ltv * 100, 0)} % of the price plus `
      + `${fixed(rules.mortgage_accessories * 100, 0)} % accessories. Skip it if you pay cash.` });
  const scale = propertyType === 'land' ? 'G' : 'Gbis';
  const fee = notaryFee(loan, scale, null, rules.credit_scale, rules.credit_breaks);
  const admin = rules.credit_admin;
  const parts = { fee: pyRound(fee), admin: pyRound(admin), vat: pyRound((fee + admin) * rules.vat),
    mortgage_fee: pyRound(secured * rules.mortgage_fee), disbursements: pyRound(rules.credit_disbursements) };
  items.push({ key: 'mortgage_deed', period: 'once',
    amount: parts.fee + parts.admin + parts.vat + parts.mortgage_fee + parts.disbursements, scale, ...parts,
    label: 'Mortgage deed: notary, mortgage fee (0.3 %) and VAT',
    basis: `Notary scale ${scale.replace('bis', ' bis')} on the loan, admin EUR ${fixed(admin, 0)}, 21 % VAT, `
      + `0.3 % mortgage fee on the inscribed sum, EUR ${fixed(rules.credit_disbursements, 0)} third parties.` });
  const area = (propertyType === 'house' || propertyType === 'apartment') && livingArea && livingArea > 0 ? livingArea : null;
  if (area && region === 'flanders' && rules.renovation_labels.includes(epc)) {   // a Flemish duty
    const k = propertyType === 'apartment' ? 'apartment' : (facades === 2 ? 'house_23' : 'house_4');
    const perM2 = pyRound(rules.renovation_m2[k] * (1 + rules.renovation_vat), 2);
    items.push({ key: 'renovation', period: 'within_6_years', amount: pyRound(perM2 * area),
      per_m2: perM2, area, epc, model: k,
      label: `Renovation to EPC D (required within 6 years, from ${epc})`,
      basis: `EUR ${fixed(perM2, 0)}/m2 x ${fixed(area, 0)} m2 living area, incl. 6 % VAT `
        + `(${rules.renovation_source}, figures for label F).` });
  }
  const fuel = heating == null ? 'gas' : HEATING_FUEL[heating];
  const bands = (rules.epc_kwh_m2_regions || {})[region] || rules.epc_kwh_m2;
  let kwhM2 = null, kwhSource = null;
  if (epcKwhM2 !== null && epcKwhM2 !== undefined) { kwhM2 = Math.max(0, Number(epcKwhM2)); kwhSource = 'listing'; }
  else if (epc && Object.prototype.hasOwnProperty.call(bands, epc)) { kwhM2 = bands[epc]; kwhSource = 'label'; }
  if (area && fuel && kwhM2 !== null) {
    const finalKwh = kwhM2 * area / rules.primary_factor[fuel];
    const priceKwh = rules.energy_price[fuel];
    items.push({ key: 'energy', period: 'year', amount: pyRound(finalKwh * priceKwh),
      kwh_m2: pyRound(kwhM2), kwh_source: kwhSource, epc, area, fuel,
      fuel_assumed: heating == null, price_kwh: priceKwh,
      label: 'Energy for heating and hot water (per year)',
      basis: `${fixed(kwhM2, 0)} kWh/m2 (${kwhSource === 'listing' ? 'EPC figure' : `middle of label ${epc}`})`
        + ` x ${fixed(area, 0)} m2, ${fuel}${heating == null ? ' (assumed)' : ''} at `
        + `EUR ${fixed(priceKwh, 3)}/kWh (${rules.energy_source}). Theoretical EPC use.` });
  }
  const once = items.filter(i => i.period !== 'year').reduce((a, i) => a + i.amount, 0);
  const yearly = items.filter(i => i.period === 'year').reduce((a, i) => a + i.amount, 0);
  const notIncluded = ['property_tax', 'upkeep', 'insurance'];
  if (RENOVATE_CONDITIONS.includes(condition)) notIncluded.unshift('general_renovation');
  return { items, once_total: once, yearly_total: yearly, not_included: notIncluded };
}

// Price + duties/notary (own-home scenario if there is one) + one-off extra costs.
function allIn(costs, extra, area) {
  if (!costs.scenarios.length) return null;
  const sc = costs.scenarios.find(s => s.key === 'duties_own_home') || costs.scenarios[0];
  const total = sc.total + extra.once_total;
  const loan = (extra.items.find(i => i.key === 'mortgage_duty') || {}).loan || 0;
  const deed = extra.items.filter(i => i.period === 'once').reduce((a, i) => a + i.amount, 0);
  return { scenario: sc.key, total, per_m2: area ? pyRound(total / area) : null,
    loan, cash_needed: sc.total - loan + deed };   // own money at signing: price not borrowed + all costs
}

// ---------------------------------------------------------------- flags.py
// Wallonia and Brussels have no renovation duty for buyers like the Flemish one (checked 26 Dec 2026).
const EPC_PLANS = {
  wallonia: 'Wallonia has no renovation duty for buyers yet, but plans one for homes bought from 2028. Budget for the works.',
  brussels: 'Brussels wants every home at label E or better by 2033. Budget for the works.',
};
const areaOf = l => (l.property_type === 'land' ? l.plot_area : l.living_area);
const unbuildable = z => typeof z === 'string' && Object.prototype.hasOwnProperty.call(UNBUILDABLE_ZONES, z);
const isPlotOnly = l =>Boolean(l.property_type === 'house' && !l.living_area && l.plot_area);

export function comparability(l) {
  if (l.property_type === 'other') return 'No going rate for this type (offices, shops, schools or other special property).';
  if (l.price_kind === 'regulated') return 'Social or affordable-housing sale with buyer conditions and a regulated price: not comparable with market sales.';
  const area = areaOf(l);
  if ((area === null || area === undefined || area <= 0) && !isPlotOnly(l)) return 'Area unknown, so there is no price per m2 to compare.';
  if (l.ownership === 'bare') return 'Bare ownership only (naakte eigendom): someone else keeps the use, so the price is not a full-ownership price.';
  if (l.ownership === 'leasehold') return 'Leasehold or building right (erfpacht/opstal): not comparable with full ownership.';
  if (l.property_type === 'land' && unbuildable(l.zoning)) return `Zoned as ${UNBUILDABLE_ZONES[l.zoning]}: building-land prices do not apply.`;
  // A starting price is never a selling price, whatever the sale type (Immoweb interactive sales
  // are listed as private sales with a starting price).
  if (l.price_kind === 'starting_bid'
      || (l.sale_type === 'auction' && ['announced', 'bidding', null, undefined].includes(l.auction_phase))) {
    return 'Starting price of a public sale or auction, not a selling price: bidding usually ends higher.';
  }
  if (l.price_kind === 'minimum_bid') return 'Minimum bid of a government sale, not a selling price: bidding starts here and usually ends well above it.';
  return null;
}

export function riskFlags(l, score, confidence, fallback, now) {
  const tNow = nowMs(now);
  const flags = [];
  const add = (code, level, title, detail) => flags.push({ code, level, title, detail });
  const deadline = parseDeadline(l.deadline);
  const region = regionOf(l.nis);

  // --- zoning
  const zoneLabel = l.zoning_name ? ` (${l.zoning_name})` : '';
  if (unbuildable(l.zoning)) {
    const zone = UNBUILDABLE_ZONES[l.zoning];
    if (l.property_type === 'land') {
      add('zoning', 'high', 'Not building land',
        `The plot lies in ${zone}${zoneLabel}. You cannot build a home on it. ${ZONING_NOTE}`);
    } else {
      add('zoning', 'medium', 'Home outside a residential zone',
        `The building lies in ${zone}${zoneLabel}, so it is 'zonevreemd': extensions and rebuilding `
        + `are restricted. ${ZONING_NOTE}`);
    }
  } else if (l.zoning === 'other') {
    add('zoning', 'medium', 'Special zoning', `Zone: ${l.zoning_name || 'unknown'}. Read the plan's rules. ${ZONING_NOTE}`);
  } else if (l.zoning === null || l.zoning === undefined) {
    add('zoning', 'medium', 'Zoning not checked', 'Look up the zoning plan before relying on building rights.');
  }

  // --- flood: VMM map at the location, and the seller's watertoets scores (A lowest, D highest)
  const kinds = { river: 'rivers', rain: 'heavy rain', sea: 'the sea' };
  if (l.flood_zone) {
    const hits = l.flood_zone.split(',').map(k => kinds[k] ?? k);
    add('flood', l.flood_zone.includes('sea') || hits.length > 1 ? 'high' : 'medium', 'In a flood-prone area',
      `The VMM flood map marks this spot as flood-prone from ${hits.join(', ')}. `
      + 'Ask for the flood report (P- and G-score), check insurance and past floods.');
  }
  const scores = [l.flood_p, l.flood_g].filter(Boolean);
  const worst = scores.length ? scores.reduce((a, b) => (b > a ? b : a)) : null;
  if (worst === 'C' || worst === 'D') {
    add('flood_score', worst === 'D' ? 'high' : 'medium', `Flood score ${worst}`,
      `Parcel score ${l.flood_p || '-'}, building score ${l.flood_g || '-'}.`);
  } else if (worst === null && !l.flood_zone) {
    if (region === 'flanders') add('flood', 'low', 'Flood scores not given', 'Every listing must state the P-score (and G-score); ask for them.');
    else add('flood', 'low', 'Flood risk not checked', 'Look up the address on the regional flood map and ask about past floods.');
  }

  // --- EPC and renovation obligation (residential only)
  if (l.property_type !== 'land') {
    const epc = l.epc ?? null;
    if (epc === null) {
      add('epc', 'medium', 'No EPC label', 'Every listing must show the EPC label. Ask for it before you bid.');
    } else if (region !== 'flanders' && (epc === 'E' || epc === 'F' || epc === 'G')) {
      add('epc', epc === 'E' ? 'low' : 'medium', `Poor energy label (EPC ${epc})`, EPC_PLANS[region]);
    } else if (epc === 'E' || epc === 'F' || epc === 'G') {
      add('renovation', 'high', `Renovation obligation (EPC ${epc})`,
        'A buyer of a home with label E or F must renovate it to label D or better within 6 years of the deed (fines of €500–5,000).');
    } else if (epc === 'D' && region === 'flanders') {
      add('epc', 'low', 'EPC D', 'No renovation obligation, but energy costs are above average.');
    }
    if (l.build_year && l.build_year < 1946 && (epc === null || epc === 'E' || epc === 'F' || epc === 'G')) {
      add('age', 'low', `Built in ${l.build_year}`, 'Budget for roof, wiring and asbestos checks.');
    }
  }

  // --- sale type and deadline
  const days = deadline ? (deadline.ms - tNow) / DAY_MS : null;
  if (l.sale_type === 'auction') {
    let when = '';
    if (deadline) {
      when = ` Bidding ends ${fmtDateTime(deadline)}` + (days >= 0 ? ` (in ${pyRound(days)} days).` : ' (closed).');
    }
    if (BIDDIT_PHASES.includes(l.auction_phase)) {
      add('auction', 'medium', `Online auction (${l.auction_phase})`,
        'Notarial online auction: the price shown is the starting bid. Bidding runs 8 days, a late bid '
        + 'extends it by 5 minutes, bids are binding, there is no loan condition and the price is due '
        + 'within about 6 weeks.' + when);
    } else {
      // Phase unknown: could be a notary's room sale or any online auction, so no Biddit rules.
      add('auction', 'medium', 'Public sale',
        'Sold at a public sale (notary or online auction). The price shown is a starting price; the '
        + 'final price is usually higher. Read the sale conditions: bids are binding and costs are '
        + 'higher than for a private sale.' + when);
    }
  } else if (l.sale_type === 'public_sale') {
    let detail = 'Sold by a public body to the highest bidder under its own procedure. '
      + (l.price_kind === 'minimum_bid' ? 'The price shown is the minimum bid; the final price is usually higher. ' : '')
      + 'Bids are written and binding; read the sale conditions.';
    if (deadline) detail += ` Bids close ${fmtDate(deadline)}` + (days >= 0 ? ` (in ${pyRound(days)} days).` : ' (closed).');
    add('public_sale', 'medium', l.price_kind === 'minimum_bid' ? 'Government sale, minimum bid' : 'Government sale', detail);
  } else if (l.sale_type === 'forced_sale') {
    add('forced_sale', 'high', 'Forced sale after seizure',
      'Check the mortgage certificate for liens and whether occupants must leave.');
  }
  if (deadline && l.sale_type !== 'auction' && days >= 0 && days <= 14) {
    add('deadline', 'medium', 'Offer deadline soon', `Offers close on ${fmtDate(deadline)}.`);
  }

  if (l.status === 'option') add('option', 'medium', 'Under option', 'Someone holds an option on this property; it may be sold already.');
  if (isPlotOnly(l)) {
    add('living_area', 'low', 'Living area not published',
      'The going rate assumes a typical house in this municipality, adjusted for plot size only. Treat the score as rough.');
  }

  // --- title and ownership
  if (l.ownership === 'bare') {
    add('ownership', 'high', 'Bare ownership only', 'You buy the property without the right to use it until the usufruct ends.');
  } else if (l.ownership === 'leasehold') {
    add('ownership', 'high', 'Leasehold or building right', 'Ownership is limited in time; check the remaining term.');
  }
  if (l.price_kind === 'regulated') {
    add('regulated', 'medium', 'Buyer conditions apply',
      'Sold under social or affordable-housing rules (income, ownership or local-ties conditions). '
      + 'The price is regulated and not a market price.');
  }

  // --- vacancy / neglect register
  if (l.on_vacancy_register) {
    add('vacancy', 'medium', 'On a vacancy or neglect register',
      'Municipal levy until the building is renovated and in use; check the exemption rules for new owners.');
  }

  // --- price signals
  if (score !== null && score >= 0.35 && (l.location_precision === 'municipality' || SCAM_WORDS.test(l.description || ''))) {
    add('scam', 'high', 'Possible scam listing',
      'Far below the going rate and no exact address or unusual payment wording. Never pay before a visit and a notary.');
  } else if (score !== null && score >= 0.20) {
    add('low_price', 'medium', 'Unusually low price',
      'Find out why before you visit: condition, rights of way, occupation, zoning or a typo in the price.');
  }

  // --- data quality
  if (confidence === 'low' || fallback !== 'none') {
    const where = fallback === 'neighbours' ? 'nearby municipalities' : 'the province';
    add('thin_data', 'low', 'Thin price data', fallback !== 'none'
      ? `Few recent sales here; the going rate leans on ${where}.`
      : 'Few recent sales here; treat the score as indicative.');
  }
  if (region !== 'flanders' && score !== null) {
    add('region', 'low', 'Rougher estimate outside Flanders',
      'Prices come from local sales, but the corrections for size, energy label and age were set for Flemish homes.');
  }
  if (l.location_precision !== 'address') {
    add('location', 'low', 'Approximate location', 'The pin shows the street or municipality, not the exact address.');
  }

  const prio = code => { const i = PRIORITY.indexOf(code); return i === -1 ? PRIORITY.length : i; };
  flags.sort((a, b) => (LEVEL_ORDER[b.level] - LEVEL_ORDER[a.level]) || (prio(a.code) - prio(b.code)));   // stable, like Python
  return flags;
}

export function riskLevel(flags) {
  const top = flags.reduce((m, f) => Math.max(m, LEVEL_ORDER[f.level]), 0);
  return top === 3 ? 'high' : top === 2 ? 'medium' : 'low';
}

// ---------------------------------------------------------------- score.py
export function classify(score, confidence, method) {
  const t = method.fair_band[confidence];
  const k = method.strong_multiplier;
  if (score >= t) return ['under', score >= k * t];
  if (score <= -t) return ['over', score <= -k * t];
  return ['fair', false];
}

const muniIndex = new WeakMap();
function municipality(model, nis) {
  let idx = muniIndex.get(model);
  if (!idx) { idx = new Map(model.municipalities.map(m => [m.nis, m])); muniIndex.set(model, idx); }
  return idx.get(nis) || null;
}

function baselineKey(l) {
  if (l.property_type === 'house' && l.facades) return l.facades >= 4 ? 'house_4' : 'house_23';
  return l.property_type;
}

// Listing defaults, as in the Python Listing dataclass.
function withDefaults(listing) {
  return {
    ...listing,
    sale_type: listing.sale_type || 'private',
    ownership: listing.ownership || 'full',
    location_precision: listing.location_precision || 'address',
    description: listing.description || '',
    status: listing.status || 'for_sale',
    price_kind: listing.price_kind || 'asking',
  };
}

/**
 * Score one listing against model.json, like Python Scorer.score(listing, now).to_dict().
 * listing: Listing fields in snake_case (property_type, asking_price, nis, living_area, ...);
 * now: Date, ISO string or epoch ms, the clock for deadline texts.
 */
export function scoreListing(listing, model, now = new Date()) {
  const l = withDefaults(listing);
  const method = model.meta.method;
  const refArea = method.ref_area;
  let key = baselineKey(l);
  const plotOnly = isPlotOnly(l);
  if (plotOnly) key = 'house';                          // facades and living area unknown: typical house
  const muni = municipality(model, l.nis);
  const base = l.property_type === 'other' ? null : (muni && muni[key]) || null;
  let reason = comparability(l);
  const region = regionOf(l.nis);
  let confidence = plotOnly ? 'low' : (base ? base.confidence : 'low');
  if (region !== 'flanders' && confidence === 'high') confidence = 'medium';   // the corrections were set for Flemish homes
  const fallback = base ? base.fallback : 'province';

  let expectedSold = null, expected = null, score = null;
  let explanation = {};
  const area = plotOnly ? refArea[key] : areaOf(l);
  if (base && area) {
    const adj = adjustment(l.property_type, area, l.epc ?? null, l.build_year ?? null, l.plot_area ?? null,
      method.coefficients, refArea[key], method.ref_plot[key]);
    expectedSold = base.price_m2 * area * adj.factor;
    const margin = method.ask_margin[l.property_type] ?? 0.0;
    expected = expectedSold * (1 + margin);
    score = (expected - l.asking_price) / expected;
    explanation = {
      key, source: base.source, unit: base.unit,
      median_price: base.median ?? null, ref_area: refArea[key],
      baseline_m2: base.price_m2, window_end: base.window_end, periods: base.periods,
      quarterly_trend: base.trend, n_local: base.n,
      prior_weight: base.prior_weight, fallback: base.fallback,
      area, area_kind: plotOnly ? 'typical living area (not published)' : l.property_type === 'land' ? 'plot' : 'living',
      adjustments: adj.parts, adjustment_factor: pyRound(adj.factor, 4),
      ask_margin: margin, expected_sold: pyRound(expectedSold),
      asking_m2: plotOnly ? null : pyRound(l.asking_price / area),
      expected_m2: plotOnly ? null : pyRound(expected / area),
    };
  } else if (base === null) {
    reason = reason || (l.property_type === 'land'
      ? 'Statbel publishes no current building-land prices, so there is no going rate for land.'
      : 'No price data for this municipality and type.');
  }

  const flags = riskFlags(l, reason === null ? score : null, confidence, fallback, now);
  let band = 'not_comparable', strong = false;
  if (reason === null && score !== null) [band, strong] = classify(score, confidence, method);
  if (band === 'under' && !flags.some(f => f.level === 'medium' || f.level === 'high')) {
    // Never a bare "bargain": say what was and was not checked.
    flags.push({ code: 'checked', level: 'info', title: 'No issues found in the available data',
      detail: 'Not checked: condition, permits, easements, liens and occupancy. Visit and ask the notary.' });
  }

  // A starting bid understates what you will pay; base the costs on the going rate then.
  // A regulated (social-housing) price is what the buyer pays: costs stay on the asking price.
  const useExpected = band === 'not_comparable' && expected !== null && expected > l.asking_price
    && l.price_kind !== 'regulated'
    && (l.sale_type === 'auction' || l.price_kind === 'minimum_bid' || l.price_kind === 'starting_bid');
  const costPrice = useExpected ? expected : l.asking_price;
  const today = new Date(nowMs(now)).toISOString().slice(0, 10);
  const costs = totalCost(costPrice, l.property_type, l.sale_type, l.cost_pct ?? null, method.costs, today, region);
  costs.basis = useExpected ? 'expected' : 'asking';
  const extra = extraCosts(l.property_type, costPrice, l.living_area ?? null, l.facades ?? null, l.epc ?? null,
    l.epc_kwh_m2 ?? null, l.heating ?? null, l.condition ?? null, method.costs.extra, region);
  extra.all_in = allIn(costs, extra, plotOnly ? null : areaOf(l));
  costs.extra = extra;

  return {
    listing_id: l.id ?? null,
    expected_sold: expectedSold ? pyRound(expectedSold) : null,
    expected_price: expected ? pyRound(expected) : null,
    score: score !== null ? pyRound(score, 4) : null,
    band, strong, comparable_reason: reason, confidence,
    risk_level: riskLevel(flags), flags, costs, explanation,
  };
}
