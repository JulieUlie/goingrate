// Going Rate on Idealista Spain (www.idealista.com/inmueble/<id>/), content script. Reads only the
// listing page the user opened, from its visible text: price, built area, type and place. There is no
// official going rate for Spain that can be loaded live yet, so the panel shows the price per m² and
// the watchlist star; nothing is sent to any server.
(function () {
  'use strict';
  if (globalThis.__goingRateIdealistaLoaded) return;
  globalThis.__goingRateIdealistaLoaded = true;

  const P = globalThis.GoingRatePanel;
  const S = globalThis.GoingRateSettings;
  const W = globalThis.GoingRateWatchlist;
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  function listingId(href) {
    const m = /^https:\/\/www\.idealista\.com\/inmueble\/(\d{4,12})\/?/i.exec(href || '');
    return m ? m[1] : null;
  }

  // "Dúplex en venta en San Bartolomé" -> apartment; casa/chalet/finca -> house; terreno/solar -> land.
  function typeOf(title) {
    const t = title.toLowerCase();
    if (/^(piso|apartamento|[aá]tico|d[uú]plex|estudio|loft)\b/.test(t)) return 'apartment';
    if (/^(casa|chalet|finca|cortijo|masia|mas[ií]a|villa|caser[ií]o|bungalow|adosado|pareado)\b/.test(t)) return 'house';
    if (/^(terreno|solar|parcela)\b/.test(t)) return 'land';
    return 'other';
  }
  const amount = s => { const m = (s || '').match(/\d{1,3}(?:\.\d{3})+|\d+/); return m ? Number(m[0].replace(/\./g, '')) : null; };

  // -> {status:'ok', id, body} | {status:'price_on_request'|'unreadable'|'not_for_sale', id}
  function extract(doc, href) {
    const id = listingId(href);
    if (!id) return { status: 'not_listing' };
    const title = text(doc.querySelector('.main-info__title-main') || doc.querySelector('h1'));
    if (!title) return { status: 'unreadable', id };
    if (/\balquiler\b/i.test(title)) return { status: 'not_for_sale', id };
    const priceText = text(doc.querySelector('.info-data-price'));
    const asking = /€/.test(priceText) ? amount(priceText) : null;
    if (!asking || asking < 1000) return { status: 'price_on_request', id };
    const feats = [...doc.querySelectorAll('.info-features span')].map(text);
    const areaText = feats.find(f => /m²/.test(f)) || '';
    const area = amount(areaText);
    const type = typeOf(title);
    const minor = text(doc.querySelector('.main-info__title-minor'));
    const zone = (title.match(/\ben venta en (.+)$/i) || [])[1] || '';
    const locality = [zone, minor].filter(Boolean).join(', ').slice(0, 80) || null;
    return {
      status: 'ok', id,
      body: {
        property_type: type, asking_price: asking, locality,
        living_area: type === 'land' ? null : area,
        plot_area: type === 'land' ? area : null,
      },
    };
  }

  let panel = null, current = null, enabled = null, lastHref = null, busy = false;

  async function refreshWatch() {
    const c = current;
    if (!c || !panel || !W) return;
    let entry = await W.get(c.wid);
    if (entry && c.ex.status === 'ok' && !c.observed) {
      c.observed = true;
      entry = (await W.observe(c.wid, { body: c.ex.body }).catch(() => null)) || entry;
    }
    if (current !== c || !panel) return;
    panel.setWatch({ available: !!entry || c.ex.status === 'ok', saved: !!entry, busy, entry, change: W.priceChange(entry) });
  }

  async function toggleWatch(add) {
    const c = current;
    if (!c || busy) return;
    busy = true;
    try {
      if (add) {
        const res = await W.add(W.entryFrom({ id: c.wid, url: c.url, title: W.titleFor(c.ex.body), body: c.ex.body, data: null }));
        panel && panel.watchMessage(res && res.full ? `Your watchlist is full (${W.MAX_ENTRIES} listings). Remove one first.` : 'Added to your watchlist');
      } else {
        await W.remove(c.wid);
        panel && panel.watchMessage('Removed from your watchlist');
      }
    } catch {
      panel && panel.watchMessage('The watchlist could not be saved. Try again.');
    } finally {
      busy = false;
      refreshWatch();
    }
  }

  function run() {
    lastHref = location.href;
    if (!enabled) { if (panel) panel.destroy(); panel = null; current = null; return; }
    const ex = extract(document, lastHref);
    if (ex.status === 'not_listing' || ex.status === 'not_for_sale') { if (panel) panel.destroy(); panel = null; current = null; return; }
    if (!panel || !panel.host.isConnected) panel = P.create(document, { onRetry: run, onReload: () => location.reload(), onWatch: toggleWatch });
    const loc = W && W.cleanUrl(lastHref);
    current = loc ? { wid: W.idFor(loc.site, ex.id), url: loc.url, ex, observed: false } : null;
    if (ex.status === 'ok') panel.basic(ex.body, {
      title: 'No going rate for Spain yet',
      text: 'There is no official Spanish price per m² that Going Rate can load live, so this listing is not compared. You can still keep it on your watchlist to follow its price.',
    });
    else panel.message(ex.status);
    refreshWatch();
  }

  setInterval(() => { if (enabled && location.href !== lastHref) run(); }, 1000);
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'goingrate:ping' || sender.id !== chrome.runtime.id) return false;
      if (!listingId(location.href)) return false;
      sendResponse({ page: 'listing', enabled: !!enabled });
      return false;
    });
  } catch { /* no runtime */ }
  if (W) W.onChange(() => refreshWatch());
  function apply(s) { if (s.enabled === enabled) return; enabled = s.enabled; run(); }
  S.onChange(apply);
  S.get().then(apply);
  globalThis.GoingRateIdealista = { extract, typeOf };
})();
