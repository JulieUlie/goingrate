// Going Rate for Immoweb, content script. Runs only on the Immoweb listing page the user opened:
// reads that page's facts (extract.js), asks the Going Rate API for a score and shows the panel.
// No crawling, no other pages, no listing data stored: results live in memory for this tab only.
// The toolbar switch (settings.js) hides and shows the panel live.
(function () {
  'use strict';
  if (globalThis.__goingRateContentLoaded) return;
  globalThis.__goingRateContentLoaded = true;

  const API = 'https://goingrate.julietous.workers.dev/api/score';
  const TIMEOUT_MS = 15000;
  const X = globalThis.GoingRateExtract;
  const P = globalThis.GoingRatePanel;
  const N = globalThis.GoingRateNet;
  const S = globalThis.GoingRateSettings;

  const cache = new Map();      // listing id -> API answer; memory only, this tab, this page load
  let panel = null;
  let shownFor = null;          // listing id the panel currently shows (null when not on a listing)
  let lastHref = null;
  let runId = 0;
  let enabled = null;           // null until the settings are read

  function ensurePanel() {
    if (!panel || !panel.host.isConnected) {
      panel = P.create(document, { onRetry: () => run(true), onReload: () => location.reload() });
    }
    return panel;
  }
  function removePanel() {
    if (panel) panel.destroy();
    panel = null;
    shownFor = null;
  }

  // Direct call, used when the extension background is not available. No cookies, no referrer:
  // the API never learns which page the user is on.
  async function directFetch(body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(API, {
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
        rt.sendMessage({ type: 'goingrate:score', body: X.toRequest(body) }, res => {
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
    const ex = X.extract(document, lastHref);
    if (ex.status === 'not_listing' || ex.status === 'not_for_sale') { removePanel(); return; }

    const p = ensurePanel();
    shownFor = ex.listingId || null;
    if (ex.status !== 'ok') { p.message(ex.status); return; }

    if (!force && cache.has(ex.listingId)) { render(p, cache.get(ex.listingId), ex); return; }
    p.loading();
    const res = await requestScore(ex.body);
    if (my !== runId || !enabled || !panel) return;   // moved on, or switched off meanwhile

    if (res.networkError) {
      p.error('Going Rate could not be reached. Check your connection and try again.', true);
    } else if (res.status === 429) {
      p.error('Going Rate is busy right now. Try again in a minute.', true);
    } else if (res.status >= 500) {
      const detail = res.data && typeof res.data.detail === 'string' ? res.data.detail : null;
      p.error(detail ? `Going Rate had a problem: ${detail}` : `Going Rate had a problem (${res.status}).`, true);
    } else if (res.status >= 400 || !res.data || typeof res.data !== 'object') {
      // A 4xx means this listing cannot be scored as it is: trying again would give the same answer.
      const detail = res.data && typeof res.data.detail === 'string' ? res.data.detail : null;
      p.error(detail ? `Going Rate cannot score this listing: ${detail}` : `Going Rate cannot score this listing (${res.status || 'no answer'}).`, false);
    } else {
      cache.set(ex.listingId, res.data);
      render(p, res.data, ex);
    }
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
    enabled = s.enabled;
    if (enabled === was) return;
    if (!enabled) { runId++; removePanel(); }
    else run(false);   // a score already fetched on this page comes from memory, no new request
  }
  S.onChange(apply);
  S.get().then(apply);
})();
