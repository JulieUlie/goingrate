# Research: Flemish purchase costs, rules and data sources (subagent report, 25 Nov 2026)

Verify again before relying on it. Items marked unverified were not confirmed on a primary page.

## Registration duty (verkooprecht)
- **General rate:** 12%. It also applies to building land and second homes. https://www.vlaanderen.be/algemeen-tarief-in-het-verkooprecht
- **Only own home:** 2% for deeds from 1 Jan 2025. https://www.vlaanderen.be/verlaagd-tarief-in-het-verkooprecht-voor-de-aankoop-van-de-enige-eigen-woning
  - **Conditions:**
    - The buyer owns no other dwelling or building land.
    - Registered at the address within 3 years, and since 2026 for at least 1 year.
    - Any previous home is sold within 2 years.
  - **Since 2026:**
    - Natural persons only. If a company co-buys, every buyer pays 12%.
    - Full ownership only.
  - **Never:** building land (12%). New builds pay 21% VAT instead.
- **2027:** 2% → 3% from 1 Jan 2027, per administrative position SP 26021 of 1 Oct 2026. Not yet a decree. The date of the sales agreement counts. https://www.vlaanderen.be/vlaamse-belastingdienst/sp26021
- **1% energy-renovation rate:** gone for sales agreements from 2025.
- **"Bescheiden woning" abatement:** unclear whether it still applies.

## Notary costs
- **Fee scale:** KB 16 Dec 1950, indexed 1 Jan 2026. https://www.notaris.be/sites/default/files/files/2026-02/20260209%20-%20Tariefbesluit%20geconsolideerde%20versie%20NL_0.pdf

  | Scale | Used for | Fixed part | Rates per slice |
  |---|---|---|---|
  | J | private sale | €285 | 2.5 / 2.5 / 1.75 / 1.71 / 1.14 / 0.57 / 0.20 / 0.20% |
  | Jbis | only own home | €257 | 2.5 / 2.5 / 2.0 / 1.5 / 0.5 / 0.485 / 0.30 / 0.20% |

  Slice breakpoints: €7,500 / 10,000 / 12,500 / 15,495 / 18,595 / 186,005 / 249,905.
- **Admin costs:** €855 excl. VAT per sale deed. VAT is 21% on the fee and the admin costs.
- **Example at €300k:**
  - Only own home: about €9.1k in total (about 3.0%).
  - 12% case: about €39.3k in total (about 13.1%).
  - Both exclude disbursements.
- **Check against the official calculator:** https://www.notaire.be/calculateurs/immobilier/calcul-de-frais-dacte-dachat-dun-bien-immobilier-et/ou-dun-terrain-batir

## Renovation obligation and EPC
- **Residential:** a home with label E or F bought from 2023 must reach **D within 6 years** of the deed. This was raised from 5 years, approved 12 Dec 2025. The 2028 tightening is abolished. https://www.vlaanderen.be/een-woning-kopen/renovatieverplichting-voor-residentiele-gebouwen
- **Non-residential:** minimum measures within 6 years, plus 5% renewables or label E.
- **EPC in listings:** every ad must show the EPC label (A+ to F). For sales, only EPCs drawn up after 2019 can be used.

## Biddit
- **Process:**
  - Viewings for at least 4 weeks.
  - Bidding runs 8 calendar days.
  - A bid in the last 5 minutes extends the deadline by 5 minutes.
  - Bids are binding.
  - The notary awards the property within about 10 working days. This rule is unconfirmed.
  - The price is due within 6 weeks.
- **Costs:** public sales use the higher K/Kbis scales. Buyer costs are about 15% on top of the price at the 12% rate.
- **Data access:**
  - robots.txt allows `/`, except notary, account and asset paths.
  - No public API found.
  - Terms of use unverified.

## Portals
- **Immoweb:** robots.txt disallows search, map and filter pages. Terms unverified.
- **Zimmo:** robots.txt disallows search, filter and account pages. Terms returned 403.
- **Immovlan:** not reachable for the research agent.
- **None of the three** has an official API or data-licence programme. Do not scrape them; ask Julie and get legal advice.

## Government sales
- **Federal:** Finimmoweb (finimmoweb.be). It has no feed.
- **Flemish:** vastgoedtransacties.be, De Vlaamse Waterweg, GO!, Natuurinvest. None of them has a feed.

## Flood information duty
- Since 2023, listings must state the **P-score** (plot) and **G-score** (building).
- Scores run **A to D**. A means no flooding modelled. D triggers a flood symbol in ads.
- The scores come from waterinfo.be/informatieplicht.
- The exact meaning of B and C is unverified.

## Code corrections needed (not applied yet)
- `scoring/flags.py`: the renovation obligation is **6 years**, not 5.
- `scoring/costs.py`:
  - Use notary scales J and Jbis, with €855 admin costs.
  - Mark 2% as "only own home, not building land".
  - Note that the rate becomes 3% from 2027, pending a decree.
  - For auctions, show buyer costs of about 15%.
