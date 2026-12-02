// Going Rate for Immoweb: the two user switches, kept in chrome.storage.sync. Settings only:
//   enabled  the whole extension on this browser (panel and badges)
//   badges   the badges on search results
// No listing data, history or scores are ever stored. Used by the popup and both content scripts.
(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({ enabled: true, badges: true });
  const KEYS = Object.keys(DEFAULTS);

  function area() {
    try { return (root.chrome && chrome.storage && chrome.storage.sync) || null; } catch { return null; }
  }
  const clean = v => ({ enabled: !v || v.enabled !== false, badges: !v || v.badges !== false });

  // Always resolves; falls back to the defaults (e.g. the extension was reloaded while the page stayed open).
  function get() {
    const s = area();
    if (!s) return Promise.resolve(clean(null));
    return new Promise(resolve => {
      try {
        s.get(Object.assign({}, DEFAULTS), v => {
          let err = null;
          try { err = chrome.runtime.lastError; } catch { /* context gone */ }
          resolve(clean(err ? null : v));
        });
      } catch { resolve(clean(null)); }
    });
  }

  // Writes only the known keys, only as booleans.
  function set(patch) {
    const s = area();
    const out = {};
    for (const k of KEYS) if (patch && typeof patch[k] === 'boolean') out[k] = patch[k];
    if (!s || !Object.keys(out).length) return Promise.resolve();
    return new Promise(resolve => { try { s.set(out, () => resolve()); } catch { resolve(); } });
  }

  // Calls cb(settings) whenever one of the switches changes (in any tab or the popup).
  function onChange(cb) {
    try {
      chrome.storage.onChanged.addListener((changes, name) => {
        if (name !== 'sync' || !KEYS.some(k => k in changes)) return;
        get().then(cb);
      });
    } catch { /* no storage: nothing to watch */ }
  }

  root.GoingRateSettings = { DEFAULTS, KEYS, get, set, onChange };
})(typeof globalThis !== 'undefined' ? globalThis : this);
