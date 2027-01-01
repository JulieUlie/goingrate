// Going Rate, content script for Belgium. Runs only on the listing page the user opened, on Immoweb (extract.js) and the
// other Belgian sites (belgium.js), or on the page they asked to score from the popup: reads that page's facts, asks the Going Rate API for a score and shows the panel.
// No crawling, no other pages. Scores live in memory for this tab only; a listing is stored only when
// the user adds it to the watchlist (watchlist.js, this browser only). The toolbar switch (settings.js)
// hides and shows the panel live.
(function () {
  'use strict';
  // The popup may ask again on a page where this script already runs (the site moved to another listing).
  if (globalThis.__goingRateContentLoaded) { if (globalThis.__goingRateRerun) globalThis.__goingRateRerun(); return; }
  globalThis.__goingRateContentLoaded = true;

  const API = 'https://goingrate.julietous.workers.dev/api/score';
  const TIMEOUT_MS = 15000;
  const X = globalThis.GoingRateBelgium || globalThis.GoingRateExtract;
  const P = globalThis.GoingRatePanel;
  const N = globalThis.GoingRateNet;
  const S = globalThis.GoingRateSettings;
  const W = globalThis.GoingRateWatchlist;
  const I = globalThis.GoingRateI18n;
  const t = I.t;
  const scoreUrl = () => `${API}?lang=${I.lang}`;

  const cache = new Map();      // listing id -> API answer; memory only, this tab, this page load
  let panel = null;
  let shownFor = null;          // listing id the panel currently shows (null when not on a listing)
  let lastHref = null;
  let runId = 0;
  let enabled = null;           // null until the settings are read
  let current = null;           // {id, url, ex} of the listing on screen, for the watchlist star
  let watchBusy = false;

  function ensurePanel() {
    if (!panel || !panel.host.isConnected) {
      panel = P.create(document, { onRetry: () => run(true), onReload: () => location.reload(), onWatch: toggleWatch });
    }
    return panel;
  }
  function removePanel() {
    if (panel) panel.destroy();
    panel = null;
    shownFor = null;
    current = null;
  }

  // ---------------------------------------------------------------- watchlist
  // Shows the star for the listing on screen. Adding needs a readable listing with a price; a saved
  // listing can always be removed (even once it shows "sold" or "price on request").
  async function refreshWatch(observe) {
    const c = current;
    if (!c || !panel || !W) return;
    let entry = await W.get(c.id);
    if (current !== c || !panel) return;
    if (entry && observe) {
      const data = cache.get(c.ex.listingId) || null;
      const gone = c.ex.status === 'sold';
      entry = (await W.observe(c.id, { body: c.ex.status === 'ok' ? c.ex.body : null, data, gone }).catch(() => null)) || entry;
      if (current !== c || !panel) return;
    }
    panel.setWatch({ available: !!entry || c.ex.status === 'ok', saved: !!entry, busy: watchBusy, entry, change: W.priceChange(entry) });
  }

  async function toggleWatch(add) {
    const c = current;
    if (!c || watchBusy) return;
    watchBusy = true;
    await refreshWatch(false);
    try {
      if (add) {
        const res = await W.add(W.entryFrom({ id: c.id, url: c.url, title: W.titleFor(c.ex.body), body: c.ex.body, data: cache.get(c.ex.listingId) || null }));
        if (panel) panel.watchMessage(res && res.full ? t('watch.full', { max: W.MAX_ENTRIES }) : t('watch.added'));
      } else {
        await W.remove(c.id);
        if (panel) panel.watchMessage(t('watch.removed'));
      }
    } catch {
      if (panel) panel.watchMessage(t('watch.failed'));
    } finally {
      watchBusy = false;
      refreshWatch(false);
    }
  }

  function setCurrent(ex) {
    const loc = W && W.cleanUrl(location.href);
    current = loc && ex.listingId ? { id: W.idFor(loc.site, ex.listingId), url: loc.url, ex } : null;
  }

  // Direct call, used when the extension background is not available. No cookies, no referrer:
  // the API never learns which page the user is on.
  async function directFetch(body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(scoreUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(X.toRequest(body)),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: ctrl.signal,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, data, retryAfter: res.headers.get('retry-after') };
    } catch (e) {
      return { networkError: true };
    } finally {
      clearTimeout(timer);
    }
  }

  // Prefer the extension's background worker (host permission, so no CORS and no page referrer).
  function requestOnce(body) {
    const rt = globalThis.chrome && chrome.runtime;
    if (!rt || !rt.id || typeof rt.sendMessage !== 'function') return directFetch(body);
    return new Promise(resolve => {
      try {
        rt.sendMessage({ type: 'goingrate:score', body: X.toRequest(body), lang: I.lang }, res => {
          // The worker may already have sent the request: report a network error (withRetry retries once)
          // instead of sending it again directly.
          if (rt.lastError || !res) resolve({ networkError: true });
          else resolve(res);
        });
      } catch {
        resolve(directFetch(body));   // e.g. the extension was reloaded while this page stayed open
      }
    });
  }
  // One automatic retry for network errors, 5xx and 429 (Retry-After honoured); never for 4xx.
  const requestScore = body => N.withRetry(() => requestOnce(body));

  function render(p, data, ex) {
    if (data && data.covered === false) p.notCovered(data.reason);
    else p.result(data, ex);
  }

  async function run(force) {
    const my = ++runId;
    lastHref = location.href;
    if (!enabled) { removePanel(); return; }
    const ex = X.settle ? await X.settle(document, lastHref) : X.extract(document, lastHref);
    if (my !== runId || !enabled) return;             // moved on, or switched off while the page was filling in
    if (ex.status === 'not_listing' || ex.status === 'not_for_sale') { removePanel(); return; }

    const p = ensurePanel();
    shownFor = ex.listingId || null;
    setCurrent(ex);
    if (ex.status !== 'ok') { p.message(ex.status); refreshWatch(true); return; }
    refreshWatch(false);

    if (!force && cache.has(ex.listingId)) { render(p, cache.get(ex.listingId), ex); refreshWatch(true); return; }
    p.loading();
    const res = await requestScore(ex.body);
    if (my !== runId || !enabled || !panel) return;   // moved on, or switched off meanwhile

    if (res.networkError) {
      p.error(t('err.unreachable'), true);
    } else if (res.status === 429) {
      p.error(t('err.busy'), true);
    } else if (res.status >= 500) {
      const detail = res.data && typeof res.data.detail === 'string' ? res.data.detail : null;
      p.error(detail ? t('err.serverDetail', { detail }) : t('err.server', { status: res.status }), true);
    } else if (res.status >= 400 || !res.data || typeof res.data !== 'object') {
      // A 4xx means this listing cannot be scored as it is: trying again would give the same answer.
      const detail = res.data && typeof res.data.detail === 'string' ? res.data.detail : null;
      p.error(detail ? t('err.cannotDetail', { detail }) : t('err.cannot', { status: res.status || t('err.noAnswer') }), false);
    } else {
      cache.set(ex.listingId, res.data);
      render(p, res.data, ex);
    }
    refreshWatch(true);   // a saved listing records today's price (and score, when there is one)
  }

  // Immoweb may change the URL without a reload. Re-run when the listing in the URL changes.
  function onUrlMaybeChanged() {
    if (!enabled) return;
    const href = location.href;
    if (href === lastHref) return;
    const info = X.parseListingUrl(href);
    if (info && shownFor && info.id === shownFor && panel) { lastHref = href; return; }   // same listing (#photos, ?query)
    run(false);
  }
  globalThis.__goingRateRerun = () => run(false);
  window.addEventListener('popstate', onUrlMaybeChanged);
  window.addEventListener('hashchange', onUrlMaybeChanged);
  if (globalThis.navigation && typeof navigation.addEventListener === 'function') {
    navigation.addEventListener('navigatesuccess', onUrlMaybeChanged);
  }
  setInterval(onUrlMaybeChanged, 1000);   // pushState from page scripts is invisible to content scripts

  // The toolbar popup asks whether Going Rate is at work in this tab.
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'goingrate:ping' || sender.id !== chrome.runtime.id) return false;
      if (!X.parseListingUrl(location.href)) return false;
      sendResponse({ page: 'listing', enabled: !!enabled });
      return false;
    });
  } catch { /* no runtime: nothing to answer */ }

  // Live on/off from the toolbar popup: no reload needed.
  function apply(s) {
    const was = enabled;
    enabled = s.enabled && s.agreed;   // nothing is read or sent before the user agrees
    const other = P.choose(s);         // another language: draw the panel again
    if (other && enabled && was) { runId++; removePanel(); run(false); return; }
    if (enabled === was) return;
    if (!enabled) { runId++; removePanel(); }
    else run(false);   // a score already fetched on this page comes from memory, no new request
  }
  if (W) W.onChange(() => refreshWatch(false));   // e.g. removed from the popup
  S.onChange(apply);
  S.get().then(apply);
})();
