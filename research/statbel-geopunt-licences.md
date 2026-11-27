# Research: Statbel and Flemish map layers (subagent report, 25 Nov 2026)

Licences are the agent's reading of the source pages. **Ask Julie before using any of these sources.**

## Statbel sale prices
- **File:** https://statbel.fgov.be/sites/default/files/files/opendata/immo/vastgoed_2010_9999.zip
  - Pipe-delimited TXT, ISO-8859-1.
  - Latest period: 2026 Q2 (file dated 22 Sep 2026).
  - Columns: `CD_YEAR|CD_TYPE_NL|CD_TYPE_FR|CD_REFNIS|CD_REFNIS_NL|CD_REFNIS_FR|CD_PERIOD|CD_CLASS_SURFACE|MS_TOTAL_TRANSACTIONS|MS_P_25|MS_P_50_median|MS_P_75|CD_niveau_refnis`
  - Periods: Q1–Q4, S1/S2 and Y. Level 5 = municipality.
  - Types: houses with 2/3 facades, houses with 4+ facades, all houses, apartments.
  - **No price per m² and no building land.** Only P25, median and P75 of the total price.
  - Uses the 2025 merged municipalities throughout (565 municipalities).
  - Simpler XLSX per quarter per municipality: https://statbel.fgov.be/sites/default/files/files/documents/Bouwen%20%26%20wonen/2.1%20Vastgoedprijzen/NM/NL_immo_statbel_kwartaal_per_gemeente.xlsx
- **Secrecy rule:** prices are published only when there are **at least 16 transactions** with a valid price. About half of the municipality rows have no price, so fall back to S1/S2/Y periods or the arrondissement.
- **Building land:** no current series. The old cadastral series (`immo_by_municipality_2010-2019.zip`) has `bouwgronden` with price and surface, but its data ends in 2018. The be.STAT building-land table is unchecked.
- **Licence:** CC BY 4.0, commercial use allowed. Attribution: "Source: Statbel (Directorate-General Statistics – Statistics Belgium)", plus the licence link and a "modified" note. Do not imply that Statbel endorses the app.
- **CORS:** none, so preprocess the files offline.

## Flood maps (VMM)
- All endpoints have CORS `*` and support EPSG:3857.
- **Informatieplicht WMS**, layer `0`. The base is `https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_<kind>/MapServer/WMSServer`, where `<kind>` is one of:
  - `fluviaal`
  - `pluviaal`
  - `vanuit_de_zee`
- **Advieskaart watertoets:** https://vha.waterinfo.be/arcgis/services/advieskaart/MapServer/WMSServer
- **Licence:** Modellicentie gratis hergebruik. Attribution "Bron: VMM".

## Zoning (Departement Omgeving)
- **WMS:** https://www.mercator.vlaanderen.be/raadpleegdienstenmercatorpubliek/ows
  - Gewestplan zones: `lu:lu_gwp_gv`
  - RUPs: `lu:lu_gewrup_gv`, `lu:lu_prorup_gv`, `lu:lu_gemrup_gv`
  - BPAs: `lu:lu_bpa_gv`
- GetFeatureInfo returns GeoJSON with CORS `*`.
- **Licence:** Gratis open data licentie Vlaanderen v1.2. Free reuse, including commercial, with attribution. Suggested attribution: "Bron: Departement Omgeving" (no official string found).
- The maps are informative and not legally binding. Show that in the app.

## Parcels (Digitaal Vlaanderen)
- **WMS:** https://geo.api.vlaanderen.be/Adpf/wms, layers `Adpf`, `GrAdpf`, `LblAdpf`
- **WFS:** https://geo.api.vlaanderen.be/Adpf/wfs
- **GRB:** https://geo.api.vlaanderen.be/GRB/wms
- **Licence:** Modellicentie gratis hergebruik v1.0. Attribution "Bron: Grootschalig Referentie Bestand Vlaanderen, Digitaal Vlaanderen".
- GetFeatureInfo can be slow (one 504 timeout).

## Geocoding and boundaries
- **Geolocation v4:** https://geo.api.vlaanderen.be/geolocation/v4/Location?q=… (CORS `*`). No licence text found.
- **Basisregisters:** https://api.basisregisters.vlaanderen.be/v2/… Modellicentie licence, rate-limited per API key.
- **Municipality boundaries (2025 mergers):** https://geo.api.vlaanderen.be/VRBG2025/wfs, types `Refgem`, `RefgemG10`, `RefgemG100`.

## Consequences for Going Rate
- `geo.py`: switch to the 2025 merged municipality codes, which is what Statbel uses now.
- Statbel gives total prices, not prices per m². The baseline has to become "median price per type", or be divided by an area source that still needs a licence check.
- Building land needs another source.
- `SUPPRESS_BELOW` in `sample_data.py` should be 16, not 10.
