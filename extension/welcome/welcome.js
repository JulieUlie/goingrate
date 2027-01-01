// First-use screen: says what Going Rate sends and asks for agreement. Opened by background.js on installation, and from the
// popup later on, to change the answer. Nothing is chosen in advance, and closing the tab is not an answer.
(function () {
  'use strict';
  const S = globalThis.GoingRateSettings;
  const I = globalThis.GoingRateI18n;
  const $ = id => document.getElementById(id);

  function render(answer) {
    $('answer').hidden = answer === null;
    $('answer').classList.toggle('on', answer === true);
    if (answer !== null) {
      $('answer-h').textContent = I.t(answer ? 'welcome.onH' : 'welcome.offH');
      $('answer-p').textContent = I.t(answer ? 'welcome.on' : 'welcome.off');
    }
    $('yes').hidden = answer === true;
    $('no').hidden = answer === false;
    $('no').textContent = I.t(answer === true ? 'welcome.withdraw' : 'welcome.no');
  }
  async function choose(agreed) {
    try { await S.setConsent(agreed); } catch { /* not saved: the question stays */ }
    render(await S.consent());
    ($('yes').hidden ? $('no') : $('yes')).focus({ preventScroll: true });
    $('answer').scrollIntoView({ block: 'nearest' });
  }
  $('yes').addEventListener('click', () => choose(true));
  $('no').addEventListener('click', () => choose(false));
  const show = () => S.consent().then(render);
  S.onChange(show);   // answered in another tab
  globalThis.GoingRatePrefs.page($('prefs'), show);
})();
