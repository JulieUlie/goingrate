"""REAL listings from the Regie der Gebouwen (federal Buildings Agency) sales list.

https://www.regiedergebouwen.be/nl/buildings is a server-rendered list of the agency's sales
and rentals in all three regions. Each row carries a status badge ("Te koop", "Verkocht",
"Biedingen afgesloten", "Verkoop uitgesteld", ...), a title, an address, a bid deadline and the
displayed price. Only active sales whose postcode can lie in the four covered provinces are
opened; the detail page adds the transaction type, building type, plot and floor area, EPC,
watertoets scores and zoning.

Public government site; robots.txt allows the listing pages and no reuse restrictions were found
(checked 29 Nov 2026). We keep only facts (price, type, area, EPC, flood scores, zoning,
deadline, address, status), no photos, descriptions or contact details, and every listing links
back to its source page.
"""
from __future__ import annotations

import re
import urllib.error
from dataclasses import dataclass
from datetime import datetime
from typing import Optional

from ..models import Listing
from . import government
from .base import SourceInfo
from .government import EtlReport, _date, _place, flood_letter, zoning_class
from .web import after, area_m2, euro, fetch, text_lines

INFO = SourceInfo("regie", "Regie der Gebouwen – federal Buildings Agency property sales", "government", "open",
                  "Public government site; robots.txt allows the listing pages; no reuse restrictions found "
                  "(checked 29 Nov 2026). Facts only, linked back.")
SOURCE_NAME = "Regie der Gebouwen (federal Buildings Agency)"
BASE = "https://www.regiedergebouwen.be"
INDEX = BASE + "/nl/buildings"


# ---------------------------------------------------------------- index
@dataclass
class IndexEntry:
    url: str
    status: str                       # for_sale | option | sold | closed | rental
    title: str = ""
    address: str = ""
    postcode: Optional[str] = None
    deadline: Optional[datetime] = None
    price_text: str = ""


def status_of(badge: str, title: str = "") -> str:
    """Map the status badge (and title, for rentals) to for_sale | option | sold | closed | rental."""
    b, t = badge.lower(), title.lower()
    if re.search(r"huur|verhuur|concessie|location|bail", f"{b} {t}"):
        return "rental"
    if re.search(r"verkocht|vendu|sold", b):
        return "sold"
    if re.search(r"afgesloten|uitgesteld|ingetrokken|geannuleerd|clôtur|report", b):
        return "closed"
    if "optie" in b:
        return "option"
    return "for_sale"                 # "Te koop", "Nieuw", or no badge


def covered_postcode(pc: Optional[str]) -> bool:
    """True when the Belgian postcode can lie in Antwerpen, Limburg, Oost-Vlaanderen or Vlaams-Brabant.

    Unknown postcodes return True: the point-in-polygon test decides later."""
    if not pc:
        return True
    n = int(pc)
    return 1500 <= n <= 3999 or 9000 <= n <= 9999


def parse_index(page: str) -> list[IndexEntry]:
    out: list[IndexEntry] = []
    for row in page.split('class="js-aos-animate view__row"')[1:]:
        href = re.search(r'href="((?:https://www\.regiedergebouwen\.be)?/nl/buildings/[^"?#]+)"', row)
        if not href:
            continue
        url = href.group(1) if href.group(1).startswith("http") else BASE + href.group(1)
        badge = re.search(r'<div class="status">\s*([^<]*?)\s*</div>', row)
        title = re.search(r'views-field-title"><span class="field-content">([^<]*)<', row)
        addr = re.search(r'views-field-field-adresse">(.*?)</div></div>', row, re.S)
        addr_lines = [l.strip(" ,") for l in text_lines(addr.group(1)) if "kaart" not in l.lower()] if addr else []
        pc = re.search(r"\b([1-9]\d{3})\b", " ".join(addr_lines))
        dl = re.search(r'field-expiration-date">.*?<span class="field-content">([^<]*)<', row, re.S)
        price = re.search(r'views-field-field-prix-affichage-"><div class="field-content">([^<]*)<', row)
        t = re.sub(r"\s+", " ", title.group(1)).strip() if title else ""
        out.append(IndexEntry(url=url, status=status_of(badge.group(1) if badge else "", t), title=t,
                              address=", ".join(addr_lines), postcode=pc.group(1) if pc else None,
                              deadline=_date(dl.group(1)) if dl else None,
                              price_text=price.group(1).strip() if price else ""))
    return out


def regie_entries(max_pages: int = 10) -> list[IndexEntry]:
    """All rows of the index, following the Drupal pager (?page=N) only when the page shows one."""
    entries: list[IndexEntry] = []
    seen: set[str] = set()
    for p in range(max_pages):
        page = fetch(INDEX if p == 0 else f"{INDEX}?page={p}")
        new = [e for e in parse_index(page) if e.url not in seen]
        if not new:
            break
        entries += new
        seen.update(e.url for e in new)
        if not re.search(rf'href="[^"]*[?&]page={p + 1}\b', page):
            break
    return entries


