// Going Rate for Immoweb, content script for SEARCH RESULT pages (/nl/zoeken/..., /fr/recherche/...,
// /en/search/...). Puts a small Going Rate badge on every result card the user has on screen.
// It reads only the cards already in the page the user opened (extract.js fromCard), never fetches,
// paginates or prefetches other Immoweb pages, and keeps answers in memory for this page only.
(function () {
  'use strict';
  if (globalThis.__goingRateSearchLoaded) return;
  globalThis.__goingRateSearchLoaded = true;

  const BATCH_API = 'https://goingrate.julietous.workers.dev/api/score/batch';
  const HOW = 'https://goingrate.julietous.workers.dev/';
  const MAX_BATCH = 60;
  const DEBOUNCE_MS = 300;
  const TIMEOUT_MS = 20000;
  const X = globalThis.GoingRateExtract;
  const CARD_SEL = 'article.card--result';
  const LEVEL_ORDER = { high: 0, medium: 1, low: 2, info: 3 };
  const eur = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

  // Memory only, this page: listing number (never sent) -> {body, data} once answered.
  const answers = new Map();
  const pending = new Map();     // listing number -> [badge, ...] waiting for the answer
  const seen = new WeakSet();    // card elements already handled
  let keySeq = 0;
  let timer = null;
  let openPop = null;

  const CSS = `
:host { all: initial; display: inline-block; position: relative; vertical-align: middle; margin: 4px 0 0 8px;
  font: 600 13px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; z-index: 5; }
button.b { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
  padding: 3px 9px; border-radius: 999px; border: 1px solid var(--line); background: var(--bg); color: var(--ink);
  box-shadow: 0 0 0 3px var(--glow), 0 1px 2px rgba(0,0,0,.12); white-space: nowrap; font: inherit; }
button.b:focus-visible { outline: 2px solid #1f4fd1; outline-offset: 2px; }
button.b::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--dot); }
.under { --ink: #1a7a43; --bg: #edf7f0; --line: #9fd0b0; --glow: rgba(26,122,67,.14); --dot: #1a7a43; }
.fair { --ink: #3d434c; --bg: #f3f3f4; --line: #cfd2d6; --glow: rgba(61,67,76,.10); --dot: #8a9099; }
.over { --ink: #b42f2f; --bg: #fcefef; --line: #e9a9a9; --glow: rgba(180,47,47,.14); --dot: #b42f2f; }
.nc { --ink: #0b6f80; --bg: #ecf8fa; --line: #2aa5b8; --glow: rgba(11,111,128,.14); --dot: #0b8aa0; }
.nc button.b, button.b.nc { border-style: dashed; }
.none, .wait { --ink: #5f6570; --bg: #f7f7f5; --line: #d9d9d4; --glow: rgba(0,0,0,.04); --dot: #b5b9bf; }
.wait button.b { font-weight: 500; }
.pop { position: absolute; left: 0; top: calc(100% + 6px); width: 260px; box-sizing: border-box; padding: 12px 14px;
  background: #fff; color: #1d2024; border: 1px solid #e2e0d9; border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0,0,0,.18); font: 400 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  z-index: 10; white-space: normal; }
.pop[hidden] { display: none; }
.pop h3 { margin: 0 0 6px; font-size: 14px; font-weight: 700; }
.pop table { border-collapse: collapse; width: 100%; margin: 4px 0 6px; }
.pop th { text-align: left; font-weight: 500; color: #4a5059; padding: 2px 6px 2px 0; }
.pop td { text-align: right; padding: 2px 0; font-variant-numeric: tabular-nums; }
.pop p { margin: 4px 0; }
.pop ul { margin: 4px 0; padding-left: 16px; }
.pop .conf { color: #4a5059; }
.pop a { color: #1f4fd1; }
`;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) el.append(k);
    return el;
  }

  const NO_SCORE = {
    price_on_request: 'Price on request: nothing to compare.',
    project: 'New-build project: open one unit to score it.',
    life_annuity: 'Life annuity sale: no market price.',
    sold: 'Marked as sold.',
    no_postcode: 'No postcode on this card.',
    not_for_sale: 'Not for sale.',
    unreadable: 'Going Rate could not read this card.',
    not_covered: 'Outside the covered provinces (Antwerpen, Limburg, Oost-Vlaanderen, Vlaams-Brabant).',
    error: 'Going Rate could not score this result.',
  };

  // Badge text, class and spoken label for an API answer.
  function verdict(d) {
    if (!d || d.error) return { text: 'no score', cls: 'none', say: 'no score' };
    if (d.covered === false) return { text: 'no score', cls: 'none', say: 'no score, outside the covered area' };
    const pct = typeof d.score === 'number' ? Math.round(Math.abs(d.score) * 100) : null;
    if (d.band === 'under' && pct !== null) return { text: `−${pct}% under`, cls: 'under', say: `${pct}% under the going rate` };
    if (d.band === 'over' && pct !== null) return { text: `+${pct}% over`, cls: 'over', say: `${pct}% over the going rate` };
    if (d.band === 'fair') return { text: '≈ fair', cls: 'fair', say: 'around the going rate' };
    return { text: 'not comparable', cls: 'nc', say: 'not comparable' };
  }

  function popContent(d, body, reasonKey) {
    const nodes = [h('h3', { text: 'Going Rate' })];
    if (reasonKey || !d || d.error || d.covered === false) {
      const why = reasonKey ? NO_SCORE[reasonKey] : d && d.covered === false ? (d.reason || NO_SCORE.not_covered)
        : (d && typeof d.error === 'string' ? `Going Rate could not score this result: ${d.error}` : NO_SCORE.error);
      nodes.push(h('p', { text: why }));
    } else {
      const v = verdict(d);
      const area = body.property_type === 'land' ? body.plot_area : body.living_area;
      const m2 = n => (n && area ? `${eur.format(n / area)}/m²` : '—');
      nodes.push(h('p', { class: 'verdict', text: v.say.charAt(0).toUpperCase() + v.say.slice(1) + (d.comparable_reason ? `: ${d.comparable_reason}` : '') }));
      nodes.push(h('table', {},
        h('tr', {}, h('th', { text: 'Going rate' }), h('td', { text: d.expected_price ? eur.format(d.expected_price) : '—' })),
        h('tr', {}, h('th', { text: 'Asking / m²' }), h('td', { text: m2(body.asking_price) })),
        h('tr', {}, h('th', { text: 'Going rate / m²' }), h('td', { text: m2(d.expected_price) }))));
      const conf = d.confidence ? `${d.confidence.charAt(0).toUpperCase()}${d.confidence.slice(1)} confidence` : 'Confidence unknown';
      const muni = d.municipality && d.municipality.name ? ` · ${d.municipality.name}` : '';
      nodes.push(h('p', { class: 'conf', text: conf + muni }));
      const flags = (Array.isArray(d.flags) ? d.flags.slice() : [])
        .sort((a, b) => (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9)).slice(0, 2);
      if (flags.length) nodes.push(h('ul', { class: 'flags' }, flags.map(f => h('li', { text: f.title || '' }))));
    }
    nodes.push(h('p', {}, h('a', { href: HOW, target: '_blank', rel: 'noopener noreferrer', text: 'How this is calculated' })));
    return nodes;
  }

  function closePop() {
    if (!openPop) return;
    openPop.pop.hidden = true;
    openPop.btn.setAttribute('aria-expanded', 'false');
    openPop = null;
  }

  // One badge (shadow root, so Immoweb's styles do not leak in) next to the card's price.
  function makeBadge(card) {
    const host = document.createElement('span');
    host.className = 'goingrate-badge';
    const root = host.attachShadow({ mode: 'open' });
    const wrap = h('span', { class: 'wait' });
    const popId = `gr-pop-${++keySeq}`;
    const btn = h('button', { class: 'b', type: 'button', 'aria-expanded': 'false', 'aria-controls': popId,
      'aria-label': 'Going Rate: scoring…', text: 'Going Rate…' });
    const pop = h('div', { class: 'pop', id: popId, role: 'dialog', 'aria-label': 'Going Rate details', hidden: '' });
    wrap.append(btn, pop);
    root.append(h('style', { text: CSS }), wrap);
    const stop = e => { e.stopPropagation(); };
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']) host.addEventListener(ev, stop);
    btn.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      if (openPop && openPop.btn === btn) { closePop(); return; }
      closePop();
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      openPop = { btn, pop };
    });
    host.addEventListener('click', e => e.stopPropagation());
    host.addEventListener('keydown', e => {
      if (e.key === 'Escape' && openPop && openPop.btn === btn) { e.stopPropagation(); closePop(); btn.focus(); }
    });
    const anchor = card.querySelector('.card--result__price-container') || card.querySelector('.card--result__price')
      || card.querySelector('.card__title') || card;
    anchor.append(host);
    const badge = { host, wrap, btn, pop };
    badge.set = (d, body, reasonKey) => {
      const v = reasonKey ? { text: 'no score', cls: 'none', say: 'no score' } : verdict(d);
      wrap.className = v.cls;
      btn.textContent = v.text;
      btn.setAttribute('aria-label', `Going Rate: ${v.say}. Show details`);
      pop.replaceChildren(...popContent(d, body, reasonKey));
    };
    return badge;
  }

  // Background worker first (host permission: no CORS, no page referrer); direct fetch as a fallback.
  async function directBatch(items) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(BATCH_API, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }),
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctrl.signal,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, data };
    } catch {
      return { networkError: true };
    } finally { clearTimeout(t); }
  }
  function requestBatch(items) {
    const rt = globalThis.chrome && chrome.runtime;
    if (!rt || !rt.id || typeof rt.sendMessage !== 'function') return directBatch(items);
    return new Promise(resolve => {
      try {
        rt.sendMessage({ type: 'goingrate:batch', items }, res => {
          if (rt.lastError || !res) resolve(directBatch(items));
          else resolve(res);
        });
      } catch { resolve(directBatch(items)); }
    });
  }

  async function sendBatch(group) {
    // group: [{key, id, body}]; the key is a per-page counter, not the listing number.
    const res = await requestBatch(group.map(g => Object.assign({ key: g.key }, X.toRequest(g.body))));
    const byKey = new Map();
    if (!res.networkError && res.status < 400 && res.data && Array.isArray(res.data.results)) {
      for (const r of res.data.results) if (r && typeof r.key === 'string') byKey.set(r.key, r);
    }
    for (const g of group) {
      const r = byKey.get(g.key);
      const data = r ? r : { error: res.networkError ? 'not reachable' : 'no answer' };
      if (r) answers.set(g.id, { body: g.body, data });   // keep failures retryable on a reload only
      for (const b of pending.get(g.id) || []) b.set(data, g.body);
      pending.delete(g.id);
    }
  }

  function scan() {
    timer = null;
    if (!X.isSearchUrl(location.href)) return;
    const todo = [];
    for (const card of document.querySelectorAll(CARD_SEL)) {
      if (seen.has(card) || card.querySelector('.goingrate-badge')) continue;
      seen.add(card);
      const ex = X.fromCard(card);
      if (ex.status === 'unreadable' && !ex.cardId) continue;
      const badge = makeBadge(card);
      if (ex.status !== 'ok') { badge.set(null, null, ex.status); continue; }
      const done = answers.get(ex.cardId);
      if (done) { badge.set(done.data, done.body); continue; }
      if (pending.has(ex.cardId)) { pending.get(ex.cardId).push(badge); continue; }
      pending.set(ex.cardId, [badge]);
      todo.push({ key: `k${++keySeq}`, id: ex.cardId, body: ex.body });
    }
    for (let i = 0; i < todo.length; i += MAX_BATCH) sendBatch(todo.slice(i, i + MAX_BATCH));
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(scan, DEBOUNCE_MS);
  }

  document.addEventListener('click', e => { if (openPop && !e.composedPath().includes(openPop.pop)) closePop(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
  new MutationObserver(muts => {
    if (muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && !(n.classList && n.classList.contains('goingrate-badge'))))) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true });
  // SPA: a new search (other filters, next page the user clicked) changes the URL without a reload.
  let lastHref = location.href;
  setInterval(() => { if (location.href !== lastHref) { lastHref = location.href; schedule(); } }, 1000);
  schedule();
})();
