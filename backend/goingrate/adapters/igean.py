"""REAL listings from IGEAN plot and house sales (extract + transform).

IGEAN is an intercommunale in the province of Antwerp. Under "verkoop kavels en woningen" it
sells building plots (kavels) in its own subdivisions and, now and then, a house or apartment
for a municipality. Three index pages list one card per project with a status tag
("IN VERKOOP", "VERKOCHT", "TOEGEWEZEN", "IN VOORBEREIDING"):

- gewone verkoop: plots at market prices (price_kind "asking");
- betaalbaar wonen: plots at a fixed price below market value, with income and buyer
  conditions (price_kind "regulated": not comparable with market prices);
- verkoop woningen: single houses, apartments or plots sold for a municipality ("asking").

A project page states every lot in its body text ("Lot 8 heeft een oppervlakte van 240 m² ...
De prijs van dit lot bedraagt 79.872 EUR", sold lots marked "(VERKOCHT)"). We make one Listing
per AVAILABLE lot; a single house page gives one Listing. Some plots on the "gewone verkoop"
page are themselves sold as "betaalbaar wonen" below market price; when the project page says
so, those lots are "regulated" too. Addresses (street + municipality, rarely a house number) are
geocoded with the Digitaal Vlaanderen geolocation service.

robots.txt allows the listing pages (it asks for a crawl delay of 10 s, which we honour); no
reuse restrictions found (checked 29 Nov 2026). We keep only facts (price, type, area, building
type, EPC, address, status), no photos, no descriptions beyond a short title, no contact
details, and every listing links back to its project page.
"""
from __future__ import annotations

import html as htmllib
import re
import time
import urllib.error
import urllib.parse
from datetime import datetime
from typing import Optional

from ..models import Listing
from . import government
from .base import SourceInfo
from .government import EtlReport, _date, _place, _set_area, classify, flood_letter, zoning_class
from .web import area_m2, euro, fetch, text_lines

INFO = SourceInfo("igean", "IGEAN – plot and house sales (intercommunale, provincie Antwerpen)", "housing", "open",
                  "Public site of an intercommunale; robots.txt allows the listing pages; no reuse restrictions "
                  "found (checked 29 Nov 2026). Facts only, linked back. 'Betaalbaar wonen' plots have income and "
                  "buyer conditions and a regulated price below market value.")
SOURCE_NAME = "IGEAN (intercommunale)"
BASE = "https://www.igean.be"
INDEXES = (                                        # (index page, every project on it is betaalbaar wonen)
    (f"{BASE}/vastgoed/verkoop-kavels-en-woningen/gewone-verkoop", False),
    (f"{BASE}/vastgoed/verkoop-kavels-en-woningen/betaalbaar-wonen", True),
    (f"{BASE}/vastgoed/verkoop-kavels-en-woningen/verkoop-woningen", False),
)
CRAWL_DELAY_S = 10.0                               # robots.txt: Crawl-Delay: 10

_AVAILABLE = re.compile(r"\b(in verkoop|te koop|nog beschikbaar|beschikbaar)\b", re.I)
_SOLD = re.compile(r"\b(verkocht|uitverkocht|toegewezen|sold)\b", re.I)
_SKIP = re.compile(r"\b(verkocht|uitverkocht|toegewezen|sold|concessie|te huur|huur|erfpacht|in voorbereiding|"
                   r"binnenkort|verwacht|in optie|optie)\b", re.I)
_REGULATED = re.compile(r"betaalbaar wonen|betaalbare? (?:kavel|perceel|bouwgrond)|onder de marktprijs|"
                        r"lager (?:ligt )?dan de marktprijs|inkomensgrens|inkomensvoorwaarde", re.I)
_LOT = re.compile(r"\b(?:lot|kavel|perceel)\s*(?:nr\.?\s*)?(\d+[a-z]?)\b", re.I)
_AREA = re.compile(r"(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(?:m²|m2|m\b|vierkante meter)", re.I)
_PRICE = re.compile(r"(?:€\s*(\d{1,3}(?:[.\s]\d{3})+|\d{4,})|(\d{1,3}(?:[.\s]\d{3})+|\d{4,})(?:,\d+|,-)?\s*(?:eur|euro|€))",
                    re.I)
_MINIMUM = re.compile(r"minim\w*\s+(?:bied|prijs)|biedingsprijs|instelprijs|minimumprijs", re.I)
_FACADES = (("halfopen", 3), ("half-open", 3), ("gesloten", 2), ("open bebouwing", 4))
_last_fetch = 0.0


