// Toolbar popup: the two switches (saved in chrome.storage.sync, settings only) and a short status for
// the active tab. The status comes from asking our own content script in that tab; the popup never reads
// the tab's address or content, so no "tabs" permission is needed.
(function () {
  'use strict';
  const S = globalThis.GoingRateSettings;
  const $ = id => document.getElementById(id);
  const swEnabled = $('sw-enabled'), swBadges = $('sw-badges'), status = $('status');
  let settings = Object.assign({}, S.DEFAULTS);
  let page = null;   // 'listing' | 'search' | null (what our content script in the active tab answered)

  try { $('ver').textContent = `v${chrome.runtime.getManifest().version}`; } catch { /* not in the extension */ }

  function render() {
    swEnabled.checked = settings.enabled;
    swBadges.checked = settings.badges;
    swBadges.disabled = !settings.enabled;
    swBadges.closest('.row').classList.toggle('off', !settings.enabled);
    let text;
    if (!settings.enabled) text = 'Switched off: no panel or badges on Immoweb';
    else if (page === 'search' && !settings.badges) text = 'Active on this Immoweb page (badges off)';
    else if (page) text = 'Active on this Immoweb page';
    else text = 'Open an Immoweb listing or search page';
    status.textContent = text;
    status.classList.toggle('on', !!(settings.enabled && page && (page === 'listing' || settings.badges)));
  }

  // Ask our content script in tab `tabId` whether it runs there. Resolves 'listing', 'search' or null.
  function ping(tabId) {
    return new Promise(resolve => {
      try {
        chrome.tabs.sendMessage(tabId, { type: 'goingrate:ping' }, res => {
          void chrome.runtime.lastError;   // no content script in that tab: not an Immoweb page
          resolve(res && (res.page === 'listing' || res.page === 'search') ? res.page : null);
        });
      } catch { resolve(null); }
    });
  }
  async function showStatusFor(tabId) {
    page = tabId == null ? null : await ping(tabId);
    render();
    return page;
  }

  swEnabled.addEventListener('change', () => { settings.enabled = swEnabled.checked; render(); S.set({ enabled: settings.enabled }); });
  swBadges.addEventListener('change', () => { settings.badges = swBadges.checked; render(); S.set({ badges: settings.badges }); });
  S.onChange(s => { settings = s; render(); });

  S.get().then(s => {
    settings = s;
    render();
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        void chrome.runtime.lastError;
        showStatusFor(tabs && tabs[0] ? tabs[0].id : null);
      });
    } catch { /* no tabs API */ }
  });

  // ---------------------------------------------------------------- watchlist (latest 5)
  const W = globalThis.GoingRateWatchlist;
  const eur = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const PREVIEW = 5;
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function verdict(sc) {
    if (!sc || sc.score == null || sc.band === 'not_comparable') return null;
    const p = Math.round(Math.abs(sc.score) * 100);
    if (sc.band === 'fair') return 'around the going rate';
    return `${p}% ${sc.band === 'under' ? 'under' : 'over'} the going rate`;
  }

  function renderWatchlist(list) {
    const ul = $('wl-list');
    ul.replaceChildren();
    $('wl-count').textContent = list.length ? `(${list.length})` : '';
    $('wl-empty').hidden = list.length > 0;
    $('wl-open').hidden = list.length === 0;
    for (const e of list.slice(0, PREVIEW)) {
      const li = el('li', 'wl-item');
      const txt = el('span', 'txt');
      const a = el('a', 't', e.title);
      a.href = e.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      const sub = el('span', 'sub');
      if (e.price) sub.append(eur.format(e.price));
      const ch = W.priceChange(e);
      if (ch) {
        const pct = Math.abs(ch.pct * 100).toFixed(1).replace(/\.0$/, '');
        sub.append(' ', el('span', ch.diff < 0 ? 'down' : 'up', `${ch.diff < 0 ? '−' : '+'}${pct}%`));
      }
      const v = verdict(e.score);
      if (v) sub.append(` · ${v}`);
      if (e.gone) sub.append(' ', el('span', 'gone', '· marked sold'));
      txt.append(a, sub);
      const rm = el('button', null, '×');
      rm.type = 'button';
      rm.title = 'Remove from watchlist';
      rm.setAttribute('aria-label', `Remove ${e.title} from watchlist`);
      rm.addEventListener('click', () => { W.remove(e.id).then(() => W.list()).then(renderWatchlist); });
      li.append(txt, rm);
      ul.append(li);
    }
    if (list.length > PREVIEW) $('wl-open').textContent = `Open full watchlist (${list.length - PREVIEW} more)`;
    else $('wl-open').textContent = 'Open full watchlist';
  }
  if (W) { W.list().then(renderWatchlist); W.onChange(renderWatchlist); }

  globalThis.GoingRatePopup = { showStatusFor, ping, renderWatchlist };
})();
