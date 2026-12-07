/* Going Rate front end: Leaflet map + filters + detail panel, all data from /api. */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const eur = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const int = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 });
  const fmtDate = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isWeb = u => typeof u === 'string' && /^https?:\/\//.test(u);
  // Source ids a listing counts for: its own source plus the sites it is also listed on (merged twins).
  const sourcesOf = it => [it.source, ...(it.also_on_sources || [])].filter((id, i, a) => id && a.indexOf(id) === i);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };
  const narrow = () => matchMedia('(max-width: 900px)').matches;
  const phone = () => matchMedia('(max-width: 600px)').matches;

  const TYPE = { house: 'House', apartment: 'Apartment', land: 'Building land', other: 'Other property' };
  const KEY = { house_23: 'houses with 2–3 facades', house_4: 'detached houses (4 facades)', house: 'houses',
                apartment: 'apartments', land: 'building land' };
  const SALE = { private: 'Private sale', auction: 'Online auction', public_sale: 'Government sale', forced_sale: 'Forced sale' };
  const RISK_ORDER = { low: 0, medium: 1, high: 2 };

  const state = { meta: null, items: [], all: [], sources: new Map(), markers: new Map(), selected: null, muni: null,
                  munis: null, sort: 'score' };
  // Listing sources are data-driven: any open source of these kinds in /api/meta, plus every source id
  // that appears in the listings, gets a filter chip and a row on the Sources page.
  const LISTING_KINDS = new Set(['government', 'municipal', 'housing', 'agency']);

  async function api(path) {
    const r = await fetch(path, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }

  // ---------------------------------------------------------------- map
  const map = L.map('map', { zoomControl: true, minZoom: 8, maxZoom: 19, preferCanvas: false })
    .setView([51.03, 4.45], 9);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, className: 'basemap', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  const pinLayer = L.layerGroup().addTo(map);
  window.goingRateMap = map;   // used by scripts/og.mjs to frame the share banner

  const wms = (url, layers, attribution, extra = {}) => L.tileLayer.wms(url, {
    layers, format: 'image/png', transparent: true, version: '1.3.0', attribution, opacity: 0.6, ...extra });
  const overlays = {
    flood: L.layerGroup([
      wms('https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_fluviaal/MapServer/WMSServer', '0', 'Flood maps: Bron: VMM'),
      wms('https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_pluviaal/MapServer/WMSServer', '0', ''),
      wms('https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_vanuit_de_zee/MapServer/WMSServer', '0', ''),
    ]),
    zoning: wms('https://www.mercator.vlaanderen.be/raadpleegdienstenmercatorpubliek/ows', 'lu:lu_gwp_gv',
      'Zoning: Bron: Departement Omgeving (informative)', { opacity: 0.5 }),
    parcels: wms('https://geo.api.vlaanderen.be/Adpf/wms', 'Adpf',
      'Parcels: Bron: GRB, Digitaal Vlaanderen', { minZoom: 15, opacity: 0.8 }),
    choropleth: null,
  };

  function pinIcon(it) {
    const cls = ['pin', it.band, it.strong ? 'strong' : '', it.risk_level === 'high' ? 'risk' : '',
                 state.selected === it.id ? 'sel' : ''].join(' ');
    const label = map.getZoom() >= 13 ? `<b>${esc(shortScore(it))}</b>` : '';
    return L.divIcon({ className: cls, html: `<i></i>${label}`, iconSize: [26, 26], iconAnchor: [13, 13] });
  }

  function drawPins() {
    pinLayer.clearLayers();
    state.markers.clear();
    for (const it of state.items) {
      const m = L.marker([it.lat, it.lon], { icon: pinIcon(it), keyboard: true, title: `${it.title}, ${it.municipality}: ${shortScore(it)}`,
        riseOnHover: true, zIndexOffset: it.band === 'under' ? 300 : it.band === 'fair' ? 0 : 150 });
      m.on('click', () => select(it.id));
      m.addTo(pinLayer);
      state.markers.set(it.id, m);
    }
  }
  map.on('zoomend', () => { for (const it of state.items) state.markers.get(it.id)?.setIcon(pinIcon(it)); });

  // ---------------------------------------------------------------- texts
  function shortScore(it) {
    if (it.band === 'not_comparable' || it.score == null) return 'n/a';
    const p = Math.round(Math.abs(it.score) * 100);
    return it.score >= 0 ? `−${p}%` : `+${p}%`;
  }
  function scoreSentence(d) {
    if (d.band === 'not_comparable' || d.score == null) return 'Not comparable with the going rate';
    const p = Math.round(Math.abs(d.score) * 100);
    if (d.band === 'fair') return p === 0 ? 'At the going rate' : `Around the going rate (${d.score >= 0 ? p + '% under' : p + '% over'})`;
    if (d.band === 'under') return `${p}% under the going rate${d.strong ? ' (well under)' : ''}`;
    return `${p}% over the going rate${d.strong ? ' (well over)' : ''}`;
  }
  const areaText = it => it.area ? `${int.format(it.area)} m²${it.property_type === 'land' ? ' plot' : ''}` : 'area unknown';

  // ---------------------------------------------------------------- list
  function sorted(items) {
    const a = [...items];
    if (state.sort === 'price') a.sort((x, y) => x.asking_price - y.asking_price);
    else if (state.sort === 'risk') a.sort((x, y) => RISK_ORDER[x.risk_level] - RISK_ORDER[y.risk_level] || (y.score ?? -9) - (x.score ?? -9));
    else a.sort((x, y) => (y.band === 'not_comparable' ? -9 : y.score ?? -9) - (x.band === 'not_comparable' ? -9 : x.score ?? -9));
    return a;
  }

  function renderList() {
    const b = map.getBounds();
    const inView = state.items.filter(it => b.contains([it.lat, it.lon]));
    $('#result-count').textContent = `${inView.length} ${inView.length === 1 ? 'listing' : 'listings'}`;
    const list = $('#list');
    if (!inView.length) {
      list.innerHTML = `<li class="empty">${state.items.length ? 'No listings in this part of the map. Zoom out or move the map.' : 'No listings match these filters.'}</li>`;
      return;
    }
    list.innerHTML = sorted(inView).slice(0, 150).map(it => {
      const flag = it.flags[0];
      const high = it.risk_level === 'high';
      return `<li><button type="button" class="item" data-id="${esc(it.id)}" aria-current="${state.selected === it.id}">
        <span class="pill ${it.band} ${it.strong ? 'strong' : ''}"><span class="sr">${esc(scoreSentence(it))}</span><span aria-hidden="true">${it.band === 'not_comparable' ? 'n/a' : esc(shortScore(it))}</span></span>
        <span class="item-text"><span class="item-title">${esc(it.title)}</span>
          <span class="item-line"><span class="price">${eur.format(it.asking_price)}</span> · ${esc(areaText(it))} · ${esc(it.municipality)}</span>
          ${flag ? `<span class="item-line flagline ${high ? 'high' : ''}">${high ? '▲' : '●'} ${esc(flag)}${it.flags.length > 1 ? ` +${it.flags.length - 1}` : ''}</span>` : ''}
        </span></button></li>`;
    }).join('');
  }
  $('#list').addEventListener('click', e => { const li = e.target.closest('.item'); if (li) select(li.dataset.id, true); });
  $('#sort').addEventListener('change', e => { state.sort = e.target.value; renderList(); });
  let moveTimer;
  map.on('moveend', () => { clearTimeout(moveTimer); moveTimer = setTimeout(renderList, 120); });

  // ---------------------------------------------------------------- filters
  const form = $('#filters');
  const EPC_ALL = ['A++', 'A+', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'none', 'land'];
  const checked = name => [...form.querySelectorAll(`input[name=${name}]`)].filter(i => i.checked).map(i => i.value);

  function query() {
    const f = new FormData(form), q = new URLSearchParams();
    const types = f.getAll('type'), bands = f.getAll('band'), epc = f.getAll('epc');
    // "No neighbours above or below" removes apartments from the type list.
    const shown = f.get('no_stacked') ? types.filter(t => t !== 'apartment') : types;
    if (shown.length < 4) q.set('type', shown.join(',') || 'none');
    if (bands.length < 4) q.set('band', bands.join(',') || 'none');
    if (epc.length < EPC_ALL.length) q.set('epc', epc.join(','));
    const srcs = f.getAll('source'), srcTotal = form.querySelectorAll('input[name=source]').length;
    if (srcTotal && srcs.length < srcTotal) q.set('source', srcs.join(',') || 'none');
    for (const k of ['min_price', 'max_price', 'min_area', 'max_area', 'max_risk']) if (f.get(k)) q.set(k, f.get(k));
    if (Number(f.get('min_discount')) > 0) q.set('min_discount', f.get('min_discount'));
    return q;
  }
  // The filters a first visit starts with (the form's HTML defaults).
  const isDefault = () => [...form.elements].every(el =>
    !el.name || (el.type === 'checkbox' ? el.checked === el.defaultChecked
      : el.tagName === 'SELECT' ? el.selectedIndex === [...el.options].findIndex(o => o.defaultSelected) || (el.selectedIndex === 0 && ![...el.options].some(o => o.defaultSelected))
      : el.value === el.defaultValue));

  // One chip per active filter; the x removes that filter (sets it to "everything").
  function describe() {
    const f = new FormData(form), out = [];
    const types = f.getAll('type'), bands = f.getAll('band'), epc = f.getAll('epc');
    const names = { house: 'Houses', apartment: 'Apartments', land: 'Building land', other: 'Other property' };
    if (f.get('no_stacked')) out.push({ key: 'stacked', text: 'No neighbours above or below' });
    if (types.length < 4) out.push({ key: 'type', text: types.length ? types.map(t => names[t]).join(', ') : 'No property type' });
    if (epc.length < EPC_ALL.length) {
      const labels = epc.filter(e => /^A\+*$|^[B-G]$/.test(e));
      const parts = [labels.length ? `EPC ${labels.join(', ')}` : ''];
      if (epc.includes('none')) parts.push('no label');
      if (epc.includes('land')) parts.push('land (no EPC needed)');
      out.push({ key: 'epc', text: epc.length ? parts.filter(Boolean).join(' or ') : 'No EPC label selected' });
    }
    const minA = f.get('min_area'), maxA = f.get('max_area');
    if (minA || maxA) out.push({ key: 'area', text: minA && maxA ? `${minA}–${maxA} m²` : minA ? `At least ${minA} m²` : `At most ${maxA} m²` });
    const minP = f.get('min_price'), maxP = f.get('max_price');
    if (minP || maxP) out.push({ key: 'price', text: minP && maxP ? `${eur.format(minP)}–${eur.format(maxP)}` : minP ? `From ${eur.format(minP)}` : `Up to ${eur.format(maxP)}` });
    if (Number(f.get('min_discount')) > 0) out.push({ key: 'discount', text: `At least ${f.get('min_discount')}% under` });
    if (f.get('max_risk')) out.push({ key: 'risk', text: f.get('max_risk') === 'low' ? 'Low risk only' : 'Low and medium risk' });
    const srcs = f.getAll('source'), srcTotal = form.querySelectorAll('input[name=source]').length;
    if (srcTotal && srcs.length < srcTotal) {
      out.push({ key: 'source', text: srcs.length ? `Source: ${srcs.map(id => state.sources.get(id)?.short || id).join(', ')}` : 'No source selected' });
    }
    if (bands.length < 4) out.push({ key: 'band', text: `Score: ${bands.map(b => ({ under: 'under', fair: 'fair', over: 'over', not_comparable: 'not comparable' }[b])).join(', ') || 'none'}` });
    return out;
  }

  function clearFilter(key) {
    const set = (sel, fn) => form.querySelectorAll(sel).forEach(fn);
    const all = name => set(`input[name=${name}]`, i => { i.checked = true; });
    ({
      type: () => all('type'), epc: () => all('epc'), band: () => all('band'), source: () => all('source'),
      area: () => { form.elements.min_area.value = ''; form.elements.max_area.value = ''; },
      price: () => { form.elements.min_price.value = ''; form.elements.max_price.value = ''; },
      discount: () => { form.elements.min_discount.value = 0; },
      risk: () => { form.elements.max_risk.value = ''; },
      stacked: () => { form.elements.no_stacked.checked = false; },
    })[key]();
  }
  function clearAll() { for (const k of ['type', 'stacked', 'epc', 'band', 'source', 'area', 'price', 'discount', 'risk']) clearFilter(k); load(); }

  function renderFilterBar(count) {
    const chips = describe(), def = isDefault(), total = state.meta?.counts?.listings;
    const bar = $('#filterbar');
    bar.classList.toggle('off', !chips.length);
    $('#fb-title').textContent = !chips.length ? 'No filters' : def ? 'Default filters on' : 'Filters on';
    $('#fb-count').textContent = total ? `· showing ${count} of ${total} listings` : `· ${count} listings`;
    $('#fb-chips').innerHTML = chips.map(c =>
      `<li><button type="button" data-key="${c.key}" aria-label="Remove filter: ${esc(c.text)}">${esc(c.text)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></li>`).join('');
    $('#fb-all').hidden = !chips.length;
    $('#fb-all').textContent = total ? `Show all ${total}` : 'Show all';
    const badge = $('#filter-count');
    badge.hidden = !chips.length; badge.textContent = chips.length;
    const live = $('#fb-live'), m = state.meta;
    if (m) {
      live.hidden = false;
      live.innerHTML = m.live_status === 'ok'
        ? `<b>${m.counts.real} live public-sector sales</b>, collected ${new Date(m.real_refreshed).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}, refreshed daily.`
        : '<b>Live government sales are being refreshed.</b> They return after the next daily collection.';
    }
  }
  $('#fb-chips').addEventListener('click', e => {
    const b = e.target.closest('button[data-key]');
    if (b) { clearFilter(b.dataset.key); load(); }
  });
  $('#fb-all').addEventListener('click', clearAll);
  $('#filters-clear').addEventListener('click', clearAll);
  $('#fb-edit').addEventListener('click', () => {
    if (narrow()) openSidebar();
    form.querySelector('input, select')?.focus();
  });

  let loadSeq = 0;
  async function load() {
    const q = query(), seq = ++loadSeq;
    $('#disc-out').textContent = form.elements.min_discount.value;
    try {
      const data = checked('epc').length ? await api(`/api/listings?${q}`) : { count: 0, items: [] };
      if (seq !== loadSeq) return;                     // a newer request won
      state.items = data.items;
      $('#apply-count').textContent = `${data.count} ${data.count === 1 ? 'listing' : 'listings'}`;
      renderFilterBar(data.count);
      drawPins();
      renderList();
      if (sourcesDlg.open) renderSources();
      if (state.muni) renderMuniCount();
    } catch (err) {
      $('#list').innerHTML = `<li class="empty">Could not load listings (${esc(err.message)}). Try again in a moment.</li>`;
    }
  }
  let filterTimer;
  form.addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(load, 200); });
  form.addEventListener('reset', () => setTimeout(load, 0));
  form.addEventListener('submit', e => e.preventDefault());

  // ---------------------------------------------------------------- detail
  const detail = $('#detail'), body = $('#detail-body');

  function confBars(c) {
    const on = { high: 3, medium: 2, low: 1 }[c] || 1;
    return `<i aria-hidden="true">${[1, 2, 3].map(i => `<b class="${i <= on ? 'on' : ''}"></b>`).join('')}</i>`;
  }

  function explainHtml(d) {
    const x = d.explanation;
    if (!x || !x.key) return '';
    const adj = Object.entries(x.adjustments || {}).map(([k, v]) =>
      `<tr><th>${esc({ size: 'Size', epc: 'EPC label', age: 'Building age', plot: 'Plot size' }[k] || k)}</th><td>${v >= 1 ? '+' : '−'}${Math.abs((v - 1) * 100).toFixed(1)}%</td></tr>`).join('');
    const src = x.source === 'statbel'
      ? `Statbel median for ${esc(KEY[x.key])} in ${esc(d.municipality)}`
      : `Sample going rate for ${esc(KEY[x.key])}`;
    const fallback = x.fallback === 'none' ? '' :
      `<tr><th>Thin data</th><td>${Math.round(x.prior_weight * 100)}% from ${x.fallback === 'neighbours' ? 'nearby municipalities' : 'the province'}</td></tr>`;
    return `<details class="section"><summary>How the going rate was calculated</summary>
      <table class="kv">
        ${x.median_price ? `<tr><th>${src}, today</th><td>${eur.format(x.median_price)}</td></tr>
          <tr><th>Typical size behind that median</th><td>${int.format(x.ref_area)} m²</td></tr>` :
          `<tr><th>${src}</th><td>${eur.format(x.baseline_m2)}/m²</td></tr>`}
        <tr><th>Sales used</th><td>${int.format(x.n_local)}${x.periods?.length ? ` (${esc(x.periods.join(', '))})` : ''}</td></tr>
        ${fallback}
        <tr><th>Price trend (province)</th><td>${x.quarterly_trend >= 0 ? '+' : '−'}${Math.abs(x.quarterly_trend * 100).toFixed(1)}% / quarter</td></tr>
        <tr><th>Going rate per m²</th><td>${eur.format(x.baseline_m2)}</td></tr>
        <tr><th>× ${int.format(x.area)} m² ${x.area_kind}</th><td></td></tr>
        ${adj}
        <tr><th>Expected sale price</th><td>${eur.format(x.expected_sold)}</td></tr>
        <tr><th>Asking prices run above sale prices</th><td>+${(x.ask_margin * 100).toFixed(0)}%</td></tr>
        <tr class="total"><th>Going rate (asking scale)</th><td>${eur.format(d.expected_price)}</td></tr>
      </table>
      <p class="note">Statbel data up to ${esc(state.meta?.statbel_window_end || '')}. Size, EPC, age and plot effects are model assumptions, not fitted on local sales yet.</p>
    </details>`;
  }

  function costsHtml(d) {
    const c = d.costs;
    if (!c?.scenarios?.length) return '';
    const rows = c.scenarios.map(s => {
      if (!s.notary) return `<div><h4>${esc(s.label)}</h4><table class="kv">
        <tr><th>Price${c.basis === 'expected' ? ' (going rate, not the minimum or starting bid)' : ''}</th><td>${eur.format(c.price)}</td></tr>
        <tr><th>Duties, notary and sale costs (≈ ${Math.round(s.extra_pct * 100)}%)</th><td>${eur.format(s.total - c.price)}</td></tr>
        <tr class="total"><th>Total</th><td>${eur.format(s.total)}</td></tr></table></div>`;
      return `<div><h4>${esc(s.label)}</h4><table class="kv">
        <tr><th>Price</th><td>${eur.format(c.price)}</td></tr>
        <tr><th>Registration duty</th><td>${eur.format(s.duties)}</td></tr>
        <tr><th>Notary (fee, admin, VAT, costs)</th><td>${eur.format(s.notary.total)}</td></tr>
        <tr class="total"><th>Total (+${(s.extra_pct * 100).toFixed(1)}%)</th><td>${eur.format(s.total)}</td></tr></table></div>`;
    }).join('');
    return `<section class="section"><h3>Total cost to buy</h3><div class="costs">${rows}</div><p class="note">${esc(c.note)}</p></section>`;
  }

  function contextHtml(d) {
    const rows = [];
    rows.push(['Zoning', d.zoning_name ? `${esc(d.zoning_name)}<br><small>${esc(d.zoning_source || '')}</small>` : 'not checked']);
    rows.push(['Flood map (VMM)', d.flood_zone ? `flood-prone: ${esc(d.flood_zone.replace('river', 'rivers').replace('rain', 'heavy rain'))}` : 'not in a flood-prone area']);
    rows.push(['Flood scores (seller)', d.flood_p ? `P ${esc(d.flood_p)}${d.flood_g ? ` · G ${esc(d.flood_g)}` : ''}` : 'not given']);
    if (d.property_type !== 'land') rows.push(['EPC label', d.epc ? esc(d.epc) : 'missing']);
    if (d.build_year) rows.push(['Built', esc(d.build_year)]);
    if (d.plot_area && d.property_type !== 'land') rows.push(['Plot', `${int.format(d.plot_area)} m²`]);
    if (d.facades) rows.push(['Facades', d.facades >= 4 ? '4 (detached)' : esc(d.facades)]);
    rows.push(['Sale', `${esc(SALE[d.sale_type])}${d.deadline ? `, ends ${fmtDate(d.deadline)}` : ''}`]);
    return `<section class="section"><h3>Property and location</h3><table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table></section>`;
  }

  const highCount = d => d.flags.filter(f => f.level === 'high').length;

  function renderDetail(d) {
    const area = d.property_type === 'land' ? d.plot_area : d.living_area;
    const conf = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }[d.confidence];
    const n = d.explanation?.n_local;
    body.innerHTML = `
      <p class="d-kicker"><span class="tag open">Real listing</span> ${esc(d.kind_label || TYPE[d.property_type])} · ${esc(d.municipality)}, ${esc(d.province)}</p>
      <h2 class="d-title" id="detail-title">${esc(d.title)}</h2>
      ${isWeb(d.source_url) ? `<a class="goto" id="goto-listing" href="${esc(d.source_url)}" target="_blank" rel="noopener">View this listing on ${esc((d.source_name || 'the source').split(' (')[0])}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>` : ''}
          ${(d.also_on || []).filter(o => isWeb(o.source_url)).map(o => `<a class="goto also" href="${esc(o.source_url)}" target="_blank" rel="noopener">Also listed on ${esc(String(o.source_name || 'another site').split(' (')[0])} ↗</a>`).join('')}
      <p class="d-sub">${d.address ? `${esc(d.address)} · ` : ''}${area ? `${int.format(area)} m²${d.property_type === 'land' ? ' plot' : d.property_type === 'other' ? '' : ' living area'}` : d.plot_area ? `${int.format(d.plot_area)} m² plot` : 'Area unknown'} · ${esc(SALE[d.sale_type])}</p>
      <div class="scorecard ${d.band}">
        <div class="big">${esc(scoreSentence(d))}</div>
        ${d.comparable_reason ? `<p class="why">${esc(d.comparable_reason)}</p>` : ''}
        ${d.band === 'not_comparable' && d.price_kind === 'minimum_bid' && d.score != null
          ? `<p class="why">The minimum bid is ${Math.round(Math.abs(d.score) * 100)}% ${d.score >= 0 ? 'below' : 'above'} the going rate.</p>` : ''}
        ${d.band === 'under' && highCount(d) ? `<p class="why warn-line">▲ ${highCount(d)} high-risk ${highCount(d) === 1 ? 'flag' : 'flags'} below. Read ${highCount(d) === 1 ? 'it' : 'them'} before you treat this price as a deal.</p>` : ''}
        <dl class="figs">
          <div><dt>${d.price_kind === 'minimum_bid' ? 'Minimum bid' : d.price_kind === 'regulated' ? 'Regulated price' : d.sale_type === 'auction' && d.band === 'not_comparable' ? 'Starting bid' : 'Asking price'}</dt><dd>${eur.format(d.asking_price)}</dd></div>
          <div><dt>Going rate</dt><dd>${d.expected_price ? eur.format(d.expected_price) : '—'}</dd></div>
          <div><dt>Price per m²</dt><dd>${area && d.property_type !== 'other' ? eur.format(d.asking_price / area) : '—'}</dd></div>
          <div><dt>Going rate per m²</dt><dd>${d.expected_price && area ? eur.format(d.expected_price / area) : '—'}</dd></div>
        </dl>
        <div class="conf">${confBars(d.confidence)} ${conf}${n != null ? ` · ${int.format(n)} local sales` : ''}</div>
      </div>
      <section class="section" aria-labelledby="flags-h">
        <h3 id="flags-h">Risk flags (${d.flags.length})</h3>
        <ul class="flags">${d.flags.map(f => `<li class="flag ${f.level}"><b><em>${esc(f.level)}</em>${esc(f.title)}</b><span>${esc(f.detail)}</span></li>`).join('')}</ul>
      </section>
      ${costsHtml(d)}
      ${contextHtml(d)}
      ${explainHtml(d)}
      ${`<p class="src"><b>Source:</b> ${esc(d.source_name)}.${isWeb(d.source_url) ? ` <a href="${esc(d.source_url)}" target="_blank" rel="noopener">Open the listing there ↗</a>` : ''}<br>Collected ${d.fetched_at ? fmtDate(d.fetched_at) : ''}. Facts only; check every detail on the source page. Going rate from Statbel; zoning and flood from the Flemish maps where the seller did not state them.</p>`}`;
  }

  async function select(id, fromList = false) {
    if (!id) return;
    const prev = state.selected;
    state.selected = id;
    state.muni = null;
    detail.setAttribute('aria-label', 'Listing details');
    for (const pid of [prev, id]) {
      const it = state.items.find(x => x.id === pid);
      if (it) state.markers.get(pid)?.setIcon(pinIcon(it));
    }
    document.querySelectorAll('.item[aria-current="true"]').forEach(li => li.setAttribute('aria-current', 'false'));
    document.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.setAttribute('aria-current', 'true');
    detail.hidden = false;
    document.body.classList.add('detail-open');
    detail.classList.remove('full');
    body.innerHTML = '<p class="note">Loading…</p>';
    if (history.replaceState) history.replaceState(null, '', `#${id}`);
    if (fromList && narrow()) closeSidebar();
    try {
      const d = await api(`/api/listings/${encodeURIComponent(id)}`);
      if (state.selected !== id) return;
      renderDetail(d);
      body.scrollTop = 0;
      const ll = L.latLng(d.lat, d.lon);
      if (fromList || !map.getBounds().pad(-0.15).contains(ll)) focusOn(ll, fromList ? Math.max(map.getZoom(), 13) : map.getZoom());
    } catch (err) {
      body.innerHTML = `<p class="note">Could not load this listing (${esc(err.message)}).</p>`;
    }
  }

  function focusOn(ll, zoom) {
    // Keep the pin visible next to the panel or above the bottom sheet.
    const size = map.getSize();
    const offset = phone() ? L.point(0, size.y * 0.27) : narrow() ? L.point(Math.min(detail.offsetWidth, size.x) / 2, 0)
      : L.point(detail.offsetWidth / 2, 0);
    const target = map.project(ll, zoom).add(offset);
    map.setView(map.unproject(target, zoom), zoom, { animate: true });
  }

  function closeDetail() {
    const prev = state.selected;
    state.selected = null;
    state.muni = null;
    detail.hidden = true;
    document.body.classList.remove('detail-open');
    const it = state.items.find(x => x.id === prev);
    if (it) state.markers.get(prev)?.setIcon(pinIcon(it));
    document.querySelectorAll('.item[aria-current="true"]').forEach(li => li.setAttribute('aria-current', 'false'));
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
  }
  $('#detail-close').addEventListener('click', closeDetail);
  $('#detail-grip').addEventListener('click', () => {
    detail.classList.toggle('full');
    $('#detail-grip').setAttribute('aria-label', detail.classList.contains('full') ? 'Shrink details' : 'Expand details');
  });
  // Swipe the bottom sheet up/down on phones.
  let touchY = null;
  detail.addEventListener('touchstart', e => { if (body.scrollTop <= 0) touchY = e.touches[0].clientY; }, { passive: true });
  detail.addEventListener('touchend', e => {
    if (touchY == null || !phone()) return;
    const dy = e.changedTouches[0].clientY - touchY; touchY = null;
    if (dy < -50) detail.classList.add('full');
    else if (dy > 70) { if (detail.classList.contains('full')) detail.classList.remove('full'); else closeDetail(); }
  }, { passive: true });

  // ---------------------------------------------------------------- sidebar (narrow screens)
  function openSidebar() { document.body.classList.add('show-sidebar'); $('#btn-filters').setAttribute('aria-expanded', 'true'); }
  function closeSidebar() { document.body.classList.remove('show-sidebar'); $('#btn-filters').setAttribute('aria-expanded', 'false'); }
  $('#btn-filters').addEventListener('click', () => document.body.classList.contains('show-sidebar') ? closeSidebar() : openSidebar());
  $('#btn-list').addEventListener('click', () => { openSidebar(); $('#results-title').scrollIntoView({ block: 'start' }); });
  $('#filters-close').addEventListener('click', closeSidebar);
  $('#list-close').addEventListener('click', closeSidebar);
  $('#filters-apply').addEventListener('click', closeSidebar);
  map.on('click', () => { if (narrow()) closeSidebar(); });

  // ---------------------------------------------------------------- layers
  const layersBox = $('#layers');
  $('#btn-layers').addEventListener('click', () => {
    layersBox.hidden = !layersBox.hidden;
    $('#btn-layers').setAttribute('aria-expanded', String(!layersBox.hidden));
  });
  layersBox.addEventListener('change', async e => {
    const name = e.target.dataset.layer;
    if (!name) return;
    if (name === 'choropleth' && !overlays.choropleth) overlays.choropleth = await buildChoropleth();
    const layer = overlays[name];
    if (e.target.checked) { layer.addTo(map); if (name === 'choropleth') layer.bringToBack(); }
    else map.removeLayer(layer);
    if (name === 'choropleth') $('#ramp').hidden = !e.target.checked;
    if (name === 'parcels' && e.target.checked && map.getZoom() < 15) map.setZoom(16);
  });

  const RAMP = ['#eef3fb', '#c9daf2', '#9dbce6', '#6d98d6', '#3f72bf', '#1f4f99'];
  // Statbel going rates and boundaries are loaded once, on first use.
  let munisP = null, geoP = null;
  const getMunis = () => (munisP ||= api('/api/municipalities').then(rows => {
    state.munis = rows.slice().sort((a, b) => a.name.localeCompare(b.name, 'nl'));
    return state.munis;
  }).catch(err => { munisP = null; throw err; }));
  const getGeo = () => (geoP ||= fetch('/data/municipalities.geojson').then(r => {
    if (!r.ok) throw new Error(`boundaries: ${r.status}`);
    return r.json();
  }).catch(err => { geoP = null; throw err; }));

  async function buildChoropleth() {
    const [geo, munis] = await Promise.all([getGeo(), getMunis()]);
    const byNis = new Map(munis.map(m => [m.nis, m]));
    const vals = munis.map(m => m.house?.median).filter(Boolean).sort((a, b) => a - b);
    const q = i => vals[Math.min(vals.length - 1, Math.floor(vals.length * i / RAMP.length))];
    const breaks = RAMP.map((_, i) => q(i));
    const color = v => { let c = RAMP[0]; breaks.forEach((b, i) => { if (v >= b) c = RAMP[i]; }); return c; };
    $('#ramp').innerHTML = `<div class="bar" style="background:linear-gradient(90deg,${RAMP.join(',')})"></div>
      <div class="ends"><span>${eur.format(vals[0])}</span><span>median house price</span><span>${eur.format(vals[vals.length - 1])}</span></div>`;
    return L.geoJSON(geo, {
      attribution: 'Prices: Statbel (CC BY 4.0) · Boundaries: Digitaal Vlaanderen',
      style: f => {
        const m = byNis.get(f.properties.nis);
        return { color: '#5d6b80', weight: 0.6, fillOpacity: 0.55, fillColor: m?.house?.median ? color(m.house.median) : '#ddd' };
      },
      onEachFeature: (f, layer) => {
        const m = byNis.get(f.properties.nis);
        if (!m) return;
        const line = (k, label) => m[k]?.median ? `<br>${label}: ${eur.format(m[k].median)} <small>(${esc(m[k].confidence)})</small>` : '';
        layer.bindTooltip(`<b>${esc(m.name)}</b>${line('house_23', 'Houses, 2–3 facades')}${line('house_4', 'Detached houses')}${line('apartment', 'Apartments')}<br><small>Click for all going rates</small>`,
          { className: 'muni', sticky: true });
        layer.on('click', e => { L.DomEvent.stopPropagation(e); openMuni(m.nis); });
      },
    });
  }

  // ---------------------------------------------------------------- theme (dark by default)
  const themeBtn = $('#btn-theme');
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    themeBtn.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#0e1115' : '#f6f5f1';
  }
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    store.set('gr-theme', next);
  });

  // ---------------------------------------------------------------- dialogs + notice
  const immo = $('#immoweb'), about = $('#about'), sourcesDlg = $('#sources'), munisDlg = $('#munis');
  const dialogs = { immoweb: immo, about, sources: sourcesDlg, munis: munisDlg };
  function openDialog(name) {
    for (const d of Object.values(dialogs)) if (d.open) d.close();
    if (name === 'sources') renderSources();
    if (name === 'munis') prepareMunis();
    dialogs[name].showModal();
  }
  $('#btn-immoweb').addEventListener('click', () => openDialog('immoweb'));
  $('#btn-about').addEventListener('click', () => openDialog('about'));
  $('#btn-sources').addEventListener('click', () => openDialog('sources'));
  $('#btn-munis').addEventListener('click', () => openDialog('munis'));
  document.addEventListener('click', e => {
    const o = e.target.closest('[data-open]');
    if (o && dialogs[o.dataset.open]) { e.preventDefault(); openDialog(o.dataset.open); }
  });
  for (const d of Object.values(dialogs)) {
    d.querySelector('[data-close], #about-close')?.addEventListener('click', () => d.close());
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
  }

  if (store.get('gr-notice') === 'hidden') $('#notice').hidden = true;
  $('#notice-close').addEventListener('click', () => { $('#notice').hidden = true; store.set('gr-notice', 'hidden'); map.invalidateSize(); });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || Object.values(dialogs).some(d => d.open)) return;
    if (!layersBox.hidden) { layersBox.hidden = true; $('#btn-layers').setAttribute('aria-expanded', 'false'); }
    else if (document.body.classList.contains('show-sidebar')) closeSidebar();
    else if (!detail.hidden) closeDetail();
  });
  addEventListener('resize', () => map.invalidateSize());

  function renderAbout(meta) {
    $('#about-sources').innerHTML = meta.sources.map(s =>
      `<li><b>${esc(s.name)}</b><span class="tag ${s.access}">${s.access === 'open' ? 'used' : 'not used'}</span><small>${esc(s.terms)}</small></li>`).join('');
    $('#about-coverage').textContent = `${meta.provinces.join(', ')}. West-Vlaanderen is not included yet.`;
    const real = meta.counts?.real ?? 0;
    $('#about-etl').textContent = meta.real_refreshed
      ? `Last collected ${new Date(meta.real_refreshed).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}: ${real} real listings in the covered provinces.`
      : '';
    if (meta.real_refreshed) $('#foot-refreshed').textContent = `${real} real public-sector sales · updated ${new Date(meta.real_refreshed).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
    $('#about-asof').textContent = `Going rates as of ${fmtDate(meta.as_of)}, from Statbel data up to ${meta.statbel_window_end}. Cost rules checked ${fmtDate(meta.method.costs.verified)}. Version ${meta.version}.`;
  }

  // ---------------------------------------------------------------- listing sources (data-driven)
  const shortName = name => String(name || '').split(' (')[0].split(' – ')[0].trim();
  const when = d => new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  // id -> {id, name, short, about, terms, kind, total}: open listing sources from /api/meta, then any
  // other source id found in the listings (a new collector shows up without a front-end change).
  function buildSourceRegistry(meta, all) {
    const reg = new Map();
    for (const s of meta?.sources || []) {
      if (s.access !== 'open' || !LISTING_KINDS.has(s.kind)) continue;
      const rest = s.name.includes(' – ') ? s.name.slice(s.name.indexOf(' – ') + 3) : '';
      const about = rest.charAt(0).toUpperCase() + rest.slice(1);
      reg.set(s.id, { id: s.id, name: s.name, short: shortName(s.name), about, terms: s.terms || '', kind: s.kind, total: 0 });
    }
    for (const it of all) {
      for (const id of sourcesOf(it)) {
        const own = id === it.source;
        let r = reg.get(id);
        if (!r) {
          const name = own ? it.source_name : '';
          r = { id, name: name || id, short: shortName(name) || id, about: '', terms: '', kind: '', total: 0 };
          reg.set(id, r);
        }
        if (own && it.source_name) { r.name = it.source_name; r.short = shortName(it.source_name) || r.short; }
        r.total += 1;                     // a merged listing counts for each site it is on
      }
    }
    return reg;
  }

  function renderSourceChips() {
    const box = $('#source-chips');
    box.querySelectorAll('label').forEach(l => l.remove());
    const hint = box.querySelector('.hint');
    for (const r of state.sources.values()) {
      const label = document.createElement('label');
      label.innerHTML = `<input type="checkbox" name="source" value="${esc(r.id)}" checked><span>${esc(r.short)} <small class="n">${int.format(r.total)}</small></span>`;
      box.insertBefore(label, hint);
    }
    box.hidden = state.sources.size === 0;
  }

  const countBy = items => items.reduce((m, it) => { for (const id of sourcesOf(it)) m.set(id, (m.get(id) || 0) + 1); return m; }, new Map());
  const ETL_COLS = [['seen', 'Seen'], ['kept', 'Kept'], ['outside', 'Outside the area'], ['sold', 'Sold'],
                    ['removed', 'Removed'], ['no_price', 'No price'], ['failed', 'Failed']];

  function renderSources() {
    const m = state.meta, shown = countBy(state.items);
    $('#src-refreshed').textContent = m?.real_refreshed
      ? `Last collected ${when(m.real_refreshed)} · refreshed daily · ${int.format(m.counts?.real ?? state.all.length)} listings live.`
      : 'The listings are being refreshed. They return after the next daily collection.';
    const rows = [...state.sources.values()];
    $('#src-list').innerHTML = rows.length ? rows.map(r => `<li data-source="${esc(r.id)}">
        <div class="src-head"><b>${esc(r.name)}</b><span class="tag open">on the map</span></div>
        ${r.about ? `<p>${esc(r.about)}</p>` : ''}${r.terms ? `<small>${esc(r.terms)}</small>` : ''}
        <dl class="src-figs">
          <div><dt>Listings live</dt><dd class="src-total">${int.format(r.total)}</dd></div>
          <div><dt>Shown with your filters</dt><dd class="src-shown">${int.format(shown.get(r.id) || 0)}</dd></div>
          <div><dt>Last collected</dt><dd>${m?.real_refreshed ? esc(when(m.real_refreshed)) : '—'}</dd></div>
        </dl></li>`).join('')
      : '<li class="empty">No listing sources in this data set.</li>';
    const etl = m?.etl || [];
    $('#src-etl').innerHTML = etl.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Collection report per source">
        <table class="etl"><thead><tr><th scope="col">Source</th>${ETL_COLS.map(([, t]) => `<th scope="col">${t}</th>`).join('')}</tr></thead>
        <tbody>${etl.map(r => `<tr><th scope="row">${esc(state.sources.get(r.source)?.short || shortName(r.source))}</th>${ETL_COLS.map(([k]) => `<td>${r[k] == null ? '—' : int.format(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="fine">Seen: pages checked. Kept: on the map. Outside the area: not in the covered provinces. Sold and Removed: no longer for sale, or the page is gone. No price: price on request. Failed: could not be read.</p>`
      : '<p class="fine">No collection report in this data set.</p>';
    const blocked = (m?.sources || []).filter(s => s.access === 'blocked');
    $('#src-blocked').innerHTML = blocked.map(s =>
      `<li><div class="src-head"><b>${esc(s.name)}</b><span class="tag blocked">not used</span></div><small>${esc(s.terms)}</small></li>`).join('')
      || '<li class="empty">None.</li>';
  }

  // ---------------------------------------------------------------- municipalities
  const RATE_KEYS = [['house_23', 'Houses, 2–3 facades'], ['house_4', 'Detached houses (4 facades)'],
                     ['house', 'All houses'], ['apartment', 'Apartments']];
  const period = p => {
    const x = /^(\d{4})(Y|S(\d)|Q(\d))$/.exec(p || '');
    if (!x) return p;
    return x[2] === 'Y' ? x[1] : x[3] ? `H${x[3]} ${x[1]}` : `Q${x[4]} ${x[1]}`;
  };
  const pct = (v, d = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%`;
  const muniHint = $('#muni-hint'), muniSel = $('#muni-select'), muniQ = $('#muni-q');
  const norm = t => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function fillMuniSelect() {
    const q = norm(muniQ.value.trim());
    const rows = (state.munis || []).filter(m => !q || norm(m.name).includes(q) || norm(m.province).includes(q));
    const keep = muniSel.value;
    muniSel.innerHTML = rows.map(m => `<option value="${esc(m.nis)}">${esc(m.name)} (${esc(m.province)})</option>`).join('');
    if (rows.some(m => m.nis === keep)) muniSel.value = keep; else if (rows.length) muniSel.selectedIndex = 0;
    muniHint.textContent = `(${rows.length} of ${state.munis?.length || 0})`;
    $('#muni-go').disabled = !rows.length;
  }
  async function prepareMunis() {
    if (state.munis) { fillMuniSelect(); return; }
    muniHint.textContent = '(loading…)';
    try { await getMunis(); fillMuniSelect(); } catch (err) { muniHint.textContent = `(could not load: ${err.message})`; }
  }
  muniQ.addEventListener('input', fillMuniSelect);
  muniQ.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && muniSel.options.length) { e.preventDefault(); muniSel.focus(); } });
  muniSel.addEventListener('dblclick', () => $('#muni-pick').requestSubmit());
  muniSel.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#muni-pick').requestSubmit(); } });
  $('#muni-pick').addEventListener('submit', e => {
    e.preventDefault();
    if (!muniSel.value) return;
    munisDlg.close();
    openMuni(muniSel.value, { focus: true });
  });

  function rateHtml(m, key, label) {
    const r = m[key];
    if (!r || !r.median) return `<section class="rate none"><h3>${label}</h3><p class="note">Statbel publishes no median for this type in ${esc(m.name)}.</p></section>`;
    const conf = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }[r.confidence] || r.confidence;
    const w = Math.round((r.prior_weight || 0) * 100);
    const where = r.fallback === 'province' ? 'the province' : 'nearby municipalities';
    const fb = r.fallback === 'none' || !r.fallback
      ? `own sales data${(r.prior_weight || 0) > 0.05 ? ` (${w} % pooled with nearby data)` : ''}`
      : !r.n ? `No local sales: estimate from ${where}`
      : `thin local data, ${w} % from ${where}`;
    return `<section class="rate" data-key="${key}"><h3>${label}</h3>
      <dl class="figs">
        <div><dt>Going rate (median)</dt><dd>${eur.format(r.median)}</dd></div>
        <div><dt>Price per m²</dt><dd>${r.m2 ? eur.format(r.m2) : '—'}</dd></div>
        <div><dt>Sales used</dt><dd>${int.format(r.n || 0)}</dd></div>
        <div><dt>Price trend</dt><dd>${r.trend != null ? `${pct(r.trend)} / quarter` : '—'}</dd></div>
      </dl>
      <div class="conf">${confBars(r.confidence)} ${esc(conf)} · ${esc(fb)}</div>
      <p class="note">Periods used: ${esc((r.periods || []).map(period).join(', ') || '—')} · data up to ${esc(period(r.window_end || state.meta?.statbel_window_end || ''))}. The trend is the province's quarterly price trend.</p>
    </section>`;
  }

  function renderMuniCount() {
    const m = state.munis?.find(x => x.nis === state.muni), el = $('#muni-count');
    if (!m || !el) return;
    const here = state.items.filter(it => it.municipality === m.name).length;
    const all = state.all.filter(it => it.municipality === m.name).length;
    el.textContent = !all ? 'No listings here right now.'
      : here === all ? `${all} ${all === 1 ? 'listing' : 'listings'} here.`
      : `${here} of ${all} ${all === 1 ? 'listing' : 'listings'} here match your filters.`;
  }

  async function openMuni(nis, { focus = false } = {}) {
    if (!/^\d{5}$/.test(nis)) return;
    const prev = state.selected;
    state.selected = null;
    state.muni = nis;
    const it = state.items.find(x => x.id === prev);
    if (it) state.markers.get(prev)?.setIcon(pinIcon(it));
    document.querySelectorAll('.item[aria-current="true"]').forEach(li => li.setAttribute('aria-current', 'false'));
    detail.hidden = false;
    detail.setAttribute('aria-label', 'Municipality going rates');
    document.body.classList.add('detail-open');
    detail.classList.remove('full');
    if (narrow()) closeSidebar();
    if (history.replaceState) history.replaceState(null, '', `#m-${nis}`);
    body.innerHTML = '<p class="note">Loading…</p>';
    let m;
    try { m = (await getMunis()).find(x => x.nis === nis); } catch (err) {
      body.innerHTML = `<p class="note">Could not load the going rates (${esc(err.message)}).</p>`;
      return;
    }
    if (state.muni !== nis) return;
    if (!m) { body.innerHTML = `<p class="note">No municipality with NIS code ${esc(nis)} in the covered provinces.</p>`; return; }
    body.innerHTML = `
      <p class="d-kicker"><span class="tag stat">Statbel</span> Municipality · ${esc(m.province)}</p>
      <h2 class="d-title" id="detail-title" tabindex="-1">${esc(m.name)}</h2>
      <button type="button" class="goto" id="muni-zoom"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>Show listings here</button>
      <p class="d-sub" id="muni-count"></p>
      <p class="note muni-lead">Going rates are Statbel medians of notarial sale prices, pooled over recent periods. They describe past sales here, not the value of one property.</p>
      ${RATE_KEYS.map(([k, label]) => rateHtml(m, k, label)).join('')}
      <section class="rate none" data-key="land"><h3>Building land</h3><p class="note">Statbel publishes no going rate for building land, so land listings are shown without one.</p></section>
      <p class="src"><b>Source:</b> Statbel, sales of real estate from notarial deeds (CC BY 4.0), filtered and pooled. NIS ${esc(m.nis)}. Not investment advice.</p>`;
    body.scrollTop = 0;
    renderMuniCount();
    $('#muni-zoom').addEventListener('click', () => zoomToMuni(nis));
    if (focus) $('#detail-title').focus({ preventScroll: true });
  }

  // Zooms to the municipality; the filters stay as they are.
  async function zoomToMuni(nis) {
    try {
      const geo = await getGeo();
      const f = geo.features.find(x => x.properties.nis === nis);
      if (!f) return;
      const b = L.geoJSON(f).getBounds();
      if (phone()) { closeDetail(); map.fitBounds(b, { padding: [24, 24] }); }
      else map.fitBounds(b, { paddingTopLeft: [24, 24], paddingBottomRight: [detail.offsetWidth + 24, 24] });
    } catch { /* the map stays where it is */ }
  }

  // "#m-" with anything but a 5-digit NIS code: say so instead of looking it up as a listing.
  function badMuni() {
    const prev = state.selected, it = state.items.find(x => x.id === prev);
    state.selected = null;
    state.muni = null;
    if (it) state.markers.get(prev)?.setIcon(pinIcon(it));
    detail.hidden = false;
    detail.setAttribute('aria-label', 'Municipality going rates');
    document.body.classList.add('detail-open');
    detail.classList.remove('full');
    body.innerHTML = '<p class="note" id="muni-invalid">Not a valid municipality code. Municipality links end in a 5-digit NIS code, like #m-24062.</p>';
  }

  // #m-<nis> opens a municipality, any other id a listing (even when the filters hide its pin).
  function route(hash) {
    let h;
    try { h = decodeURIComponent(hash.slice(1)); } catch { h = hash.slice(1); }
    const m = /^m-(\d{5})$/.exec(h);
    if (m) { if (m[1] !== state.muni) openMuni(m[1]); return; }
    if (h.startsWith('m-')) { badMuni(); return; }
    if (/^[A-Za-z0-9][\w-]{1,80}$/.test(h) && h !== state.selected) select(h, true);
  }

  // ---------------------------------------------------------------- start
  (async () => {
    try {
      state.meta = await api('/api/meta');
      renderAbout(state.meta);
    } catch { /* the list shows the error */ }
    try { state.all = (await api('/api/listings')).items; } catch { state.all = []; }
    state.sources = buildSourceRegistry(state.meta, state.all);
    renderSourceChips();
    await load();
    map.invalidateSize();
    if (state.items.length && map.getSize().x > 50) map.fitBounds(L.latLngBounds(state.items.map(it => [it.lat, it.lon])), { padding: [24, 24], maxZoom: 11 });
    route(location.hash);
  })();
  addEventListener('hashchange', () => route(location.hash));
})();
