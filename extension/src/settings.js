// Going Rate for Immoweb: the user's switches and choices, kept in chrome.storage.sync. Settings only:
//   enabled  the whole extension on this browser (panel and badges)
//   badges   the badges on search results
//   theme    light, dark, or auto (as the browser)
//   lang     one of the six languages, or auto (the language of the page, or of the browser)
// and the user's agreement (first-use screen, welcome/), kept in chrome.storage.local so every browser asks for itself:
//   consent  {v, agreed, at}: which version of the question was answered, the answer and the day
// Until the user agrees nothing is read or sent: the content scripts stay idle and background.js refuses every request.
// Raise CONSENT_VERSION when the extension starts to send something new; everyone is then asked again.
// No listing data, history or scores are stored here. Used by every part of the extension.
(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({ enabled: true, badges: true });
  // Choices from a fixed list; the first is the default.
  const CHOICES = Object.freeze({ theme: ['auto', 'light', 'dark'], lang: ['auto', 'en', 'nl', 'fr', 'es', 'it', 'de'] });
  const KEYS = [...Object.keys(DEFAULTS), ...Object.keys(CHOICES)];
  const FIRST = { theme: 'auto', lang: 'auto' };

  const CONSENT_VERSION = 1;

  function area() {
    try { return (root.chrome && chrome.storage && chrome.storage.sync) || null; } catch { return null; }
  }
  const choice = (k, v) => (CHOICES[k].includes(v) ? v : FIRST[k]);
  const clean = v => ({ enabled: !v || v.enabled !== false, badges: !v || v.badges !== false,
    theme: choice('theme', v && v.theme), lang: choice('lang', v && v.lang) });

  const localArea = () => { try { return (root.chrome && chrome.storage && chrome.storage.local) || null; } catch { return null; } };

  // true (agreed), false ("Not now") or null (not answered yet, or answered an older question). Unreadable counts as null.
  function consent() {
    const s = localArea();
    if (!s) return Promise.resolve(null);
    return new Promise(resolve => {
      try {
        s.get('consent', v => {
          let err = null;
          try { err = chrome.runtime.lastError; } catch { /* context gone */ }
          const c = !err && v && v.consent;
          resolve(c && c.v === CONSENT_VERSION && typeof c.agreed === 'boolean' ? c.agreed : null);
        });
      } catch { resolve(null); }
    });
  }
  function setConsent(agreed) {
    const s = localArea();
    if (!s) return Promise.reject(new Error('no storage'));
    return s.set({ consent: { v: CONSENT_VERSION, agreed: agreed === true, at: new Date().toISOString().slice(0, 10) } });
  }

  // {enabled, badges, theme, lang, agreed}. Always resolves; falls back to the defaults (e.g. the extension was reloaded while the page stayed open).
  async function get() {
    const [v, c] = await Promise.all([switches(), consent()]);
    return Object.assign(v, { agreed: c === true });
  }
  function switches() {
    const s = area();
    if (!s) return Promise.resolve(clean(null));
    return new Promise(resolve => {
      try {
        s.get(Object.assign({}, DEFAULTS, FIRST), v => {
          let err = null;
          try { err = chrome.runtime.lastError; } catch { /* context gone */ }
          resolve(clean(err ? null : v));
        });
      } catch { resolve(clean(null)); }
    });
  }

  // Writes only the known keys, only as booleans or one of the choices.
  function set(patch) {
    const s = area();
    const out = {};
    for (const k of KEYS) {
      if (patch && (k in CHOICES ? CHOICES[k].includes(patch[k]) : typeof patch[k] === 'boolean')) out[k] = patch[k];
    }
    if (!s || !Object.keys(out).length) return Promise.resolve();
    return new Promise(resolve => { try { s.set(out, () => resolve()); } catch { resolve(); } });
  }

  // Calls cb(settings) whenever one of the switches, the choices or the agreement changes (in any tab, the popup or the first-use screen).
  function onChange(cb) {
    try {
      chrome.storage.onChanged.addListener((changes, name) => {
        if (!(name === 'sync' && KEYS.some(k => k in changes)) && !(name === 'local' && 'consent' in changes)) return;
        get().then(cb);
      });
    } catch { /* no storage: nothing to watch */ }
  }

  root.GoingRateSettings = { DEFAULTS, KEYS, CONSENT_VERSION, get, set, consent, setConsent, onChange };
})(typeof globalThis !== 'undefined' ? globalThis : this);
