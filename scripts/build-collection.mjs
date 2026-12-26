// Builds the Going Rate Postman collection and environments from readable JS (no hand-edited escaped JSON).
// Usage: node scripts/build-collection.mjs  ->  postman/*.json
// The collection only checks contracts and rules that hold for any day's live data: listings come and go
// every morning, so it never expects a particular listing, count or price.
import { mkdirSync, writeFileSync } from 'node:fs';

// a block-bodied arrow function -> Postman script lines, dedented
const lines = (fn) => {
  const body = fn.toString().split('\n').slice(1, -1);
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return body.map((l) => l.slice(indent));
};
const script = (listen, fn) => ({ listen, script: { type: 'text/javascript', exec: lines(fn) } });

const url = (path, query = []) => ({
  raw: `{{baseUrl}}${path}${query.length ? `?${query.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`,
  host: ['{{baseUrl}}'],
  path: path.split('/').filter(Boolean),
  ...(query.length ? { query } : {}),
});
const q = (obj) => Object.entries(obj).map(([key, value]) => ({ key, value: String(value) }));

function request(name, method, path, { body, rawBody, query, test, prerequest, description } = {}) {
  const hasBody = body !== undefined || rawBody !== undefined;
  return {
    name,
    event: [...(prerequest ? [script('prerequest', prerequest)] : []), ...(test ? [script('test', test)] : [])],
    request: {
      method,
      header: hasBody ? [{ key: 'Content-Type', value: 'application/json' }] : [],
      ...(hasBody ? { body: { mode: 'raw', raw: rawBody !== undefined ? rawBody : JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } } } : {}),
      url: url(path, query),
      ...(description ? { description } : {}),
    },
  };
}

const collection = {
  info: {
    name: 'Going Rate API',
    description: [
      'REST API behind Going Rate (https://goingrate.julietous.workers.dev): the Flemish deal map and the browser extension.',
      '',
      '- **Listings and municipalities**: live public-sector sales in Flanders, filters, detail with flags and costs; Statbel going rates per municipality.',
      '- **Score**: `POST /api/score` scores one listing (what the extension sends from an Immoweb page); `POST /api/score/batch` scores up to 60 search results at once.',
      '- **Trends**: `GET /api/es/trend` (INE) and `GET /api/it/trend` (ISTAT), loaded live; 503 instead of made-up numbers when the source is down.',
      '- **Euro countries**: `GET /api/eu/market` (Eurostat prices and rents), `GET /api/eu/local` (official local medians in France and Portugal) and `GET /api/abroad/costs` (ECB mortgage rate, Eurostat insurance figures).',
      '',
      'Run it top to bottom (Collection Runner or Newman). Requests are chained through collection variables (a listing id found in the list is opened in the detail request). Every response is checked for status, headers, JSON schema and the business rules; the collection-level script checks the time budget and CORS on every call.',
      '',
      'Listings change every morning, so the tests check rules (every result respects its filter), never fixed counts or prices. Not investment advice.',
    ].join('\n'),
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'listingId', value: '' },
    { key: 'listingCount', value: '' },
    { key: 'listingFlagCount', value: '' },
  ],
  event: [
    script('test', () => {
      // collection-level checks after every request
      pm.test('responds within the time budget', () => {
        // the score requests geocode a postcode: they get the larger budget
        const slow = /\/api\/(score|es\/trend|it\/trend|abroad|eu)/.test(pm.request.url.getPath());
        const budget = Number(pm.environment.get(slow ? 'slowBudgetMs' : 'budgetMs') || (slow ? 6000 : 2000));
        pm.expect(pm.response.responseTime).to.be.below(budget);
      });
      pm.test('CORS: any origin may call the API', () => {
        pm.expect(pm.response.headers.get('access-control-allow-origin')).to.eql('*');
      });
      if (pm.response.code !== 204) {
        pm.test('answers JSON', () => pm.expect(pm.response.headers.get('content-type')).to.include('application/json'));
      }
    }),
  ],
  item: [
    {
      name: '1. Meta',
      item: [
        request('Meta: disclaimer, coverage, sources and licences', 'GET', '/api/meta', {
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const meta = pm.response.json();
            pm.test('matches the meta schema', () => pm.response.to.have.jsonSchema({
              type: 'object',
              required: ['app', 'version', 'disclaimer', 'provinces', 'sources'],
              properties: {
                app: { const: 'Going Rate' },
                version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' },
                provinces: { type: 'array', items: { type: 'string' } },
                sources: { type: 'array', minItems: 1, items: { type: 'object', required: ['id', 'access'] } },
              },
            }));
            pm.test('says it is not investment advice', () => pm.expect(meta.disclaimer).to.include('not investment'));
            pm.test('covers 4 provinces, not West-Vlaanderen', () => {
              pm.expect(meta.provinces).to.have.members(['Antwerpen', 'Vlaams-Brabant', 'Oost-Vlaanderen', 'Limburg']);
            });
            pm.test('Statbel is open data under CC BY 4.0', () => {
              const s = meta.sources.find((x) => x.id === 'statbel');
              pm.expect(s.access).to.eql('open');
              pm.expect(s.terms).to.include('CC BY 4.0');
            });
            pm.test('property portals are marked blocked (never scraped)', () => {
              for (const id of ['immoweb', 'zimmo', 'immovlan', 'biddit']) {
                pm.expect(meta.sources.find((x) => x.id === id).access, id).to.eql('blocked');
              }
            });
          },
        }),
        request('CORS preflight', 'OPTIONS', '/api/score', {
          test: () => {
            pm.test('status 204, no body', () => {
              pm.response.to.have.status(204);
              pm.expect(pm.response.text()).to.eql('');
            });
            pm.test('allows GET, POST and the Content-Type header', () => {
              pm.expect(pm.response.headers.get('access-control-allow-methods')).to.include('POST');
              pm.expect(pm.response.headers.get('access-control-allow-headers')).to.include('Content-Type');
            });
          },
        }),
      ],
    },
    {
      name: '2. Listings',
      item: [
        request('All listings', 'GET', '/api/listings', {
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const list = pm.response.json();   // not 'data': that name is taken in the Postman sandbox
            pm.test('matches the list schema', () => pm.response.to.have.jsonSchema({
              type: 'object',
              required: ['count', 'items'],
              properties: {
                count: { type: 'integer', minimum: 0 },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['id', 'lat', 'lon', 'property_type', 'asking_price', 'band', 'risk_level', 'source', 'flags', 'flag_count', 'is_sample'],
                    properties: {
                      id: { type: 'string', minLength: 1 },
                      lat: { type: 'number', minimum: 49.4, maximum: 51.6 },
                      lon: { type: 'number', minimum: 2.5, maximum: 6.5 },
                      property_type: { enum: ['house', 'apartment', 'land', 'other'] },
                      asking_price: { type: 'number', exclusiveMinimum: 0 },
                      band: { enum: ['under', 'fair', 'over', 'not_comparable'] },
                      risk_level: { enum: ['low', 'medium', 'high'] },
                      flags: { type: 'array', items: { type: 'string' } },
                      is_sample: { const: false },
                    },
                  },
                },
              },
            }));
            pm.test('count equals the number of items', () => pm.expect(list.count).to.eql(list.items.length));
            pm.test('the list shows at most the 3 serious flags; flag_count counts them all', () => list.items.forEach((i) => {
              pm.expect(i.flags.length, i.id).to.be.at.most(Math.min(3, i.flag_count));
            }));
            pm.test('nothing is shown as a deal without its flags', () => {
              list.items.filter((i) => i.band === 'under').forEach((i) => pm.expect(i.flag_count, i.id).to.be.above(0));
            });
            pm.collectionVariables.set('listingCount', list.count);
            pm.collectionVariables.set('listingId', list.items.length ? list.items[0].id : '');
            pm.collectionVariables.set('listingFlagCount', list.items.length ? list.items[0].flag_count : '');
          },
        }),
        request('Filters combine: houses and apartments up to €600,000, at most medium risk', 'GET', '/api/listings', {
          query: q({ type: 'house,apartment', max_price: 600000, max_risk: 'medium' }),
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const { count, items } = pm.response.json();
            pm.test('never more than all listings', () => pm.expect(count).to.be.at.most(Number(pm.collectionVariables.get('listingCount'))));
            pm.test('every result respects every filter', () => {
              for (const i of items) {
                pm.expect(['house', 'apartment'], i.id).to.include(i.property_type);
                pm.expect(i.asking_price, i.id).to.be.at.most(600000);
                pm.expect(i.risk_level, i.id).to.not.eql('high');
              }
            });
          },
        }),
        request('EPC filter: labels A and B, land, minimum 55 m²', 'GET', '/api/listings', {
          query: q({ epc: 'A,B,land', min_area: 55 }),
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            pm.test('only A, B or land; area at least 55 m² when known', () => {
              for (const i of pm.response.json().items) {
                pm.expect(i.property_type === 'land' || ['A', 'B'].includes(i.epc), i.id).to.be.true;
                if (i.area != null) pm.expect(i.area, i.id).to.be.at.least(55);
              }
            });
          },
        }),
        request('Bounding box around Antwerp', 'GET', '/api/listings', {
          query: q({ bbox: '4.3,51.15,4.5,51.3' }),
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            pm.test('every result lies inside the box', () => {
              for (const i of pm.response.json().items) {
                pm.expect(i.lon, i.id).to.be.within(4.3, 4.5);
                pm.expect(i.lat, i.id).to.be.within(51.15, 51.3);
              }
            });
          },
        }),
        request('Listing detail (id from the list)', 'GET', '/api/listings/{{listingId}}', {
          prerequest: () => {
            // no listings today: nothing to open
            if (!pm.collectionVariables.get('listingId')) pm.execution.skipRequest();
          },
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const d = pm.response.json();
            pm.test('is the listing that was asked for', () => pm.expect(d.id).to.eql(pm.collectionVariables.get('listingId')));
            pm.test('links to the original listing over https', () => pm.expect(d.source_url).to.match(/^https:\/\//));
            pm.test('has every flag the list counted', () => pm.expect(d.flags.length).to.eql(Number(pm.collectionVariables.get('listingFlagCount'))));
            pm.test('flags carry a code, level and explanation', () => {
              for (const f of d.flags) {
                pm.expect(f).to.include.keys('code', 'level', 'title', 'detail');
                pm.expect(['low', 'medium', 'high']).to.include(f.level);
              }
            });
            pm.test('total cost: standard 12 % and own-home 2 % scenarios (plus the seller\'s own figure if stated)', () => {
              const keys = d.costs.scenarios.map((s) => s.key);
              pm.expect(keys).to.include.members(['duties_standard', 'duties_own_home']);
              for (const s of d.costs.scenarios) {
                if (s.key === 'stated') pm.expect(s.total).to.be.closeTo(d.costs.price * (1 + s.rate), 1);
                else pm.expect(s.total, s.key).to.eql(d.costs.price + s.duties + s.notary.total);
              }
            });
          },
        }),
      ],
    },
    {
      name: '3. Municipalities',
      item: [
        request('All municipalities on the map', 'GET', '/api/municipalities', {
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const list = pm.response.json();
            pm.test('the municipalities of the 4 provinces on the map', () => {
              pm.expect(list).to.be.an('array').with.length.above(200);
              const provinces = new Set(list.map((m) => m.province));
              pm.expect([...provinces]).to.have.members(['Antwerpen', 'Vlaams-Brabant', 'Oost-Vlaanderen', 'Limburg']);
            });
            pm.test('every NIS code is 5 digits and unique', () => {
              const nis = list.map((m) => m.nis);
              nis.forEach((n) => pm.expect(n).to.match(/^\d{5}$/));
              pm.expect(new Set(nis).size).to.eql(nis.length);
            });
          },
        }),
        request('Antwerpen (NIS 11002): Statbel going rates', 'GET', '/api/municipalities/11002', {
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const m = pm.response.json();
            pm.test('name and province', () => {
              pm.expect(m.name).to.eql('Antwerpen');
              pm.expect(m.province).to.eql('Antwerpen');
            });
            pm.test('house going rate from Statbel, with confidence', () => {
              const h = m.house_23;
              pm.expect(h.source).to.eql('statbel');
              pm.expect(h.median).to.be.above(0);
              pm.expect(['low', 'medium', 'high']).to.include(h.confidence);
            });
          },
        }),
        request('Unknown municipality gives 404', 'GET', '/api/municipalities/99999', {
          test: () => {
            pm.test('status 404 with a detail', () => {
              pm.response.to.have.status(404);
              pm.expect(pm.response.json().detail).to.eql('municipality not found');
            });
          },
        }),
      ],
    },
    {
      name: '4. Score one listing',
      item: [
        request('House in Antwerp (postcode 2000)', 'POST', '/api/score', {
          body: { property_type: 'house', asking_price: 350000, postcode: '2000', living_area: 140, epc: 'C', build_year: 1975 },
          test: () => {
            pm.test('status 200, never cached', () => {
              pm.response.to.have.status(200);
              pm.expect(pm.response.headers.get('cache-control')).to.eql('no-store');
            });
            const r = pm.response.json();
            pm.test('matches the score schema', () => pm.response.to.have.jsonSchema({
              type: 'object',
              required: ['covered', 'municipality', 'expected_price', 'score', 'band', 'confidence', 'risk_level', 'flags', 'costs'],
              properties: {
                covered: { const: true },
                municipality: { type: 'object', required: ['nis', 'name', 'province'] },
                expected_price: { type: 'number', exclusiveMinimum: 0 },
                score: { type: 'number' },
                band: { enum: ['under', 'fair', 'over', 'not_comparable'] },
                confidence: { enum: ['low', 'medium', 'high'] },
                risk_level: { enum: ['low', 'medium', 'high'] },
              },
            }));
            pm.test('postcode 2000 resolves to Antwerpen', () => pm.expect(r.municipality.nis).to.eql('11002'));
            pm.test('score = (going rate − asking price) / going rate', () => {
              pm.expect(r.score).to.be.closeTo((r.expected_price - 350000) / r.expected_price, 0.001);
            });
            pm.test('band follows the score', () => {
              if (r.band === 'under') pm.expect(r.score).to.be.above(0);
              if (r.band === 'over') pm.expect(r.score).to.be.below(0);
            });
            pm.test('the costs start from the asking price', () => pm.expect(r.costs.price).to.eql(350000));
          },
        }),
        request('Same request as GET with query parameters', 'GET', '/api/score', {
          query: q({ property_type: 'apartment', asking_price: 180000, nis: '11002', living_area: 80, epc: 'B' }),
          test: () => {
            pm.test('status 200 and covered', () => {
              pm.response.to.have.status(200);
              pm.expect(pm.response.json().covered).to.be.true;
            });
          },
        }),
        request('West-Vlaanderen (Brugge, 8000) is scored, off the map', 'POST', '/api/score', {
          body: { property_type: 'house', asking_price: 300000, postcode: '8000' },
          test: () => {
            pm.test('status 200, covered, marked as not on the map', () => {
              pm.response.to.have.status(200);
              const r = pm.response.json();
              pm.expect(r.covered).to.be.true;
              pm.expect(r.municipality).to.include({ nis: '31005', map: false });
            });
          },
        }),
        request('Wallonia (Liège, by NIS code): own duties', 'POST', '/api/score', {
          body: { property_type: 'house', asking_price: 200000, nis: '62063', living_area: 140, epc: 'F' },
          test: () => {
            pm.test('12.5 % standard, 3 % for the only own home, no Flemish renovation duty', () => {
              pm.response.to.have.status(200);
              const r = pm.response.json();
              pm.expect(r.costs.scenarios.map((s) => s.rate)).to.eql([0.125, 0.03]);
              pm.expect(r.flags.map((f) => f.code)).to.not.include('renovation');
            });
          },
        }),
        request('A code outside Belgium is not covered', 'POST', '/api/score', {
          body: { property_type: 'house', asking_price: 300000, nis: '01000' },
          test: () => {
            pm.test('status 200, covered false with a reason', () => {
              pm.response.to.have.status(200);
              const r = pm.response.json();
              pm.expect(r.covered).to.be.false;
              pm.expect(r.reason).to.be.a('string').and.not.empty;
              pm.expect(r).to.not.have.property('score');
            });
          },
        }),
        request('Regulated (social) price is accepted', 'POST', '/api/score', {
          body: { property_type: 'apartment', asking_price: 180000, nis: '11002', living_area: 80, epc: 'B', price_kind: 'regulated' },
          test: () => {
            pm.test('status 200 and covered', () => {
              pm.response.to.have.status(200);
              pm.expect(pm.response.json().covered).to.be.true;
            });
          },
        }),
      ],
    },
    {
      name: '5. Score search results (batch)',
      item: [
        request('Three results: covered, not covered, invalid', 'POST', '/api/score/batch', {
          body: {
            items: [
              { key: 'antwerp', property_type: 'apartment', asking_price: 250000, nis: '11002', living_area: 80 },
              { key: 'nowhere', property_type: 'house', asking_price: 300000, nis: '01000' },
              { key: 'castle', property_type: 'castle', asking_price: 1 },
            ],
          },
          test: () => {
            pm.test('status 200', () => pm.response.to.have.status(200));
            const { results } = pm.response.json();
            pm.test('one result per item, keys echoed in order', () => pm.expect(results.map((r) => r.key)).to.eql(['antwerp', 'nowhere', 'castle']));
            pm.test('the Antwerp apartment is scored', () => {
              pm.expect(results[0].covered).to.be.true;
              pm.expect(results[0].location_precision).to.eql('municipality');
            });
            pm.test('a code outside Belgium is not covered', () => pm.expect(results[1].covered).to.be.false);
            pm.test('a bad item fails alone, with a 400 and a reason', () => {
              pm.expect(results[2].status).to.eql(400);
              pm.expect(results[2].error).to.be.a('string').and.not.empty;
            });
          },
        }),
        request('More than 60 items is refused', 'POST', '/api/score/batch', {
          rawBody: '{{batch61}}',
          prerequest: () => {
            const items = Array.from({ length: 61 }, (_, i) => ({ key: `k${i}`, property_type: 'house', asking_price: 300000, nis: '11002' }));
            pm.variables.set('batch61', JSON.stringify({ items }));
          },
          test: () => {
            pm.test('status 400 naming the limit', () => {
              pm.response.to.have.status(400);
              pm.expect(pm.response.json().detail).to.include('60');
            });
          },
        }),
        request('Empty list is refused', 'POST', '/api/score/batch', {
          body: { items: [] },
          test: () => {
            pm.test('status 400', () => {
              pm.response.to.have.status(400);
              pm.expect(pm.response.json().detail).to.eql('items must be a non-empty list');
            });
          },
        }),
        request('Unknown field in an item fails that item', 'POST', '/api/score/batch', {
          body: { items: [{ key: 'x', property_type: 'house', asking_price: 300000, nis: '11002', owner_phone: '000' }] },
          test: () => {
            pm.test('status 200, the item says which field', () => {
              pm.response.to.have.status(200);
              const r = pm.response.json().results[0];
              pm.expect(r.status).to.eql(400);
              pm.expect(r.error).to.eql('unknown field: owner_phone');
            });
          },
        }),
      ],
    },
    {
      name: '6. Price trends abroad (live)',
      item: ['es', 'it'].map((c) => request(c === 'es' ? 'Spain: INE house price index per region' : 'Italy: ISTAT house price index per area', 'GET', `/api/${c}/trend`, {
        test: () => {
          const it = pm.request.url.getPath().includes('/it/');
          if (pm.response.code === 503) {
            // the source is down and no copy exists yet: the API says so instead of making up numbers
            pm.test('503 names the source and says when to retry', () => {
              pm.expect(pm.response.json().detail).to.include(it ? 'ISTAT' : 'INE');
              pm.expect(Number(pm.response.headers.get('retry-after'))).to.be.above(0);
            });
            return;
          }
          pm.test('status 200', () => pm.response.to.have.status(200));
          const d = pm.response.json();
          const areas = it ? d.areas : d.regions;
          pm.test('source and CC BY 4.0 licence are named', () => {
            pm.expect(d.source).to.include(it ? 'ISTAT' : 'INE');
            pm.expect(d.licence).to.eql('CC BY 4.0');
          });
          pm.test('the latest quarter (at most about 9 months old)', () => {
            const end = new Date(Date.UTC(d.period.year, d.period.quarter * 3, 0));
            pm.expect(d.period.quarter).to.be.within(1, 4);
            pm.expect((Date.now() - end) / 86400000).to.be.below(270);
          });
          pm.test(it ? 'Italy, its 4 macro-areas and Rome, Milan, Turin' : 'Spain and its 19 regions', () => {
            const keys = it ? ['IT', 'NW', 'NE', 'CE', 'SI', 'ROMA', 'MILANO', 'TORINO']
              : ['ES', 'AN', 'AR', 'AS', 'IB', 'CN', 'CB', 'CL', 'CM', 'CT', 'VC', 'EX', 'GA', 'MD', 'MC', 'NC', 'PV', 'RI', 'CE', 'ML'];
            pm.expect(areas).to.include.all.keys(...keys);
          });
          pm.test('every change is a plausible yearly percentage', () => {
            Object.values(areas).forEach((a) => pm.expect(a.annual).to.be.a('number').within(-50, 50));
          });
          pm.test('cached for an hour, with stale marked', () => {
            pm.expect(pm.response.headers.get('cache-control')).to.include('max-age=3600');
            pm.expect(d.stale).to.be.a('boolean');
          });
        },
      })),
    },
    {
      name: '7. Buying and letting in the euro area (live)',
      item: [
        request('Netherlands: national price and rent trend', 'GET', '/api/eu/market', { query: q({ country: 'NL' }), test: () => {
          if (pm.response.code === 503) {
            pm.test('503 says when to retry', () => pm.expect(Number(pm.response.headers.get('retry-after'))).to.be.above(0));
            return;
          }
          pm.test('status 200', () => pm.response.to.have.status(200));
          const d = pm.response.json();
          pm.test('the asked country, with Eurostat named', () => {
            pm.expect(d.country).to.eql('NL');
            pm.expect(d.source).to.include('Eurostat');
          });
          pm.test('prices and rents are plausible yearly percentages with a period', () => {
            [d.price, d.price_eu, d.rent].forEach((x) => {
              pm.expect(x.annual).to.be.a('number').within(-50, 50);
              pm.expect(x.period).to.match(/^20\d\d-/);
            });
          });
        } }),
        request('France: medians per commune in one department', 'GET', '/api/eu/local', { query: q({ country: 'FR', dep: '24' }), test: () => {
          if (pm.response.code === 503) {
            pm.test('503 names the source and says when to retry', () => {
              pm.expect(pm.response.json().detail).to.include('data.gouv.fr');
              pm.expect(Number(pm.response.headers.get('retry-after'))).to.be.above(0);
            });
            return;
          }
          pm.test('status 200', () => pm.response.to.have.status(200));
          const { dep, places } = pm.response.json();
          pm.test('the asked department, every commune with a name', () => {
            pm.expect(dep).to.eql('24');
            pm.expect(places.length).to.be.above(100);
            places.forEach((p) => pm.expect(p.name).to.be.a('string').and.not.empty);
          });
          pm.test('every median is a positive price per m² with its number of sales', () => {
            places.filter((p) => p.house !== undefined).forEach((p) => {
              pm.expect(p.house).to.be.above(0);
              pm.expect(p.house_n).to.be.above(0);
            });
          });
        } }),
        request('Germany: mortgage rate and insurance figures', 'GET', '/api/abroad/costs', { query: q({ country: 'DE' }), test: () => {
          if (pm.response.code === 503) {
            pm.test('503 says when to retry', () => pm.expect(Number(pm.response.headers.get('retry-after'))).to.be.above(0));
            return;
          }
          pm.test('status 200 for the asked country', () => {
            pm.response.to.have.status(200);
            pm.expect(pm.response.json().country).to.eql('DE');
          });
        } }),
        request('A country without official local prices', 'GET', '/api/eu/local', { query: q({ country: 'DE' }), test: () => {
          pm.test('status 400 with a detail', () => { pm.response.to.have.status(400); pm.expect(pm.response.json().detail).to.be.a('string'); });
        } }),
      ],
    },
    {
      name: '8. Errors',
      item: [
        request('Unknown risk level', 'GET', '/api/listings', { query: q({ max_risk: 'extreme' }), test: () => {
          pm.test('status 400 with a detail', () => { pm.response.to.have.status(400); pm.expect(pm.response.json().detail).to.be.a('string'); });
        } }),
        request('Price that is not a number', 'GET', '/api/listings', { query: q({ min_price: 'cheap' }), test: () => {
          pm.test('status 400', () => pm.response.to.have.status(400));
        } }),
        request('Bounding box with 3 numbers', 'GET', '/api/listings', { query: q({ bbox: '1,2,3' }), test: () => {
          pm.test('status 400', () => pm.response.to.have.status(400));
        } }),
        request('Unknown EPC label', 'GET', '/api/listings', { query: q({ epc: 'H' }), test: () => {
          pm.test('status 400', () => pm.response.to.have.status(400));
        } }),
        request('Unknown listing', 'GET', '/api/listings/NOPE', { test: () => {
          pm.test('status 404', () => { pm.response.to.have.status(404); pm.expect(pm.response.json().detail).to.eql('listing not found'); });
        } }),
        request('Score: price that is not a number', 'GET', '/api/score', {
          query: q({ property_type: 'house', asking_price: 'abc', postcode: '2000' }),
          test: () => {
            pm.test('status 400, not cached', () => {
              pm.response.to.have.status(400);
              pm.expect(pm.response.headers.get('cache-control')).to.eql('no-store');
            });
          },
        }),
        request('Score: unknown price kind', 'POST', '/api/score', {
          body: { property_type: 'apartment', asking_price: 180000, nis: '11002', price_kind: 'bargain' },
          test: () => { pm.test('status 400', () => pm.response.to.have.status(400)); },
        }),
        request('Score: body that is not JSON', 'POST', '/api/score', {
          rawBody: 'property_type=house',
          test: () => {
            pm.test('status 400 with a clear message', () => {
              pm.response.to.have.status(400);
              pm.expect(pm.response.json().detail).to.eql('body must be a JSON object');
            });
          },
        }),
        request('Score: DELETE is not allowed', 'DELETE', '/api/score', {
          test: () => {
            pm.test('status 405 with an Allow header', () => {
              pm.response.to.have.status(405);
              pm.expect(pm.response.headers.get('allow')).to.include('POST');
            });
          },
        }),
        request('Listings: POST is not allowed', 'POST', '/api/listings', { body: {}, test: () => {
          pm.test('status 405', () => pm.response.to.have.status(405));
        } }),
        request('Unknown API path', 'GET', '/api/nothing-here', { test: () => {
          pm.test('status 404', () => pm.response.to.have.status(404));
        } }),
      ],
    },
  ],
};

const env = (name, baseUrl, budgetMs, slowBudgetMs) => ({
  name,
  values: [
    { key: 'baseUrl', value: baseUrl, enabled: true },
    { key: 'budgetMs', value: String(budgetMs), enabled: true },
    { key: 'slowBudgetMs', value: String(slowBudgetMs), enabled: true },
  ],
  _postman_variable_scope: 'environment',
});

mkdirSync('postman', { recursive: true });
writeFileSync('postman/goingrate.postman_collection.json', JSON.stringify(collection, null, 2) + '\n');
writeFileSync('postman/live.postman_environment.json', JSON.stringify(env('Going Rate live', 'https://goingrate.julietous.workers.dev', 2000, 6000), null, 2) + '\n');
writeFileSync('postman/local.postman_environment.json', JSON.stringify(env('Going Rate local', 'http://127.0.0.1:8133', 3000, 8000), null, 2) + '\n');
const count = (items) => items.reduce((n, i) => n + (i.item ? count(i.item) : 1), 0);
console.log(`postman/goingrate.postman_collection.json: ${count(collection.item)} requests`);
