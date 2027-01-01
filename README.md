# Going Rate

**Live:** https://goingrate.julietous.workers.dev

Shows how the price of a property listing compares with the **going rate**: what similar homes recently sold for nearby, based on Statbel's notarial sale prices. It comes in two parts:

- **A browser extension** (Chrome and Edge, version 1.19.0) that scores the listing you have open, all over Belgium and on property sites in 18 other euro countries. It asks for your agreement before it reads or sends anything. [Download the zip](https://goingrate.julietous.workers.dev/downloads/going-rate-immoweb.zip).
- **A [map of Flanders](https://goingrate.julietous.workers.dev/map/)** with sales by public bodies, collected every day.

Every score comes with the risks a low price can hide: zoning, flood maps, EPC and the renovation obligation, auctions, ownership limits and scam patterns.

> **Not investment, legal or tax advice.** Going Rate is a listings-and-data tool. A score is a statistical estimate and can be wrong. Always visit the property, read the sale conditions and ask a notary.

## Real listings: live, nothing stored
The listings are **real property sales by public bodies** (federal and Flemish government, two cities, an intercommunale and a social housing company), collected once a day and kept only temporarily:

| Source | What | How |
|---|---|---|
| [Finimmoweb](https://www.finimmoweb.be) (FOD Financiën) | Federal government sales | `/nl/aanbod` pages → detail pages; coordinates, minimum bid, area, EPC, flood scores, zoning, deadline |
| [Vastgoedtransacties](https://vastgoedtransacties.be) (Vlaamse Belastingdienst) | Flemish government sales | public sitemap → detail pages; address geocoded with the Digitaal Vlaanderen geolocation service |
| [Regie der Gebouwen](https://www.regiedergebouwen.be) | Federal Buildings Agency sales (`government`) | sales index → detail pages; minimum bid or asking price, area, address geocoded |
| [AG Vespa](https://www.agvespa.be) | City of Antwerp property sales (`municipal`) | sales index → detail pages; fixed price, sealed bids or Biddit auctions |
| [sogent](https://sogent.be) | City development company of Ghent (`municipal`) | project cards → project pages; one listing per plot or unit with its own price |
| [IGEAN](https://www.igean.be) | Intercommunale plots and houses, provincie Antwerpen (`housing`) | three index pages → project pages; one listing per available lot; "betaalbaar wonen" lots are `regulated`; robots.txt crawl delay of 10 s honoured |
| [Woonhaven Antwerpen](https://woonhaven.be) | Social purchase projects (`housing`) | project cards → project pages; every price is `regulated` (social-housing buyer conditions) |

All collectors run in one pass (`backend/goingrate/adapters/sources.py`, `extract_all_sources`):
- **Failures are isolated:** a source that is down or changed its layout gets `failed` and an `error` in its report; the other sources still load.
- **One property, one pin:** the same property on two sites (within 150 m, price within 10 %) becomes one listing; the richer record wins and the other source shows as "also on" (`also_on`). Two records from the same source are never merged: they are separate lots or units. Each report counts its `merged` listings.
- **Decoding:** pages are read with the charset the server declares (HTTP header, then `<meta charset>`, then UTF-8), so € and m² survive on non-UTF-8 pages.
- **Run time:** a dry run on 29 Nov 2026 made about 330 requests (finimmoweb ~70, vastgoedtransacties ~80 plus ~70 geocoder calls, the five new sources ~45) and took 8 minutes, IGEAN's 10 s crawl delay included. The workflow's 45-minute timeout leaves ample room.
- **Try it without storing anything:** `cd backend && .venv/Scripts/python -m goingrate.cli etl` prints the reports and listings.

- **Daily collection:** `.github/workflows/refresh.yml` runs `python -m goingrate.cli live-push` every morning.
  - The command collects the pages politely (honest user agent, robots.txt respected, 1.5 s between requests, pages held in memory only).
  - It reads the facts, fills in zoning and flood status from the Flemish maps where the seller did not state them, and scores each listing.
  - It puts the result into **Workers KV with a 36-hour expiry**.
- **Nothing stored:** the GitHub runner is discarded after each run, and nothing is committed. If a day is missed, the data deletes itself.
- **Serving:** the Worker reads that KV value and keeps it in memory for at most 5 minutes.
- **Why not collect inside Cloudflare:** the free Workers plan allows 10 ms of computing time per request, too little to read about 15 MB of government pages.
- **Minimum bids** (most government and city sales) are never scored as a deal. The panel shows how far the minimum bid sits below the going rate, the "Government sale, minimum bid" flag, and the costs calculated on the going rate.
- **Fixed asking prices** (some city and intercommunale sales) are scored like any listing.
- **Regulated prices** (`price_kind: "regulated"`: social or affordable-housing sales from IGEAN "betaalbaar wonen" and Woonhaven, with income, ownership or local-ties conditions) are never compared with market sales. They carry the "Buyer conditions apply" flag, and costs are calculated on the price itself.
- **Houses without a living area:** when only the plot is published, the going rate assumes a typical house for the municipality, at low confidence.
- **Other property:** offices, schools and other special property are shown, but get no going rate.
- **Link back:** each listing has a "View this listing on …" button that opens the source page.
- **Source filter:** the filters have a "Source" chip per listing source, built from `/api/meta` (open sources of kind government, municipal, housing or agency) plus every `source` id found in the listings, so a new collector needs no front-end change. `/api/listings?source=finimmoweb,vastgoedtransacties` filters by source id; unknown ids match nothing.
- **Sources page:** the "Sources" button lists every listing source with its live and filtered counts, the last collection time and report (`meta.etl`), and the blocked sources with the reason they are not on the map.
- **Municipality page:** the "Municipalities" button (searchable list), a click on the "Going rate per municipality" layer, or a `#m-<nis>` link opens the Statbel going rates per type (median, price per m², sales, confidence, fallback, periods, trend). "Show listings here" only zooms the map.

**Not collected:** Immoweb, Zimmo and Immovlan block automated access or forbid reuse. Biddit's terms (7 May 2024, art. I.3 and I.9) and immo.notaris.be's terms forbid reusing their listings.

## Going Rate on Immoweb and other Belgian sites (browser extension)
Immoweb's terms forbid automated copying and reuse of its listings, so they never appear on the Going Rate map. Instead, `extension/` is a Chrome/Edge extension ("Going Rate for Belgian property"):
- You browse Immoweb yourself. On a listing you open, the extension reads that one page's facts in your own browser: price, type, sizes, address, building year, energy, heating, condition, cadastral income and flood scores, as far as the page shows them.
- It sends only those facts to `POST /api/score`, which returns the going rate, the score, the risk flags and the total cost.
- It shows the result in a panel on the Immoweb page.
- On Immoweb search results, each card in or near view gets a badge (*under*, *≈ fair*, *over* or *no score*) with a small popover; cards are scored in batches through `POST /api/score/batch`, each once.
- Nothing is read or sent until the user agrees on the first-use screen (`extension/welcome/`).
- A toolbar popup has two switches (Going Rate on/off, search badges on/off); it stores those and the watchlist you make yourself, both in your browser. What is sent, when and to whom is in the [privacy policy](https://goingrate.julietous.workers.dev/privacy/) (`site/privacy/`).
- Passing failures (network, 5xx, 429 with Retry-After) are retried once, then a Retry button appears; 4xx answers are never retried.
- Nothing else is stored, crawled or published, and no other Immoweb page is fetched.

Download it from the site ("Use on Immoweb"), or from `site/downloads/going-rate-immoweb.zip`. Install via `chrome://extensions` → Developer mode → Load unpacked.

There are **no invented listings** in the app: the map shows only live public-sector sales (government, municipal and housing bodies).

### Listings abroad: Spain and Italy
The same extension works on Idealista, Fotocasa and Zimmo International (Spain) and on Idealista.it and Immobiliare.it (Italy), in every language version of those sites. Neither country publishes a price per m² that Going Rate may load, so these listings are **not** compared with a going rate. The panel shows:
- the price per m², worked out in the browser from the page's price and area (no listing data is sent anywhere);
- the regional house price trend, loaded live: `GET /api/es/trend` (INE, Índice de Precios de Vivienda, per comunidad autónoma) and `GET /api/it/trend` (ISTAT, Prezzi delle abitazioni, per macro-area and for Rome, Milan and Turin; CC BY 4.0). The worker caches the answer for 12 hours and keeps the last good copy in KV: a visitor always gets that copy at once, and when it is older than 12 hours a newer one is fetched in the background (until then it is marked stale); only with no copy at all does a request wait for INE or ISTAT, and if that fails, no number is shown. ISTAT publishes a new quarter for Italy as a whole months before the areas and cities, so the worker uses the newest quarter that has them all;
- the watchlist star.

### Listings in sixteen more euro countries
Since extension 1.15 (`extension/src/europe.js`) the panel also opens on Bien'ici (France), Imovirtual and Idealista.pt (Portugal), Funda (Netherlands), atHome (Luxembourg), Daft.ie (Ireland), ImmoScout24 (Germany and Austria), Spitogatos (Greece) and Imot.bg (Bulgaria), and since 1.16 on Crozilla (Croatia), Nehnuteľnosti.sk (Slovakia), Etuovi (Finland), KV.ee (Estonia), SS.com (Latvia), BuySell Cyprus, PropertyMarket (Malta) and Kyero (Spain, Portugal, France and Italy: the page's breadcrumb says which). It reads only the page the visitor opened.
- **France and Portugal** publish official local figures, so the asking price per m² is compared with the median of the municipality: `GET /api/eu/local?country=FR&dep=24` (one department) or `?country=PT` (all municipalities). A French median needs at least 16 sales. The medians are not adjusted for size, condition or energy label, so only a difference of more than 15% is called under or over, and the panel always says so.
- **The other countries** get the national trend: `GET /api/eu/market?country=NL` (Eurostat house price index and rents paid by tenants).
- **If you want to let it** (every country abroad, also Spain and Italy): the rent that covers the monthly cost, how rents moved in a year, the main letting rule and the duty to report the home in Belgium. With an official local rent also the expected rent, the gross yield and the rent minus the monthly cost.
- `GET /api/abroad/costs?country=…` now answers for every EU country. Where hardly any household insures its home (Bulgaria, Greece) no insurance amount is shown.
- Only the country code and, for France, the department number are sent. A source that is down gives no number.
- Croatia and Slovakia: the ECB has no mortgage rate series for them, so the panel shows no repayment and says why.
- Not covered inside the euro: Lithuania and Slovenia. Their large listing sites refused the check, and Going Rate does not work around that. Gate-away (Italy) and Immowelt (Germany) are left out for the same reason.
- Not covered: countries outside the euro (Poland, Czechia, Hungary, Romania, Sweden, Denmark), because prices there need a live exchange rate first.

The region is recognised from the place names on the page (province, region, island or coast). The extension speaks English, Dutch, French, Spanish, Italian and German; so do the guide and the map.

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

**Not comparable:** some prices are never scored as a deal: an auction's starting bid, a government minimum bid, a regulated social-housing price, bare ownership, leasehold, and land outside a building zone.

**Never a bare bargain:** every listing under the going rate carries at least one flag, and listings with high-risk flags say so on the scorecard.

### Risk flags
- **Zoning:** gewestplan/RUP at the pin, from Departement Omgeving's Mercator service.
- **Flood:** VMM flood-prone areas (river, rain, sea), plus the seller's P/G-scores.
- **EPC:** a missing label, and the renovation obligation for label E/F (reach D within 6 years).
- **Sale type:** Biddit-style auction phases and deadlines, government sales, forced sales after seizure.
- **Ownership:** bare ownership and leasehold.
- **Buyer conditions:** social or affordable-housing sales with a regulated price.
- **Registers:** vacancy and neglect registers.
- **Price signals:** unusually low prices, and scam patterns (far below the going rate plus no exact address or odd payment wording).
- **Data:** thin price data, approximate location.

### Total cost
Every listing shows the registration duties and notary costs:
- **Duties:** 12% standard rate, 3% only-own-home (not building land; 2% for sales agreements signed before 1 January 2027).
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
| Building land | Going rate for land | **none**. Statbel publishes no current series, so land gets no going rate. |
| Finimmoweb, Vastgoedtransacties, Regie der Gebouwen, AG Vespa, sogent, IGEAN, Woonhaven Antwerpen (public-sector sites) | Real listings | **used**. Facts only, linked back. |
| AG Vespa (Antwerp), sogent (Ghent), IGEAN, Woonhaven Antwerpen (public city, intercommunale and social-housing sites) | Real listings | **used**. robots.txt allows the listing pages, no reuse restrictions found (29 Nov 2026). Facts only, linked back. |
| Digitaal Vlaanderen geolocation | Geocoding listing addresses | **used** |
| INE, Índice de Precios de Vivienda | Spanish regional house price trend (extension) | loaded live via `/api/es/trend` |
| ISTAT, Prezzi delle abitazioni (IPAB) | Italian house price trend per macro-area and for Rome, Milan, Turin (extension) | CC BY 4.0, loaded live via `/api/it/trend` |
| Eurostat, house price index (prc_hpi_q) and HICP actual rents (prc_hicp_minr) | National price and rent trend per EU country (extension) | reuse with acknowledgement, loaded live via `/api/eu/market` |
| Statistiques DVF, data.gouv.fr | French median price per m² per commune, last five years (extension) | Licence Ouverte 2.0, loaded live via `/api/eu/local` |
| Carte des loyers, data.gouv.fr | French advertised rent per m² per commune, charges included (extension) | Licence Ouverte 2.0, loaded live via `/api/eu/local` |
| INE Portugal, indicators 0012234 and 0014696 | Portuguese median price and rent per m² per municipality (extension) | CC BY 4.0, loaded live via `/api/eu/local` |
| Immoweb, Zimmo, Immovlan, Biddit, immo.notaris.be, vacancy registers | Listings | **blocked**. Terms or bot protection forbid reuse. |

Attribution: *Source: Statbel (Directorate-General Statistics – Statistics Belgium)*; *Bron: VMM*; *Bron: Departement Omgeving*; *Bron: GRB, Digitaal Vlaanderen*. Base map © OpenStreetMap contributors.

## Why it is built this way

- **Python for the data work:** ingestion and scoring (statistics, geodata) are easiest to write and test in Python with FastAPI and PostGIS.
- **A Cloudflare Worker for the live site:** the scoring model is exported as `model.json`, so the public site runs the same API without a database server to host.
- **Listings fetched live, never stored for long:** only public, government sales are used, and real estate portals are never scraped; the extension reads the Immoweb page the visitor already has open.

## What changed in v29 (1 Jan 2027): whole popups, light or dark, language flags, ready for 2027
With extension 1.19.0.
- **The panel shows each part whole.** Four tabs (overview, risks, buying, running) replace one long list you had to scroll. The toolbar popup, the first-use screen and the badge details fit their window too.
- **Light or dark, and six languages by flag,** in the panel, the toolbar popup, the watchlist and the first-use screen. By default both still follow the browser and the page. The guide and the map show flags as well.
- **Risks, cost names and reasons in the chosen language.** The service writes them in English; `extension/src/texts.js` translates them in the browser, for the panel, the badges and the map (`site/map/texts.js` is a copy made by `pack-extension.mjs`). Switching language asks the service nothing.
- **Property tax in a new year:** the index and the link to the official rates are read from the government page. A new year is used once its index, municipalities and provinces are all published; until then the line stays and names the year of its rates.
- **Own-home duty:** the texts say 3 %, and 2 % for sales agreements signed before 1 January 2027.
- **Store texts in Dutch and French:** the extension's name and short description (`extension/_locales/`).

## What changed in v28 (30 Dec 2026): asks before it starts
With extension 1.18.0. After installation a tab says what the extension sends and asks for agreement; until then it reads and sends nothing. The answer can be changed in the toolbar popup. People who already use the extension are asked once after the update. The guide, the map and the privacy policy describe this step. The first-use tab and the watchlist also show the Going Rate icon in the browser tab.

## What changed in v27 (30 Dec 2026): privacy
With extension 1.17.1.

- **Privacy texts:** the guide, the map, the popup and the watchlist now say exactly what the extension sends, in every language. Some said that no listing data was sent, or left out facts such as the address, heating and cadastral income. The code sends the same as before.
- **Privacy policy:** a page of its own at `/privacy/` in six languages, linked from the guide and the extension. A test checks that it names every fact the extension can send.
- **Stores:** texts, answers and pictures for the Chrome Web Store and Edge Add-ons are in `store/`. Not submitted yet.
- **Fixed:** open badge details no longer disappear behind the badges of the results below.

## What changed in v26 (29 Dec 2026): the guide page
- **First screen:** the panel stands next to the text on wide screens, in a new sharp picture with flags as they really read (still an invented house). The label above the title is gone; "Free" moved to the line under the download button.
- **Phone header:** one row instead of three, with a language menu. The link to the map now follows a language switch.
- **Readability:** the badge colours, links and the map button have more contrast in both themes. On the map, "At least 0% under the going rate" is one line again.
- **Around it:** an own 404 page in six languages, a "More apps" link, a home-screen icon, a skip link on the map, and a line on the map page for visitors without JavaScript.

## What changed in v25 (26 Dec 2026): all of Belgium, more Belgian sites
Extension 1.17.0 scores listings in all 565 Belgian municipalities: Brussels, Wallonia and West-Vlaanderen are new. The map and its listings stay with the four Flemish provinces.

- **Sites:** the full panel opens by itself on Immoscoop, Biddit, Immo Notaris / Immo Notaire, Realo, ERA, Century 21 and Trevi, next to Immoweb (`extension/src/belgium.js`). On any other Belgian property site, open one listing and click **Score this page** in the toolbar popup: the extension then reads that page only (`activeTab` + `scripting`, no extra install warning). Without a postcode on the page there is no score.
- **Regions:** Wallonia (12.5 %, 3 % for the only own home) and Brussels (12.5 %, the first €200,000 free for the own home up to €600,000; for building land €100,000 up to €300,000) have their own purchase tax, energy label scale and flags; the six-year renovation duty is Flemish only. The corrections for size, label and age were set for Flemish homes, so confidence outside Flanders is medium at most.
- **Places:** Brussels and Wallonia use the federal address register [BeST](https://best.pr.fedservices.be) (open data), Flanders the Flemish geocoder. A postcode shared by two municipalities (1000, 1040, 1050) is settled by the address, then the place name.
- **Data:** the Statbel file was loaded again, so going rates now run to the third quarter of 2026. `python -m goingrate.cli fetch-rest` writes `data/municipalities_rest.json` (names from BeST, a point per municipality from Eurostat GISCO, © EuroGeographics).

Checked on real listings of all these sites except Realo, which refuses automated browsers; its reader was built from the structure of a real page and is tested on a synthetic copy.

## What changed in v24 (26 Dec 2026): eighteen countries abroad, German
Extension 1.16.0 works on eight more listing sites and in seven more euro countries: Croatia, Slovakia, Finland, Estonia, Latvia, Cyprus and Malta, each with its national price and rent trend and its main letting rule. Kyero adds a second site for Spain, Portugal, France and Italy. The extension, the guide and the map are now also in German, an official language of Belgium (the risk flags on the map stay English there, as in Italian). A blocked KV.ee page is not mistaken for a listing.

## What changed in v23 (25 Dec 2026): eleven countries abroad
Extension 1.15.0 works on ten more websites in nine more euro countries, with official local prices and rents in France and Portugal, and a section for who wants to let the home. See "Listings in sixteen more euro countries". The country figures now load in parallel, so the first visitor from a country no longer waits longer than the extension does.

Extension 1.15.1 (26 Dec): tried on real listings, and the letting rules checked against official sources. Spain no longer mentions a national registration number (annulled by the Tribunal Supremo in May 2026), Italy's registration duty starts above 30 days, Luxembourg names the 5% cap, and Belgium the four-month deadline. A robot check on a listing site is no longer called "price on request".

## What changed in v22 (21 Dec 2026): money at a glance

The Immoweb panel puts the cost answers first (extension 1.14.0):
- **Three tiles right under the score**: own money at signing, the monthly cost (repayment + the yearly costs / 12) and the all-in price with its price per m², plus one line with what they assume (the loan, its term and rate, and the duty rate used). Only the tiles the API answers are shown.
- **The cost breakdown is grouped by when you pay**: one-off (mortgage duty, mortgage deed, the EPC renovation due within 6 years), every month (repayment) and every year (energy, property tax, insurances), with a subtotal for each group of two or more. The three totals are no longer repeated at the bottom.
- The duty scenarios are headed **Price with duties and notary** (was "Total cost to buy", which read like a second all-in). Monthly amounts read "per month" like "per year", in the extension, the watchlist and on the map.
- The guide shows the new panel, and its download note gives the real zip size (about 100 kB).

## What changed in v21 (17 Dec 2026): insurance, per country

Home insurance and debt balance insurance are added to the estimate, computed per country (Belgium, Spain, Italy) from live Eurostat data (worker/insurance.js, cached 30 days), extension 1.13.0:
- **Home insurance**: mean household spending on dwelling insurance (HBS, COICOP 12.5.2, PPS per household) x the PPP of household consumption of that survey year, indexed to the latest year with the HICP of the same item. An average over all households.
- **Debt balance insurance**: the risk premium for one borrower aged 35 covering the outstanding balance of the 25-year annuity loan: sum of balance x qx from the country's latest life table (demo_mlifetable). Insurers add costs and price health and smoking.
- Belgium: both lines in /api/score and /api/score/batch, in the yearly and monthly totals and in saved watchlist estimates. Spain/Italy: GET /api/abroad/costs?country=ES|IT returns only the country's parameters (ECB mortgage rate, home insurance, qx); the extension computes repayment and insurance from the price in the browser, so no listing data is sent. Taxes abroad stay without amounts. From 1.13.1 a Spanish or Italian listing saved to the watchlist keeps that repayment and insurance as its estimate; estimates with insurance lines are marked indicative (watchlist line and .txt).

## What changed in v20 (17 Dec 2026): the full mortgage

The cost estimate now covers the whole purchase with a loan (extension 1.12.0, search results from 1.12.1):
- **Mortgage deed**: notary fee scale G, or G bis for the only own home, on the loan, 855 EUR admin costs, 21 % VAT, the 0.3 % mortgage fee on the inscribed sum and 40 EUR for third parties (Royal Decree 16 Dec 1950, item 53; notaris.be). Python and JS, in the parity cases.
- **Own money at signing**: price minus the assumed 80 % loan, plus duties, notary and mortgage costs (`all_in.cash_needed`).
- **Monthly repayment** (/api/score and /api/score/batch): a 25-year annuity at the average Belgian mortgage rate for new loans, loaded live from the ECB Data Portal (MIR series reported by the National Bank of Belgium, worker/mortgage-rate.js, cached 7 days). No rate, no line. Plus a monthly total: repayment + the yearly costs / 12.
- **Saved estimate**: starring a listing stores this estimate with it in the watchlist (figures only, allow-listed; it keeps the rate of that day). The watchlist page shows it, downloads it as a .txt file, and the CSV export has all_in, cash_needed, monthly_cost, mortgage_rate_pct and estimate_at columns.

## What changed in v19 (16 Dec 2026): costs abroad

Spanish and Italian listings get a list of the buyer's costs that apply (extension 1.11.0, spain.js costsNote), with no amounts: the rates exist only in law texts, not as a live source, and Going Rate shows no figure it cannot load live.

## What changed in v18 (16 Dec 2026): property tax

With a cadastral income (read by the extension 1.10.0 from Immoweb) /api/score adds the yearly property tax: round(KI × indexation) × 3.97 % × (1 + (provincial + municipal opcentiemen)/100). Rates are loaded live from the Vlaamse Belastingdienst overview (worker/ov-rates.js, cached 7 days, last good copy in KV); reductions are not applied.

## What changed in v17 (16 Dec 2026): more costs

The total cost now adds the mortgage registration duty (1 % on an assumed 80 % loan), the renovation to EPC D required for labels E/F/G (per m² of living area, ING/Realo/CFP March 2024, 6 % VAT) and the yearly energy bill (EPC kWh/m² × living area, gas or electricity at VREG 2026 average prices), plus an all-in total. The own-home duty is 3 % for agreements from 1 Jan 2027 (SP 26021). The extension (1.9.0) also sends the EPC kWh/m², heating type and condition. Rules and sources: backend/goingrate/scoring/costs.py.

## What changed in v16 (14 Dec 2026): buttons and panels
- **Listing details:** one primary button to the listing; "Also listed on …" links are now quiet secondary buttons instead of three equally loud outlines.
- **Phone:** the active-filter chips run in one row that scrolls sideways, so the filter bar no longer covers half the map; the list head wraps (count and "Map" on top, sort menu below), so the Map button is no longer cut off; the filter/list sheet has a visible top edge.
- **Guide page:** the download button's white text now has 5.1:1 contrast in dark mode (was 3.7:1); buttons, language switch and theme toggle respond to hover.
- Filter chips and list rows respond to hover. The extension is unchanged.
- **Tests:** the extension tests can run in Edge with `EXT_CHANNEL=msedge` when Playwright's own Chromium will not start (see Tests). 184 Playwright tests pass; the guide-screenshot test only runs with `GUIDE_SHOTS`.
- **Tests (16 Dec):** 14 screen-format tests for the extension (see Tests), green in Chromium and Edge. 198 Playwright tests pass.

## What changed in v15 (11 Dec 2026): Italy
Extension 1.8 (1.8.1): Idealista.it and Immobiliare.it listings get the price per m², the ISTAT house price trend for their area (or for Rome, Milan and Turin) and the watchlist; new-build project pages with many units get the "New-build project" note (1.8.1, found in a live check). Guide, map and extension are now also in Italian. 185 Playwright tests pass.

## What changed in v5 (30 Nov 2026): mobile polish

On phones the filter inputs and sort select use 16px text (no iOS zoom) and are 44px tall, top-bar buttons and filter chips are 44px, and the page uses `100dvh` with no sideways scroll. 118 Playwright tests pass.

## Performance (22 Dec 2026)

The guide pictures are recompressed without any pixel change, and browsers keep them for a day and the versioned Leaflet folder for a year (`site/_headers`).

## Structure

```
backend/                 Python 3.14: ingestion, scoring, FastAPI
  goingrate/adapters/    statbel.py, vlaanderen.py (boundaries, zoning, flood), government.py + web.py (live listings), registry.py (blocked portals)
  goingrate/scoring/     baseline.py, hedonic.py, costs.py, flags.py, score.py
  goingrate/api.py       FastAPI: /api/meta, /api/listings, /api/listings/{id}, /api/municipalities
  db/schema.sql          PostgreSQL + PostGIS schema (listings, price stats, baselines, scores, watchlists)
  data/                  Statbel extract and municipality boundaries (no listings)
  tests/                 pytest: 204 tests
worker/index.js          The same API on Cloudflare Workers: model.json (going rates) + live listings from KV + /api/score
extension/               Chrome/Edge extension: Going Rate panel on Immoweb listing pages
site/                    Leaflet front end (responsive: desktop, tablet, phone)
site/privacy/            Privacy policy of the extension and the site, six languages
site/404.html            Page for unknown addresses, self-contained, six languages
site/vendor/             Leaflet 1.9.4 (BSD-2-Clause), unchanged from npm: the map needs no outside server to start
store/                   Texts, answers and pictures for the browser stores (not published with the site)
tests/                   Playwright: API, scoring, desktop UI, tablet, phone, screen formats and extension (330 tests)
```

## Run locally

```bash
cd backend
python -m venv .venv && .venv/Scripts/pip install fastapi uvicorn pytest numpy httpx
.venv/Scripts/python -m goingrate.cli fetch-statbel          # optional: refresh the Statbel extract
.venv/Scripts/python -m goingrate.cli fetch-municipalities   # optional: refresh boundaries
.venv/Scripts/python -m goingrate.cli export                 # write worker/model.json (Statbel going rates; no listings)
.venv/Scripts/python -m goingrate.cli live-push              # collect real listings now and put them in KV for 36 h
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m goingrate.cli serve                  # FastAPI on :8132 (/docs)

cd ..
npm install
npm run dev                                                   # Worker + site on :8133
npx playwright test                                           # 330 tests (starts wrangler on :8134)
```

## Tests
- **pytest (204):**
  - Trend and shrinkage maths.
  - Quarter/half-year/year pooling, and the neighbour and province fallback.
  - The OLS fit recovers known coefficients.
  - Ask-margin calibration.
  - Notary fees against the 2026 decree example.
  - Bands, flags and the "never a bare bargain" rule.
  - The Statbel parser.
  - Blocked sources.
  - Every listing adapter on synthetic pages (fictitious values), the combined run (failure isolation, cross-source dedupe) and charset decoding.
  - The API, including the EPC filter.
- **Playwright (330, run on every push by `.github/workflows/tests.yml`, like pytest):**
  - Screen formats: the home page and the map on 13 common phones, tablets and desktop screens.
  - The pages around the data (19, `tests/site.spec.ts`): head tags, theme colour, 404 page, headers, the phone header in every language from 320 px, the language menu, "More apps", picture sharpness, the map's skip link, the page without JavaScript, and axe with best-practice rules on the guide, the privacy policy, the map and the 404 page in both themes on a desktop and a phone.
  - Any day's data: the same tests run on the fixture and, with `BASE_URL` set, on the live site. They compare the map with what `/api/listings` returns at that moment, never with an assumed count. When live has no listing of the kind a test needs (say, nothing under the going rate), that test is skipped with the reason (`tests/live-data.ts`); with no listings at all the run fails, because then the daily collection is broken.
  - API filters, validation and the flags rule.
  - Desktop map, detail, filters, deep links, About and map layers.
  - The map with every outside server (fonts, tiles) refusing or not answering: pins, filters and the going-rate layer still work.
  - Default filters visible on entry, dark/light theme, and axe accessibility scans in both themes.
  - Tablet and phone: drawer, bottom sheet, no sideways scrolling, tap targets.
  - Extension (154, of which 5 only make pictures and are skipped without `GUIDE_SHOTS` or `STORE_SHOTS`): loaded unpacked into Chromium, on synthetic pages with a mocked API. If Playwright's Chromium will not start on a machine, run them in Edge: `EXT_CHANNEL=msedge npx playwright test --project=extension` (Edge still loads unpacked extensions; branded Chrome no longer does).
  - Screen formats (14 of the 154): the listing panel and the search badges load and stay fully on screen at the most used desktop and laptop sizes, as the page area inside the browser: Full HD, Full HD at 125% scaling, 1366×768, MacBook Air 1440×900, 1280×720 (HD at 150%), QHD 2560×1440 and a half-screen window. Short or narrow windows start collapsed; opened, the panel's last line can still be scrolled into view. Phones and tablets are not covered because mobile Chrome and Safari take no extensions.
- **Postman / Newman (37 requests, 192 assertions):** `postman/goingrate.postman_collection.json`, generated from readable JS by `npm run build:postman` (`scripts/build-collection.mjs`).
  - Folders: meta, listings (filters, bounding box, detail), municipalities, score, batch score, live price trends (INE, ISTAT), buying and letting in the euro area and errors (400, 404, 405).
  - Every response: status, JSON schema, the business rules (every result respects its filter, score = (going rate − asking price) / going rate, the cost scenarios add up, a bad batch item fails alone), the time budget and CORS.
  - Requests are chained through collection variables: the first listing of the list is opened in the detail request, which must carry every flag the list counted.
  - Listings change every morning, so it checks rules, never fixed counts or prices. A trend source that is down must answer 503 with `Retry-After`, never made-up numbers.
  - Run: `npm run postman:live` (live API) or `npm run dev` + `npm run postman` (local). HTML report in `reports/newman/`. The GitHub workflow `api-postman.yml` runs it against the live API on every push.
  - In Postman: open the public copy, [Going Rate API in the Postman workspace](https://www.postman.com/julie-ulies-team/julie-toussaint-public/collection/udc5usu/going-rate-api), or import the collection and `postman/live.postman_environment.json` yourself, then run the collection.

## Scheduled refresh
The workflow needs two repository secrets:
- `CLOUDFLARE_API_TOKEN`, with permission to edit Workers KV.
- `CLOUDFLARE_ACCOUNT_ID`.

Run it by hand under Actions › Refresh listings › Run workflow.

## Roadmap
- Licensed listing feeds (portals, Biddit) behind the existing adapter interface, if their owners agree.
- EPC/cadastral living areas to replace the typical-size assumption, and model fitting on transaction-level data.
- West-Vlaanderen, Brussels and Wallonia on the map (the extension already scores them).
- Watchlists and email alerts for saved searches (tables are already in `db/schema.sql`).
