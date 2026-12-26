// Property tax (onroerende voorheffing) rates for Flanders, loaded live from the Flemish government:
// "Overzicht van de provinciale en gemeentelijke opcentiemen voor de onroerende voorheffing" (Vlaamse
// Belastingdienst, XLSX linked from vlaanderen.be/onroerende-voorheffing/berekening-van-de-onroerende-voorheffing).
// Nothing is bundled: the file is fetched, its newest year read and cached like the INE/ISTAT trends.
//
//   tax = round(KI x indexation) x 3.97 % x (1 + (provincial + municipal opcentiemen) / 100)
// Worked example on that page (Aalst, KI 720, 2024): 741.83. Reductions (children, modest home) are not applied.
import { cachedTrend } from './trend-cache.js';

const SOURCE = 'https://assets.vlaanderen.be/raw/upload/v1773065110/OV_OverzichtOpcentiemen_fxdocl.xlsx';
const PAGE = 'https://www.vlaanderen.be/onroerende-voorheffing/berekening-van-de-onroerende-voorheffing';
const FRESH_S = 7 * 86400;
const BASE_RATE = 0.0397;
// Indexation coefficient per tax year, from the same vlaanderen.be page (checked 16 Dec 2026).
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

async function load() {
  const res = await fetch(SOURCE, { headers: { 'user-agent': 'GoingRate/1.0 (+https://goingrate.julietous.workers.dev)' },
    signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`source ${res.status}`);
  const files = await unzip(new Uint8Array(await res.arrayBuffer()), ['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']);
  const strings = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => unxml(m[1]).trim());
  const municipal = {}, provincial = {};
  let header = null, table = null, year = null;
  for (const c of rows(files['xl/worksheets/sheet1.xml'] || '', strings)) {
    const first = String(c.A || '').trim();
    if (first === 'Gemeente' || first === 'Provincie') {
      header = c; table = first === 'Gemeente' ? municipal : provincial;
      const years = Object.entries(c).filter(([, v]) => /^20\d\d$/.test(String(v).trim()));
      const [col, y] = years.sort((a, b) => Number(b[1]) - Number(a[1]))[0] || [];
      header = col; if (first === 'Gemeente') year = Number(y);
      continue;
    }
    if (!table || !header || !first || /t\/m/i.test(first)) continue;
    const value = Number(String(c[header] ?? '').replace(',', '.'));
    if (!Number.isFinite(value)) continue;
    const key = table === provincial ? norm(first.replace(/^Provincie\s+/i, '')) : norm(first);
    if (!(key in table)) table[key] = value;
  }
  if (!year || Object.keys(municipal).length < 200 || Object.keys(provincial).length < 4) throw new Error('unexpected file layout');
  return { year, municipal, provincial, fetched: new Date().toISOString(), source: PAGE };
}

export function ovRates(ctx, env) {
  return cachedTrend({ name: 'ov-rates', load, env, ctx, freshS: FRESH_S }).catch(() => null);
}

// The yearly property tax for a cadastral income (KI) in municipality {nis, name}, or null when a rate is missing.
export function propertyTax(ki, muni, rates) {
  if (!rates || !muni || !(ki > 0)) return null;
  const index = INDEX[rates.year];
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
