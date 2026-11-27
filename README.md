# Going Rate

**Live:** https://goingrate.julietous.workers.dev

A map of property listings in Flanders where every listing shows how its asking price compares with the **going rate**: what similar homes recently sold for nearby, based on Statbel's notarial sale prices. Every score comes with the risks a low price can hide: zoning, flood maps, EPC and the renovation obligation, auctions, ownership limits and scam patterns.

> **Not investment, legal or tax advice.** Going Rate is a listings-and-data tool. A score is a statistical estimate and can be wrong. In this version the **listings are invented sample data**. The going rates, zoning and flood maps are real public data. Always visit the property, read the sale conditions and ask a notary.

Coverage: Antwerpen, Limburg, Oost-Vlaanderen and Vlaams-Brabant. West-Vlaanderen is not included yet; it is one setting in `backend/goingrate/config.py`.

## Using the map
- **Dark mode by default**, with a light/dark toggle in the top bar. The choice is remembered.
- **Default filters**:
  - EPC **A or B**, or building land, which needs no EPC (E and F carry a renovation obligation).
  - At least **55 m²**.
- A bar on the map says that these filters are on and how many listings they hide. Each filter is a chip you can remove, and *Show all* lifts them all.
- Filters: property type, price, area, minimum % under the going rate, risk level, EPC label (A–F, no label, land) and score band.

## The deal score

| Step | What happens |
|---|---|
| 1. Baseline | Statbel median sale price per municipality and type: houses with 2–3 facades, detached houses, apartments. The model pools the most recent quarters, half years or year that have a published median. Statbel hides medians below 16 sales. |
| 2. Trend | The province's quarterly price trend (weighted log-linear fit) rolls the median forward to today. |
| 3. Expected price | The median becomes a price per m² using a typical size. That is then scaled to the listing's area and adjusted for size, EPC label, building age and plot size with a log-linear model. The model can be fitted with OLS on sale data; it uses documented default coefficients until licensed transaction data is available. |
| 4. Asking vs. sold | Asking prices sit above final sale prices. The going rate is raised by a per-type margin (house 6%, apartment 4%, land 5%) before comparing. The margin can be calibrated from matched pairs. |
| 5. Score | `(going rate − asking) / going rate`. Green = under, grey = fair (±8%), red = over. |
| 6. Thin data | Few local sales? The estimate is shrunk toward nearby municipalities (within 12 km) or the province: `(n·local + 20·prior) / (n + 20)`. The fair band widens to ±10% (medium confidence) or ±14% (low). |

**Not comparable:** some prices are never scored as a deal: an auction's starting bid, bare ownership, leasehold, and land outside a building zone.

**Never a bare bargain:** every listing under the going rate carries at least one flag, and listings with high-risk flags say so on the scorecard.

### Risk flags
- **Zoning:** gewestplan/RUP at the pin, from Departement Omgeving's Mercator service.
- **Flood:** VMM flood-prone areas (river, rain, sea), plus the seller's P/G-scores.
- **EPC:** a missing label, and the renovation obligation for label E/F (reach D within 6 years).
- **Sale type:** Biddit-style auction phases and deadlines, government sales, forced sales after seizure.
- **Ownership:** bare ownership and leasehold.
- **Registers:** vacancy and neglect registers.
- **Price signals:** unusually low prices, and scam patterns (far below the going rate plus no exact address or odd payment wording).
- **Data:** thin price data, approximate location, sample going rate.

### Total cost
Every listing shows the registration duties and notary costs:
- **Duties:** 12% standard rate, 2% only-own-home (not building land; announced to become 3% from 2027).
- **Notary:** fee scales J/Jbis from the 2026 fee decree, plus €855 admin costs, VAT and estimated disbursements.
- **Public sales:** about 15% on top.

Rules and sources are in `backend/goingrate/scoring/costs.py`.

## Data sources and licences

| Source | Used for | Status |
|---|---|---|
| Statbel, sales of real estate by deed (CC BY 4.0) | Going rates for houses and apartments | **used**. Filtered to Flanders, pooled. |
| Digitaal Vlaanderen VRBG2025 (Modellicentie gratis hergebruik) | Municipality boundaries | **used** |
| Departement Omgeving, gewestplan/RUP (Gratis open data licentie Vlaanderen v1.2) | Zoning at each pin, map layer | **used**. Informative, not legally binding. |
| VMM informatieplicht flood maps (Modellicentie gratis hergebruik) | Flood flag, map layer | **used** |
| Digitaal Vlaanderen Adpf parcels | Map layer | **used** |
| Building land | Going rate for land | **sample**. Statbel has no current series. |
| Immoweb, Zimmo, Immovlan, Biddit, Finimmoweb, vacancy registers | Listings | **blocked** adapters until access is agreed |

Attribution: *Source: Statbel (Directorate-General Statistics – Statistics Belgium)*; *Bron: VMM*; *Bron: Departement Omgeving*; *Bron: GRB, Digitaal Vlaanderen*. Base map © OpenStreetMap contributors.

## Structure

```
backend/                 Python 3.14: ingestion, scoring, FastAPI
  goingrate/adapters/    statbel.py, vlaanderen.py (boundaries, zoning, flood), sample.py, registry.py (blocked portals)
  goingrate/scoring/     baseline.py, hedonic.py, costs.py, flags.py, score.py
  goingrate/api.py       FastAPI: /api/meta, /api/listings, /api/listings/{id}, /api/municipalities
  db/schema.sql          PostgreSQL + PostGIS schema (listings, price stats, baselines, scores, watchlists)
  data/                  Statbel extract, municipalities, cached zoning/flood lookups
  tests/                 pytest: 45 tests
worker/index.js          The same API on Cloudflare Workers, served from the exported data.json
site/                    Leaflet front end (responsive: desktop, tablet, phone)
tests/                   Playwright: API, desktop UI, tablet and phone (30 tests)
```

## Run locally

```bash
cd backend
python -m venv .venv && .venv/Scripts/pip install fastapi uvicorn pytest numpy httpx
.venv/Scripts/python -m goingrate.cli fetch-statbel          # optional: refresh the Statbel extract
.venv/Scripts/python -m goingrate.cli fetch-municipalities   # optional: refresh boundaries
.venv/Scripts/python -m goingrate.cli build-context          # optional: zoning/flood lookups (network)
.venv/Scripts/python -m goingrate.cli export                 # score and write worker/data.json
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m goingrate.cli serve                  # FastAPI on :8132 (/docs)

cd ..
npm install
npm run dev                                                   # Worker + site on :8133
npx playwright test                                           # 30 tests (starts wrangler on :8134)
```

## Tests
- **pytest (45):**
  - Trend and shrinkage maths.
  - Quarter/half-year/year pooling, and the neighbour and province fallback.
  - The OLS fit recovers known coefficients.
  - Ask-margin calibration.
  - Notary fees against the 2026 decree example.
  - Bands, flags and the "never a bare bargain" rule.
  - The Statbel parser.
  - Blocked sources.
  - The API, including the EPC filter.
- **Playwright (30):**
  - API filters, validation and the flags rule.
  - Desktop map, detail, filters, deep links, About and map layers.
  - Default filters visible on entry, dark/light theme, and axe accessibility scans in both themes.
  - Tablet and phone: drawer, bottom sheet, no sideways scrolling, tap targets.

## Roadmap
- Licensed listing feeds (portals, Biddit) behind the existing adapter interface.
- EPC/cadastral living areas to replace the typical-size assumption, and model fitting on transaction-level data.
- West-Vlaanderen.
- Watchlists and email alerts for saved searches (tables are already in `db/schema.sql`).
