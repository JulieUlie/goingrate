/* Going Rate front end: Leaflet map + filters + detail panel, all data from /api. */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);

  // ---------------------------------------------------------------- language
  // UI texts live in window.GRi18n (i18n.js). The service writes English; GoingRateTexts (map/texts.js) translates that.
  const GRI = window.GRi18n || { LANGS: ['en'], dict: { en: {} }, NUM_LOCALE: { en: 'nl-BE' }, DATE_LOCALE: { en: 'en-GB' }, pick: () => 'en' };
  let lang = GRI.pick();
  // t('key', { name: value }) fills {name}. A missing text falls back to English, then to the key itself.
  const t = (key, vars) => {
    let s = (GRI.dict[lang] || {})[key] ?? GRI.dict.en?.[key] ?? key;
    if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(vars[k]);
    return s;
  };
  const tx = s => (window.GoingRateTexts ? window.GoingRateTexts.tr(s, lang) : s);   // a text from the service
  // base_one / base_other, chosen by the count.
  const plural = (base, n, extra = {}) => t(`${base}_${n === 1 ? 'one' : 'other'}`, { n, ...extra });
  let eur, int;
  const dloc = () => GRI.DATE_LOCALE[lang] || 'en-GB';
  function setFormats() {
    const nl = GRI.NUM_LOCALE[lang] || 'nl-BE';
    eur = new Intl.NumberFormat(nl, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
    int = new Intl.NumberFormat(nl, { maximumFractionDigits: 0 });
  }
  setFormats();
  const fmtDate = d => new Date(d).toLocaleDateString(dloc(), { day: 'numeric', month: 'short', year: 'numeric' });
  const dateTime = d => new Date(d).toLocaleString(dloc(), { dateStyle: 'medium', timeStyle: 'short' });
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

  const typeName = k => t(`type_${k}`);
  const keyName = k => t(`key_${k}`);
  const saleName = k => t(`sale_${k}`);
  const levelName = l => (['high', 'medium', 'low', 'info'].includes(l) ? t(`lvl_${l}`) : l);
  const RISK_ORDER = { low: 0, medium: 1, high: 2 };

  const state = { meta: null, items: [], all: [], sources: new Map(), markers: new Map(), selected: null, muni: null,
                  munis: null, sort: 'score', count: 0 };
  // Listing sources are data-driven: any open source of these kinds in /api/meta, plus every source id
  // that appears in the listings, gets a filter chip and a row on the Sources page.
  const LISTING_KINDS = new Set(['government', 'municipal', 'housing', 'agency']);

  async function api(path) {
    const url = new URL(path, location.origin);
    url.searchParams.set('lang', lang);
    const r = await fetch(url, { headers: { accept: 'application/json' } });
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

  // Overlay attributions are keyed, so they can change with the language (see refreshAttributions).
  const attrLayers = [];       // [layer, attribution key]
  const wms = (url, layers, attrKey, extra = {}) => {
    const layer = L.tileLayer.wms(url, {
      layers, format: 'image/png', transparent: true, version: '1.3.0', attribution: attrKey ? t(attrKey) : '', opacity: 0.6, ...extra });
    if (attrKey) attrLayers.push([layer, attrKey]);
    return layer;
  };
  const overlays = {
    flood: L.layerGroup([
      wms('https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_fluviaal/MapServer/WMSServer', '0', 'attr_flood'),
      wms('https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_pluviaal/MapServer/WMSServer', '0', ''),
      wms('https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_vanuit_de_zee/MapServer/WMSServer', '0', ''),
    ]),
    zoning: wms('https://www.mercator.vlaanderen.be/raadpleegdienstenmercatorpubliek/ows', 'lu:lu_gwp_gv',
      'attr_zoning', { opacity: 0.5 }),
    parcels: wms('https://geo.api.vlaanderen.be/Adpf/wms', 'Adpf',
      'attr_parcels', { minZoom: 15, opacity: 0.8 }),
    choropleth: null,
  };
  function refreshAttributions() {
    for (const [layer, key] of attrLayers) {
      const on = map.hasLayer(layer);
      if (on) map.removeLayer(layer);     // the control counts the old text out before it changes
      layer.options.attribution = t(key);
      if (on) map.addLayer(layer);
    }
  }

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
    if (it.band === 'not_comparable' || it.score == null) return t('na');
    const p = Math.round(Math.abs(it.score) * 100);
    return it.score >= 0 ? `−${p}%` : `+${p}%`;
  }
  function scoreSentence(d) {
    if (d.band === 'not_comparable' || d.score == null) return t('sc_nc');
    const p = Math.round(Math.abs(d.score) * 100);
    if (d.band === 'fair') return p === 0 ? t('sc_at') : t(d.score >= 0 ? 'sc_around_under' : 'sc_around_over', { p });
    if (d.band === 'under') return t(d.strong ? 'sc_under_strong' : 'sc_under', { p });
    return t(d.strong ? 'sc_over_strong' : 'sc_over', { p });
  }
  const areaText = it => it.area
    ? t(it.property_type === 'land' ? 'area_plot' : 'area_m2', { n: int.format(it.area) })
    : t('area_unknown');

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
    $('#result-count').textContent = plural('n_listings', inView.length);
    const list = $('#list');
    if (!inView.length) {
      list.innerHTML = `<li class="empty">${state.items.length ? t('empty_view') : t('empty_filters')}</li>`;
      return;
    }
    list.innerHTML = sorted(inView).slice(0, 150).map(it => {
      const flag = it.flags[0];
      const high = it.risk_level === 'high';
      return `<li><button type="button" class="item" data-id="${esc(it.id)}" aria-current="${state.selected === it.id}">
        <span class="pill ${it.band} ${it.strong ? 'strong' : ''}"><span class="sr">${esc(scoreSentence(it))}</span><span aria-hidden="true">${it.band === 'not_comparable' ? t('na') : esc(shortScore(it))}</span></span>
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
    const names = { house: t('t_houses'), apartment: t('t_apartments'), land: t('t_land'), other: t('t_other_long') };
    if (f.get('no_stacked')) out.push({ key: 'stacked', text: t('no_stacked') });
    if (types.length < 4) out.push({ key: 'type', text: types.length ? types.map(ty => names[ty]).join(', ') : t('ch_no_type') });
    if (epc.length < EPC_ALL.length) {
      const labels = epc.filter(e => /^A\+*$|^[B-G]$/.test(e));
      const parts = [labels.length ? t('ch_epc', { list: labels.join(', ') }) : ''];
      if (epc.includes('none')) parts.push(t('ch_nolabel'));
      if (epc.includes('land')) parts.push(t('ch_land'));
      out.push({ key: 'epc', text: epc.length ? parts.filter(Boolean).join(t('ch_or')) : t('ch_no_epc') });
    }
    const minA = f.get('min_area'), maxA = f.get('max_area');
    if (minA || maxA) out.push({ key: 'area', text: minA && maxA ? t('ch_area_range', { a: minA, b: maxA }) : minA ? t('ch_area_min', { a: minA }) : t('ch_area_max', { b: maxA }) });
    const minP = f.get('min_price'), maxP = f.get('max_price');
    if (minP || maxP) out.push({ key: 'price', text: minP && maxP ? t('ch_price_range', { a: eur.format(minP), b: eur.format(maxP) }) : minP ? t('ch_price_min', { a: eur.format(minP) }) : t('ch_price_max', { b: eur.format(maxP) }) });
    if (Number(f.get('min_discount')) > 0) out.push({ key: 'discount', text: t('ch_disc', { n: f.get('min_discount') }) });
    if (f.get('max_risk')) out.push({ key: 'risk', text: f.get('max_risk') === 'low' ? t('ch_risk_low') : t('ch_risk_med') });
    const srcs = f.getAll('source'), srcTotal = form.querySelectorAll('input[name=source]').length;
    if (srcTotal && srcs.length < srcTotal) {
      out.push({ key: 'source', text: srcs.length ? t('ch_source', { list: srcs.map(id => state.sources.get(id)?.short || id).join(', ') }) : t('ch_no_source') });
    }
    if (bands.length < 4) out.push({ key: 'band', text: t('ch_score', { list: bands.length ? bands.map(b => t(`sw_${b}`)).join(', ') : t('sw_none') }) });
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
    $('#fb-title').textContent = !chips.length ? t('fb_none') : def ? t('fb_default') : t('fb_on');
    $('#fb-count').textContent = total ? t('fb_showing', { n: count, total }) : plural('fb_count', count);
    $('#fb-chips').innerHTML = chips.map(c =>
      `<li><button type="button" data-key="${c.key}" aria-label="${esc(t('fb_remove', { x: c.text }))}">${esc(c.text)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></li>`).join('');
    $('#fb-all').hidden = !chips.length;
    $('#fb-all').textContent = total ? t('fb_show_all_n', { n: total }) : t('show_all');
    const badge = $('#filter-count');
    badge.hidden = !chips.length; badge.textContent = chips.length;
    const live = $('#fb-live'), m = state.meta;
    if (m) {
      live.hidden = false;
      live.innerHTML = m.live_status === 'ok'
        ? t('live_ok_html', { n: m.counts.real, when: dateTime(m.real_refreshed) })
        : t('live_wait_html');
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
      state.count = data.count;
      $('#apply-count').textContent = plural('n_listings', data.count);
      renderFilterBar(data.count);
      drawPins();
      renderList();
      if (sourcesDlg.open) renderSources();
      if (state.muni) renderMuniCount();
    } catch (err) {
      $('#list').innerHTML = `<li class="empty">${t('load_err', { e: esc(err.message) })}</li>`;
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
    const ADJ = { size: 'adj_size', epc: 'adj_epc', age: 'adj_age', plot: 'adj_plot' };
    const adj = Object.entries(x.adjustments || {}).map(([k, v]) =>
      `<tr><th>${esc(t(ADJ[k] || k))}</th><td>${v >= 1 ? '+' : '−'}${Math.abs((v - 1) * 100).toFixed(1)}%</td></tr>`).join('');
    const src = x.source === 'statbel'
      ? t('ex_src_statbel', { k: esc(keyName(x.key)), m: esc(d.municipality) })
      : t('ex_src_sample', { k: esc(keyName(x.key)) });
    const fallback = x.fallback === 'none' ? '' :
      `<tr><th>${t('ex_thin')}</th><td>${t('ex_thin_v', { p: Math.round(x.prior_weight * 100), where: t(x.fallback === 'neighbours' ? 'where_nb' : 'where_prov') })}</td></tr>`;
    return `<details class="section"><summary>${t('ex_summary')}</summary>
      <table class="kv">
        ${x.median_price ? `<tr><th>${t('ex_today', { src })}</th><td>${eur.format(x.median_price)}</td></tr>
          <tr><th>${t('ex_ref_area')}</th><td>${t('area_m2', { n: int.format(x.ref_area) })}</td></tr>` :
          `<tr><th>${src}</th><td>${eur.format(x.baseline_m2)}/m²</td></tr>`}
        <tr><th>${t('ex_sales')}</th><td>${int.format(x.n_local)}${x.periods?.length ? ` (${esc(x.periods.join(', '))})` : ''}</td></tr>
        ${fallback}
        <tr><th>${t('ex_trend')}</th><td>${t('per_q', { v: `${x.quarterly_trend >= 0 ? '+' : '−'}${Math.abs(x.quarterly_trend * 100).toFixed(1)}%` })}</td></tr>
        <tr><th>${t('ex_rate_m2')}</th><td>${eur.format(x.baseline_m2)}</td></tr>
        <tr><th>× ${t('area_m2', { n: int.format(x.area) })} ${x.area_kind}</th><td></td></tr>
        ${adj}
        <tr><th>${t('ex_expected')}</th><td>${eur.format(x.expected_sold)}</td></tr>
        <tr><th>${t('ex_margin')}</th><td>+${(x.ask_margin * 100).toFixed(0)}%</td></tr>
        <tr class="total"><th>${t('ex_total')}</th><td>${eur.format(d.expected_price)}</td></tr>
      </table>
      <p class="note">${t('ex_note', { d: esc(state.meta?.statbel_window_end || '') })}</p>
    </details>`;
  }

  function costsHtml(d) {
    const c = d.costs;
    if (!c?.scenarios?.length) return '';
    const rows = c.scenarios.map(s => {
      if (!s.notary) return `<div><h4>${esc(tx(s.label))}</h4><table class="kv">
        <tr><th>${c.basis === 'expected' ? t('c_price_expected') : t('c_price')}</th><td>${eur.format(c.price)}</td></tr>
        <tr><th>${t('c_duties_notary', { p: Math.round(s.extra_pct * 100) })}</th><td>${eur.format(s.total - c.price)}</td></tr>
        <tr class="total"><th>${t('c_total')}</th><td>${eur.format(s.total)}</td></tr></table></div>`;
      return `<div><h4>${esc(tx(s.label))}</h4><table class="kv">
        <tr><th>${t('c_price')}</th><td>${eur.format(c.price)}</td></tr>
        <tr><th>${t('c_duty')}</th><td>${eur.format(s.duties)}</td></tr>
        <tr><th>${t('c_notary')}</th><td>${eur.format(s.notary.total)}</td></tr>
        <tr class="total"><th>${t('c_total_pct', { p: (s.extra_pct * 100).toFixed(1) })}</th><td>${eur.format(s.total)}</td></tr></table></div>`;
    }).join('');
    return `<section class="section"><h3>${t('costs_h')}</h3><div class="costs">${rows}</div><p class="note">${esc(tx(c.note))}</p></section>${extraHtml(c.extra)}`;
  }

  // Costs beyond duties and notary, scaled by the home's living area, EPC and heating (API costs.extra).
  function extraHtml(x) {
    if (!x?.items?.length) return '';
    const num = v => typeof v === 'number' && Number.isFinite(v);
    const sub = s => (s ? `<small class="x-sub">${esc(s)}</small>` : '');
    const row = (label, amount, detail, cls = '') => `<tr class="${cls}"><th>${esc(label)}${sub(detail)}</th><td>${esc(amount)}</td></tr>`;
    const fuel = i => {
      const f = t(i.fuel === 'electricity' ? 'x_fuel_electricity' : 'x_fuel_gas');
      return i.fuel_assumed ? t('x_fuelAssumed', { fuel: f }) : f;
    };
    const rows = x.items.filter(i => num(i?.amount)).map(i => {
      if (i.key === 'mortgage_duty') return row(t('x_mortgage', { pct: `${Math.round((num(i.ltv) ? i.ltv : 0.8) * 100)}%` }), eur.format(i.amount));
      if (i.key === 'renovation') return row(t('x_renovation'), eur.format(i.amount),
        t('x_renovationBasis', { m2: eur.format(i.per_m2), area: int.format(i.area), epc: i.epc }));
      if (i.key === 'energy') return row(t('x_energy'), t('x_perYear', { v: eur.format(i.amount) }),
        t(i.kwh_source === 'label' ? 'x_kwhLabel' : 'x_energyBasis', { kwh: int.format(i.kwh_m2), area: int.format(i.area), fuel: fuel(i), epc: i.epc || '' }));
      if (i.key === 'mortgage_deed') return row(t('x_mortgageDeed'), eur.format(i.amount),
        t('x_mortgageDeedBasis', { notary: eur.format(i.fee + i.admin + i.vat), fee: eur.format(i.mortgage_fee) }));
      if (i.key === 'property_tax') return row(t('x_propertyTax'), t('x_perYear', { v: eur.format(i.amount) }), t(i.tax_year && i.tax_year < new Date().getFullYear() ? 'x_propertyTaxOlder' : 'x_propertyTaxBasis', { now: new Date().getFullYear(), ki: eur.format(i.cadastral_income), year: i.tax_year || '' }));
      return row(i.label || i.key, eur.format(i.amount));
    });
    if (num(x.all_in?.total)) rows.push(row(t('x_allIn'), eur.format(x.all_in.total), num(x.all_in.per_m2) ? `${eur.format(x.all_in.per_m2)}/m²` : '', 'total'));
    if (num(x.all_in?.cash_needed) && num(x.all_in?.loan)) rows.push(row(t('x_cashNeeded'), eur.format(x.all_in.cash_needed), t('x_cashBasis', { loan: eur.format(x.all_in.loan) }), 'total'));
    const ni = (x.not_included || []).map(k => t(`x_ni_${k}`)).join(', ');
    return `<section class="section x-costs"><h3>${t('x_title')}</h3><table class="kv">${rows.join('')}</table>
      <p class="note">${esc(t('x_note'))}</p>${ni ? `<p class="note">${esc(t('x_notIncluded', { list: ni }))}</p>` : ''}</section>`;
  }

  function contextHtml(d) {
    const rows = [];
    rows.push([t('ctx_zoning'), d.zoning_name ? `${esc(d.zoning_name)}<br><small>${esc(d.zoning_source || '')}</small>` : t('not_checked')]);
    const FZ = { river: 'fz_river', rain: 'fz_rain', sea: 'fz_sea' };
    const zone = d.flood_zone ? esc(String(d.flood_zone).replace(/river|rain|sea/g, z => t(FZ[z]))) : '';
    rows.push([t('ctx_flood'), d.flood_zone ? t('flood_prone', { z: zone }) : t('not_flood')]);
    rows.push([t('ctx_flood_scores'), d.flood_p ? `P ${esc(d.flood_p)}${d.flood_g ? ` · G ${esc(d.flood_g)}` : ''}` : t('not_given')]);
    if (d.property_type !== 'land') rows.push([t('ctx_epc'), d.epc ? esc(d.epc) : t('missing')]);
    if (d.build_year) rows.push([t('ctx_built'), esc(d.build_year)]);
    if (d.plot_area && d.property_type !== 'land') rows.push([t('ctx_plot'), t('area_m2', { n: int.format(d.plot_area) })]);
    if (d.facades) rows.push([t('ctx_facades'), d.facades >= 4 ? t('facades_4') : esc(d.facades)]);
    rows.push([t('ctx_sale'), `${esc(saleName(d.sale_type))}${d.deadline ? t('ends', { d: fmtDate(d.deadline) }) : ''}`]);
    return `<section class="section"><h3>${t('ctx_h')}</h3><table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table></section>`;
  }

  const highCount = d => d.flags.filter(f => f.level === 'high').length;

  function renderDetail(d) {
    const area = d.property_type === 'land' ? d.plot_area : d.living_area;
    const confKey = { high: 'conf_high', medium: 'conf_medium', low: 'conf_low' }[d.confidence];
    const conf = confKey ? t(confKey) : '';
    const n = d.explanation?.n_local;
    const areaLine = !area ? (d.plot_area ? t('area_plot', { n: int.format(d.plot_area) }) : t('area_unknown_cap'))
      : d.property_type === 'land' ? t('area_plot', { n: int.format(area) })
      : d.property_type === 'other' ? t('area_m2', { n: int.format(area) })
      : t('area_living', { n: int.format(area) });
    body.innerHTML = `
      <p class="d-kicker"><span class="tag open">${t('real_listing')}</span> ${esc(d.kind_label || typeName(d.property_type))} · ${esc(d.municipality)}, ${esc(d.province)}</p>
      <h2 class="d-title" id="detail-title">${esc(d.title)}</h2>
      ${isWeb(d.source_url) ? `<a class="goto" id="goto-listing" href="${esc(d.source_url)}" target="_blank" rel="noopener">${t('view_on', { s: esc((d.source_name || t('the_source')).split(' (')[0]) })}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>` : ''}
          ${(d.also_on || []).filter(o => isWeb(o.source_url)).map(o => `<a class="goto also" href="${esc(o.source_url)}" target="_blank" rel="noopener">${t('also_on', { s: esc(String(o.source_name || t('another_site')).split(' (')[0]) })}</a>`).join('')}
      <p class="d-sub">${d.address ? `${esc(d.address)} · ` : ''}${areaLine} · ${esc(saleName(d.sale_type))}</p>
      <div class="scorecard ${d.band}">
        <div class="big">${esc(scoreSentence(d))}</div>
        ${d.comparable_reason ? `<p class="why">${esc(tx(d.comparable_reason))}</p>` : ''}
        ${d.band === 'not_comparable' && d.price_kind === 'minimum_bid' && d.score != null
          ? `<p class="why">${t(d.score >= 0 ? 'mb_below' : 'mb_above', { p: Math.round(Math.abs(d.score) * 100) })}</p>` : ''}
        ${d.band === 'under' && highCount(d) ? `<p class="why warn-line">${plural('warn_flags', highCount(d))}</p>` : ''}
        <dl class="figs">
          <div><dt>${d.price_kind === 'minimum_bid' ? t('fig_minbid') : d.price_kind === 'regulated' ? t('fig_regulated') : d.sale_type === 'auction' && d.band === 'not_comparable' ? t('fig_starting') : t('fig_asking')}</dt><dd>${eur.format(d.asking_price)}</dd></div>
          <div><dt>${t('fig_rate')}</dt><dd>${d.expected_price ? eur.format(d.expected_price) : '—'}</dd></div>
          <div><dt>${t('fig_m2')}</dt><dd>${area && d.property_type !== 'other' ? eur.format(d.asking_price / area) : '—'}</dd></div>
          <div><dt>${t('fig_rate_m2')}</dt><dd>${d.expected_price && area ? eur.format(d.expected_price / area) : '—'}</dd></div>
        </dl>
        <div class="conf">${confBars(d.confidence)} ${conf}${n != null ? ` · ${plural('local_sales', n, { n: int.format(n) })}` : ''}</div>
      </div>
      <section class="section" aria-labelledby="flags-h">
        <h3 id="flags-h">${t('flags_h', { n: d.flags.length })}</h3>
        <ul class="flags">${d.flags.map(f => `<li class="flag ${f.level}"><b><em>${esc(levelName(f.level))}</em>${esc(tx(f.title))}</b><span>${esc(tx(f.detail))}</span></li>`).join('')}</ul>
      </section>
      ${costsHtml(d)}
      ${contextHtml(d)}
      ${explainHtml(d)}
      ${`<p class="src"><b>${t('src_label')}</b> ${esc(d.source_name)}.${isWeb(d.source_url) ? ` <a href="${esc(d.source_url)}" target="_blank" rel="noopener">${t('open_there')}</a>` : ''}<br>${t('collected', { d: d.fetched_at ? fmtDate(d.fetched_at) : '' })} ${t('facts_only')}</p>`}`;
  }

  async function select(id, fromList = false) {
    if (!id) return;
    const prev = state.selected;
    state.selected = id;
    state.muni = null;
    detail.setAttribute('aria-label', t('detail'));
    for (const pid of [prev, id]) {
      const it = state.items.find(x => x.id === pid);
      if (it) state.markers.get(pid)?.setIcon(pinIcon(it));
    }
    document.querySelectorAll('.item[aria-current="true"]').forEach(li => li.setAttribute('aria-current', 'false'));
    document.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.setAttribute('aria-current', 'true');
    detail.hidden = false;
    document.body.classList.add('detail-open');
    detail.classList.remove('full');
    body.innerHTML = `<p class="note">${t('loading')}</p>`;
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
      body.innerHTML = `<p class="note">${t('detail_err', { e: esc(err.message) })}</p>`;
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
  function setGripLabel() { $('#detail-grip').setAttribute('aria-label', t(detail.classList.contains('full') ? 'shrink' : 'expand')); }
  $('#detail-grip').addEventListener('click', () => {
    detail.classList.toggle('full');
    setGripLabel();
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
      <div class="ends"><span>${eur.format(vals[0])}</span><span>${t('ramp')}</span><span>${eur.format(vals[vals.length - 1])}</span></div>`;
    const choro = L.geoJSON(geo, {
      attribution: t('attr_choro'),
      style: f => {
        const m = byNis.get(f.properties.nis);
        return { color: '#5d6b80', weight: 0.6, fillOpacity: 0.55, fillColor: m?.house?.median ? color(m.house.median) : '#ddd' };
      },
      onEachFeature: (f, layer) => {
        const m = byNis.get(f.properties.nis);
        if (!m) return;
        const line = (k, label) => m[k]?.median ? `<br>${label}: ${eur.format(m[k].median)} <small>(${esc(m[k].confidence)})</small>` : '';
        layer.bindTooltip(`<b>${esc(m.name)}</b>${line('house_23', t('rk_house_23'))}${line('house_4', t('tip_h4'))}${line('apartment', t('rk_apartment'))}<br><small>${t('tip_click')}</small>`,
          { className: 'muni', sticky: true });
        layer.on('click', e => { L.DomEvent.stopPropagation(e); openMuni(m.nis); });
      },
    });
    attrLayers.push([choro, 'attr_choro']);
    return choro;
  }

  // ---------------------------------------------------------------- theme (dark by default)
  const themeBtn = $('#btn-theme');
  function applyTheme(mode) {
    document.documentElement.dataset.theme = mode;
    themeBtn.setAttribute('aria-label', mode === 'dark' ? t('theme_light') : t('theme_dark'));
    document.querySelector('meta[name=theme-color]').content = mode === 'dark' ? '#0e1115' : '#f6f5f1';
  }
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    store.set('gr-theme', next);
  });

  // ---------------------------------------------------------------- language switch
  // index.html marks its static texts: data-i18n (text), data-i18n-html (trusted markup), data-i18n-attr ("attr:key,attr:key").
  function applyStatic() {
    document.documentElement.lang = lang;
    document.title = t('page_title');
    document.querySelector('meta[name=description]')?.setAttribute('content', t('page_desc'));
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-attr]').forEach(el => {
      for (const pair of el.dataset.i18nAttr.split(',')) {
        const [attr, key] = pair.split(':');
        el.setAttribute(attr, t(key));
      }
    });
    for (const b of document.querySelectorAll('#lang-switch button[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    $('#lang-select').value = lang;
  }
  function setLang(next) {
    if (next === lang || !GRI.LANGS.includes(next)) return;
    lang = next;
    store.set('gr-lang', next);
    setFormats();
    applyStatic();
    setGripLabel();
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    refreshAttributions();
    renderFilterBar(state.count);
    renderList();
    if (state.meta) renderAbout(state.meta);
    if (state.muni) renderMuniCount();
    if (munisDlg.open) fillMuniSelect();
    if (sourcesDlg.open) renderSources();
    refreshLang(next);
  }
  // The list and the open listing are drawn again in the new language.
  async function refreshLang(now) {
    try {
      const m = await api('/api/meta');
      if (lang === now) { state.meta = m; renderAbout(m); }
    } catch { /* keep the texts on screen */ }
    await load();
    if (lang !== now) return;
    if (state.selected) await refreshDetail(state.selected, now);
    if (state.muni) openMuni(state.muni);
  }
  async function refreshDetail(id, now) {
    const keep = body.scrollTop;
    try {
      const d = await api(`/api/listings/${encodeURIComponent(id)}`);
      if (state.selected !== id || lang !== now) return;
      renderDetail(d);
      body.scrollTop = keep;
    } catch { /* keep the texts on screen */ }
  }
  // The hash opens listings and municipalities, so the skip link moves the focus itself.
  $('#skip').addEventListener('click', e => { e.preventDefault(); $('#main').focus(); });
  for (const b of document.querySelectorAll('#lang-switch button[data-lang]')) b.addEventListener('click', () => setLang(b.dataset.lang));
  $('#lang-select').addEventListener('change', e => setLang(e.target.value));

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
      `<li><b>${esc(s.name)}</b><span class="tag ${s.access}">${s.access === 'open' ? t('tag_used') : t('tag_not_used')}</span><small>${esc(s.terms)}</small></li>`).join('');
    $('#about-coverage').textContent = t('coverage', { list: meta.provinces.join(', ') });
    const real = meta.counts?.real ?? 0;
    $('#about-etl').textContent = meta.real_refreshed
      ? t('about_etl', { when: dateTime(meta.real_refreshed), n: real })
      : '';
    if (meta.real_refreshed) $('#foot-refreshed').textContent = t('foot_refreshed', { n: real, when: dateTime(meta.real_refreshed) });
    $('#about-asof').textContent = t('about_asof', { d: fmtDate(meta.as_of), w: meta.statbel_window_end, c: fmtDate(meta.method.costs.verified), v: meta.version });
  }

  // ---------------------------------------------------------------- listing sources (data-driven)
  const shortName = name => String(name || '').split(' (')[0].split(' – ')[0].trim();
  const when = d => dateTime(d);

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
  const ETL_COLS = [['seen', 'etl_seen'], ['kept', 'etl_kept'], ['outside', 'etl_outside'], ['sold', 'etl_sold'],
                    ['removed', 'etl_removed'], ['no_price', 'etl_no_price'], ['failed', 'etl_failed']];

  function renderSources() {
    const m = state.meta, shown = countBy(state.items);
    $('#src-refreshed').textContent = m?.real_refreshed
      ? t('src_refreshed', { when: when(m.real_refreshed), n: int.format(m.counts?.real ?? state.all.length) })
      : t('src_wait');
    const rows = [...state.sources.values()];
    $('#src-list').innerHTML = rows.length ? rows.map(r => `<li data-source="${esc(r.id)}">
        <div class="src-head"><b>${esc(r.name)}</b><span class="tag open">${t('tag_on_map')}</span></div>
        ${r.about ? `<p>${esc(r.about)}</p>` : ''}${r.terms ? `<small>${esc(r.terms)}</small>` : ''}
        <dl class="src-figs">
          <div><dt>${t('sf_live')}</dt><dd class="src-total">${int.format(r.total)}</dd></div>
          <div><dt>${t('sf_shown')}</dt><dd class="src-shown">${int.format(shown.get(r.id) || 0)}</dd></div>
          <div><dt>${t('sf_last')}</dt><dd>${m?.real_refreshed ? esc(when(m.real_refreshed)) : '—'}</dd></div>
        </dl></li>`).join('')
      : `<li class="empty">${t('src_none')}</li>`;
    const etl = m?.etl || [];
    $('#src-etl').innerHTML = etl.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(t('etl_region'))}">
        <table class="etl"><thead><tr><th scope="col">${t('etl_source')}</th>${ETL_COLS.map(([, k]) => `<th scope="col">${t(k)}</th>`).join('')}</tr></thead>
        <tbody>${etl.map(r => `<tr><th scope="row">${esc(state.sources.get(r.source)?.short || shortName(r.source))}</th>${ETL_COLS.map(([k]) => `<td>${r[k] == null ? '—' : int.format(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="fine">${t('etl_fine')}</p>`
      : `<p class="fine">${t('etl_none')}</p>`;
    const blocked = (m?.sources || []).filter(s => s.access === 'blocked');
    $('#src-blocked').innerHTML = blocked.map(s =>
      `<li><div class="src-head"><b>${esc(s.name)}</b><span class="tag blocked">${t('tag_not_used')}</span></div><small>${esc(s.terms)}</small></li>`).join('')
      || `<li class="empty">${t('none')}</li>`;
  }

  // ---------------------------------------------------------------- municipalities
  const RATE_KEYS = [['house_23', 'rk_house_23'], ['house_4', 'rk_house_4'],
                     ['house', 'rk_house'], ['apartment', 'rk_apartment']];
  const period = p => {
    const x = /^(\d{4})(Y|S(\d)|Q(\d))$/.exec(p || '');
    if (!x) return p;
    return x[2] === 'Y' ? x[1] : x[3] ? t('period_h', { h: x[3], y: x[1] }) : t('period_q', { q: x[4], y: x[1] });
  };
  const pct = (v, d = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%`;
  const muniHint = $('#muni-hint'), muniSel = $('#muni-select'), muniQ = $('#muni-q');
  const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function fillMuniSelect() {
    const q = norm(muniQ.value.trim());
    const rows = (state.munis || []).filter(m => !q || norm(m.name).includes(q) || norm(m.province).includes(q));
    const keep = muniSel.value;
    muniSel.innerHTML = rows.map(m => `<option value="${esc(m.nis)}">${esc(m.name)} (${esc(m.province)})</option>`).join('');
    if (rows.some(m => m.nis === keep)) muniSel.value = keep; else if (rows.length) muniSel.selectedIndex = 0;
    muniHint.textContent = t('muni_count', { n: rows.length, t: state.munis?.length || 0 });
    $('#muni-go').disabled = !rows.length;
  }
  async function prepareMunis() {
    if (state.munis) { fillMuniSelect(); return; }
    muniHint.textContent = t('muni_loading');
    try { await getMunis(); fillMuniSelect(); } catch (err) { muniHint.textContent = t('muni_load_err', { e: err.message }); }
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
    if (!r || !r.median) return `<section class="rate none"><h3>${label}</h3><p class="note">${t('rate_none', { m: esc(m.name) })}</p></section>`;
    const confKey = { high: 'conf_high', medium: 'conf_medium', low: 'conf_low' }[r.confidence];
    const conf = confKey ? t(confKey) : r.confidence;
    const w = Math.round((r.prior_weight || 0) * 100);
    const where = t(r.fallback === 'province' ? 'where_prov' : 'where_nb');
    const fb = r.fallback === 'none' || !r.fallback
      ? ((r.prior_weight || 0) > 0.05 ? t('fb_pooled', { w }) : t('fb_own'))
      : !r.n ? t('fb_nolocal', { where })
      : t('fb_thin', { w, where });
    return `<section class="rate" data-key="${key}"><h3>${label}</h3>
      <dl class="figs">
        <div><dt>${t('rf_median')}</dt><dd>${eur.format(r.median)}</dd></div>
        <div><dt>${t('fig_m2')}</dt><dd>${r.m2 ? eur.format(r.m2) : '—'}</dd></div>
        <div><dt>${t('ex_sales')}</dt><dd>${int.format(r.n || 0)}</dd></div>
        <div><dt>${t('rf_trend')}</dt><dd>${r.trend != null ? t('per_q', { v: pct(r.trend) }) : '—'}</dd></div>
      </dl>
      <div class="conf">${confBars(r.confidence)} ${esc(conf)} · ${esc(fb)}</div>
      <p class="note">${t('rate_note', { p: esc((r.periods || []).map(period).join(', ') || '—'), w: esc(period(r.window_end || state.meta?.statbel_window_end || '')) })}</p>
    </section>`;
  }

  function renderMuniCount() {
    const m = state.munis?.find(x => x.nis === state.muni), el = $('#muni-count');
    if (!m || !el) return;
    const here = state.items.filter(it => it.municipality === m.name).length;
    const all = state.all.filter(it => it.municipality === m.name).length;
    el.textContent = !all ? t('mc_none')
      : here === all ? plural('mc_all', all)
      : plural('mc_some', all, { h: here });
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
    detail.setAttribute('aria-label', t('muni_detail'));
    document.body.classList.add('detail-open');
    detail.classList.remove('full');
    if (narrow()) closeSidebar();
    if (history.replaceState) history.replaceState(null, '', `#m-${nis}`);
    body.innerHTML = `<p class="note">${t('loading')}</p>`;
    let m;
    try { m = (await getMunis()).find(x => x.nis === nis); } catch (err) {
      body.innerHTML = `<p class="note">${t('muni_err', { e: esc(err.message) })}</p>`;
      return;
    }
    if (state.muni !== nis) return;
    if (!m) { body.innerHTML = `<p class="note">${t('muni_nis_none', { n: esc(nis) })}</p>`; return; }
    body.innerHTML = `
      <p class="d-kicker"><span class="tag stat">Statbel</span> ${t('muni_kicker', { p: esc(m.province) })}</p>
      <h2 class="d-title" id="detail-title" tabindex="-1">${esc(m.name)}</h2>
      <button type="button" class="goto" id="muni-zoom"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>${t('muni_zoom')}</button>
      <p class="d-sub" id="muni-count"></p>
      <p class="note muni-lead">${t('muni_lead')}</p>
      ${RATE_KEYS.map(([k, label]) => rateHtml(m, k, t(label))).join('')}
      <section class="rate none" data-key="land"><h3>${t('type_land')}</h3><p class="note">${t('land_none')}</p></section>
      <p class="src">${t('muni_src_html', { nis: esc(m.nis) })}</p>`;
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
    detail.setAttribute('aria-label', t('muni_detail'));
    document.body.classList.add('detail-open');
    detail.classList.remove('full');
    body.innerHTML = `<p class="note" id="muni-invalid">${t('muni_invalid')}</p>`;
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
  applyStatic();
  setGripLabel();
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
    // No animation: Leaflet drops any move made while a zoom animation runs, so a shared #listing link or a quick
    // first tap would leave the map on the overview.
    if (state.items.length && map.getSize().x > 50) map.fitBounds(L.latLngBounds(state.items.map(it => [it.lat, it.lon])), { padding: [24, 24], maxZoom: 11, animate: false });
    route(location.hash);
  })();
  addEventListener('hashchange', () => route(location.hash));
})();