def _get(url: str) -> str:
    """Polite GET through web.fetch, spaced CRAWL_DELAY_S apart for this host."""
    global _last_fetch
    wait = CRAWL_DELAY_S - (time.time() - _last_fetch)
    if wait > 0:
        time.sleep(wait)
    try:
        return fetch(url, max_age_s=3 * 3600)
    finally:
        _last_fetch = time.time()


def _abs(href: str) -> str:
    return urllib.parse.urljoin(BASE + "/", htmllib.unescape(href).strip())


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


# ---------------------------------------------------------------- discovery
def parse_index(page: str, regulated: bool = False) -> list[dict]:
    """Project cards on one index page: url, title, status tag, available, sold, regulated."""
    cards = []
    for block in re.split(r'<li\b[^>]*id="paddle_components_list_block_', page)[1:]:
        a = re.search(r'<h2[^>]*>\s*<a\s+href="([^"]+)"[^>]*>(.*?)</a>', block, re.S)
        if not a:
            continue
        strongs = [_clean(s) for s in re.findall(r"<strong>(.*?)</strong>", block, re.S)]
        tag = next((s for s in strongs if s and s.upper() == s and re.search(r"[A-Z]", s)), strongs[0] if strongs else "")
        title = _clean(a.group(2))
        skip = bool(_SKIP.search(tag)) or bool(re.search(r"\b(te huur|concessie)\b", title, re.I))
        cards.append(dict(url=_abs(a.group(1)), title=title, tag=tag, regulated=regulated,
                          available=bool(_AVAILABLE.search(tag)) and not skip, sold=bool(_SOLD.search(tag))))
    return cards


def project_cards(max_pages: int = 5) -> list[dict]:
    """Every project card on the three index pages (with Drupal ?page=N pagination), deduplicated."""
    out: list[dict] = []
    seen: set[str] = set()
    for index, regulated in INDEXES:
        for n in range(max_pages):
            try:
                html = _get(index if n == 0 else f"{index}?page={n}")
            except urllib.error.HTTPError:
                break
            cards = [c for c in parse_index(html, regulated) if c["url"] not in seen]
            for c in cards:
                seen.add(c["url"])
            out += cards
            if not cards or not re.search(rf'href="[^"]*\?page={n + 1}"', html):
                break
    return out


def igean_urls() -> list[str]:
    """Project pages that are on sale (sold, assigned, rental, concession and planned projects skipped)."""
    return [c["url"] for c in project_cards() if c["available"]]


# ---------------------------------------------------------------- transform
def _body_lines(page: str) -> list[str]:
    """Visible text of the main content; a table row becomes one line."""
    m = re.search(r"<main\b.*?</main>", page, re.S | re.I)
    s = m.group(0) if m else page
    s = re.sub(r"<tr\b.*?</tr>", lambda r: "<p>" + _clean(r.group(0).replace("</td>", " | </td>")) + "</p>",
               s, flags=re.S | re.I)
    return text_lines(s)


def _address(title: str) -> tuple[str, str]:
    """'Schelle, Peperstraat 71-73' -> ('Schelle', 'Peperstraat 71-73'); a ': subtitle' is dropped."""
    head = title.split(":", 1)[0].strip()
    town, _, street = head.partition(",")
    return town.strip(), street.strip()


def _locate(town: str, street: str) -> Optional[tuple[float, float, str]]:
    """(lat, lon, precision): the street address first, the municipality as a fallback."""
    tries = []
    if street:
        s = re.sub(r"(\d+)\s*-\s*\d+", r"\1", street)                 # 'Peperstraat 71-73' -> 'Peperstraat 71'
        s2 = re.sub(r"^(?:[A-Z]\.\s*)+", "", s)                         # 'E. Tinellaan' -> 'Tinellaan'
        bare = re.sub(r"\s*\d.*$", "", s2).strip()                     # new lots: the number is not registered yet
        tries = [t for t in dict.fromkeys([street, s, s2, bare]) if t]
    for s in tries:
        ll = government.geocode(f"{s}, {town}")
        if ll:
            return ll[0], ll[1], "address" if re.search(r"\d", s) else "street"
    ll = government.geocode(town) if town else None
    return (ll[0], ll[1], "municipality") if ll else None


def _price(text: str) -> Optional[float]:
    m = _PRICE.search(text)
    if not m:
        return None
    p = euro(m.group(1) or m.group(2))
    return p if p and p >= 1000 else None


