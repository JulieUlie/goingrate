// The choices for how Going Rate looks: language (flags) and light or dark. The same small bar sits in the toolbar popup,
// on the first-use screen, on the watchlist page and in the panel. Saved by settings.js; nothing of it is sent.
(function (root) {
  'use strict';
  const I = root.GoingRateI18n;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const NAMES = { en: 'English', nl: 'Nederlands', fr: 'Français', es: 'Español', it: 'Italiano', de: 'Deutsch' };
  // Flags as shapes on a 24 x 16 field: Windows has no flag emoji.
  const rows = (...c) => c.map((f, i) => `M0 ${i * 16 / c.length}h24v${16 / c.length}H0z|${f}`);
  const cols = (...c) => c.map((f, i) => `M${i * 8} 0h8v16h-8z|${f}`);
  const FLAGS = {
    en: ['M0 0h24v16H0z|#012169', 'M0 0L24 16M24 0L0 16|#fff|3.2', 'M0 0L24 16M24 0L0 16|#c8102e|1.2', 'M12 0v16M0 8h24|#fff|5.2', 'M12 0v16M0 8h24|#c8102e|3'],
    nl: rows('#ae1c28', '#ffffff', '#21468b'),
    fr: cols('#0055a4', '#ffffff', '#ef4135'),
    es: ['M0 0h24v16H0z|#aa151b', 'M0 4h24v8H0z|#f1bf00'],
    it: cols('#009246', '#ffffff', '#ce2b37'),
    de: rows('#000000', '#dd0000', '#ffce00'),
  };
  const ICONS = {
    auto: 'M8 2a6 6 0 1 0 0 12zM8 2a6 6 0 0 1 0 12',
    light: 'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.2 1.2M11.8 11.8L13 13M3 13l1.2-1.2M11.8 4.2L13 3',
    dark: 'M13.5 9.6A6 6 0 0 1 6.4 2.5a6 6 0 1 0 7.1 7.1z',
    page: 'M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM1.8 8h12.4M8 1.8c3.4 3.6 3.4 8.8 0 12.4M8 1.8c-3.4 3.6-3.4 8.8 0 12.4',
  };
  const CSS = `
.prefs { display: flex; align-items: center; justify-content: space-between; gap: 4px 8px; }
@media (max-width: 380px) { .prefs { flex-wrap: wrap; } }
.prefs[hidden] { display: none; }
.prefs > div { display: flex; gap: 2px; }
.prefs button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 28px;
  border: 1px solid transparent; border-radius: 7px; color: var(--ink-2); cursor: pointer; }
.prefs button:hover { border-color: var(--line); }
.prefs button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); color: var(--ink); }
.prefs button:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.flagicon { display: block; width: 21px; height: 14px; border-radius: 2px; box-shadow: 0 0 0 1px rgba(127, 127, 127, .45); overflow: hidden; }
.prefs .icon { display: block; width: 16px; height: 16px; }
`;
  function svg(viewBox, cls) {
    const s = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ viewBox, class: cls, 'aria-hidden': 'true', focusable: 'false' })) s.setAttribute(k, v);
    return s;
  }
  function path(s, d, attrs) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
    s.append(p);
  }
  function flag(code) {
    const s = svg('0 0 24 16', 'flagicon');
    for (const part of FLAGS[code] || FLAGS.en) {
      const [d, colour, stroke] = part.split('|');
      path(s, d, stroke ? { stroke: colour, 'stroke-width': stroke, fill: 'none' } : { fill: colour });
    }
    return s;
  }
  function icon(name) {
    const s = svg('0 0 16 16', 'icon');
    path(s, ICONS[name], { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    return s;
  }

  // The bar. `now` is {lang, theme}; onPick gets {lang} or {theme}.
  function bar(now, onPick) {
    const el = document.createElement('div');
    el.className = 'prefs';
    const group = (key, label, options) => {
      const g = document.createElement('div');
      g.setAttribute('role', 'group');
      g.setAttribute('aria-label', label);
      for (const [value, name, picture] of options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = name;
        b.setAttribute('aria-label', name);
        b.setAttribute('aria-pressed', String(now[key] === value));
        b.dataset[key] = value;
        b.append(picture);
        b.addEventListener('click', () => {
          for (const o of g.children) o.setAttribute('aria-pressed', String(o === b));
          onPick({ [key]: value });
        });
        g.append(b);
      }
      el.append(g);
    };
    group('lang', I.t('prefs.lang'), [['auto', I.t('prefs.langAuto'), icon('page')], ...I.LANGS.map(c => [c, NAMES[c], flag(c)])]);
    group('theme', I.t('prefs.theme'), ['auto', 'light', 'dark'].map(v => [v, I.t(`prefs.${v}`), icon(v)]));
    return el;
  }

  // For the extension's own pages: draw the bar in `slot`, follow the saved choice and call redraw() in the new language.
  // The colours are also remembered here, so that a page does not flash in the wrong ones while the settings are read.
  function page(slot, redraw) {
    const S = root.GoingRateSettings, doc = document.documentElement;
    const colours = theme => {
      if (theme === 'auto') delete doc.dataset.theme; else doc.dataset.theme = theme;
      try { localStorage.setItem('gr-theme', theme); } catch { /* not remembered */ }
    };
    let drawn = '';
    const show = s => {
      colours(s.theme);
      I.setLang(s.lang);
      const key = `${s.lang} ${s.theme} ${I.lang}`;
      if (key === drawn) return;
      drawn = key;
      const had = slot.contains(document.activeElement) ? document.activeElement.dataset : null;
      I.applyDom(document);
      slot.replaceChildren(bar(s, patch => S.set(patch)));
      if (had) { const k = had.lang ? 'lang' : 'theme'; const b = slot.querySelector(`[data-${k}="${had[k]}"]`); if (b) b.focus(); }
      redraw();
    };
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    S.onChange(show);
    return S.get().then(show);
  }
  try {
    const saved = /^chrome-extension:/.test(location.href) && localStorage.getItem('gr-theme');
    if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  } catch { /* no page or no storage */ }

  root.GoingRatePrefs = { CSS, FLAGS, NAMES, bar, flag, page };
})(typeof globalThis !== 'undefined' ? globalThis : this);
