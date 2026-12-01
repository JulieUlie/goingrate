# Going Rate for Immoweb

A small Chrome extension (Manifest V3). When you open a property listing for sale on Immoweb, it shows a
panel in the bottom-right corner that compares the asking price with the **going rate**: what similar
homes in that municipality sold for, from Statbel sale prices. It also lists risk flags and the total
cost to buy, from the [Going Rate](https://goingrate.julietous.workers.dev/) service.

**New in 1.1:** on Immoweb's search results, every result card gets a small Going Rate badge next to its
price, so you can see at a glance which homes are priced under or over the going rate.

## Install (unpacked)

1. Download `going-rate-immoweb.zip` and unzip it into a folder you keep (Chrome loads it from there).
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder (the one that contains `manifest.json`).
4. Open a listing on www.immoweb.be, for example a house or flat for sale in Antwerpen, Limburg,
   Oost-Vlaanderen or Vlaams-Brabant. The panel appears after a moment.

Works in Chrome, Edge, Brave and other Chromium browsers (version 111 or later). To remove it, click
**Remove** on `chrome://extensions`.

## What the panel shows

- **The verdict**: “12% under the going rate”, “Around the going rate”, “8% over the going rate”, or
  “Not comparable” with the reason (for example an unusual property or an auction starting bid).
- **Asking price and going rate**, in total and per m² (per m² of plot for building land).
- **Confidence** (high, medium, low), how many local sales the going rate rests on, and the municipality.
- **Risk flags**, high and medium first, with a short explanation for each.
- **Total cost to buy** for the first two scenarios (registration duty plus notary costs).
- A link to **how this is calculated** on the Going Rate site.

It also says so when there is nothing to score: price on request, a new-build project page (open one
unit), a life annuity sale, a sold listing, or a municipality outside the covered provinces. If the
service cannot be reached, the panel offers **Try again**.

The panel is keyboard accessible: the arrow button (or **Escape** inside the panel) collapses it to a
small score chip, and it follows your system’s light or dark mode. On small or short windows it starts
collapsed, and it stays above Immoweb’s bottom contact bar and below Immoweb’s own menus and pop-ups.

## Badges on search results

On a search results page (`/nl/zoeken/…`, `/fr/recherche/…`, `/en/search/…`, list or map) each result card
shows a badge: “−12% under” (green), “≈ fair” (grey), “+8% over” (red), “not comparable” (cyan, dashed) or
“no score” (price on request, a new-build project, or outside the covered provinces). Click the badge (or
focus it and press Enter) for the going rate, asking price and going rate per m², the confidence, the two
most important flags and a link to how this is calculated; Escape closes it. Results that appear later (a
new search, other filters) get badges too, and each result is asked for only once per page.

Result cards show fewer facts than a listing page (no street, plot area, building year or flood scores), so
a badge is a quick indication: open the listing for the full panel.

## Privacy

Going Rate does not collect, copy or store Immoweb listings. Immoweb’s terms do not allow automated or
systematic copying of its listings, and this extension does not do that:

- It only runs on an Immoweb listing or search results page **you opened yourself**, in your own browser. It does not
  crawl, open, prefetch or read any other page, and on search pages it never loads more results or
  other result pages: it only reads the cards already shown to you.
- From that one page it reads only the facts needed for a score and sends them to the Going Rate API
  (`https://goingrate.julietous.workers.dev/api/score`): property type, asking price, postcode,
  municipality, street and house number, living area, plot area, number of facades, building year, EPC
  label, sale type (private or auction, and whether the price is a starting bid), map position, and the
  P and G flood scores if the listing shows them.
- On search pages it sends, per result card, only the facts on that card (property type, asking price,
  postcode, municipality, living area, EPC label, sale type) to `/api/score/batch`, with a random per-page
  key to match the answers. Not the listing number, link, title, photos, description or agency.
- Going Rate uses the address only to look up the municipality with the Digitaal Vlaanderen
  geolocation service (`geo.api.vlaanderen.be`). It stores nothing it receives.
- It never sends the page address, the Immoweb listing number, photos, the description, the seller’s
  or agent’s name or contact details, or anything about you. The request carries no cookies and no
  referrer.
- It stores nothing: no history, no listing data, no settings. A score is kept in memory only for the
  page you are on and is gone when you leave it or close the tab.
- Permissions: only access to the Going Rate site (to ask for the score). The panel is added to Immoweb
  listing and search pages through the extension's content scripts, which needs no extra permission. No other
  permissions.

## Limits

- Only Flanders’ provinces **Antwerpen, Limburg, Oost-Vlaanderen and Vlaams-Brabant** are covered.
  Elsewhere the panel says the area is not covered.
- Listings with the price on request, life annuity sales and new-build project pages get no score.
  Notarial public sales count as auctions: the price shown is a starting bid, so the service may mark
  them “Not comparable”. Immoweb’s interactive sales (an agency’s online offer round) are private sales;
  when Immoweb marks the price as a starting price, the panel labels it a starting bid.
- Only works on www.immoweb.be listing pages in Dutch, French or English
  (`/nl/zoekertje/…`, `/fr/annonce/…`, `/en/classified/…`). If Immoweb changes how its pages are
  built, the panel says it could not read the listing until the extension is updated.
- If Immoweb switches to another listing without reloading the page, the panel asks you to reload.
- Search badges are read from the result cards' markup; if Immoweb changes its cards, badges may show
  “no score” until the extension is updated.
- The going rate is a statistical estimate from past sales, not a valuation. **Not investment advice**:
  check every detail with the seller, a notary or a surveyor before you make an offer.

## For developers

- `src/extract.js` reads the inline `window.classified` JSON from the page and maps it to the API request
  (allow-list in `ALLOWED_FIELDS`). `src/content.js` runs it, watches for URL changes and shows
  `src/panel.js` (styles in `src/styles.js`, inside a shadow root). `src/background.js` makes the API call.
- `src/search.js` runs on search pages: `GoingRateExtract.fromCard()` reads each result card (sharing the
  mapping in `fromFacts()` with listing pages), and the background worker sends the cards in batches of at
  most 60 to `POST /api/score/batch`.
- Tests: `npx playwright test --project=extension` from `apps/goingrate` (synthetic pages, mocked API).
- Package: `node scripts/pack-extension.mjs` writes `site/downloads/going-rate-immoweb.zip`
  (`--icons` re-renders the PNG icons from `icons/icon.svg`).
