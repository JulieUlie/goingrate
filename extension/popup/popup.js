// Toolbar popup: the two switches (saved in chrome.storage.sync, settings only) and a short status for
// the active tab. The status comes from asking our own content script in that tab. Where none runs, "Score this page"
// starts one there: the browser allows that for the tab in front only, because the user clicked (activeTab).
(function () {
  'use strict';
  const S = globalThis.GoingRateSettings;
  // The popup follows the browser's UI language (nl, fr, es, else English).
  const I = globalThis.GoingRateI18n;
  const t = I.t;
  const $ = id => document.getElementById(id);
  const W = globalThis.GoingRateWatchlist;
  const swEnabled = $('sw-enabled'), swBadges = $('sw-badges'), status = $('status');
  let settings = Object.assign({}, S.DEFAULTS);
  let tab = null;    // {id, url} of the active tab when it is an ordinary web page
  let failed = false;
  const ASK_FILES = ['i18n', 'texts', 'extract', 'belgium', 'settings', 'prefs', 'watchlist', 'net', 'styles', 'panel', 'content'].map(f => `src/${f}.js`);
  let page = null;   // 'listing' | 'search' | null (what our content script in the active tab answered)

  try { $('ver').textContent = `v${chrome.runtime.getManifest().version}`; } catch { /* not in the extension */ }

  function render() {
    swEnabled.checked = settings.enabled;
    swBadges.checked = settings.badges;
    swBadges.disabled = !settings.enabled;
    swBadges.closest('.row').classList.toggle('off', !settings.enabled);
    // Before the user agrees there is nothing to switch: only the question.
    $('consent').hidden = settings.agreed;
    for (const id of ['status', 'row-enabled', 'row-badges', 'choice']) $(id).hidden = !settings.agreed;
    let text;
    if (!settings.enabled) text = t('popup.status.off');
    else if (page === 'search' && !settings.badges) text = t('popup.status.badgesOff');
    else if (page) text = t('popup.status.active');
    else text = t(failed ? 'popup.askFailed' : 'popup.status.idle');
    const ask = settings.agreed && settings.enabled && !page && !!tab;
    if ($('ask').hidden === ask) { $('ask').hidden = !ask; if (W) renderWatchlist(saved); }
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

  $('ask-btn').addEventListener('click', async () => {
    const btn = $('ask-btn');
    btn.disabled = true;
    try {
      const target = { tabId: tab.id };
      await chrome.scripting.executeScript({ target, func: href => { globalThis.__goingRateAsked = href; }, args: [tab.url] });
      await chrome.scripting.executeScript({ target, files: ASK_FILES });
      failed = false;
      window.close();                    // the panel is on the page now
    } catch { failed = true; }           // e.g. the browser's own pages and its extension store
    btn.disabled = false;
    render();
  });

  swEnabled.addEventListener('change', () => { settings.enabled = swEnabled.checked; render(); S.set({ enabled: settings.enabled }); });
  swBadges.addEventListener('change', () => { settings.badges = swBadges.checked; render(); S.set({ badges: settings.badges }); });
  S.onChange(s => { settings = s; render(); });

  S.get().then(s => {
    settings = s;
    render();
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        void chrome.runtime.lastError;
        const a = tabs && tabs[0];
        tab = a && /^https:\/\//.test(a.url || '') ? { id: a.id, url: a.url } : null;
        showStatusFor(a ? a.id : null);
      });
    } catch { /* no tabs API */ }
  });

  // ---------------------------------------------------------------- watchlist (latest 3, or 2 next to "Score this page": the popup never scrolls)
  const eur = I.eurFormat();
  const preview = () => ($('ask').hidden ? 3 : 2);
  let saved = [];
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function verdict(sc) {
    if (!sc || sc.score == null || sc.band === 'not_comparable') return null;
    const p = Math.round(Math.abs(sc.score) * 100);
    if (sc.band === 'fair') return t('say.fair');
    return t(sc.band === 'under' ? 'sentence.under' : 'sentence.over', { p });
  }

  function renderWatchlist(list) {
    saved = list;
    const PREVIEW = preview();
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
        sub.append(' ', el('span', ch.diff < 0 ? 'down' : 'up', `${ch.diff < 0 ? '−' : '+'}${I.pct(ch.pct)}`));
      }
      const v = verdict(e.score);
      if (v) sub.append(` · ${v}`);
      if (e.gone) sub.append(' ', el('span', 'gone', t('popup.markedSold')));
      txt.append(a, sub);
      const rm = el('button', null, '×');
      rm.type = 'button';
      rm.title = t('popup.removeTitle');
      rm.setAttribute('aria-label', t('popup.removeLabel', { title: e.title }));
      rm.addEventListener('click', () => { W.remove(e.id).then(() => W.list()).then(renderWatchlist); });
      li.append(txt, rm);
      ul.append(li);
    }
    const link = () => {
      const more = list.length - ul.children.length;
      $('wl-open').textContent = more > 0 ? t('popup.wlOpenMore', { n: String(more) }) : t('popup.wlOpen');
    };
    link();
    // A browser shows at most 600 px. Where the system font is wider (Linux), a longer text can need the room of a listing.
    while (ul.children.length > 1 && document.querySelector('main').offsetHeight > 600) { ul.lastChild.remove(); link(); }
  }
  if (W) { W.list().then(renderWatchlist); W.onChange(renderWatchlist); }

  globalThis.GoingRatePrefs.page($('prefs'), () => { render(); if (W) renderWatchlist(saved); });

  globalThis.GoingRatePopup = { showStatusFor, ping, renderWatchlist };
})();