def regie_urls() -> list[str]:
    """Detail URLs of the active sales (no sold, closed, postponed or rental items)."""
    return [e.url for e in regie_entries() if e.status in ("for_sale", "option")]


# ---------------------------------------------------------------- detail page
def _field_items(page: str, field: str) -> list[str]:
    """Visible text of every item of a Drupal field block (e.g. 'field-type-de-b-timent')."""
    m = re.search(rf'field--name-{re.escape(field)}\b.*?(?=<div class="field field--|<div class="clearfix field|</article>|$)',
                  page, re.S)
    if not m:
        return []
    items = re.findall(r'<(div|li) class="field__item">(.*?)</\1>', m.group(0), re.S)
    items = [i[1] for i in items]
    return [" ".join(text_lines(i)) for i in items if text_lines(i)]


def price_kind_of(text: str) -> str:
    t = text.lower()
    if "startprijs" in t or "inzetprijs" in t:
        return "starting_bid"
    if "instelprijs" in t or "minimum" in t or "biedingen vanaf" in t:
        return "minimum_bid"
    return "asking" if "vraagprijs" in t else "minimum_bid"


def sale_type_of(text: Optional[str]) -> str:
    return "auction" if text and re.search(r"openbare verkoop|veiling|openbaar", text, re.I) else "public_sale"


def classify(kind: str, title: str) -> str:
    """Building type as published (plus title) -> house | apartment | land | other.

    Offices, gendarmerie/rijkswacht sites, schools and mixed buildings stay 'other'."""
    k, t = kind.lower(), title.lower()
    if re.search(r"kantoor|administratie|rijkswacht|gendarmerie|school|magazijn|opbrengst|complex|andere", f"{k} {t}"):
        return "other"
    if re.search(r"terrein|grond|perceel|bos\b|weiland|akker", k) or re.match(r"(\d+ )?perce(e)?l", t):
        return "land"
    if re.search(r"appartement|studio", k) or t.startswith("appartement"):
        return "apartment"
    if re.search(r"woning|huis|villa|bungalow", k) or re.match(r"(huis|woning|villa|rijwoning|herenhuis)\b", t):
        return "house"
    return "other"


_EPC_LABELS = ("A++", "A+", "A", "B", "C", "D", "E", "F", "G")


def _epc(lines: list[str], text: str, ptype: str) -> Optional[str]:
    lab = after(lines, "EPC-label") or after(lines, "EPC label") or after(lines, "Energielabel") or ""
    m = re.match(r"\s*(A\+\+|A\+|[A-G])\b", lab) or re.search(r"\bEPC[- ]?(?:label)?\s*:?\s*(A\+\+|A\+|[A-G])(?=\s|$|[.,;)])", text)
    if m:
        return m.group(1)
    kwh = re.search(r"(-?\d+(?:[.,]\d+)?)\s*kWh", after(lines, "Energieprestatiecertificaat-score (kWh/m2/jaar)") or "")
    if kwh and ptype in ("house", "apartment"):      # Flemish residential bands; non-residential has no label
        v = float(kwh.group(1).replace(",", "."))
        return "A+" if v < 0 else "A" if v < 100 else "B" if v < 200 else "C" if v < 300 else \
            "D" if v < 400 else "E" if v < 500 else "F"
    return None


def _zoning_name(text: str) -> str:
    """Name of the zone; a RUP (which overrides the gewestplan) wins when both are published."""
    rup = re.search(r"\b(?:RUP|ruimtelijk uitvoeringsplan|BPA)\b[^:‘'\"“]*:?\s*[‘'\"“]([^’'\"”]{3,80})[’'\"”]", text, re.I)
    if rup:
        return rup.group(1).strip()
    q = re.search(r"[‘'\"“]([^’'\"”]{3,80})[’'\"”]", text)
    if q:
        return q.group(1).strip()
    t = re.sub(r"^\s*(stedenbouwkundige bestemming|gewestplan)\s*:?\s*", "", text, flags=re.I)
    return re.split(r"\s+[–-]\s+|\(|;|\.", t)[0].strip()[:80]


