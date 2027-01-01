// Panel styles. They live inside the panel's shadow root, so Immoweb's CSS cannot reach them and
// they cannot change Immoweb's page. Colours follow the Going Rate site (light and dark).
(function (root) {
  'use strict';
  // Used twice: when the browser is dark, and when the user picked dark.
  const DARK = `
    --bg: #161a20; --ink: #e8eaed; --ink-2: #c3c8d0; --ink-3: #a3aab5; --line: #2f353e; --soft: #1e232a;
    --accent: #7aa2ff; --accent-ink: #0e1115; --focus: #9bbaff;
    --under: #7fd3a0; --under-bg: #12261a; --under-line: #2c5a3e;
    --over: #ff9a92; --over-bg: #2c1616; --over-line: #6a2c2c;
    --fair: #d6dbe2; --fair-bg: #1e232a; --nc: #a3aab5;
    --high: #ff8f84; --high-bg: #2d1715; --medium: #f2a85a; --medium-bg: #2b2213;
    --low: #a0a8b4; --low-bg: #1d2228; --info: #8ab4ff; --info-bg: #172238;
    --shadow: 0 10px 30px rgba(0, 0, 0, .55), 0 2px 6px rgba(0, 0, 0, .35);
`;
  root.GoingRateStyles = `
:host { all: initial; }
.gr {
  --bg: #ffffff; --ink: #1d2024; --ink-2: #4a5059; --ink-3: #5f6570; --line: #e2e0d9; --soft: #f6f5f1;
  --accent: #1f4fd1; --accent-ink: #ffffff; --focus: #1f4fd1;
  --under: #1a7a43; --under-bg: #edf7f0; --under-line: #b7dcc4;
  --over: #b42f2f; --over-bg: #fcefef; --over-line: #efc1c1;
  --fair: #3d434c; --fair-bg: #f3f3f4; --nc: #6b717b;
  --high: #b42318; --high-bg: #fdf1f0; --medium: #9a5208; --medium-bg: #fdf6ec;
  --low: #5b6270; --low-bg: #f7f7f5; --info: #1f4fd1; --info-bg: #f0f4fe;
  --shadow: 0 10px 30px rgba(20, 24, 31, .18), 0 2px 6px rgba(20, 24, 31, .10);
  /* Below Immoweb's own header (1800), photo and modal layers (1850+) and cookie banner (3000+). */
  position: fixed; right: 16px; bottom: 16px; z-index: 1700;
  width: 340px; max-width: calc(100vw - 32px);
  font: 14px/1.45 "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
  color: var(--ink); text-align: left; letter-spacing: normal;
}
@media (prefers-color-scheme: dark) { .gr:not(.light) {${DARK}} }
.gr.dark {${DARK}}
.gr *, .gr *::before, .gr *::after { box-sizing: border-box; }
.card {
  background: var(--bg); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow);
  overflow: hidden; display: flex; flex-direction: column; max-height: calc(100vh - 32px);
}
.head { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; border-bottom: 1px solid var(--line); }
.gr.collapsed .head { border-bottom: 0; }
.logo { width: 20px; height: 20px; flex: none; }
.title { font-weight: 600; font-size: 14px; margin: 0; flex: 1; min-width: 0; }
.chip { font-weight: 600; font-size: 13px; padding: 1px 8px; border-radius: 999px; background: var(--fair-bg); color: var(--fair); white-space: nowrap; }
.chip.under { background: var(--under-bg); color: var(--under); }
.chip.over { background: var(--over-bg); color: var(--over); }
button { font: inherit; color: inherit; cursor: pointer; }
.toggle {
  display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; flex: none;
  border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink-2);
}
.toggle:hover { background: var(--soft); }
.toggle:focus-visible, .watch:focus-visible, .lang:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.toggle svg { width: 16px; height: 16px; transition: none; }
.gr.collapsed .toggle svg { transform: rotate(180deg); }
.watch, .lang {
  display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; flex: none;
  border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink-2); padding: 0;
}
.watch:hover, .lang:hover { background: var(--soft); }
.watch svg { width: 16px; height: 16px; }
.watch[aria-pressed="true"] { color: #b7791f; border-color: currentColor; }
.watch[aria-pressed="true"] svg path { fill: currentColor; }
.watch[hidden] { display: none; }
.watch:disabled { opacity: .5; cursor: default; }
.lang { border-color: transparent; }
.lang[aria-expanded="true"] { border-color: var(--accent); }
.gr.collapsed .lang, .gr.collapsed .prefs { display: none; }
.card > .prefs { flex: none; padding: 4px 11px; border-bottom: 1px solid var(--line); background: var(--soft); }
.watchinfo { margin: 0 0 10px; padding: 7px 10px; border-radius: 8px; background: var(--soft); border: 1px solid var(--line); font-size: 13px; }
.watchinfo b { font-weight: 600; }
.watchinfo .down { color: var(--under); font-weight: 600; }
.watchinfo .up { color: var(--over); font-weight: 600; }
.watchinfo a { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
.gr.collapsed .body { display: none; }
.gr.collapsed { width: auto; }
.body { padding: 10px 12px; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
/* One view at a time, so the panel is as tall as what it shows. The tabs sit at the bottom, where the panel is fixed to
   the window: they stay under the pointer when a taller or shorter view opens. */
.view[hidden] { display: none; }
.view > :first-child, .view > section:first-child > h3:first-child { margin-top: 0; }
.tabs { display: flex; flex: none; border-top: 1px solid var(--line); background: var(--soft); }
.tabs[hidden], .gr.collapsed .tabs { display: none; }
.tab { flex: 1 1 auto; min-width: 0; min-height: 38px; padding: 6px 4px; border: 0; border-top: 2px solid transparent; margin-top: -1px;
  background: none; color: var(--ink-2); font-size: 13px; white-space: nowrap; }
.tab:hover { color: var(--ink); background: var(--bg); }
.tab[aria-selected="true"] { border-top-color: var(--accent); background: var(--bg); color: var(--ink); font-weight: 600; }
.tab:focus-visible { outline-offset: -3px; }
.top { display: block; width: 100%; padding: 7px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); text-align: left; font-size: 13px; }
.top:hover { background: var(--soft); }
.top .row { display: flex; align-items: baseline; gap: 7px; }
.top .row + .row { margin-top: 2px; }
.top .all { font-weight: 600; }
.top i { width: 8px; height: 8px; flex: none; border-radius: 2px; background: var(--low); }
.top i.high { background: var(--high); } .top i.medium { background: var(--medium); } .top i.info { background: var(--info); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.big { font-size: 19px; font-weight: 600; line-height: 1.25; margin: 0 0 4px; }
.big.under { color: var(--under); } .big.over { color: var(--over); } .big.fair { color: var(--fair); } .big.not_comparable { color: var(--nc); }
.score { border-radius: 10px; padding: 10px 12px; margin: 0 0 10px; border: 1px solid var(--line); background: var(--fair-bg); }
.score.under { background: var(--under-bg); border-color: var(--under-line); }
.score.over { background: var(--over-bg); border-color: var(--over-line); }
.score.not_comparable { background: var(--bg); border: 1.5px dashed var(--nc); }
.why { margin: 2px 0 0; color: var(--ink-2); font-size: 13px; }
.note { margin: 6px 0 0; color: var(--ink-3); font-size: 13px; line-height: 1.38; }
table { color: inherit; width: 100%; border-collapse: collapse; font-size: 13px; margin: 0; }
th, td { padding: 2px 0; line-height: 1.4; vertical-align: top; }
th { text-align: left; font-weight: 400; color: var(--ink-2); }
td { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; padding-left: 8px; }
thead th { font-size: 12px; color: var(--ink-3); text-align: right; }
thead th:first-child { text-align: left; }
.conf { display: flex; align-items: center; gap: 6px; margin: 8px 0 0; font-size: 13px; color: var(--ink-2); }
.bars { display: inline-flex; gap: 2px; }
.bars b { width: 5px; height: 12px; border-radius: 1px; background: var(--line); }
.bars b.on { background: var(--ink-2); }
h3 { font-size: 13px; font-weight: 600; margin: 12px 0 6px; text-transform: none; color: var(--ink); }
.flags { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.flag { border-left: 3px solid var(--low); background: var(--low-bg); border-radius: 0 8px 8px 0; padding: 6px 8px; font-size: 13px; }
.flag.high { border-color: var(--high); background: var(--high-bg); }
.flag.medium { border-color: var(--medium); background: var(--medium-bg); }
.flag.info { border-color: var(--info); background: var(--info-bg); }
.flag b { display: block; font-weight: 600; }
.flag em { font-style: normal; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; margin-right: 6px; color: var(--low); }
.flag.high em { color: var(--high); } .flag.medium em { color: var(--medium); } .flag.info em { color: var(--info); }
.flag span { color: var(--ink-2); }
.none { color: var(--ink-3); font-size: 13px; margin: 0; }
.cost-total td, .cost-total th { font-weight: 600; color: var(--ink); }
/* Money at a glance: equal tiles side by side, each as wide as its amount needs. */
.sum { margin: 0 0 10px; }
.sum dl { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(min-content, 1fr); gap: 6px; margin: 0; }
.sum .tile { min-width: 0; padding: 6px 8px 7px; border: 1px solid var(--line); border-radius: 8px; background: var(--soft); }
.sum dt { margin: 0; font-size: 12px; color: var(--ink-2); }
.sum dd { margin: 0; }
.sum .v { font-size: 15px; font-weight: 600; line-height: 1.3; color: var(--ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.sum .s { font-size: 12px; line-height: 1.3; color: var(--ink-3); }
.sum .note { margin-top: 5px; font-size: 12px; }
.extra .grp th, .extra .grp td { padding-top: 9px; font-size: 11px; font-weight: 700; color: var(--ink-3); border-bottom: 1px solid var(--line); }
.extra .grp th { text-transform: uppercase; letter-spacing: .04em; }
.extra tbody:first-child .grp th, .extra tbody:first-child .grp td { padding-top: 0; }
.extra .grp + tr th, .extra .grp + tr td { padding-top: 5px; }
.apply { margin: 0; padding-left: 18px; font-size: 13px; color: var(--ink-2); display: grid; gap: 2px; }
.x-sub { display: block; font-weight: 400; font-size: 12px; line-height: 1.35; color: var(--ink-3); }
/* The explanation also uses the room under its amount, which takes one line. */
.extra .x-sub { margin-right: -54px; }
.cost-total .x-sub { font-weight: 400; }
.msg { margin: 0; }
.msg-title { font-weight: 600; font-size: 16px; margin: 0 0 4px; }
.retry {
  margin-top: 10px; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 600;
  background: var(--accent); color: var(--accent-ink);
}
.spinner { display: inline-block; width: 14px; height: 14px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin .9s linear infinite; vertical-align: -2px; margin-right: 8px; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
.foot { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 9px 0 0; padding-top: 6px; border-top: 1px solid var(--line); font-size: 12px; color: var(--ink-3); }
.foot a { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
.sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
/* Narrower than 1024px, Immoweb fixes a 64px contact bar to the bottom: stay above it. */
@media (max-width: 1023px) {
  .gr { right: 8px; bottom: 80px; max-width: calc(100vw - 16px); }
  .card { max-height: min(75vh, calc(100vh - 96px)); }
}
${(root.GoingRatePrefs || {}).CSS || ''}`;
})(typeof globalThis !== 'undefined' ? globalThis : this);
