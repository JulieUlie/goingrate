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

  globalThis.GoingRatePopup = { showStatusFor, ping };
})();