def _area(text: str) -> Optional[float]:
    m = _AREA.search(text)
    return area_m2(m.group(1))[0] if m else None


def _facades(text: str) -> Optional[int]:
    t = text.lower()
    return next((f for word, f in _FACADES if word in t), None)


def _epc(text: str) -> Optional[str]:
    m = re.search(r"\bEPC[^:\n]*:\s*(?:label\s*)?(A\+\+|A\+|[A-F])(?=\s|$|[;,.])", text)
    if m:
        return m.group(1)
    m = re.search(r"\bEPC[^\n]*?(\d{1,4})\s*kWh", text)
    if not m:
        return None
    kwh = int(m.group(1))                        # Flemish residential label scale (kWh/m² per year)
    return next(l for limit, l in ((0, "A+"), (100, "A"), (200, "B"), (300, "C"), (400, "D"), (500, "E"),
                                   (10 ** 6, "F")) if kwh <= limit)


def _zoning(text: str) -> Optional[str]:
    m = re.search(r"(?:gewestplan|bestemming)[^:\n]*:\s*[“\"]?([^”\"\n.;]+)", text, re.I)
    if not m or re.search(r"aanvraag|onbekend|n\.?v\.?t", m.group(1), re.I):
        return None
    return m.group(1).strip()


def _deadline(lines: list[str]) -> Optional[datetime]:
    for l in lines:
        if re.search(r"uiterlijk|ten laatste|tot en met|deadline|kandidaatstelling|inschrijven tot", l, re.I):
            d = _date(l)
            if d:
                return d
    return None


def parse_igean(url: str, page: str, now: datetime, regulated: Optional[bool] = None,
                status_tag: str = "") -> list[Listing]:
    """One Listing per AVAILABLE lot on a project page (one for a single house/apartment page).

    Returns [] when the page has no lot or price we can read, or every lot is sold. Coordinates
    come from the geocoder; the municipality (nis) is set later by government._place()."""
    title_m = re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S)
    title = _clean(title_m.group(1)) if title_m else ""
    if not title:
        return []
    lines = _body_lines(page)
    text = "\n".join(lines)
    if regulated is None:
        regulated = "/betaalbaar-wonen/" in url
    regulated = regulated or bool(_REGULATED.search(text))
    tag = status_tag or next((l for l in lines[:40] if l.isupper() and (_AVAILABLE.search(l) or _SKIP.search(l))), "")
    if tag and _SKIP.search(tag):
        return []
    town, street = _address(title)
    epc, zoning = _epc(text), _zoning(text)
    flood_p = flood_letter((re.search(r"perceelscore[^A-D\n]*([A-D])\b", text, re.I) or [None, None])[1])
    flood_g = flood_letter((re.search(r"gebouw(?:en)?score[^A-D\n]*([A-D])\b", text, re.I) or [None, None])[1])
    deadline = _deadline(lines)
    slug = url.rstrip("/").rsplit("/", 1)[-1][:60]

    lots = [d for d in _lots(lines) if d["price"] and not d["sold"]]
    if not lots and not _lots(lines):                 # a single house, apartment or plot
        price_line = next((l for l in lines if re.search(r"te koop aan|vraagprijs|verkoopprijs|prijs", l, re.I)
                           and _price(l)), None)
        if price_line:
            lots.append(dict(n="", area=_area(price_line), price=_price(price_line), facades=None,
                             minimum=bool(_MINIMUM.search(price_line)), house=False))
    if not lots:
        return []

    loc = _locate(town, street)
    if not loc:
        return []
    builds = {f for word, f in _FACADES if word in text.lower()}
    out = []
    for d in lots:
        lot = d["n"]
        if lot:
            ptype = "house" if d["house"] else "land"
        else:
            ptype = classify(title, title)
            if ptype == "other" and re.search(r"bouwgrond|perceel|kavel", title, re.I):
                ptype = "land"
        facades = d["facades"] or (next(iter(builds)) if len(builds) == 1 and ptype in ("land", "house") else None)
        build = {2: "gesloten bebouwing", 3: "halfopen bebouwing", 4: "open bebouwing"}.get(facades or 0)
        kind = {"land": "Bouwgrond", "house": "Woning", "apartment": "Appartement"}.get(ptype, "Vastgoed")
        label = ", ".join(x for x in (kind, "betaalbaar wonen (voorwaarden)" if regulated else "",
                                      "minimumprijs, bieding onder gesloten omslag" if d["minimum"] and not regulated
                                      else "", build) if x)
        name = f"{title.split(':', 1)[0].strip()} – lot {lot}" if lot else title
        l = Listing(
            id=f"IG-{slug}" + (f"-lot{lot.lower()}" if lot else ""), source=INFO.id, source_url=url,
            source_name=SOURCE_NAME, title=name[:120], property_type=ptype, asking_price=d["price"], nis="",
            lat=loc[0], lon=loc[1], location_precision=loc[2], facades=facades,
            address=", ".join(x for x in (street, town) if x), kind_label=label, status="for_sale",
            sale_type="private", deadline=deadline,
            price_kind="regulated" if regulated else "minimum_bid" if d["minimum"] else "asking",
            epc=epc if ptype in ("house", "apartment") else None, flood_p=flood_p, flood_g=flood_g,
            zoning=zoning_class(zoning), zoning_name=zoning, zoning_source="seller" if zoning else None,
            fetched_at=now.isoformat(timespec="seconds"),
        )
        _set_area(l, d["area"], "m2")
        out.append(l)
    return out


