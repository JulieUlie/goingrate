// Home insurance and loan (debt balance) insurance, computed per country from live Eurostat data.
// Nothing is bundled; each country's figures are fetched, cached 30 days (last good copy in KV) and shown
// with their source. No data -> no line.
//
// Home insurance: mean household spending on "Insurance connected with the dwelling" (COICOP 12.5.2,
//   Household Budget Survey, hbs_exp_t121, in PPS per household), converted to euro with the PPP of
//   household consumption (prc_ppp_ind, A01) of that year, and brought to the latest year with the HICP
//   index for the same item (prc_hicp_aind, CP1252). An average over all households (tenants and owners).
// Loan insurance: the risk premium for one borrower of AGE, covering the outstanding balance of an
//   annuity loan: sum over the years of balance x probability of dying that year (life table qx,
//   demo_mlifetable, both sexes, latest year). Insurers add costs and look at health and smoking.
import { cachedTrend } from './trend-cache.js';

const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data';
const FRESH_S = 30 * 86400;
export const AGE = 35;
const MAX_YEARS = 30;
const MIN_PPS = 50;

async function stat(path) {
  const res = await fetch(`${API}/${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Eurostat ${res.status}`);
  return res.json();
}
// JSON-stat with one free dimension `dim`: { code: value }.
function series(j, dim) {
  const idx = j.dimension[dim].category.index, out = {};
  for (const [code, i] of Object.entries(idx)) if (j.value[i] !== undefined && j.value[i] !== null) out[code] = j.value[i];
  return out;
}
const latest = s => Object.keys(s).sort().pop();

async function load(geo) {
  const ages = Array.from({ length: MAX_YEARS }, (_, i) => `age=Y${AGE + i}`).join('&');
  // All four at once: one after the other took longer than the extension waits.
  const [hbs, ppps, hicp, life] = await Promise.all([
    stat(`hbs_exp_t121?geo=${geo}&coicop=CP1252&unit=PPS_HH`).then(j => series(j, 'time')),
    stat(`prc_ppp_ind?geo=${geo}&na_item=PPP_EU27_2020&ppp_cat=A01`).then(j => series(j, 'time')),
    stat(`prc_hicp_aind?geo=${geo}&coicop=CP1252&unit=INX_A_AVG`).then(j => series(j, 'time')),
    stat(`demo_mlifetable?geo=${geo}&sex=T&indic_de=PROBDEATH&${ages}&lastTimePeriod=1`),
  ]);
  const year = latest(hbs), hicpYear = latest(hicp), ppp = ppps[year];
  const qx = {};
  for (const [code, v] of Object.entries(series(life, 'age'))) qx[Number(code.slice(1))] = v;
  const lifeYear = Object.keys(life.dimension.time.category.index)[0];
  const complete = hbs[year] > 0 && ppp > 0 && hicp[year] > 0 && hicp[hicpYear] > 0;
  if (Object.keys(qx).length < MAX_YEARS || (geo === 'BE' && !complete)) {
    throw new Error('Eurostat: incomplete answer');
  }
  // Where most homes are not insured (Bulgaria: 2 PPS a year, Greece: 11) the average says nothing about a premium: no figure.
  if (!complete || hbs[year] < MIN_PPS) return { country: geo, home: null, age: AGE, qx, life_year: lifeYear };
  const home = Math.round(hbs[year] * ppp * hicp[hicpYear] / hicp[year]);
  return { country: geo, home: { amount: home, pps: hbs[year], ppp, survey_year: year, hicp_year: hicpYear,
    hicp_ratio: Math.round(hicp[hicpYear] / hicp[year] * 1000) / 1000 }, age: AGE, qx, life_year: lifeYear };
}

export function insuranceData(ctx, env, geo = 'BE') {
  return cachedTrend({ name: `insurance-2-${geo}`, load: () => load(geo), env, ctx, freshS: FRESH_S }).catch(() => null);
}

// Expected claims of a debt balance cover over the loan's life (risk premium), and the yearly average.
export function loanInsurance(loan, ratePct, years, qx, age = AGE) {
  const r = ratePct / 100 / 12, n = years * 12;
  const pay = r > 0 ? loan * r / (1 - (1 + r) ** -n) : loan / n;
  let bal = loan, total = 0;
  for (let y = 0; y < years; y++) {
    const q = qx[age + y];
    if (q === undefined) return null;
    total += bal * q;
    for (let m = 0; m < 12; m++) bal = bal * (1 + r) - pay;
  }
  return { total: Math.round(total), per_year: Math.round(total / years) };
}

// Adds both insurance lines to result.costs.extra (Belgium, /api/score), after the mortgage repayment.
export function addInsurance(result, ins) {
  const x = result && result.costs && result.costs.extra;
  const pay = x && x.items.find(i => i.key === 'mortgage_payment');
  if (!x || !ins || !ins.home) return;
  const src = `Eurostat (${ins.country})`;
  x.items.push({ key: 'home_insurance', period: 'year', amount: ins.home.amount, survey_year: ins.home.survey_year,
    hicp_year: ins.home.hicp_year, label: 'Home insurance (per year)',
    basis: `Average household spending on dwelling insurance, ${src} household budget survey ${ins.home.survey_year} `
      + `(${ins.home.pps} PPS x PPP ${ins.home.ppp}), indexed to ${ins.home.hicp_year}. Owners of large homes pay more.` });
  x.yearly_total += ins.home.amount;
  if (pay) {
    const li = loanInsurance(pay.loan, pay.rate_pct, pay.years, ins.qx, ins.age);
    if (li) {
      x.items.push({ key: 'loan_insurance', period: 'year', amount: li.per_year, total: li.total, age: ins.age,
        life_year: ins.life_year, loan: pay.loan, years: pay.years, label: 'Debt balance insurance (per year, average)',
        basis: `Risk premium for one borrower aged ${ins.age} covering the outstanding loan, from the ${src} life table `
          + `${ins.life_year}. Offers add costs and depend on health and smoking.` });
      x.yearly_total += li.per_year;
    }
  }
  x.not_included = x.not_included.filter(k => k !== 'insurance');
  if (pay) x.monthly_total = pay.amount + Math.round(x.yearly_total / 12);
}
