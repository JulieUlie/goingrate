// The Going Rate panel: fixed bottom-right, collapsible, inside a shadow root. Built with DOM calls
// (no innerHTML), so text from the page or the API is always shown as text.
(function (root) {
  'use strict';

  const I = root.GoingRateI18n;
  const t = I.t;
  const eur = I.eurFormat();
  const int = I.intFormat();
  const api = s => root.GoingRateTexts.tr(s, I.lang);   // a text from the service, in the reader's language
  const LEVEL_ORDER = { high: 0, medium: 1, low: 2, info: 3 };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Fixed texts for the states that have no score: [title, text] in the page's language.
  const KINDS = ['price_on_request', 'project', 'sold', 'life_annuity', 'no_postcode', 'unreadable', 'stale'];
  const MESSAGES = Object.defineProperties({}, Object.fromEntries(KINDS.map(k => [k, { enumerable: true, get: () => [t(`msg.${k}.title`), t(`msg.${k}.text`)] }])));

  // Kept while this page is open, so that a panel drawn again (another language) looks as the user left it.
  const S = root.GoingRateSettings, F = root.GoingRatePrefs;
  const kept = { collapsed: null, view: 'overview', prefs: false, focus: null };
  let chosen = { lang: 'auto', theme: 'auto' };
  let boxes = [];
  // The saved choices. True when the language changed: the caller then draws its panel again.
  function choose(s) {
    chosen = { lang: s.lang || 'auto', theme: s.theme || 'auto' };
    boxes = boxes.filter(b => b.isConnected);
    boxes.forEach(paint);
    return I.setLang(chosen.lang);
  }
  function paint(box) {
    box.classList.toggle('light', chosen.theme === 'light');
    box.classList.toggle('dark', chosen.theme === 'dark');
  }

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
    return el;
  }

  function svg(viewBox, paths, cls) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', viewBox);
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    if (cls) s.setAttribute('class', cls);
    for (const [tag, a] of paths) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(a)) el.setAttribute(k, v);
      s.append(el);
    }
    return s;
  }
  const logo = () => svg('0 0 32 32', [
    ['rect', { width: 32, height: 32, rx: 8, fill: '#1f4fd1' }],
    ['path', { d: 'M8 20l6-6 4 4 7-8', fill: 'none', stroke: '#fff', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
  ], 'logo');
  const star = () => svg('0 0 16 16', [['path', { d: 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round' }]]);
  const chevron = () => svg('0 0 16 16', [['path', { d: 'M4 6l4 4 4-4', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]]);

  // Same wording as the Going Rate site.
  function scoreSentence(d) {
    if (d.band === 'not_comparable' || d.score == null) return t('sentence.nc');
    const p = Math.round(Math.abs(d.score) * 100);
    if (d.band === 'fair') return p === 0 ? t('sentence.at') : t('sentence.fair');
    if (d.band === 'under') return t('sentence.under', { p });
    return t('sentence.over', { p });
  }
  function shortScore(d) {
    if (d.band === 'not_comparable' || d.score == null) return t('short.na');
    if (d.band === 'fair') return '≈';
    const p = Math.round(Math.abs(d.score) * 100);
    return d.score >= 0 ? `−${p}%` : `+${p}%`;
  }

  function create(doc, handlers) {
    const host = doc.createElement('div');
    host.id = 'goingrate-extension';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = doc.createElement('style');
    style.textContent = root.GoingRateStyles || '';

    // Small or short windows start collapsed (score chip only) so Immoweb's own buttons stay free.
    let collapsed = kept.collapsed !== null ? kept.collapsed : (root.innerWidth || 1280) < 1024 || (root.innerHeight || 800) < 700;
    const chip = h('span', { class: 'chip', hidden: true });
    const toggle = h('button', { type: 'button', class: 'toggle', 'aria-controls': 'gr-body' }, chevron());
    // Watchlist star: hidden until the content script knows whether this listing can be saved.
    const watchBtn = h('button', { type: 'button', class: 'watch', hidden: true, 'aria-pressed': 'false' }, star());
    const watchInfo = h('p', { class: 'watchinfo', hidden: true });
    watchBtn.addEventListener('click', () => { if (handlers.onWatch) handlers.onWatch(watchBtn.getAttribute('aria-pressed') !== 'true'); });
    const status = h('p', { class: 'sr', role: 'status', 'aria-live': 'polite' });
    const body = h('div', { class: 'body', id: 'gr-body' });
    const tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': t('tab.label'), hidden: true });
    // Language and colours: one button (the flag in use) that opens the bar with the choices.
    const prefs = F.bar(chosen, patch => { kept.focus = patch.lang || null; S.set(patch); });
    prefs.id = 'gr-prefs';
    const prefsBtn = h('button', { type: 'button', class: 'lang', 'aria-controls': 'gr-prefs', 'aria-label': t('prefs.open'), title: t('prefs.open'),
      onclick: () => openPrefs(!kept.prefs) }, F.flag(I.lang));
    function openPrefs(v) { kept.prefs = v; prefs.hidden = !v; prefsBtn.setAttribute('aria-expanded', String(v)); }
    openPrefs(kept.prefs);
    const box = h('section', { class: 'gr', 'aria-labelledby': 'gr-title', lang: I.lang },
      h('div', { class: 'card' },
        h('div', { class: 'head' }, logo(), h('h2', { class: 'title', id: 'gr-title', text: 'Going Rate' }), chip, prefsBtn, watchBtn, toggle),
        prefs,
        body, tabBar),
      status);
    shadow.append(style, box);
    boxes.push(box);
    paint(box);
    (doc.body || doc.documentElement).append(host);
    if (kept.focus) { const b = prefs.querySelector(`[data-lang="${kept.focus}"]`); kept.focus = null; if (b) b.focus({ preventScroll: true }); }

    function setCollapsed(v) {
      collapsed = v;
      box.classList.toggle('collapsed', v);
      toggle.setAttribute('aria-expanded', String(!v));
      toggle.setAttribute('aria-label', v ? t('panel.show') : t('panel.hide'));
      toggle.title = v ? t('panel.showTitle') : t('panel.hideTitle');
    }
    setCollapsed(collapsed);
    toggle.addEventListener('click', () => { kept.collapsed = !collapsed; setCollapsed(!collapsed); });
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !collapsed) { e.stopPropagation(); kept.collapsed = true; setCollapsed(true); toggle.focus(); }
    });

    function announce(text) { status.textContent = ''; setTimeout(() => { status.textContent = text; }, 30); }
    function setChip(text, cls) {
      chip.hidden = !text;
      chip.className = `chip ${cls || ''}`;
      chip.textContent = text || '';
    }
    function footer() {
      return h('p', { class: 'foot' },
        h('a', { href: I.guideUrl(), target: '_blank', rel: 'noopener noreferrer', text: t('foot.how') }),
        h('span', { text: t('foot.advice') }));
    }
    function show(...nodes) {
      tabBar.hidden = true;
      tabBar.replaceChildren();
      body.replaceChildren(watchInfo, ...nodes.filter(n => n != null), footer());
      body.scrollTop = 0;
    }
    // Show views as tabs: [key, label, nodes]. Empty views get no tab, and a single view needs none.
    function showViews(list) {
      const views = list.map(([key, label, nodes]) => [key, label, nodes.filter(n => n != null)]).filter(v => v[2].length);
      if (views.length < 2) { show(...views.flatMap(v => v[2])); return; }
      show(...views.map(([key, , nodes]) => h('div', { class: 'view', role: 'tabpanel', id: `gr-view-${key}`, 'aria-labelledby': `gr-tab-${key}` }, nodes)));
      tabBar.replaceChildren(...views.map(([key, label]) => h('button', { type: 'button', class: 'tab', role: 'tab', id: `gr-tab-${key}`,
        'aria-controls': `gr-view-${key}`, text: label, onclick: () => select(key) })));
      tabBar.hidden = false;
      select(views.some(v => v[0] === kept.view) ? kept.view : 'overview');
    }
    function select(key, focus) {
      kept.view = key;
      for (const el of body.querySelectorAll('.view')) el.hidden = el.id !== `gr-view-${key}`;
      for (const el of tabBar.children) {
        const on = el.id === `gr-tab-${key}`;
        el.setAttribute('aria-selected', String(on));
        el.tabIndex = on ? 0 : -1;
        if (on && focus) el.focus();
      }
      body.scrollTop = 0;
    }
    tabBar.addEventListener('keydown', e => {
      const all = [...tabBar.children], i = all.findIndex(el => el.getAttribute('aria-selected') === 'true');
      const to = { ArrowRight: (i + 1) % all.length, ArrowLeft: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      select(all[to].id.slice('gr-tab-'.length), true);
    });

    // Watchlist state from the content script: {available, saved, busy, entry, change, listUrl}.
    function setWatch(w) {
      const st = w || {};
      watchBtn.hidden = !st.available;
      watchBtn.disabled = !!st.busy;
      watchBtn.setAttribute('aria-pressed', String(!!st.saved));
      const label = st.saved ? t('watch.removeLabel') : t('watch.add');
      watchBtn.setAttribute('aria-label', label);
      watchBtn.title = st.saved ? t('watch.removeTitle') : t('watch.add');
      const e = st.saved ? st.entry : null;
      if (!e) { watchInfo.hidden = true; watchInfo.replaceChildren(); return; }
      const when = I.date(e.saved_at);
      const kids = [h('b', { text: t('watch.on') })];
      if (when) kids.push(t('watch.since', { date: when }));
      if (e.saved_price) kids.push(t('watch.at', { price: eur.format(e.saved_price) }));
      kids.push('.');
      const ch = st.change;
      if (ch) {
        kids.push(t('watch.now'), h('span', { class: ch.diff < 0 ? 'down' : 'up', text: `${eur.format(ch.to)} (${ch.diff < 0 ? '−' : '+'}${I.pct(ch.pct)})` }), '.');
      }
      watchInfo.replaceChildren(...kids);
      watchInfo.hidden = false;
    }
    function watchMessage(text) { announce(text); }

    function loading() {
      kept.view = 'overview';
      box.setAttribute('aria-busy', 'true');
      setChip('…');
      show(h('p', { class: 'msg' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('state.checking')));
      announce(t('say.checking'));
    }

    function message(kind, extra) {
      box.removeAttribute('aria-busy');
      const [title, text] = MESSAGES[kind] || ['Going Rate', ''];
      const nodes = [h('p', { class: 'msg-title', text: title }), h('p', { class: 'msg', text })];
      if (kind === 'stale') nodes.push(h('button', { type: 'button', class: 'retry', onclick: () => handlers.onReload && handlers.onReload(), text: t('btn.reload') }));
      if (kind === 'unreadable') nodes.push(h('button', { type: 'button', class: 'retry', onclick: () => handlers.onRetry && handlers.onRetry(), text: t('btn.tryAgain') }));
      setChip(t('short.na'));
      show(...nodes, extra || null);
      announce(t('announce', { text: title }));
    }

    function notCovered(reason) {
      box.removeAttribute('aria-busy');
      setChip(t('short.na'));
      show(h('p', { class: 'msg-title', text: t('notCovered.title') }),
        h('p', { class: 'msg', text: api(reason) || t('notCovered.text') }));
      announce(t('notCovered.say'));
    }

    // canRetry: false for answers that would not change on a retry (4xx), so no button is offered.
    function error(text, canRetry) {
      box.removeAttribute('aria-busy');
      setChip('!');
      show(h('p', { class: 'msg-title', text: t('error.title') }),
        h('p', { class: 'msg', text }),
        canRetry === false ? null
          : h('button', { type: 'button', class: 'retry', onclick: () => handlers.onRetry && handlers.onRetry(), text: t('btn.tryAgain') }));
      announce(t('error.say'));
    }

    function result(d, ex) {
      box.removeAttribute('aria-busy');
      const req = (ex && ex.body) || {};
      const info = (ex && ex.info) || {};
      const type = d.property_type || req.property_type;
      const asking = d.asking_price != null ? d.asking_price : req.asking_price;
      const area = type === 'land' ? (d.plot_area != null ? d.plot_area : req.plot_area)
        : type === 'other' ? null : (d.living_area != null ? d.living_area : req.living_area);
      const perM2 = v => (v && area ? `${eur.format(v / area)}/m²` : '—');
      const saleType = d.sale_type || req.sale_type;
      const startingBid = saleType === 'auction' || (d.price_kind || req.price_kind) === 'starting_bid';
      const band = d.band || 'not_comparable';
      const sentence = scoreSentence(d);

      const scoreBox = h('div', { class: `score ${band}` },
        h('p', { class: `big ${band}`, text: sentence }),
        d.comparable_reason ? h('p', { class: 'why', text: api(d.comparable_reason) }) : null,
        band === 'fair' && d.score != null && Math.round(Math.abs(d.score) * 100) > 0
          ? h('p', { class: 'why', text: t(d.score >= 0 ? 'fair.under' : 'fair.over', { p: Math.round(Math.abs(d.score) * 100) }) }) : null,
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr', text: t('tbl.figure') })),
            h('th', { scope: 'col', text: t('tbl.price') }), h('th', { scope: 'col', text: area ? (type === 'land' ? t('tbl.perM2Plot') : t('tbl.perM2')) : '' }))),
          h('tbody', {},
            h('tr', {}, h('th', { scope: 'row', text: startingBid ? t('tbl.startingBid') : t('tbl.asking') }),
              h('td', { text: asking ? eur.format(asking) : '—' }), h('td', { text: perM2(asking) })),
            h('tr', {}, h('th', { scope: 'row', text: t('tbl.going') }),
              h('td', { text: d.expected_price ? eur.format(d.expected_price) : '—' }), h('td', { text: perM2(d.expected_price) })))),
        confidenceLine(d));

      const notes = [];
      if (info.startingPrice) notes.push(t('note.startingPrice'));
      if (info.subjectToVat) notes.push(t('note.vat'));

      setChip(shortScore(d), band);
      const flags = flagList(d.flags);
      const x = d.costs && d.costs.extra;
      showViews([
        ['overview', t('tab.overview'), [scoreBox, ...notes.map(n => h('p', { class: 'note', text: n })), summarySection(d.costs),
          flags.length ? topFlags(flags) : flagsSection(flags)]],
        ['risks', t('tab.risks', { n: flags.length }), [flags.length ? flagsSection(flags) : null]],
        ['buy', t('tab.buy'), [costsSection(d.costs), extraSection(x, ['once'])]],
        ['run', t('tab.run'), [extraSection(x, ['month', 'year'])]],
      ]);
      announce(t('announce', { text: sentence }));
    }

    function confidenceLine(d) {
      const on = { high: 3, medium: 2, low: 1 }[d.confidence] || 0;
      const conf = on ? t(`conf.${d.confidence}`) : undefined;
      const n = d.explanation && d.explanation.n_local;
      const parts = [conf, n != null ? t('conf.sales', { n: int.format(n) }) : null, d.municipality && d.municipality.name].filter(Boolean);
      if (!parts.length) return null;
      return h('p', { class: 'conf' },
        on ? h('span', { class: 'bars', 'aria-hidden': 'true' }, [1, 2, 3].map(i => h('b', { class: i <= on ? 'on' : '' }))) : null,
        h('span', { text: parts.join(' · ') }));
    }

    function flagList(flags) {
      return (Array.isArray(flags) ? flags.filter(f => f && typeof f === 'object') : [])
        .sort((a, b) => (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9));
    }
    // The two most serious flags by name, on the first view; a click opens them all with their explanation.
    function topFlags(list) {
      return h('button', { type: 'button', class: 'top', onclick: () => select('risks', true) },
        h('span', { class: 'row all', text: t('flags.title', { n: list.length }) }),
        list.slice(0, 2).map(f => h('span', { class: 'row' }, h('i', { class: f.level || 'low', 'aria-hidden': 'true' }),
          h('span', {}, h('span', { class: 'sr', text: `${levelText(f.level)}: ` }), api(f.title) || ''))));
    }
    function flagsSection(list) {
      return h('section', { 'aria-labelledby': 'gr-flags' },
        h('h3', { id: 'gr-flags', text: t('flags.title', { n: list.length }) }),
        list.length
          ? h('ul', { class: 'flags' }, list.map(f => h('li', { class: `flag ${f.level || 'low'}` },
            h('b', {}, h('em', { text: levelText(f.level) }), api(f.title) || ''),
            f.detail ? h('span', { text: api(f.detail) }) : null)))
          : h('p', { class: 'none', text: t('flags.none') }));
    }
    function levelText(level) {
      if (!level) return t('level.note');
      return ['high', 'medium', 'low', 'info'].includes(level) ? t(`level.${level}`) : level;
    }

    function costsSection(c) {
      if (!c || !Array.isArray(c.scenarios) || !c.scenarios.length) return null;
      const rows = c.scenarios.slice(0, 2).map(s => h('tr', { class: 'cost-total' },
        h('th', { scope: 'row', text: api(s.label) || s.key || t('costs.scenario') }),
        h('td', { text: `${typeof s.total === 'number' && Number.isFinite(s.total) ? eur.format(s.total) : '—'}${typeof s.extra_pct === 'number' ? ` (+${I.pct(s.extra_pct, true)})` : ''}` })));
      return h('section', { 'aria-labelledby': 'gr-costs' },
        h('h3', { id: 'gr-costs', text: t('costs.title') }),
        h('table', {}, h('tbody', {}, rows)),
        c.basis === 'expected' ? h('p', { class: 'note', text: t('costs.basisExpected') }) : null,
        c.note ? h('p', { class: 'note', text: api(c.note) }) : null);
    }

    const num = v => typeof v === 'number' && Number.isFinite(v);
    // "3.87" in English, "3,87" in the other languages.
    const rateText = v => String(v).replace('.', I.lang === 'en' ? '.' : ',');

    // The three answers people look for first, right under the score: own money at signing, the monthly
    // cost and the all-in price (API costs.extra), with the loan and duty rate they assume in one line.
    function summarySection(c) {
      const x = c && c.extra;
      if (!x || typeof x !== 'object') return null;
      const a = x.all_in && typeof x.all_in === 'object' ? x.all_in : {};
      const tiles = [];
      if (num(a.cash_needed) && num(a.loan)) tiles.push(['signing', t('sum.signing'), eur.format(a.cash_needed), t('sum.signingSub')]);
      if (num(x.monthly_total)) tiles.push(['month', t('sum.month'), eur.format(x.monthly_total), t('sum.monthSub')]);
      if (num(a.total)) tiles.push(['all-in', t('sum.allIn'), eur.format(a.total), num(a.per_m2) ? `${eur.format(a.per_m2)}/m²` : null]);
      if (!tiles.length) return null;
      const items = Array.isArray(x.items) ? x.items : [];
      const pay = items.find(i => i && i.key === 'mortgage_payment' && num(i.amount) && num(i.years) && num(i.rate_pct));
      const sc = Array.isArray(c.scenarios) ? c.scenarios.find(s => s && s.key === a.scenario && s.label) : null;
      const parts = [
        num(a.loan) ? (pay ? t('sum.loanRate', { loan: eur.format(a.loan), years: pay.years, rate: rateText(pay.rate_pct) }) : t('sum.loan', { loan: eur.format(a.loan) })) : null,
        sc ? t('sum.duties', { scenario: api(sc.label) }) : null,
      ].filter(Boolean);
      const basis = [parts.length ? `${parts.join('; ')}.` : null, c.basis === 'expected' ? t('costs.basisExpected') : null].filter(Boolean).join(' ');
      return h('section', { class: 'sum', 'aria-label': t('sum.title') },
        h('dl', {}, tiles.map(([cls, label, value, sub]) => h('div', { class: `tile ${cls}` },
          h('dt', { text: label }), h('dd', { class: 'v', text: value }), sub ? h('dd', { class: 's', text: sub }) : null))),
        basis ? h('p', { class: 'note', text: basis }) : null);
    }

    // Costs beyond duties and notary, scaled by this home's living area, EPC and heating (API costs.extra),
    // grouped by when they are paid: once, every month, every year. The totals are in summarySection.
    const GROUPS = [['once', 'x.grpOnce'], ['month', 'x.grpMonth'], ['year', 'x.grpYear']];
    const groupOf = i => (i.period === 'year' ? 'year' : i.period === 'month' ? 'month' : 'once');
    function extraSection(x, periods) {
      if (!x || !Array.isArray(x.items) || !x.items.length) return null;
      const fuelText = i => {
        const f = t(`x.fuel.${i.fuel === 'electricity' ? 'electricity' : 'gas'}`);
        return i.fuel_assumed ? t('x.fuelAssumed', { fuel: f }) : f;
      };
      const row = (label, amount, sub, cls) => h('tr', { class: cls || '' },
        h('th', { scope: 'row' }, label, sub ? h('small', { class: 'x-sub', text: sub }) : null),
        h('td', { text: amount }));
      // The group's heading already says "every month" or "every year".
      const itemRow = i => {
        if (i.key === 'mortgage_duty') {
          return row(t('x.mortgage', { pct: I.pct(num(i.ltv) ? i.ltv : 0.8) }), eur.format(i.amount));
        }
        if (i.key === 'renovation') {
          return row(t('x.renovation'), eur.format(i.amount),
            t('x.renovationBasis', { m2: eur.format(i.per_m2), area: int.format(i.area), epc: i.epc }));
        }
        if (i.key === 'energy') {
          const p = { kwh: int.format(i.kwh_m2), area: int.format(i.area), fuel: fuelText(i), epc: i.epc || '' };
          return row(t('x.energy'), eur.format(i.amount), t(i.kwh_source === 'label' ? 'x.kwhLabel' : 'x.energyBasis', p));
        }
        if (i.key === 'mortgage_deed') {
          return row(t('x.mortgageDeed'), eur.format(i.amount),
            t('x.mortgageDeedBasis', { notary: eur.format(i.fee + i.admin + i.vat), fee: eur.format(i.mortgage_fee) }));
        }
        if (i.key === 'mortgage_payment') {
          return row(t('x.payment'), eur.format(i.amount), t('x.paymentBasis', {
            loan: eur.format(i.loan), years: i.years, rate: rateText(i.rate_pct),
            period: i.rate_period || '', interest: eur.format(i.total_interest) }));
        }
        if (i.key === 'home_insurance') {
          return row(t('x.homeInsurance'), eur.format(i.amount), t('x.homeInsuranceBasis', { year: i.survey_year || '' }));
        }
        if (i.key === 'loan_insurance') {
          return row(t('x.loanInsurance'), eur.format(i.amount),
            t('x.loanInsuranceBasis', { age: i.age, total: eur.format(i.total) }));
        }
        if (i.key === 'property_tax') {
          return row(t('x.propertyTax'), eur.format(i.amount),
            t(i.tax_year && i.tax_year < new Date().getFullYear() ? 'x.propertyTaxOlder' : 'x.propertyTaxBasis',
              { ki: eur.format(i.cadastral_income), year: i.tax_year || '', now: new Date().getFullYear() }));
        }
        return row(i.label || i.key, eur.format(i.amount));
      };
      const items = x.items.filter(i => i && typeof i === 'object' && num(i.amount));
      // One tbody per group; a group of two or more costs shows its subtotal on its header row.
      const groups = GROUPS.filter(([g]) => periods.includes(g)).map(([g, key]) => {
        const list = items.filter(i => groupOf(i) === g);
        if (!list.length) return null;
        const sum = list.reduce((s, i) => s + i.amount, 0);
        const subtotal = list.length < 2 ? '' : g === 'year' ? t('x.perYear', { v: eur.format(sum) })
          : g === 'month' ? t('x.perMonth', { v: eur.format(sum) }) : eur.format(sum);
        return h('tbody', { class: `grp-${g}` },
          h('tr', { class: 'grp' }, h('th', { scope: 'rowgroup', text: t(key) }), h('td', { text: subtotal })),
          list.map(itemRow));
      }).filter(Boolean);
      if (!groups.length) return null;
      const ni = Array.isArray(x.not_included) ? x.not_included.map(k => t(`x.ni.${k}`)).join(', ') : '';
      const id = `gr-extra-${periods[0]}`;
      const last = periods.includes('year');
      return h('section', { 'aria-labelledby': id },
        h('h3', { id, text: t('x.title') }),
        h('table', { class: 'extra' }, groups),
        last ? h('p', { class: 'note', text: t('x.note') }) : null,
        last && ni ? h('p', { class: 'note', text: t('x.notIncluded', { list: ni }) }) : null);
    }

    // No going rate available (e.g. Spain): asking price, price per m² and an explanation.
    function basic(b, note) {
      box.removeAttribute('aria-busy');
      const area = b.property_type === 'land' ? b.plot_area : b.living_area;
      setChip(area ? `${eur.format(b.asking_price / area)}/m²` : t('short.na'));
      showViews([['overview', t('tab.overview'), [note && note.rate ? h('div', { class: `score ${note.rate.band}` }, h('p', { class: `big ${note.rate.band}`, text: note.rate.sentence })) : null,
        h('table', {}, h('tbody', {},
          h('tr', {}, h('th', { scope: 'row', text: t('tbl.asking') }), h('td', { text: eur.format(b.asking_price) })),
          h('tr', {}, h('th', { scope: 'row', text: b.property_type === 'land' ? t('tbl.perM2Plot') : t('tbl.perM2') }), h('td', { text: area ? `${eur.format(b.asking_price / area)}/m²` : '—' })),
          note && note.rate ? h('tr', {}, h('th', { scope: 'row', text: t('eu.median') }), h('td', { text: `${eur.format(note.rate.m2)}/m²` })) : null,
          area ? h('tr', {}, h('th', { scope: 'row', text: t('tbl.area') }), h('td', { text: `${int.format(area)} m²` })) : null)),
        note && note.title ? h('p', { class: 'msg-title', text: note.title }) : null,
        note ? h('p', { class: 'msg', text: note.text }) : null]],
      ['let', t('tab.let'), [note && note.landlord ? h('section', { 'aria-labelledby': 'gr-let' },
          h('h3', { id: 'gr-let', text: note.landlord.title }),
          note.landlord.rows.length ? h('table', {}, h('tbody', {}, note.landlord.rows.map(r =>
            h('tr', { class: r.cls || '' }, h('th', { scope: 'row' }, r.label, r.sub ? h('small', { class: 'x-sub', text: r.sub }) : null),
              h('td', { text: r.value }))))) : null,
          note.landlord.texts.map(x => h('p', { class: 'note', text: x }))) : null]],
      ['costs', t('tab.costs'), [note && note.costs ? h('section', { 'aria-labelledby': 'gr-apply' },
          h('h3', { id: 'gr-apply', text: note.costs.title }),
          h('ul', { class: 'apply' }, note.costs.items.map(x => h('li', { text: x }))),
          Array.isArray(note.costs.amounts) && note.costs.amounts.length ? h('table', {}, h('tbody', {}, note.costs.amounts.map(r =>
            h('tr', { class: r.cls || '' }, h('th', { scope: 'row' }, r.label, r.sub ? h('small', { class: 'x-sub', text: r.sub }) : null),
              h('td', { text: r.value }))))) : null,
          h('p', { class: 'note', text: note.costs.text })) : null]]]);
      announce(area ? t('basic.say', { price: eur.format(b.asking_price / area) }) : t('basic.sayNoArea'));
    }

    function destroy() { host.remove(); }

    return { host, basic, loading, message, notCovered, error, result, destroy, setCollapsed, setWatch, watchMessage, isCollapsed: () => collapsed };
  }

  root.GoingRatePanel = { create, choose, scoreSentence, shortScore, MESSAGES };
})(typeof globalThis !== 'undefined' ? globalThis : this);
