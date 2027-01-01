// Watchlist page (an extension page, opened from the popup). Everything shown comes from this
// browser's watchlist (chrome.storage.local). "Refresh going rates" re-scores the saved facts with the
// Going Rate API through the background worker; it never opens or reads the portal.
(function () {
  'use strict';
  const W = globalThis.GoingRateWatchlist;
  const N = globalThis.GoingRateNet;
  // The watchlist page follows the browser's UI language (nl, fr, es, else English).
  const I = globalThis.GoingRateI18n;
  const t = I.t;
  const $ = id => document.getElementById(id);
  const eur = I.eurFormat();
  const int = I.intFormat();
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
  const date = iso => I.date(iso) || '—';
  function say(text) { const s = $('status'); s.textContent = ''; setTimeout(() => { s.textContent = text; }, 30); }

  function verdict(sc) {
    if (!sc) return { text: t('wl.noScore'), cls: 'not_comparable' };
    if (sc.score == null || sc.band === 'not_comparable') return { text: t('sentence.nc'), cls: 'not_comparable' };
    if (sc.band === 'fair') return { text: t('sentence.fair'), cls: 'fair' };
    return { text: t(sc.band === 'under' ? 'sentence.under' : 'sentence.over', { p: Math.round(Math.abs(sc.score) * 100) }), cls: sc.band };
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

  // The saved cost estimate as a plain-text file, in the page language.
  const LINE = { mortgage_duty: 'x.mortgage', mortgage_deed: 'x.mortgageDeed', renovation: 'x.renovation',
    energy: 'x.energy', property_tax: 'x.propertyTax', mortgage_payment: 'x.payment', home_insurance: 'x.homeInsurance',
    loan_insurance: 'x.loanInsurance' };
  function estimateText(e) {
    const x = e.estimate;
    const per = i => (i.period === 'year' ? t('x.perYear', { v: eur.format(i.amount) })
      : i.period === 'month' ? t('x.perMonth', { v: eur.format(i.amount) }) : eur.format(i.amount));
    const lines = [`Going Rate · ${e.title}`, e.url, t('wl.txtDate', { date: date(x.at) }), '',
      `${t('wl.txtPrice')}: ${eur.format(x.price)}`];
    if (x.duties !== null) lines.push(`${t('wl.txtDuties', { pct: I.pct(x.rate || 0) })}: ${eur.format(x.duties)}`);
    if (x.notary !== null) lines.push(`${t('wl.txtNotary')}: ${eur.format(x.notary)}`);
    for (const i of x.items) lines.push(`${t(LINE[i.key], { pct: '80 %' })}: ${per(i)}`);
    if (x.indicative) lines.splice(3, 0, t('wl.indicativeLong'));
    lines.push('');
    if (x.all_in) lines.push(`${t('x.allIn')}: ${eur.format(x.all_in)}${x.per_m2 ? ` (${eur.format(x.per_m2)}/m²)` : ''}`);
    if (x.cash_needed !== null && x.loan) lines.push(`${t('x.cashNeeded')}: ${eur.format(x.cash_needed)} (${t('x.cashBasis', { loan: eur.format(x.loan) })})`);
    if (x.monthly_total !== null) lines.push(`${t('x.monthly')}: ${t('x.perMonth', { v: eur.format(x.monthly_total) })} (${t('x.monthlyBasis')})`);
    if (x.rate_pct !== null) lines.push(t('wl.txtRate', { rate: String(x.rate_pct), period: x.rate_period || '', years: String(x.years || '') }));
    if (e.note) lines.push('', `${t('wl.txtNote')}: ${e.note}`);
    lines.push('', t('x.note'), t('wl.txtFooter'));
    return lines.join('\r\n');
  }
  function downloadEstimate(e) {
    const url = URL.createObjectURL(new Blob(['\ufeff' + estimateText(e)], { type: 'text/plain;charset=utf-8' }));
    const name = `going-rate-${String(e.title).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'estimate'}.txt`;
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function item(e) {
    const area = e.property_type === 'land' ? e.plot_area : e.living_area;
    const facts = [area ? t(e.property_type === 'land' ? 'wl.areaPlot' : 'wl.area', { area: int.format(area) }) : null,
      e.epc ? t('wl.epc', { epc: e.epc }) : null, area && e.price ? `${eur.format(e.price / area)}/m²` : null].filter(Boolean).join(' · ');
    const ch = W.priceChange(e);
    const v = verdict(e.score);
    const going = e.score && e.score.expected_price ? t('wl.going', { price: eur.format(e.score.expected_price) }) : null;
    const note = el('textarea', { 'aria-label': t('wl.noteFor', { title: e.title }), maxlength: String(W.MAX_NOTE), placeholder: t('wl.notePh') });
    note.value = e.note || '';
    note.addEventListener('change', () => W.setNote(e.id, note.value).then(() => say(t('wl.noteSaved'))).catch(() => say(t('wl.noteFailed'))));
    const hist = e.history.length > 1 ? el('details', { class: 'history' },
      el('summary', { text: t('wl.history', { n: String(e.history.length) }) }),
      el('ol', {}, e.history.map(p => el('li', { text: t('wl.histItem', { date: date(p.at), price: eur.format(p.price) }) })))) : null;
    const x = e.estimate;
    const month = x && x.monthly_total !== null ? t('x.perMonth', { v: eur.format(x.monthly_total) }) : '—';
    const est = x ? el('p', { class: 'facts estimate', text: (x.all_in
      ? t('wl.estimate', { date: date(x.at), all: eur.format(x.all_in), cash: x.cash_needed !== null ? eur.format(x.cash_needed) : '—', month })
      : t('wl.estimateAbroad', { date: date(x.at), month })) + (x.indicative ? ` · ${t('wl.indicative')}` : '') }) : null;
    return el('li', { class: 'item', 'data-id': e.id },
      el('div', {},
        el('h2', {}, el('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer', text: e.title })),
        el('p', { class: 'facts', text: facts || '—' }),
        el('p', { class: 'facts' }, el('span', { class: `verdict ${v.cls}`, text: v.text }), going ? ` ${going}` : '',
          e.gone ? el('span', { class: 'gone', text: t('wl.sold') }) : null),
        est),
      el('div', { class: 'prices' },
        el('div', { class: 'price', text: e.price ? eur.format(e.price) : '—' }),
        ch ? el('div', { class: `change ${ch.diff < 0 ? 'down' : 'up'}`, text: `${ch.diff < 0 ? '−' : '+'}${eur.format(Math.abs(ch.diff))} (${ch.diff < 0 ? '−' : '+'}${I.pct(ch.pct)})` }) : null,
        el('div', { class: 'saved', text: t('wl.saved', { date: date(e.saved_at) }) + (e.saved_price && ch ? t('wl.savedAt', { price: eur.format(e.saved_price) }) : '') }),
        el('div', { class: 'saved', text: t('wl.seen', { date: date(e.seen_at) }) })),
      hist,
      el('div', { class: 'note' }, note),
      el('div', { class: 'actions' },
        x ? el('button', { type: 'button', class: 'txt', text: t('wl.downloadTxt'), 'aria-label': t('wl.downloadTxtFor', { title: e.title }),
          onclick: () => { downloadEstimate(e); say(t('wl.downloaded')); } }) : null,
        el('button', { type: 'button', text: t('wl.remove'), 'aria-label': t('popup.removeLabel', { title: e.title }),
          onclick: () => W.remove(e.id).then(() => say(t('wl.removed', { title: e.title }))) })));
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
        chrome.runtime.sendMessage({ type: 'goingrate:batch', items, lang: I.lang }, res => {
          if (chrome.runtime.lastError || !res) resolve({ networkError: true });
          else resolve(res);
        });
      } catch { resolve({ networkError: true }); }
    });
  }

  async function refresh() {
    const todo = entries.filter(e => e.facts && e.facts.asking_price && e.facts.postcode);
    if (!todo.length) { say(t('wl.nothing')); return; }
    if (!(await globalThis.GoingRateSettings.get()).agreed) { window.open('../welcome/welcome.html', '_blank', 'noopener'); return; }
    const btn = $('refresh');
    btn.disabled = true;
    say(t('wl.refreshing'));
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
    say(failed ? t('wl.refreshedPartial', { ok, failed }) : t('wl.refreshed', { n: ok }));
  }

  function exportCsv() {
    const csv = '﻿' + W.toCSV(entries.slice().sort(SORTS[$('sort').value] || SORTS.saved));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = el('a', { href: url, download: `going-rate-watchlist-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say(t('wl.exported', { n: entries.length }));
  }

  async function clearAll() {
    if (!entries.length) return;
    if (!confirm(t('wl.confirm', { n: String(entries.length) }))) return;
    await W.clear();
    say(t('wl.cleared'));
  }

  $('sort').addEventListener('change', render);
  $('refresh').addEventListener('click', refresh);
  $('export').addEventListener('click', exportCsv);
  $('clear').addEventListener('click', clearAll);
  W.onChange(load);
  const redraw = () => { document.title = t('wl.docTitle'); return W.list().then(load); };
  globalThis.GoingRatePrefs.page($('prefs'), redraw);
  globalThis.GoingRateWatchlistPage = { load, refresh, estimateText };
})();