def parse_regie(url: str, page: str, now: datetime, entry: Optional[IndexEntry] = None) -> Optional[Listing]:
    """One detail page -> Listing (None without a price or a location). `entry` adds the index status."""
    lines = text_lines(page)
    text = "\n".join(lines)
    h1 = re.search(r'class="page__title">\s*<span>([^<]+)</span>', page)
    title = re.sub(r"\s+", " ", h1.group(1)).strip() if h1 else (entry.title if entry else "")
    title = re.split(r"\s+-\s+", title)[0][:120] if len(title) > 120 else title
    ptext = re.search(r'class="field_prix_affichage_">\s*([^<]+?)\s*</div>', page)
    price_text = ptext.group(1) if ptext else (entry.price_text if entry else "")
    price = euro(price_text)
    if not price or price < 1000:
        return None
    badge = re.search(r'<div class="status">\s*([^<]*?)\s*</div>', page)
    status = status_of(badge.group(1), title) if badge else (entry.status if entry else status_of("", title))
    address = after(lines, "Adres") or ""
    if not re.search(r"\b\d{4}\b", address):
        banner = re.search(r'class="field_adresse">(.*?)</div>', page, re.S)
        bl = [l.strip(" ,") for l in text_lines(banner.group(1)) if "kaart" not in l.lower()] if banner else []
        address = ", ".join(bl) or address or (entry.address if entry else "")
    kinds = _field_items(page, "field-type-de-b-timent")
    kind = ", ".join(kinds)
    ptype = classify(kind, title)
    plot, _ = area_m2(after(lines, "Terreinoppervlakte"))
    floor, _ = area_m2(after(lines, "Brutovloeroppervlakte (m2)") or after(lines, "Bewoonbare oppervlakte")
                       or after(lines, "Vloeroppervlakte"))
    pscore = re.search(r"Perceelscore\s*:?\s*([A-D])\b", text)
    gscore = re.search(r"Gebouw(?:en)?score\s*:?\s*([A-D])\b", text)
    zone = after(lines, "Stedenbouwkundige bestemming (gewestplan/ruimtelijk uitvoeringsplan/plan van aanleg)")
    cost = re.search(r"[Kk]osten[^%\n]{0,60}?(\d+(?:,\d+)?)\s*%", text)
    deadline = _date(after(lines, "Bieden tot")) or (entry.deadline if entry else None)
    latlon = government.geocode(address) if address else None
    if not latlon:                                    # the source's own map link as a fallback
        m = re.search(r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)", page)
        latlon = (float(m.group(1)), float(m.group(2))) if m else None
    if not latlon:
        return None
    street = address.split(",")[0]
    l = Listing(
        id="RG-" + url.rstrip("/").rsplit("/", 1)[-1][:60], source=INFO.id, source_url=url,
        source_name=SOURCE_NAME, title=title or kind or "Government sale", property_type=ptype,
        asking_price=price, nis="", lat=latlon[0], lon=latlon[1], address=address, kind_label=kind,
        status=status, sale_type=sale_type_of(after(lines, "Type transactie")), price_kind=price_kind_of(price_text),
        deadline=deadline, epc=_epc(lines, text, ptype), flood_p=flood_letter(pscore.group(1)) if pscore else None,
        flood_g=flood_letter(gscore.group(1)) if gscore else None,
        zoning=zoning_class(_zoning_name(zone)) if zone else None, zoning_name=_zoning_name(zone) if zone else None,
        zoning_source="seller" if zone else None,
        cost_pct=float(cost.group(1).replace(",", ".")) / 100 if cost else None,
        location_precision="address" if re.search(r"\d", street) else "street",
        fetched_at=now.isoformat(timespec="seconds"),
    )
    if ptype == "land":
        l.plot_area = plot or floor
    elif ptype in ("house", "apartment"):
        l.living_area = floor
        l.plot_area = plot if ptype == "house" else None
        l.living_area_known = floor is not None
    else:                                             # other: gross floor area, plus the plot
        l.living_area, l.plot_area = floor, plot
    return l


# ---------------------------------------------------------------- extract
def extract_regie(now: datetime) -> tuple[list[Listing], EtlReport]:
    """Counts: sold = sold, closed, postponed, rental or past-deadline rows; outside = postcode or
    point outside the four provinces; no_price = no parseable price; removed = 404/410."""
    rep, out = EtlReport(INFO.id), []
    for e in regie_entries():
        rep.seen += 1
        if e.status not in ("for_sale", "option") or (e.deadline and e.deadline < now):
            rep.sold += 1
            continue
        if not covered_postcode(e.postcode):
            rep.outside += 1                          # skip Brussels/Wallonia/West-Vlaanderen without a fetch
            continue
        try:
            page = fetch(e.url, max_age_s=3 * 3600)
        except urllib.error.HTTPError as err:
            rep.removed += err.code in (404, 410)
            rep.failed += err.code not in (404, 410)
            continue
        except Exception:
            rep.failed += 1
            continue
        try:
            l = parse_regie(e.url, page, now, e)
        except Exception:
            l = None
        if l is None:
            ptext = re.search(r'class="field_prix_affichage_">\s*([^<]+?)\s*</div>', page)
            if not euro(ptext.group(1) if ptext else e.price_text):
                rep.no_price += 1
            else:
                rep.failed += 1
            continue
        if l.status not in ("for_sale", "option") or (l.deadline and l.deadline < now):
            rep.sold += 1
            continue
        if _place(l) is None:
            rep.outside += 1
            continue
        out.append(l)
        rep.kept += 1
    return out, rep
