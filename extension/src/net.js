// Going Rate for Immoweb: one automatic retry for passing failures. A request is retried once, after a
// short backoff, when the network failed, the service answered 5xx, or it asked us to slow down (429,
// honouring Retry-After). 4xx answers (a listing the service cannot score) are never retried.
(function (root) {
  'use strict';

  const BASE_MS = 1000;          // first (and only) backoff, plus up to 250 ms jitter
  const MAX_WAIT_MS = 30000;     // a longer Retry-After is not waited for: the user gets a Retry button

  const retryable = r => !!r && (r.networkError === true || r.status === 429 || (r.status >= 500 && r.status <= 599));

  // Retry-After as seconds or an HTTP date -> milliseconds, or null.
  function parseRetryAfter(v, now) {
    if (v == null || v === '') return null;
    const s = String(v).trim();
    if (/^\d+$/.test(s)) return Number(s) * 1000;
    // Only an HTTP date (IMF-fixdate); anything else ("1.5", junk) counts as no Retry-After.
    if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(s)) return null;
    const t = Date.parse(s);
    return Number.isFinite(t) ? Math.max(0, t - (now || Date.now())) : null;
  }

  // Milliseconds to wait before the retry, or null when we should not wait at all.
  function retryDelay(r, rand) {
    const ra = parseRetryAfter(r && r.retryAfter);
    if (ra != null) return ra > MAX_WAIT_MS ? null : ra;
    return BASE_MS + Math.round((rand == null ? Math.random() : rand) * 250);
  }

  const sleep = ms => new Promise(res => setTimeout(res, ms));

  // fn() -> Promise<{status, data, retryAfter?} | {networkError: true}>. Resolves with the last answer,
  // marked `retried: true` when a second attempt was made.
  async function withRetry(fn, opts) {
    const first = await fn();
    if (!retryable(first)) return first;
    const wait = retryDelay(first);
    if (wait == null) return first;
    if (opts && typeof opts.onRetry === 'function') opts.onRetry(wait);
    await sleep(wait);
    const second = await fn();
    return Object.assign({}, second, { retried: true });
  }

  root.GoingRateNet = { BASE_MS, MAX_WAIT_MS, retryable, parseRetryAfter, retryDelay, withRetry };
})(typeof globalThis !== 'undefined' ? globalThis : this);
