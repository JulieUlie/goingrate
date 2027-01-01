# Going Rate for Belgian property

A small Chrome extension (Manifest V3). When you open a property listing for sale on a Belgian site, it shows a
panel in the bottom-right corner that compares the asking price with the **going rate**: what similar
homes in that municipality sold for, from Statbel sale prices. It also lists risk flags and the total
cost to buy, from the [Going Rate](https://goingrate.julietous.workers.dev/) service.

## What's new in 1.19

- **No more scrolling in the panel:** overview, risks, buying and running costs each have their own tab and are shown whole.
  The toolbar popup, the first-use screen and the badge details fit their window too.
- **Light or dark:** pick it in the toolbar popup or with the flag button in the panel, or let it follow the browser.
- **Your language:** six flags in the same place. By default the panel still follows the language of the page.
- **Risks and cost names translated:** these were always in English; they now follow your language too.
- **Property tax** says which year's rates it uses while those of the new year are not complete yet.

## What's new in 1.18

- **Asks first:** after installation a tab says what Going Rate sends and when. Until you click **Agree and turn on**, the
  extension reads and sends nothing. You can change your answer with **Your agreement** in the toolbar popup.
- After this update everyone is asked once, also people who already used Going Rate.

## What's new in 1.17.1

- **Clearer about privacy:** the toolbar popup and the watchlist say exactly what is sent, and link to the
  [privacy policy](https://goingrate.julietous.workers.dev/privacy/). What the extension sends has not changed.
- **Fixed:** open badge details no longer disappear behind the badges of the results below.

## What's new in 1.17

- **All of Belgium:** Brussels, Wallonia and West-Vlaanderen too, with the purchase tax and energy label scale of the region.
- **More sites:** the panel opens by itself on Immoweb, Immoscoop, Biddit, Immo Notaris / Immo Notaire, Realo, ERA, Century 21 and Trevi.
- **Any other Belgian property site:** open one listing, click the Going Rate icon and then **Score this page**.

## What's new in 1.2

- **Toolbar button.** Click the Going Rate icon for two switches: Going Rate on Immoweb (everything) and
  badges on search results. Changes apply at once, without reloading Immoweb. The popup also says whether
  Going Rate is active on the page you have open, and links to the map and to how scores are calculated.
- **Lighter search pages.** Badges are scored only for results on screen or about to scroll into view,
  in small batches, each result at most once per page. A “…” badge shows while it waits.
- **More reliable.** A brief network problem, a server error or a “too busy” answer is retried once
  automatically (waiting as long as the service asks); after that the panel or badge offers **Retry**.
  An answer that says the listing cannot be scored is not retried.
- **Badge details** now include a one-line colour legend and a link to the going rate of that municipality
  on the Going Rate map.
- **Accessibility:** Escape returns focus to the badge, loading and results are announced to screen
  readers, animations stop when your system asks for reduced motion, and the badge never moves the price
  or resizes Immoweb's result cards (also when Immoweb redraws them).

In 1.1: a small Going Rate badge on each Immoweb search result, next to its price.

## Install (unpacked)

1. Download `going-rate-immoweb.zip` and unzip it into a folder you keep (Chrome loads it from there).
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder (the one that contains `manifest.json`).
4. In the tab that opens, read what Going Rate sends and click **Agree and turn on**.
5. Open a listing on www.immoweb.be, for example a house or flat for sale in Antwerpen, Limburg,
   Oost-Vlaanderen or Vlaams-Brabant. The panel appears after a moment.

Works in Chrome, Edge, Brave and other Chromium browsers (version 111 or later). To remove it, click
**Remove** on `chrome://extensions`.

## What the panel shows

- **The verdict**: “12% under the going rate”, “Around the going rate”, “8% over the going rate”, or
  “Not comparable” with the reason (for example an unusual property or an auction starting bid).
- **Asking price and going rate**, in total and per m² (per m² of plot for building land).
- **Confidence** (high, medium, low), how many local sales the going rate rests on, and the municipality.
- **What it costs you**, right under the verdict: own money at signing, the monthly cost and the all-in
  price, with the loan and duty rate they assume.
- **Risk flags**, high and medium first, with a short explanation for each.
- **Price with duties and notary** for the first two scenarios (registration duty plus notary costs).
- **More costs for this home**, grouped by when you pay them: one-off, every month, every year.
- A link to **how this is calculated** on the Going Rate site.

It also says so when there is nothing to score: price on request, a new-build project page (open one
unit), a life annuity sale, a sold listing, or a municipality outside the covered provinces. If the
service cannot be reached even after one automatic retry, the panel offers **Try again**.

## The toolbar button

Pin Going Rate to the toolbar (puzzle icon, then the pin) and click it for:

- **Going Rate on Immoweb**: switches the panel and the badges off or on, everywhere, at once.
- **Badges on search results**: switches only the search badges off or on.
- A status line: “Active on this Immoweb page” or “Open an Immoweb listing or search page”.
- Links to the Going Rate map and to how this is calculated. Not investment advice.

The panel is keyboard accessible: the arrow button (or **Escape** inside the panel) collapses it to a
small score chip, and it follows your system’s light or dark mode. On small or short windows it starts
collapsed, and it stays above Immoweb’s bottom contact bar and below Immoweb’s own menus and pop-ups.

## Badges on search results

On a search results page (`/nl/zoeken/…`, `/fr/recherche/…`, `/en/search/…`, list or map) each result card
on screen shows a badge: “−12% under” (green), “≈ fair” (grey), “+8% over” (red), “not comparable” (cyan,
dashed) or “no score” (price on request, a new-build project, or outside the covered provinces). Click the
badge (or focus it and press Enter) for the going rate, asking price and going rate per m², the confidence,
the two most important flags, a colour legend, a link to the going rate in that municipality and a link to
how this is calculated; Escape closes it and puts focus back on the badge.

Only results on screen or within about 400 px of it are scored, in batches of at most 60; scrolling scores
the next ones. Results that appear later (a new search, other filters) get badges too, and each result is
asked for only once per page. If Going Rate cannot be reached after one automatic retry, the badge reads
“retry”: open it and click **Retry**.

Result cards show fewer facts than a listing page (no street, plot area, building year or flood scores), so
a badge is a quick indication: open the listing for the full panel.

## Privacy

Going Rate does not collect, copy or store Immoweb listings. Immoweb’s terms do not allow automated or
systematic copying of its listings, and this extension does not do that:

- It only runs on an Immoweb listing or search results page **you opened yourself**, in your own browser. It does not
  crawl, open, prefetch or read any other page, and on search pages it never loads more results or
  other result pages: it only reads the cards already shown to you.
- **On a Belgian listing** it reads only the facts needed for a score and sends them to the Going Rate API
  (`https://goingrate.julietous.workers.dev/api/score`), when the page shows them: property type, asking price, sale
  type and kind of price (private or auction, starting bid), postcode, municipality, street and house number, map
  position, living area, plot area, number of facades, building year, EPC label, energy use per m², heating,
  condition, cadastral income, and the P and G flood scores.
- **On Immoweb search pages** it sends, per result card, only the facts on that card (property type, asking price,
  postcode, municipality, living area, EPC label, sale type) to `/api/score/batch`, with a counter (k1, k2, …) to
  match the answers. Not the listing number, link, title, photos, description or agency.
- **On a listing abroad** it sends only the country code and, for France, the department number.
- **“Refresh going rates” on the watchlist** sends the saved facts of your Belgian listings again. Not your notes,
  the links or the price history.
- The service uses the address only to look up the municipality: with Digitaal Vlaanderen
  (`geo.api.vlaanderen.be`) for Flanders and the federal register BeST (`best.pr.fedservices.be`) for Brussels and
  Wallonia. It stores nothing it receives.
- It never sends the page address, the Immoweb listing number, photos, the description, the seller’s
  or agent’s name or contact details, or anything about you. The request carries no cookies and no
  referrer. One exception: right after the extension updates itself, a page that was already open asks directly, and
  the browser then adds the name of the website (such as `www.immoweb.be`), never the page.
- **Nothing happens before you agree** on the first-use screen (`welcome/`): the content scripts stay idle and the background
  worker refuses every request. The answer is kept in `chrome.storage.local` (`consent`, with the date) and never synced.
- In your browser it saves the two toolbar switches (`enabled` and `badges`, in `chrome.storage.sync`, so your
  browser may sync them) and your **watchlist** (`chrome.storage.local`, never synced): for each listing you star, its
  link, facts, prices with dates, score, cost estimate and your note, at most 200 listings. Other scores are kept in
  memory only for the page you are on.
- It never retries on its own more than once, and never asks for results you have not scrolled near.
- Permissions: `storage` (for the two switches and the watchlist), `activeTab` and `scripting` (for **Score this page**: the
  browser opens up the tab in front only, only after your click) and access to the Going Rate site (to ask for the score).
  The panel and badges are added to Immoweb listing and search pages through the extension's content
  scripts, which needs no extra permission. The toolbar popup learns whether Going Rate is active by
  asking its own content script in the current tab, so it needs no “tabs” permission. No other permissions.

## Limits

- Outside Flanders the corrections for size, energy label and age are less certain (they were set for Flemish homes), so
  confidence there is medium at most.
- A listing without a postcode gets no score (2dehands, for example).
- Listings with the price on request, life annuity sales and new-build project pages get no score.
  Notarial public sales count as auctions: the price shown is a starting bid, so the service may mark
  them “Not comparable”. Immoweb’s interactive sales (an agency’s online offer round) are private sales;
  when Immoweb marks the price as a starting price, the panel labels it a starting bid.
- On Immoweb it works on listing pages in Dutch, French or English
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
- `src/search.js` runs on search pages: an IntersectionObserver (rootMargin 400 px) picks the cards near
  the viewport, `GoingRateExtract.fromCard()` reads each one (sharing the mapping in `fromFacts()` with
  listing pages), and after a short debounce the background worker sends them in batches of at most 60 to
  `POST /api/score/batch`.
- `src/settings.js` holds the two switches (`chrome.storage.sync`, `storage.onChanged` for live updates);
  `src/net.js` does the one retry (network error, 5xx, 429 with `Retry-After` up to 30 s; never 4xx).
  `popup/` is the toolbar popup.
- Tests: `npx playwright test --project=extension` from `apps/goingrate` (synthetic pages, mocked API).
- Store texts, answers and pictures: `store/`.
- Package: `node scripts/pack-extension.mjs` writes `site/downloads/going-rate-immoweb.zip`
  (`--icons` re-renders the PNG icons from `icons/icon.svg`).