def _lots(lines: list[str]) -> list[dict]:
    """Lots on a project page: n, area, price, sold, facades, minimum (price is a minimum bid), house.

    A line about one lot gives its area, price and status ("Lot 8 heeft een oppervlakte van 240 m²
    ... De prijs van dit lot bedraagt 79.872 EUR. (VERKOCHT)"); a price line about several lots
    "afzonderlijk" ("De minimale biedingsprijs voor Lot 1 of Lot 2 afzonderlijk bedraagt ...")
    gives each of them that price. A price for lots together ("tezamen") is ignored."""
    lots: dict[str, dict] = {}
    for line in lines:
        ns = list(dict.fromkeys(n.lower() for n in _LOT.findall(line)))
        if not ns:
            continue
        price = _price(line)
        if len(ns) == 1:
            d = lots.setdefault(ns[0], dict(n=ns[0], area=None, price=None, sold=False, facades=None,
                                            minimum=False, house=False))
            d["area"] = d["area"] or _area(line)
            d["facades"] = d["facades"] or _facades(line)
            d["house"] = d["house"] or bool(re.search(r"\bwoning\b|\bhuis\b", line, re.I))
            d["sold"] = d["sold"] or bool(_SOLD.search(line) or re.search(r"\b(in optie|optie)\b", line, re.I))
            if price and not d["price"]:
                d["price"], d["minimum"] = price, bool(_MINIMUM.search(line))
        elif price and not re.search(r"tezamen|samen|geheel|in totaal|alle loten", line, re.I):
            for n in ns:
                d = lots.setdefault(n, dict(n=n, area=None, price=None, sold=False, facades=None,
                                            minimum=False, house=False))
                if not d["price"]:
                    d["price"], d["minimum"] = price, bool(_MINIMUM.search(line))
    return list(lots.values())


def _lot_count(page: str) -> tuple[int, int]:
    """(lots with a price, sold lots) on a project page, for the report."""
    lots = [d for d in _lots(_body_lines(page)) if d["price"]]
    return len(lots), sum(d["sold"] for d in lots)


# ---------------------------------------------------------------- extract
def extract_igean(now: datetime) -> tuple[list[Listing], EtlReport]:
    rep, out = EtlReport(INFO.id), []
    for card in project_cards():
        if not card["available"]:
            rep.seen += 1
            rep.sold += card["sold"]                 # planned/rental/concession projects are not counted
            continue
        try:
            page = _get(card["url"])
        except urllib.error.HTTPError as e:
            rep.seen += 1
            rep.removed += e.code in (404, 410)
            rep.failed += e.code not in (404, 410)
            continue
        except Exception:
            rep.seen += 1
            rep.failed += 1
            continue
        priced, sold = _lot_count(page)
        try:
            items = parse_igean(card["url"], page, now, card["regulated"] or None, card["tag"])
        except Exception:
            items = None
        rep.seen += max(priced, len(items or []), 1)
        rep.sold += sold
        if not items:
            if items is None:
                rep.failed += 1
            elif priced and priced == sold:
                pass                                 # every lot sold: already counted
            elif not priced and not re.search(r"te koop aan|vraagprijs|verkoopprijs", "\n".join(_body_lines(page)), re.I):
                rep.no_price += 1
            else:
                rep.failed += 1                      # price found but no location or lot
            continue
        for l in items:
            if l.deadline and l.deadline < now:
                rep.sold += 1
                continue
            if _place(l) is None:
                rep.outside += 1
                continue
            out.append(l)
            rep.kept += 1
    return out, rep
