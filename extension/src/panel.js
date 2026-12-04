// The Going Rate panel: fixed bottom-right, collapsible, inside a shadow root. Built with DOM calls
// (no innerHTML), so text from the page or the API is always shown as text.
(function (root) {
  'use strict';

  const SITE = 'https://goingrate.julietous.workers.dev/';
  const eur = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const int = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 });
  const LEVEL_ORDER = { high: 0, medium: 1, low: 2, info: 3 };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Fixed texts for the states that have no score.
  const MESSAGES = {
    price_on_request: ['No asking price', 'This listing shows its price on request, so there is nothing to compare.'],
    project: ['New-build project', 'This page groups several units. Open one unit to score it.'],
    sold: ['Marked as sold', 'Sold listings are not scored.'],
    life_annuity: ['Life annuity sale', 'A life annuity price (lijfrente / viager) is not a sale price, so it is not scored.'],
    no_postcode: ['No postcode on this page', 'The going rate is local, and this listing shows no postcode.'],
    unreadable: ['Listing details not found', 'Going Rate could not read this listing. Try again or reload the page.'],
    stale: ['Reload to score this listing', 'The listing changed without a page reload. Reload to score the one you see.'],
  };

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
    if (d.band === 'not_comparable' || d.score == null) return 'Not comparable';
    const p = Math.round(Math.abs(d.score) * 100);
    if (d.band === 'fair') return p === 0 ? 'At the going rate' : 'Around the going rate';
    if (d.band === 'under') return `${p}% under the going rate`;
    return `${p}% over the going rate`;
  }
  function shortScore(d) {
    if (d.band === 'not_comparable' || d.score == null) return 'n/a';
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
    let collapsed = (root.innerWidth || 1280) < 1024 || (root.innerHeight || 800) < 700;
    const chip = h('span', { class: 'chip', hidden: true });
    const toggle = h('button', { type: 'button', class: 'toggle', 'aria-controls': 'gr-body' }, chevron());
    // Watchlist star: hidden until the content script knows whether this listing can be saved.
    const watchBtn = h('button', { type: 'button', class: 'watch', hidden: true, 'aria-pressed': 'false' }, star());
    const watchInfo = h('p', { class: 'watchinfo', hidden: true });
    watchBtn.addEventListener('click', () => { if (handlers.onWatch) handlers.onWatch(watchBtn.getAttribute('aria-pressed') !== 'true'); });
    const status = h('p', { class: 'sr', role: 'status', 'aria-live': 'polite' });
    const body = h('div', { class: 'body', id: 'gr-body' });
    const box = h('section', { class: 'gr', 'aria-labelledby': 'gr-title' },
      h('div', { class: 'card' },
        h('div', { class: 'head' }, logo(), h('h2', { class: 'title', id: 'gr-title', text: 'Going Rate' }), chip, watchBtn, toggle),
        body),
      status);
    shadow.append(style, box);
    (doc.body || doc.documentElement).append(host);

    function setCollapsed(v) {
      collapsed = v;
      box.classList.toggle('collapsed', v);
      toggle.setAttribute('aria-expanded', String(!v));
      toggle.setAttribute('aria-label', v ? 'Show Going Rate details' : 'Hide Going Rate details');
      toggle.title = v ? 'Show details' : 'Hide details';
    }
    setCollapsed(collapsed);
    toggle.addEventListener('click', () => setCollapsed(!collapsed));
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !collapsed) { e.stopPropagation(); setCollapsed(true); toggle.focus(); }
    });

    function announce(text) { status.textContent = ''; setTimeout(() => { status.textContent = text; }, 30); }
    function setChip(text, cls) {
      chip.hidden = !text;
      chip.className = `chip ${cls || ''}`;
      chip.textContent = text || '';
    }
    function footer() {
      return h('p', { class: 'foot' },
        h('a', { href: SITE, target: '_blank', rel: 'noopener noreferrer', text: 'How this is calculated' }),
        h('span', { text: 'Not investment advice' }));
    }
    function show(...nodes) { body.replaceChildren(watchInfo, ...nodes.filter(n => n != null), footer()); body.scrollTop = 0; }

    // Watchlist state from the content script: {available, saved, busy, entry, change, listUrl}.
    function setWatch(w) {
      const st = w || {};
      watchBtn.hidden = !st.available;
      watchBtn.disabled = !!st.busy;
      watchBtn.setAttribute('aria-pressed', String(!!st.saved));
      const label = st.saved ? 'On your watchlist. Remove from watchlist' : 'Add to watchlist';
      watchBtn.setAttribute('aria-label', label);
      watchBtn.title = st.saved ? 'On your watchlist (click to remove)' : 'Add to watchlist';
      const e = st.saved ? st.entry : null;
      if (!e) { watchInfo.hidden = true; watchInfo.replaceChildren(); return; }
      const saved = e.saved_at ? new Date(e.saved_at) : null;
      const when = saved && !isNaN(saved) ? saved.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
      const kids = [h('b', { text: 'On your watchlist' })];
      if (when) kids.push(` since ${when}`);
      if (e.saved_price) kids.push(` at ${eur.format(e.saved_price)}`);
      kids.push('.');
      const ch = st.change;
      if (ch) {
        const pct = Math.abs(ch.pct * 100).toFixed(1).replace(/\.0$/, '');
        kids.push(' Now ', h('span', { class: ch.diff < 0 ? 'down' : 'up', text: `${eur.format(ch.to)} (${ch.diff < 0 ? '−' : '+'}${pct}%)` }), '.');
      }
      watchInfo.replaceChildren(...kids);
      watchInfo.hidden = false;
    }
    function watchMessage(text) { announce(text); }

    function loading() {
      box.setAttribute('aria-busy', 'true');
      setChip('…');
      show(h('p', { class: 'msg' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Checking the going rate…'));
      announce('Going Rate: checking the going rate');
    }

    function message(kind, extra) {
      box.removeAttribute('aria-busy');
      const [title, text] = MESSAGES[kind] || ['Going Rate', ''];
      const nodes = [h('p', { class: 'msg-title', text: title }), h('p', { class: 'msg', text })];
      if (kind === 'stale') nodes.push(h('button', { type: 'button', class: 'retry', onclick: () => handlers.onReload && handlers.onReload(), text: 'Reload page' }));
      if (kind === 'unreadable') nodes.push(h('button', { type: 'button', class: 'retry', onclick: () => handlers.onRetry && handlers.onRetry(), text: 'Try again' }));
      setChip('n/a');
      show(...nodes, extra || null);
      announce(`Going Rate: ${title}`);
    }

    function notCovered(reason) {
      box.removeAttribute('aria-busy');
      setChip('n/a');
      show(h('p', { class: 'msg-title', text: 'Not covered here' }),
        h('p', { class: 'msg', text: reason || 'Going Rate does not cover this area.' }));
      announce('Going Rate: not covered here');
    }

    // canRetry: false for answers that would not change on a retry (4xx), so no button is offered.
    function error(text, canRetry) {
      box.removeAttribute('aria-busy');
      setChip('!');
      show(h('p', { class: 'msg-title', text: 'Could not get a score' }),
        h('p', { class: 'msg', text }),
        canRetry === false ? null
          : h('button', { type: 'button', class: 'retry', onclick: () => handlers.onRetry && handlers.onRetry(), text: 'Try again' }));
      announce('Going Rate: could not get a score');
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
        d.comparable_reason ? h('p', { class: 'why', text: d.comparable_reason }) : null,
        band === 'fair' && d.score != null && Math.round(Math.abs(d.score) * 100) > 0
          ? h('p', { class: 'why', text: `${Math.round(Math.abs(d.score) * 100)}% ${d.score >= 0 ? 'under' : 'over'}, within the normal range.` }) : null,
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr', text: 'Figure' })),
            h('th', { scope: 'col', text: 'Price' }), h('th', { scope: 'col', text: area ? (type === 'land' ? 'Per m² plot' : 'Per m²') : '' }))),
          h('tbody', {},
            h('tr', {}, h('th', { scope: 'row', text: startingBid ? 'Starting bid' : 'Asking price' }),
              h('td', { text: asking ? eur.format(asking) : '—' }), h('td', { text: perM2(asking) })),
            h('tr', {}, h('th', { scope: 'row', text: 'Going rate' }),
              h('td', { text: d.expected_price ? eur.format(d.expected_price) : '—' }), h('td', { text: perM2(d.expected_price) })))),
        confidenceLine(d));

      const notes = [];
      if (info.startingPrice) notes.push('Immoweb marks this as a starting price (“from”), so the final price may be higher.');
      if (info.subjectToVat) notes.push('The price is subject to VAT (new build): purchase costs differ from the estimate below.');

      setChip(shortScore(d), band);
      show(scoreBox, ...notes.map(n => h('p', { class: 'note', text: n })), flagsSection(d.flags), costsSection(d.costs));
      announce(`Going Rate: ${sentence}`);
    }

    function confidenceLine(d) {
      const on = { high: 3, medium: 2, low: 1 }[d.confidence] || 0;
      const conf = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }[d.confidence];
      const n = d.explanation && d.explanation.n_local;
      const parts = [conf, n != null ? `${int.format(n)} local sales` : null, d.municipality && d.municipality.name].filter(Boolean);
      if (!parts.length) return null;
      return h('p', { class: 'conf' },
        on ? h('span', { class: 'bars', 'aria-hidden': 'true' }, [1, 2, 3].map(i => h('b', { class: i <= on ? 'on' : '' }))) : null,
        h('span', { text: parts.join(' · ') }));
    }

    function flagsSection(flags) {
      const list = Array.isArray(flags) ? flags.filter(f => f && typeof f === 'object') : [];
      list.sort((a, b) => (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9));
      return h('section', { 'aria-labelledby': 'gr-flags' },
        h('h3', { id: 'gr-flags', text: `Risk flags (${list.length})` }),
        list.length
          ? h('ul', { class: 'flags' }, list.map(f => h('li', { class: `flag ${f.level || 'low'}` },
            h('b', {}, h('em', { text: f.level || 'note' }), f.title || ''),
            f.detail ? h('span', { text: f.detail }) : null)))
          : h('p', { class: 'none', text: 'No risk flags found.' }));
    }

    function costsSection(c) {
      if (!c || !Array.isArray(c.scenarios) || !c.scenarios.length) return null;
      const rows = c.scenarios.slice(0, 2).map(s => h('tr', { class: 'cost-total' },
        h('th', { scope: 'row', text: s.label || s.key || 'Scenario' }),
        h('td', { text: `${typeof s.total === 'number' && Number.isFinite(s.total) ? eur.format(s.total) : '—'}${typeof s.extra_pct === 'number' ? ` (+${(s.extra_pct * 100).toFixed(1)}%)` : ''}` })));
      return h('section', { 'aria-labelledby': 'gr-costs' },
        h('h3', { id: 'gr-costs', text: 'Total cost to buy' }),
        h('table', {}, h('tbody', {}, rows)),
        c.basis === 'expected' ? h('p', { class: 'note', text: 'Based on the going rate, not on the starting bid.' }) : null,
        c.note ? h('p', { class: 'note', text: c.note }) : null);
    }

    // No going rate available (e.g. Spain): asking price, price per m² and an explanation.
    function basic(b, note) {
      box.removeAttribute('aria-busy');
      const area = b.property_type === 'land' ? b.plot_area : b.living_area;
      setChip(area ? `${eur.format(b.asking_price / area)}/m²` : 'n/a');
      show(h('table', {}, h('tbody', {},
          h('tr', {}, h('th', { scope: 'row', text: 'Asking price' }), h('td', { text: eur.format(b.asking_price) })),
          h('tr', {}, h('th', { scope: 'row', text: b.property_type === 'land' ? 'Per m² plot' : 'Per m²' }), h('td', { text: area ? `${eur.format(b.asking_price / area)}/m²` : '—' })),
          area ? h('tr', {}, h('th', { scope: 'row', text: 'Area' }), h('td', { text: `${int.format(area)} m²` })) : null)),
        note ? h('p', { class: 'msg-title', text: note.title }) : null,
        note ? h('p', { class: 'msg', text: note.text }) : null);
      announce(`Going Rate: ${area ? eur.format(b.asking_price / area) + ' per square metre' : 'asking price shown'}`);
    }

    function destroy() { host.remove(); }

    return { host, basic, loading, message, notCovered, error, result, destroy, setCollapsed, setWatch, watchMessage, isCollapsed: () => collapsed };
  }

  root.GoingRatePanel = { create, scoreSentence, shortScore, MESSAGES };
})(typeof globalThis !== 'undefined' ? globalThis : this);
