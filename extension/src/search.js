// Going Rate for Immoweb, content script for SEARCH RESULT pages (/nl/zoeken/..., /fr/recherche/...,
// /en/search/...). Puts a small Going Rate badge on the result cards the user has on (or near) screen.
// It reads only the cards already in the page the user opened (extract.js fromCard), never fetches,
// paginates or prefetches other Immoweb pages, and keeps answers in memory for this page only.
// Cards are scored only when they come within ~400px of the viewport, each at most once per page.
(function () {
  'use strict';
  if (globalThis.__goingRateSearchLoaded) return;
  globalThis.__goingRateSearchLoaded = true;

  const I = globalThis.GoingRateI18n;
  const t = I.t;
  const batchUrl = () => `https://goingrate.julietous.workers.dev/api/score/batch?lang=${I.lang}`;
  const MAX_BATCH = 60;
  const DEBOUNCE_MS = 150;       // gathers the cards that scroll into view together into one request
  const SCAN_MS = 250;
  const ROOT_MARGIN = '400px 0px';
  const TIMEOUT_MS = 20000;
  const X = globalThis.GoingRateExtract;
  const N = globalThis.GoingRateNet;
  const S = globalThis.GoingRateSettings;
  const W = globalThis.GoingRateWatchlist;
  const CARD_SEL = 'article.card--result';
  const HOST_CLASS = 'goingrate-badge';
  const LEVEL_ORDER = { high: 0, medium: 1, low: 2, info: 3 };
  const eur = I.eurFormat();

  // Memory only, this page. The listing number (cardId) never leaves the page: requests carry a counter key.
  const answers = new Map();     // cardId -> {body, data}: final answers (scores, not covered, 4xx item errors)
  const failed = new Map();      // cardId -> {body, why}: passing failures, waiting for the user's Retry
  const requested = new Set();   // cardId asked for (in flight or answered)
  const queue = new Map();       // cardId -> body: near the viewport, waiting for the debounce
  const badgesById = new Map();  // cardId -> Set of badges showing that card
  const badgeOf = new WeakMap(); // host element -> badge
  const near = new WeakSet();    // card elements that came within ROOT_MARGIN of the viewport
  let observed = new WeakSet();  // card elements the IntersectionObserver watches
  let active = false;            // settings: extension on AND search badges on
  let keySeq = 0;
  let flushTimer = null, scanTimer = null;
  let openPop = null;
  let live = null;
  let watched = new Map();       // watchlist id -> entry (this browser's watchlist, read from local storage)
  const observedIds = new Set(); // watched listings whose price was already recorded on this page

  const CSS = `
:host { all: initial; display: inline-block; position: relative; vertical-align: middle;
  /* Negative block margins: the badge never makes the price line taller, so the card does not move. */
  margin: -6px 0 -6px 8px; height: 22px;
  font: 600 13px/20px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; z-index: 5; }
button.b { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
  height: 22px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--line); background: var(--bg); color: var(--ink);
  box-shadow: 0 0 0 3px var(--glow), 0 1px 2px rgba(0,0,0,.12); white-space: nowrap; font: inherit; }
button.b:focus-visible { outline: 2px solid #1f4fd1; outline-offset: 2px; }
button.b::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--dot); flex: none; }
.under { --ink: #1a7a43; --bg: #edf7f0; --line: #9fd0b0; --glow: rgba(26,122,67,.14); --dot: #1a7a43; }
.fair { --ink: #3d434c; --bg: #f3f3f4; --line: #cfd2d6; --glow: rgba(61,67,76,.10); --dot: #8a9099; }
.over { --ink: #b42f2f; --bg: #fcefef; --line: #e9a9a9; --glow: rgba(180,47,47,.14); --dot: #b42f2f; }
.nc { --ink: #0b6f80; --bg: #ecf8fa; --line: #2aa5b8; --glow: rgba(11,111,128,.14); --dot: #0b8aa0; }
.nc button.b { border-style: dashed; }
.none, .wait { --ink: #5f6570; --bg: #f7f7f5; --line: #d9d9d4; --glow: rgba(0,0,0,.04); --dot: #b5b9bf; }
.err { --ink: #8a4a06; --bg: #fdf6ec; --line: #e7c08f; --glow: rgba(154,82,8,.12); --dot: #b86a12; }
.wait button.b { font-weight: 500; min-width: 38px; justify-content: center; }
.wait button.b::before { animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .25; } }
@media (prefers-reduced-motion: reduce) { .wait button.b::before { animation: none; } }
.pop { position: absolute; left: 0; top: calc(100% + 8px); width: 264px; box-sizing: border-box; padding: 12px 14px;
  background: #fff; color: #1d2024; border: 1px solid #d9d6cc; border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0,0,0,.18); font: 400 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  z-index: 10; white-space: normal; text-align: left; }
.pop.up { top: auto; bottom: calc(100% + 8px); }
.pop.end { left: auto; right: 0; }
.pop[hidden] { display: none; }
.pop h3 { margin: 0 0 6px; font-size: 14px; font-weight: 700; }
.pop table { border-collapse: collapse; width: 100%; margin: 4px 0 6px; }
.pop th { text-align: left; font-weight: 500; color: #4a5059; padding: 2px 6px 2px 0; }
.pop td { text-align: right; padding: 2px 0; font-variant-numeric: tabular-nums; }
.pop p { margin: 4px 0; }
.pop ul { margin: 4px 0; padding-left: 16px; }
.pop .conf, .pop .legend { color: #4a5059; }
.pop .legend { font-size: 12px; margin-top: 8px; }
.pop .legend i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin: 0 3px 0 0; vertical-align: 0; }
.pop .legend span { white-space: nowrap; margin-right: 6px; }
.pop .legend .under { background: #1a7a43; } .pop .legend .fair { background: #8a9099; }
.pop .legend .over { background: #b42f2f; } .pop .legend .nc { background: transparent; border: 1.5px dashed #0b8aa0; width: 5px; height: 5px; }
.pop a { color: #1f4fd1; text-underline-offset: 2px; }
.pop .links { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 6px; }
.pop button.retry { all: unset; box-sizing: border-box; cursor: pointer; margin-top: 6px; padding: 5px 12px; border-radius: 8px;
  background: #1f4fd1; color: #fff; font-weight: 600; }
.pop button.retry:focus-visible { outline: 2px solid #1f4fd1; outline-offset: 2px; }
button.b.w::after { content: "★"; color: #b7791f; margin-left: 1px; }
.pop button.watch { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
  margin-top: 6px; padding: 4px 10px; border-radius: 8px; border: 1px solid #d9d6cc; background: #fff; color: #1d2024; font-weight: 600; }
.pop button.watch[aria-pressed="true"] { border-color: #b7791f; color: #8a5a12; background: #fdf6ec; }
.pop button.watch:focus-visible { outline: 2px solid #1f4fd1; outline-offset: 2px; }
.pop .wnote { color: #4a5059; font-size: 12px; }
.pop .wnote .down { color: #1a7a43; font-weight: 600; } .pop .wnote .up { color: #b42f2f; font-weight: 600; }
:host([data-theme="dark"]) .pop { background: #161a20; color: #e8eaed; border-color: #2f353e; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
:host([data-theme="dark"]) .pop :is(th, .conf, .legend, .wnote) { color: #c3c8d0; }
:host([data-theme="dark"]) .pop a { color: #8ab4ff; }
:host([data-theme="dark"]) .pop button.watch { background: #1e232a; color: #e8eaed; border-color: #3c434d; }
:host([data-theme="dark"]) .pop button.watch[aria-pressed="true"] { color: #f2b75a; border-color: #f2b75a; }
:host([data-theme="dark"]) .pop .wnote .down { color: #7fd3a0; } :host([data-theme="dark"]) .pop .wnote .up { color: #ff9a92; }
`;
  const LIVE_CSS = `:host { all: initial; }
p { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }`;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k === 'onclick') el.addEventListener('click', v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null) el.append(k);
    return el;
  }

  // Short texts for the badge details, in the page's language.
  const texts = (keys, text) => Object.defineProperties({}, Object.fromEntries(keys.map(k => [k, { get: () => text(k) }])));
  const NO_SCORE = texts(['price_on_request', 'project', 'life_annuity', 'sold', 'no_postcode', 'not_for_sale',
    'unreadable', 'not_covered', 'error'], k => t(`noScore.${k}`));
  const FAILED = texts(['unreachable', 'busy', 'server'], k => t(`failed.${k}`));

  // ------------------------------------------------------------ screen reader announcements
  function announce(text) {
    if (!active) return;   // badges switched off: no live region, nothing to announce
    if (!live || !live.isConnected) {
      live = h('span', { id: 'goingrate-live', lang: I.lang });
      const root = live.attachShadow({ mode: 'open' });
      root.append(h('style', { text: LIVE_CSS }), h('p', { role: 'status', 'aria-live': 'polite' }));
      (document.body || document.documentElement).append(live);
    }
    const p = live.shadowRoot.querySelector('p');
    p.textContent = text;
  }

  // ------------------------------------------------------------ badge
  // Badge text, class and spoken label for an API answer.
  const NONE = { get text() { return t('badge.none'); }, cls: 'none', get say() { return t('say.none'); } };
  function verdict(d) {
    if (!d || d.error) return NONE;
    if (d.covered === false) return { text: t('badge.none'), cls: 'none', say: t('say.notCovered') };
    const p = typeof d.score === 'number' ? Math.round(Math.abs(d.score) * 100) : null;
    if (d.band === 'under' && p !== null) return { text: t('badge.under', { p }), cls: 'under', say: t('sentence.under', { p }) };
    if (d.band === 'over' && p !== null) return { text: t('badge.over', { p }), cls: 'over', say: t('sentence.over', { p }) };
    if (d.band === 'fair') return { text: t('badge.fair'), cls: 'fair', say: t('say.fair') };
    return { text: t('badge.nc'), cls: 'nc', say: t('say.nc') };
  }

  const howLink = () => h('a', { href: I.guideUrl(), target: '_blank', rel: 'noopener noreferrer', text: t('foot.how') });
  const api = s => globalThis.GoingRateTexts.tr(s, I.lang);   // a text from the service, in the reader's language
  const legend = () => h('p', { class: 'legend', 'aria-label': t('legend.label') },
    ['under', 'fair', 'over', 'nc'].map(c => h('span', { 'aria-hidden': 'true' }, h('i', { class: c }), t(`legend.${c}`))));

  function popContent(d, body, reasonKey) {
    const nodes = [h('h3', { text: 'Going Rate' })];
    const links = [];
    if (reasonKey || !d || d.error || d.covered === false) {
      const why = reasonKey ? NO_SCORE[reasonKey] : d && d.covered === false ? (api(d.reason) || NO_SCORE.not_covered)
        : (d && typeof d.error === 'string' ? t('pop.cannotDetail', { detail: d.error }) : NO_SCORE.error);
      nodes.push(h('p', { text: why }));
    } else {
      const v = verdict(d);
      const area = body.property_type === 'land' ? body.plot_area : body.living_area;
      const m2 = n => (n && area ? `${eur.format(n / area)}/m²` : '—');
      nodes.push(h('p', { class: 'verdict', text: v.say.charAt(0).toUpperCase() + v.say.slice(1) + (d.comparable_reason ? `: ${api(d.comparable_reason)}` : '') }));
      nodes.push(h('table', {},
        h('tr', {}, h('th', { text: t('tbl.going') }), h('td', { text: d.expected_price ? eur.format(d.expected_price) : '—' })),
        h('tr', {}, h('th', { text: t('pop.asking') }), h('td', { text: m2(body.asking_price) })),
        h('tr', {}, h('th', { text: t('pop.goingM2') }), h('td', { text: m2(d.expected_price) }))));
      const conf = ['high', 'medium', 'low'].includes(d.confidence) ? t(`conf.${d.confidence}`)
        : typeof d.confidence === 'string' && d.confidence ? `${d.confidence.charAt(0).toUpperCase()}${d.confidence.slice(1)} confidence` : t('conf.unknown');
      const m = d.municipality || {};
      nodes.push(h('p', { class: 'conf', text: conf + (m.name ? ` · ${m.name}` : '') }));
      const flags = (Array.isArray(d.flags) ? d.flags.filter(f => f && typeof f === 'object') : [])
        .sort((a, b) => (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9)).slice(0, 2);
      if (flags.length) nodes.push(h('ul', { class: 'flags' }, flags.map(f => h('li', { text: api(f.title) || '' }))));
      nodes.push(legend());
      if (typeof m.nis === 'string' && /^\d{5}$/.test(m.nis) && m.name && m.map !== false) {
        links.push(h('a', { class: 'muni', href: I.mapUrl(`#m-${m.nis}`), target: '_blank', rel: 'noopener noreferrer', text: t('pop.goingIn', { name: m.name }) }));
      }
    }
    links.push(howLink());
    nodes.push(h('p', { class: 'links' }, links));
    return nodes;
  }

  // Watchlist button (and price change for a saved listing) at the bottom of a badge's details.
  function watchNodes(badge) {
    if (!W || !badge.wid) return [];
    const e = watched.get(badge.wid) || null;
    const ok = badge.last && badge.last.body && !badge.last.reasonKey;
    if (!e && !ok) return [];
    const nodes = [];
    const ch = W.priceChange(e);
    if (ch) {
      nodes.push(h('p', { class: 'wnote' }, t('pop.savedAt', { price: eur.format(ch.from) }),
        h('span', { class: ch.diff < 0 ? 'down' : 'up', text: `${ch.diff < 0 ? '−' : '+'}${I.pct(ch.pct)}` })));
    }
    nodes.push(h('button', {
      type: 'button', class: 'watch', 'aria-pressed': String(!!e),
      text: e ? t('pop.onWatch') : t('pop.addWatch'),
      onclick: () => toggleWatch(badge, !e),
    }));
    return nodes;
  }

  async function toggleWatch(badge, add) {
    const last = badge.last || {};
    try {
      if (add) {
        const res = await W.add(W.entryFrom({ id: badge.wid, url: badge.url, title: W.titleFor(last.body), body: last.body, data: last.d }));
        announce(res && res.full ? t('watch.full', { max: W.MAX_ENTRIES }) : t('watch.added'));
      } else {
        await W.remove(badge.wid);
        announce(t('watch.removed'));
      }
      watched = new Map((await W.list()).map(e => [e.id, e]));
    } catch {
      announce(t('watch.failed'));
    }
    refreshWatchMarks();
    const btn = badge.pop.querySelector('button.watch');
    if (btn) btn.focus();
  }

  // Star on the badges of saved listings; details re-drawn so their button shows the new state.
  function refreshWatchMarks() {
    for (const set of badgesById.values()) for (const b of set) {
      if (!b.host.isConnected || !b.wid) continue;
      b.btn.classList.toggle('w', watched.has(b.wid));
      if (b.state === 'done') b.redraw();
    }
  }

  // A saved listing seen in these results: record its current price (once per page).
  function observeWatched(id, body, data) {
    if (!W) return;
    const wid = W.idFor('immoweb', id);
    if (!watched.has(wid) || observedIds.has(wid)) return;
    observedIds.add(wid);
    W.observe(wid, { body, data }).catch(() => {});
  }

  function closePop(refocus) {
    if (!openPop) return;
    const { host, btn, pop } = openPop;
    pop.hidden = true;
    host.style.zIndex = '';
    btn.setAttribute('aria-expanded', 'false');
    openPop = null;
    if (refocus) btn.focus();
  }

  function openPopFor(badge) {
    closePop(false);
    const { host, btn, pop } = badge;
    pop.classList.remove('up', 'end');
    pop.style.transform = '';
    pop.hidden = false;
    host.style.zIndex = '6';   // above the badges of the cards below, which come later in the page
    btn.setAttribute('aria-expanded', 'true');
    openPop = badge;
    // Keep it on screen: open upwards near the bottom, align right near the right edge.
    const r = pop.getBoundingClientRect();
    if (r.bottom > innerHeight - 8 && r.top - r.height - btn.offsetHeight - 16 > 0) pop.classList.add('up');
    if (r.right > innerWidth - 8) pop.classList.add('end');
    // Where neither side has room for all of it, or on a phone: move it just far enough to be seen whole.
    const q = pop.getBoundingClientRect();
    const shift = (from, to, size) => (from < 8 ? 8 - from : to > size - 8 ? Math.max(8 - from, size - 8 - to) : 0);
    const dx = shift(q.left, q.right, document.documentElement.clientWidth), dy = shift(q.top, q.bottom, innerHeight);
    if (dx || dy) pop.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  // One badge (shadow root, so Immoweb's styles do not leak in), inside the card's price line.
  function makeBadge(card, id, url) {
    const host = document.createElement('span');
    host.className = HOST_CLASS;
    paint(host);
    const root = host.attachShadow({ mode: 'open' });
    const wrap = h('span', { class: 'wait', lang: I.lang });
    const popId = `gr-pop-${++keySeq}`;
    const btn = h('button', { class: 'b', type: 'button', 'aria-expanded': 'false', 'aria-controls': popId });
    const pop = h('div', { class: 'pop', id: popId, role: 'group', 'aria-label': t('pop.details'), hidden: true });
    wrap.append(btn, pop);
    root.append(h('style', { text: CSS }), wrap);
    const loc = W && url ? W.cleanUrl(url) : null;
    const badge = { id, host, wrap, btn, pop, state: null, last: null,
      wid: W && id && loc ? W.idFor(loc.site, id) : null, url: loc ? loc.url : null };

    // Clicks on the badge never reach Immoweb's card (no navigation), except our own links.
    const stop = e => { e.stopPropagation(); };
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']) host.addEventListener(ev, stop);
    host.addEventListener('click', e => {
      e.stopPropagation();
      if (!e.composedPath().some(n => n && n.tagName === 'A')) e.preventDefault();
    });
    btn.addEventListener('click', () => {
      if (openPop === badge) closePop(false); else openPopFor(badge);
    });
    host.addEventListener('keydown', e => {
      if (e.key === 'Escape' && openPop === badge) { e.stopPropagation(); e.preventDefault(); closePop(true); }
    });
    // Tabbing out of the badge closes its details (relatedTarget is retargeted to the host inside it).
    host.addEventListener('focusout', e => {
      const to = e.relatedTarget;
      if (openPop === badge && to && to !== host && !host.contains(to)) closePop(false);
    });

    badge.loading = () => {
      badge.state = 'wait';
      wrap.className = 'wait';
      btn.textContent = '…';
      btn.setAttribute('aria-busy', 'true');
      btn.setAttribute('aria-label', t('aria.checking'));
      pop.replaceChildren(h('h3', { text: 'Going Rate' }), h('p', { text: t('state.checking') }), h('p', { class: 'links' }, howLink()));
    };
    badge.set = (d, body, reasonKey) => {
      badge.state = 'done';
      badge.last = { d, body, reasonKey };
      const v = reasonKey ? NONE : verdict(d);
      wrap.className = v.cls;
      btn.textContent = v.text;
      btn.removeAttribute('aria-busy');
      btn.setAttribute('aria-label', t('aria.verdict', { say: v.say }));
      pop.replaceChildren(...popContent(d, body, reasonKey), ...watchNodes(badge));
      btn.classList.toggle('w', !!(badge.wid && watched.has(badge.wid)));
      if (badge.wid && watched.has(badge.wid)) btn.setAttribute('aria-label', t('aria.verdictSaved', { say: v.say }));
    };
    badge.redraw = () => { if (badge.last) badge.set(badge.last.d, badge.last.body, badge.last.reasonKey); };
    badge.fail = why => {
      badge.state = 'err';
      wrap.className = 'err';
      btn.textContent = t('badge.retry');
      btn.removeAttribute('aria-busy');
      btn.setAttribute('aria-label', t('aria.failed'));
      pop.replaceChildren(h('h3', { text: 'Going Rate' }), h('p', { text: `${FAILED[why] || FAILED.server} ${t('failed.tail')}` }),
        h('button', { type: 'button', class: 'retry', text: t('btn.retry'), onclick: () => retryFailed(badge) }),
        h('p', { class: 'links' }, howLink()));
    };

    const anchor = card.querySelector('.card--result__price') || card.querySelector('.card--result__price-container')
      || card.querySelector('.card__title') || card;
    anchor.append(host);
    badgeOf.set(host, badge);
    if (id) {
      if (!badgesById.has(id)) badgesById.set(id, new Set());
      badgesById.get(id).add(badge);
    }
    return badge;
  }

  // Every connected badge showing card `id` (prunes the ones Immoweb removed).
  function badgesFor(id) {
    const set = badgesById.get(id);
    if (!set) return [];
    for (const b of set) if (!b.host.isConnected) set.delete(b);
    return [...set];
  }

  // The one badge of a card: re-uses it, drops copies (e.g. a re-render that cloned our host without its
  // shadow root), or creates it with what is already known about that listing on this page.
  function ensureBadge(card) {
    if (!active) return null;
    let keep = null;
    for (const host of card.querySelectorAll(`.${HOST_CLASS}`)) {
      if (!keep && badgeOf.has(host)) keep = badgeOf.get(host);
      else host.remove();
    }
    if (keep) return keep;
    const ex = X.fromCard(card);
    if (ex.status === 'unreadable' && !ex.cardId) return null;
    if (ex.status !== 'ok') { const b = makeBadge(card, null); b.set(null, null, ex.status); return b; }
    const id = ex.cardId;
    const b = makeBadge(card, id, ex.cardUrl);
    const done = answers.get(id);
    if (done) b.set(done.data, done.body);
    else if (failed.has(id)) b.fail(failed.get(id).why);
    else { b.loading(); enqueue(id, ex.body); }
    return b;
  }

  // ------------------------------------------------------------ network
  // Background worker first (host permission: no CORS, no page referrer); direct fetch as a fallback.
  async function directBatch(items) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(batchUrl(), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }),
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctrl.signal,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, data, retryAfter: res.headers.get('retry-after') };
    } catch {
      return { networkError: true };
    } finally { clearTimeout(t); }
  }
  function requestOnce(items) {
    const rt = globalThis.chrome && chrome.runtime;
    if (!rt || !rt.id || typeof rt.sendMessage !== 'function') return directBatch(items);
    return new Promise(resolve => {
      try {
        rt.sendMessage({ type: 'goingrate:batch', items, lang: I.lang }, res => {
          // The worker may already have sent the request: report a network error (withRetry retries once)
          // instead of sending it again directly.
          if (rt.lastError || !res) resolve({ networkError: true });
          else resolve(res);
        });
      } catch { resolve(directBatch(items)); }
    });
  }

  function enqueue(id, body) {
    if (requested.has(id) || queue.has(id) || answers.has(id)) return;
    queue.set(id, body);
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, DEBOUNCE_MS);
  }

  function flush() {
    flushTimer = null;
    if (!active || !queue.size) return;
    const group = [...queue].map(([id, body]) => ({ id, body, key: `k${++keySeq}` }));
    queue.clear();
    for (const g of group) requested.add(g.id);
    announce(t('live.checking', { n: group.length }));
    for (let i = 0; i < group.length; i += MAX_BATCH) sendBatch(group.slice(i, i + MAX_BATCH));
  }

  async function sendBatch(group) {
    // group: [{key, id, body}]; the key is a per-page counter, not the listing number.
    const items = group.map(g => Object.assign({ key: g.key }, X.toRequest(g.body)));
    const res = await N.withRetry(() => requestOnce(items));
    let scored = 0, missing = 0;
    const settle = (g, data) => {
      answers.set(g.id, { body: g.body, data });
      for (const b of badgesFor(g.id)) b.set(data, g.body);
      observeWatched(g.id, g.body, data);
    };
    const fail = (g, why) => {
      requested.delete(g.id);
      failed.set(g.id, { body: g.body, why });
      missing++;
      for (const b of badgesFor(g.id)) b.fail(why);
    };
    if (N.retryable(res)) {
      const why = res.networkError ? 'unreachable' : res.status === 429 ? 'busy' : 'server';
      for (const g of group) fail(g, why);
    } else if (res.status >= 400 || !res.data || !Array.isArray(res.data.results)) {
      // The request itself was refused (4xx): retrying would get the same answer.
      const detail = res.data && typeof res.data.detail === 'string' ? res.data.detail : t('err.answer', { status: res.status || t('err.missing') });
      for (const g of group) settle(g, { error: detail });
    } else {
      const byKey = new Map();
      for (const r of res.data.results) if (r && typeof r.key === 'string') byKey.set(r.key, r);
      for (const g of group) {
        const r = byKey.get(g.key);
        if (r && r.error && typeof r.status === 'number' && r.status >= 500) fail(g, 'server');
        else { settle(g, r || { error: t('err.noAnswer') }); scored++; }
      }
    }
    announce(missing ? t('live.partial', { scored, missing }) : t('live.scored', { n: scored }));
  }

  // The user's Retry: asks again for every result that failed (never automatic beyond the one retry).
  function retryFailed(fromBadge) {
    if (!active) return;
    const ids = [...failed.keys()];
    for (const id of ids) {
      const { body } = failed.get(id);
      failed.delete(id);
      for (const b of badgesFor(id)) b.loading();
      enqueue(id, body);
    }
    if (fromBadge) fromBadge.btn.focus();   // the Retry button is gone; keep focus on the badge
    if (flushTimer) { clearTimeout(flushTimer); flush(); }
  }

  // ------------------------------------------------------------ visibility and re-renders
  const io = new IntersectionObserver(entries => {
    if (!active) return;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      near.add(e.target);
      io.unobserve(e.target);
      ensureBadge(e.target);
    }
  }, { rootMargin: ROOT_MARGIN });

  function scan() {
    scanTimer = null;
    if (!active || !X.isSearchUrl(location.href)) return;
    for (const card of document.querySelectorAll(CARD_SEL)) {
      if (near.has(card)) ensureBadge(card);            // re-rendered inside: put its badge back
      else if (!observed.has(card)) { observed.add(card); io.observe(card); }
    }
  }
  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, SCAN_MS);
  }

  function setHidden(hidden) {
    for (const host of document.querySelectorAll(`.${HOST_CLASS}`)) {
      if (hidden) host.style.setProperty('display', 'none', 'important');
      else host.style.removeProperty('display');
    }
  }

  // Badges keep the light colours of Immoweb's own page; their details turn dark when the user picked dark.
  let theme = 'auto';
  function paint(host) { if (theme === 'dark') host.dataset.theme = 'dark'; else delete host.dataset.theme; }

  // Live on/off, language and colours from the toolbar popup.
  function apply(s) {
    const want = !!(s.enabled && s.badges && s.agreed);
    theme = s.theme;
    const other = I.setLang(s.lang);
    for (const host of document.querySelectorAll(`.${HOST_CLASS}`)) {
      const b = badgeOf.get(host);
      if (!b) continue;
      paint(host);
      if (!other) continue;
      b.wrap.lang = I.lang;
      b.pop.setAttribute('aria-label', t('pop.details'));
      if (b.state === 'done') b.redraw();
      else if (b.state === 'err') b.fail(failed.has(b.id) ? failed.get(b.id).why : 'server');
      else b.loading();
    }
    if (want === active) return;
    active = want;
    if (!active) {
      closePop(false);
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      // Cards waiting for the debounce are not asked for; their badges come back when switched on.
      for (const id of queue.keys()) for (const b of badgesFor(id)) {
        const card = b.host.closest(CARD_SEL);
        if (card) near.delete(card);
        b.host.remove();
      }
      queue.clear();
      io.disconnect();
      observed = new WeakSet();
      setHidden(true);
      if (live) live.remove();
    } else {
      setHidden(false);
      scan();
    }
  }

  document.addEventListener('click', e => { if (openPop && !e.composedPath().includes(openPop.host)) closePop(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openPop) closePop(e.composedPath().includes(openPop.host)); });
  new MutationObserver(muts => {
    if (!active) return;
    const ours = n => n.nodeType !== 1 || (n.classList && n.classList.contains(HOST_CLASS)) || n.id === 'goingrate-live';
    if (muts.some(m => [...m.addedNodes].some(n => !ours(n)) || [...m.removedNodes].some(n => n.nodeType === 1 && n.classList && n.classList.contains(HOST_CLASS)))) scheduleScan();
  }).observe(document.documentElement, { childList: true, subtree: true });
  // SPA: a new search (other filters, next page the user clicked) changes the URL without a reload.
  let lastHref = location.href;
  setInterval(() => { if (location.href !== lastHref) { lastHref = location.href; scheduleScan(); } }, 1000);

  // The toolbar popup asks whether Going Rate is at work in this tab.
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'goingrate:ping' || sender.id !== chrome.runtime.id) return false;
      if (!X.isSearchUrl(location.href)) return false;
      sendResponse({ page: 'search', badges: active });
      return false;
    });
  } catch { /* no runtime */ }

  if (W) {
    W.onChange(list => { watched = new Map(list.map(e => [e.id, e])); refreshWatchMarks(); });
    W.list().then(list => { watched = new Map(list.map(e => [e.id, e])); refreshWatchMarks(); });
  }
  S.onChange(apply);
  S.get().then(apply);
})();
