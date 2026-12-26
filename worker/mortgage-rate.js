// Monthly mortgage repayment from the live average Belgian mortgage rate.
// Source: ECB Data Portal, MFI interest rate statistics (MIR) reported by the National Bank of Belgium:
// "Bank interest rates on loans to households for house purchase (new business), Belgium",
// series MIR.M.BE.B.A2C.A.R.A.2250.EUR.N (all fixation periods). Nothing is bundled: the newest month is
// fetched and cached like the property-tax rates; no rate -> no repayment line.
import { cachedTrend } from './trend-cache.js';

// Same series for Spain and Italy (MIR.M.ES... / MIR.M.IT..., reported by Banco de España / Banca d'Italia).
const SOURCE = geo => `https://data-api.ecb.europa.eu/service/data/MIR/M.${geo}.B.A2C.A.R.A.2250.EUR.N?lastNObservations=1&format=csvdata`;
const FRESH_S = 7 * 86400;
export const YEARS = 25;   // assumption: 25-year loan, fixed rate, monthly annuity

async function load(geo) {
  const res = await fetch(SOURCE(geo), { headers: { accept: 'text/csv' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`ECB ${res.status}`);
  const [head, row] = (await res.text()).trim().split(/\r?\n/);
  const cols = head.split(','), vals = row.split(',');
  const rate = Number(vals[cols.indexOf('OBS_VALUE')]), period = vals[cols.indexOf('TIME_PERIOD')];
  if (!(rate > 0 && rate < 20) || !/^\d{4}-\d{2}$/.test(period)) throw new Error('ECB: unexpected answer');
  return { rate, period };
}

export function mortgageRate(ctx, env, geo = 'BE') {
  return cachedTrend({ name: geo === 'BE' ? 'mortgage-rate' : `mortgage-rate-${geo}`, load: () => load(geo), env, ctx, freshS: FRESH_S })
    .catch(() => null);
}

// Adds the monthly repayment and a monthly total (repayment + yearly costs / 12) to result.costs.extra.
export function addMortgagePayment(result, live) {
  const x = result && result.costs && result.costs.extra;
  const loan = x && x.all_in && x.all_in.loan;
  if (!loan || !live || !(live.rate > 0)) return;
  const r = live.rate / 100 / 12, n = YEARS * 12;
  const monthly = loan * r / (1 - (1 + r) ** -n);
  const amount = Math.round(monthly);
  x.items.push({
    key: 'mortgage_payment', period: 'month', amount, loan, rate_pct: live.rate, years: YEARS,
    total_interest: Math.round(monthly * n - loan), rate_period: live.period, stale: !!live.stale,
    label: 'Mortgage repayment (per month)',
    basis: `Loan EUR ${loan} over ${YEARS} years at ${live.rate} %, the average Belgian mortgage rate for new loans `
      + `(${live.period}, National Bank of Belgium via ECB). Your bank's offer decides.`,
  });
  x.monthly_total = amount + Math.round((x.yearly_total || 0) / 12);
}
