// Property tax (onroerende voorheffing) rates for Flanders, loaded live from the Flemish government:
// "Overzicht van de provinciale en gemeentelijke opcentiemen voor de onroerende voorheffing" (Vlaamse
// Belastingdienst, XLSX linked from vlaanderen.be/onroerende-voorheffing/berekening-van-de-onroerende-voorheffing).
// Nothing is bundled: the file is fetched, its newest complete year read and cached like the INE/ISTAT trends.
//
//   tax = round(KI x indexation) x 3.97 % x (1 + (provincial + municipal opcentiemen) / 100)
// Worked example on that page (Aalst, KI 720, 2024): 741.83. Reductions (children, modest home) are not applied.
import { cachedTrend } from './trend-cache.js';

const SOURCE = 'https://assets.vlaanderen.be/raw/upload/v1773065110/OV_OverzichtOpcentiemen_fxdocl.xlsx';
const PAGE = 'https://www.vlaanderen.be/onroerende-voorheffing/berekening-van-de-onroerende-voorheffing';
const FRESH_S = 7 * 86400;
const BASE_RATE = 0.0397;
// Indexation coefficient per tax year, from the same page (checked 1 Jan 2027: no 2027 yet). The page is read first;
// these are the fallback.
const INDEX = { 2024: 2.1763, 2025: 2.2446, 2026: 2.3 };
// NIS prefix -> province name as written in the file.
const PROVINCE = [['1', 'Antwerpen'], ['3', 'West-Vlaanderen'], ['23', 'Vlaams-Brabant'], ['24', 'Vlaams-Brabant'], ['4', 'Oost-Vlaanderen'], ['7', 'Limburg']];

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)|\*/g, '')
  .toLowerCase().replace(/[^a-z]+/g, ' ').replace(/ gedifferen.*$/, '').replace(/^scherpenheuvel zich$/, 'scherpenheuvel zichem').trim();

// ---------------------------------------------------------------- minimal XLSX reader (zip + shared strings)
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unzip(buf, names) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = buf.length - 22;
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip');
  let p = v.getUint32(eocd + 16, true);
  const n = v.getUint16(eocd + 10, true), out = {}, dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    if (names.includes(name)) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = buf.subarray(start, start + size);
      out[name] = dec.decode(method === 8 ? await inflate(data) : data);
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}
const unxml = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

function rows(sheet, strings) {
  const out = [];
  for (const [, r] of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = {};
    for (const [, attrs, body] of r.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+)\d+"/.exec(attrs);
      const val = body && /<v>([^<]*)<\/v>/.exec(body);
      if (!ref || !val) continue;
      cells[ref[1]] = /t="s"/.test(attrs) ? strings[Number(val[1])] : val[1];
    }
    out.push(cells);
  }
  return out;
}

// What the page itself says: the link to the current file and the index per tax year. A new file or a new index is
// picked up without a change here; whatever cannot be read falls back to the constants above.
export function parsePage(html) {
  const link = /https:\/\/assets\.vlaanderen\.be\/raw\/upload\/[\w./-]*Opcentiemen[\w.-]*\.xlsx/i.exec(html);
  const index = { ...INDEX };
  for (const [, y, v] of html.matchAll(/<td[^>]*>(?:\s*<p>)?\s*(20\d\d)\s*(?:<\/p>\s*)?<\/td>\s*<td[^>]*>(?:\s*<p>)?\s*(\d,\d{4})\s*(?:<\/p>\s*)?<\/td>/g)) {
    const n = Number(v.replace(',', '.'));
    if (n > 1.5 && n < 4) index[y] = n;
  }
  return { source: link ? link[0] : SOURCE, index };
}

// The newest tax year that is complete: an index, most municipalities and the provinces. In the first months of a year
// the file or the page can already show the new year half filled in; then the year before stays in use.
export function parseRates(sheetRows, index) {
  const years = {};                 // year -> { municipal, provincial }
  let cols = [], table = null;
  for (const c of sheetRows) {
    const first = String(c.A || '').trim();
    if (first === 'Gemeente' || first === 'Provincie') {
      table = first === 'Gemeente' ? 'municipal' : 'provincial';
      cols = Object.entries(c).filter(([, v]) => /^20\d\d$/.test(String(v).trim())).map(([col, v]) => [col, String(v).trim()]);
      continue;
    }
    if (!table || !first || /t\/m/i.test(first)) continue;
    const key = norm(table === 'provincial' ? first.replace(/^Provincie\s+/i, '') : first);
    for (const [col, y] of cols) {
      const raw = String(c[col] ?? '').trim();
      const value = Number(raw.replace(',', '.'));
      if (!raw || !Number.isFinite(value)) continue;
      const t = (years[y] ||= { municipal: {}, provincial: {} })[table];
      if (!(key in t)) t[key] = value;
    }
  }
  const year = Object.keys(years).sort().reverse().find(y => index[y]
    && Object.keys(years[y].municipal).length >= 200 && Object.keys(years[y].provincial).length >= 4);
  if (!year) throw new Error('unexpected file layout');
  return { year: Number(year), index: index[year], ...years[year] };
}

const get = url => fetch(url, { headers: { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)' },
  signal: AbortSignal.timeout(15000) });

export async function readWorkbook(bytes) {
  const files = await unzip(bytes, ['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']);
  const strings = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => unxml(m[1]).trim());
  return rows(files['xl/worksheets/sheet1.xml'] || '', strings);
}

async function load() {
  const page = parsePage(await get(PAGE).then(r => (r.ok ? r.text() : ''), () => ''));
  const res = await get(page.source);
  if (!res.ok) throw new Error(`source ${res.status}`);
  const rates = parseRates(await readWorkbook(new Uint8Array(await res.arrayBuffer())), page.index);
  return { ...rates, fetched: new Date().toISOString(), source: PAGE };
}

export function ovRates(ctx, env) {
  return cachedTrend({ name: 'ov-rates', load, env, ctx, freshS: FRESH_S }).catch(() => null);
}

// The yearly property tax for a cadastral income (KI) in municipality {nis, name}, or null when a rate is missing.
export function propertyTax(ki, muni, rates) {
  if (!rates || !muni || !(ki > 0)) return null;
  const index = rates.index || INDEX[rates.year];   // copies cached before v29 have no index
  const prov = (PROVINCE.find(([p]) => muni.nis.startsWith(p)) || [])[1];
  const m = rates.municipal[norm(muni.name)], pr = prov ? rates.provincial[norm(prov)] : undefined;
  if (!index || m === undefined || pr === undefined) return null;
  const indexed = Math.round(ki * index);
  const base = indexed * BASE_RATE;
  const amount = Math.round(base * (1 + (pr + m) / 100));
  return {
    key: 'property_tax', period: 'year', amount, cadastral_income: ki, index, indexed, base_rate: BASE_RATE,
    provincial: pr, municipal: m, tax_year: rates.year, stale: !!rates.stale,
    label: 'Property tax (per year)',
    basis: `KI EUR ${ki} x ${index} = EUR ${indexed}, x 3.97 % x (1 + (${pr} + ${m}) / 100) opcentiemen of ${prov} and `
      + `${muni.name}, ${rates.year}. Without reductions (children, modest home). Source: Vlaamse Belastingdienst.`,
  };
}

// Add the property tax to a score result's costs.extra (in place).
export function addPropertyTax(result, ki, muni, rates) {
  const x = result && result.costs && result.costs.extra;
  if (!x) return;
  const item = propertyTax(ki, muni, rates);
  if (!item) return;
  x.items.push(item);
  x.yearly_total += item.amount;
  x.not_included = x.not_included.filter(k => k !== 'property_tax');
}
