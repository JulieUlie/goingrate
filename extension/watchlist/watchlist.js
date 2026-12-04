// Watchlist page (an extension page, opened from the popup). Everything shown comes from this
// browser's watchlist (chrome.storage.local). "Refresh going rates" re-scores the saved facts with the
// Going Rate API through the background worker; it never opens or reads the portal.
(function () {
  'use strict';
  const W = globalThis.GoingRateWatchlist;
  const N = globalThis.GoingRateNet;
  const $ = id => document.getElementById(id);
  const eur = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const int = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 });
  const MAX_BATCH = 60;
  let entries = [];

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  }
  const date = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; };
  const pctText = p => Math.abs(p * 100).toFixed(1).replace(/\.0$/, '');
  function say(text) { const s = $('status'); s.textContent = ''; setTimeout(() => { s.textContent = text; }, 30); }

  function verdict(sc) {
    if (!sc) return { text: 'No score saved', cls: 'not_comparable' };
    if (sc.score == null || sc.band === 'not_comparable') return { text: 'Not comparable', cls: 'not_comparable' };
    if (sc.band === 'fair') return { text: 'Around the going rate', cls: 'fair' };
    return { text: `${Math.round(Math.abs(sc.score) * 100)}% ${sc.band === 'under' ? 'under' : 'over'} the going rate`, cls: sc.band };
  }

  const SORTS = {
    saved: (a, b) => String(b.saved_at).localeCompare(String(a.saved_at)),
    seen: (a, b) => String(b.seen_at || '').localeCompare(String(a.seen_at || '')),
    price: (a, b) => (a.price || Infinity) - (b.price || Infinity),
    drop: (a, b) => { const ca = W.priceChange(a), cb = W.priceChange(b); return (ca ? ca.pct : 0) - (cb ? cb.pct : 0); },
    under: (a, b) => {
      const s = e => (e.score && e.score.score != null && e.score.band !== 'not_comparable' ? e.score.score : -Infinity);
      return s(b) - s(a);
    },
  };

  function item(e) {
    const area = e.property_type === 'land' ? e.plot_area : e.living_area;
    const facts = [area ? `${int.format(area)} m²${e.property_type === 'land' ? ' plot' : ''}` : null,
      e.epc ? `EPC ${e.epc}` : null, area && e.price ? `${eur.format(e.price / area)}/m²` : null].filter(Boolean).join(' · ');
    const ch = W.priceChange(e);
    const v = verdict(e.score);
    const going = e.score && e.score.expected_price ? `Going rate ${eur.format(e.score.expected_price)}` : null;
    const note = el('textarea', { 'aria-label': `Note for ${e.title}`, maxlength: String(W.MAX_NOTE), placeholder: 'Your note (viewing date, questions for the agent…)' });
    note.value = e.note || '';
    note.addEventListener('change', () => W.setNote(e.id, note.value).then(() => say('Note saved')).catch(() => say('The note could not be saved')));
    const hist = e.history.length > 1 ? el('details', { class: 'history' },
      el('summary', { text: `Price history (${e.history.length})` }),
      el('ol', {}, e.history.map(p => el('li', { text: `${date(p.at)}: ${eur.format(p.price)}` })))) : null;
    return el('li', { class: 'item', 'data-id': e.id },
      el('div', {},
        el('h2', {}, el('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer', text: e.title })),
        el('p', { class: 'facts', text: facts || '—' }),
        el('p', { class: 'facts' }, el('span', { class: `verdict ${v.cls}`, text: v.text }), going ? ` ${going}` : '',
          e.gone ? el('span', { class: 'gone', text: ' · Marked as sold' }) : null)),
      el('div', { class: 'prices' },
        el('div', { class: 'price', text: e.price ? eur.format(e.price) : '—' }),
        ch ? el('div', { class: `change ${ch.diff < 0 ? 'down' : 'up'}`, text: `${ch.diff < 0 ? '−' : '+'}${eur.format(Math.abs(ch.diff))} (${ch.diff < 0 ? '−' : '+'}${pctText(ch.pct)}%)` }) : null,
        el('div', { class: 'saved', text: `Saved ${date(e.saved_at)}${e.saved_price && ch ? ` at ${eur.format(e.saved_price)}` : ''}` }),
        el('div', { class: 'saved', text: `Last seen ${date(e.seen_at)}` })),
      hist,
      el('div', { class: 'note' }, note),
      el('div', { class: 'actions' },
        el('button', { type: 'button', text: 'Remove', 'aria-label': `Remove ${e.title} from watchlist`,
          onclick: () => W.remove(e.id).then(() => say(`Removed ${e.title}`)) })));
  }

  function render() {
    const sorted = entries.slice().sort(SORTS[$('sort').value] || SORTS.saved);
    // Keep a note being typed: skip re-rendering while a textarea has focus.
    if (document.activeElement && document.activeElement.tagName === 'TEXTAREA') return;
    $('list').replaceChildren(...sorted.map(item));
    $('count').textContent = entries.length ? `(${entries.length})` : '';
    $('empty').hidden = entries.length > 0;
    for (const id of ['refresh', 'export', 'clear']) $(id).disabled = entries.length === 0;
  }

  function load(list) { entries = list; render(); }

  // ---------------------------------------------------------------- actions
  function batch(items) {
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage({ type: 'goingrate:batch', items }, res => {
          if (chrome.runtime.lastError || !res) resolve({ networkError: true });
          else resolve(res);
        });
      } catch { resolve({ networkError: true }); }
    });
  }

  async function refresh() {
    const todo = entries.filter(e => e.facts && e.facts.asking_price && e.facts.postcode);
    if (!todo.length) { say('Nothing to refresh: no saved listing has enough facts.'); return; }
    const btn = $('refresh');
    btn.disabled = true;
    say('Refreshing going rates…');
    let ok = 0, failed = 0;
    for (let i = 0; i < todo.length; i += MAX_BATCH) {
      const group = todo.slice(i, i + MAX_BATCH);
      const items = group.map((e, j) => Object.assign({ key: `w${i + j}` }, e.facts));
      const res = await N.withRetry(() => batch(items));
      const results = res && res.data && Array.isArray(res.data.results) ? res.data.results : null;
      if (!results) { failed += group.length; continue; }
      const byKey = new Map(results.filter(r => r && typeof r.key === 'string').map(r => [r.key, r]));
      for (let j = 0; j < group.length; j++) {
        const r = byKey.get(`w${i + j}`);
        if (!r || r.error || r.covered === false) { failed++; continue; }
        await W.observe(group[j].id, { data: r, gone: group[j].gone }).catch(() => null);
        ok++;
      }
    }
    btn.disabled = false;
    load(await W.list());
    say(failed ? `Going rates refreshed for ${ok}; ${failed} could not be scored.` : `Going rates refreshed for ${ok} ${ok === 1 ? 'listing' : 'listings'}.`);
  }

  function exportCsv() {
    const csv = '﻿' + W.toCSV(entries.slice().sort(SORTS[$('sort').value] || SORTS.saved));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = el('a', { href: url, download: `going-rate-watchlist-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say(`Exported ${entries.length} ${entries.length === 1 ? 'listing' : 'listings'}.`);
  }

  async function clearAll() {
    if (!entries.length) return;
    if (!confirm(`Remove all ${entries.length} listings from your watchlist? This cannot be undone.`)) return;
    await W.clear();
    say('Watchlist cleared.');
  }

  $('sort').addEventListener('change', render);
  $('refresh').addEventListener('click', refresh);
  $('export').addEventListener('click', exportCsv);
  $('clear').addEventListener('click', clearAll);
  W.onChange(load);
  W.list().then(load);
  globalThis.GoingRateWatchlistPage = { load, refresh };
})();
