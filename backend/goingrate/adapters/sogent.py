"""REAL listings from sogent, the city development company of Ghent (extract + transform).

https://sogent.be/immo is a server-rendered overview of the plots and buildings sogent sells or
lets. Each card on the overview carries the status label (Te koop / Te huur / Verkocht), the
price with its kind ("Minimumprijs", "Vanaf", "Bieding onder gesloten omslag", ...), the street
and a short title. The detail page is free text: lots with their own area and price, the
P-score (flood), the zoning and the bid deadline are read from it with a few patterns.

robots.txt only disallows /cpresources/; no reuse restrictions found (checked 29 Nov 2026).
We keep only facts (price, price kind, type, area, EPC, flood score, zoning, deadline, address,
status) and a short title; no photos, descriptions or contact details, and every listing links
back to its sogent page.
"""
from __future__ import annotations

import html as htmllib
import re
import urllib.error
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional

from ..models import Listing
from . import government
from .base import SourceInfo
from .government import EtlReport, _set_area, flood_letter, zoning_class
from .web import area_m2, euro, fetch, text_lines

INFO = SourceInfo("sogent", "sogent – city development company of Ghent (Stad Gent)", "municipal", "open",
                  "Public site of the city development company of Ghent; robots.txt allows the listing pages; "
                  "no reuse restrictions found (checked 29 Nov 2026). Facts only, linked back.")
BASE = "https://sogent.be"
INDEX = f"{BASE}/immo"
SOURCE_NAME = "sogent (Stad Gent)"
SKIP_LABELS = ("verkocht", "sold", "concessie", "te huur", "verhuurd")
BID_WORDS = ("minimumprijs", "instelprijs", "vanafprijs", "vanaf", "gesloten omslag", "minimaal bod", "bieding")
MONTHS = {m: i + 1 for i, m in enumerate(
    ("januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober",
     "november", "december"))}


# ---------------------------------------------------------------- overview page
@dataclass
class Card:
    url: str
    label: str = ""          # "Te koop", "Te huur", "Verkocht", "In optie", ...
    prefix: str = ""         # price kind as published, e.g. "Minimumprijs"
    price: Optional[float] = None
    address: str = ""
    title: str = ""

    @property
    def slug(self) -> str:
        return self.url.rstrip("/").rsplit("/", 1)[-1]

    @property
    def skipped(self) -> bool:
        lab = self.label.lower()
        return any(w in lab for w in SKIP_LABELS) or "te-huur" in self.slug


def _txt(fragment: str) -> str:
    s = re.sub(r"<(svg|script|style)\b.*?</\1>", " ", fragment, flags=re.S | re.I)
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def parse_index(page: str) -> list[Card]:
    """Every property card on an overview page, in page order."""
    cards: list[Card] = []
    for m in re.finditer(r'<a\b[^>]*class="c-thumb-property\b[^"]*"[^>]*>(.*?)</a>', page, re.S | re.I):
        tag = m.group(0)[:m.group(0).find(">") + 1]
        href = re.search(r'href="([^"]+)"', tag)
        if not href:
            continue
        url = href.group(1).strip()
        url = url if url.startswith("http") else BASE + "/" + url.lstrip("/")
        body = m.group(1)
        c = Card(url=url)
        lab = re.search(r'class="c-label\b[^"]*"[^>]*>(.*?)</', body, re.S)
        c.label = _txt(lab.group(1)) if lab else ""
        for li in re.findall(r"<li\b[^>]*>(.*?)</li>", body, re.S | re.I):
            if "€" in li:
                pre = re.search(r'class="prefix"[^>]*>(.*?)</span>', li, re.S)
                c.prefix = _txt(pre.group(1)) if pre else ""
                rest = _txt(li[pre.end():] if pre else li)
                c.price = euro(rest)
                if "/maand" in rest or "per maand" in rest:
                    c.label = c.label or "Te huur"
            elif not c.address:
                c.address = _txt(li)
        h3 = re.search(r"<h3\b[^>]*>(.*?)</h3>", body, re.S)
        c.title = _txt(h3.group(1)) if h3 else ""
        cards.append(c)
    return cards


def _next_page(page: str) -> Optional[str]:
    m = re.search(r'<a\b[^>]*rel="next"[^>]*href="([^"]+)"', page) or \
        re.search(r'<a\b[^>]*href="([^"]+)"[^>]*rel="next"', page)
    if not m:
        return None
    u = htmllib.unescape(m.group(1))
    return u if u.startswith("http") else BASE + "/" + u.lstrip("/")


def sogent_cards(max_pages: int = 5) -> tuple[list[Card], list[Card]]:
    """(cards for sale, skipped cards: sold / rented / concession) from the overview + pagination."""
    keep: list[Card] = []
    skipped: list[Card] = []
    url: Optional[str] = INDEX
    seen_pages: set[str] = set()
    while url and url not in seen_pages and len(seen_pages) < max_pages:
        seen_pages.add(url)
        page = fetch(url)
        for c in parse_index(page):
            if any(k.url == c.url for k in keep + skipped):
                continue
            (skipped if c.skipped else keep).append(c)
        url = _next_page(page)
    return keep, skipped


def sogent_urls() -> list[str]:
    return [c.url for c in sogent_cards()[0]]


# ---------------------------------------------------------------- detail page
def _classify(text: str, default: Optional[str] = "other") -> Optional[str]:
    t = text.lower()
    if re.search(r"appartement|studio|\bflat\b|penthouse|duplex", t):
        return "apartment"
    if re.search(r"parkeer|garage|kantoor|handel|winkel|bedrijfs|magazijn|historische site|site\b|pand\b", t):
        return "other"
    if re.search(r"bouwgrond|\bgrond|perce(e)?l|kavel|verkaveling|woongebied|weiland|akker", t):
        return "land"
    if re.search(r"woning|huis|villa|hoeve|bungalow", t):
        return "house"
    return default


def _price_kind(words: str) -> tuple[str, str]:
    """(price_kind, sale_type) from the words around a price."""
    w = words.lower()
    if any(k in w for k in BID_WORDS):
        return "minimum_bid", "public_sale"
    return "asking", "private"


def _status(text: str) -> str:
    t = text.lower()
    if "verkocht" in t:
        return "sold"
    if "optie" in t:
        return "option"
    return "for_sale"


def _nl_date(text: str) -> Optional[datetime]:
    m = re.search(r"(\d{1,2})\s+(" + "|".join(MONTHS) + r")\s+(\d{4})"
                  r"(?:\D{0,12}?(\d{1,2})(?:[.:u](\d{2}))?\s*(?:uur|u)\b)?", text, re.I)
    if m:
        h, mi = (int(m.group(4)), int(m.group(5) or 0)) if m.group(4) else (23, 59)
        try:
            return datetime(int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1)), h, mi, tzinfo=timezone.utc)
        except ValueError:
            return None
    return government._date(text)


def _deadline(lines: list[str]) -> Optional[datetime]:
    for l in lines:
        if re.search(r"uiterlijk|uiterste|bod\b|biedingen? |deadline", l, re.I):
            d = _nl_date(l)
            if d:
                return d
    return None


_ZONE_WORDS = re.compile(r"woon|agrar|landbouw|natuur|bos|park|recreat|industr|bedrijv|gemeenschap|openbaar|gemengd|zone voor", re.I)


def _zoning(text: str) -> Optional[str]:
    for m in re.finditer(r"\b(?:gelegen|liggen|ligt|bestemming|gewestplan)\s*(?:in|:)\s*(?:een\s+|het\s+)?"
                         r"([^,.();\n]*?(?:gebied|zone)[^,.();\n]*)", text, re.I):
        z = re.sub(r"^(?:deels\s+)?(?:gelegen|ligt|liggen)\s+in\s+(?:een\s+|het\s+)?", "", m.group(1).strip(), flags=re.I)
        if "overstroming" not in z.lower() and _ZONE_WORDS.search(z):
            return z[:80]
    return None


_LOT = re.compile(r"^(Lot|Kavel|Perceel|Verdieping|Appartement|Unit|Woning|Bouwgrond)\s*(\d+[a-z]?|[A-Z])\s*:\s*(.+)$", re.I)


@dataclass
class Lot:
    key: str
    label: str
    rest: str
    area: Optional[float]
    unit: str
    price: Optional[float]
    status: str


def _lots(lines: list[str]) -> list[Lot]:
    out: list[Lot] = []
    for l in lines:
        m = _LOT.match(l)
        if not m:
            continue
        rest = m.group(3)
        a = re.search(r"(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(m²|m2)", rest)
        area, unit = area_m2(a.group(0)) if a else (None, "")
        p = re.search(r"€\s*([\d][\d.  ]*(?:,\d+)?)", rest) or re.search(r"(\d{1,3}(?:\.\d{3})+)\s*(?:euro|EUR)", rest)
        price = euro(p.group(1)) if p else None
        out.append(Lot(f"{m.group(1)[0].lower()}{m.group(2).lower()}", f"{m.group(1).capitalize()} {m.group(2)}",
                       rest, area, unit, price, _status(rest)))
    return out


def _lot_addresses(lines: list[str]) -> dict[str, str]:
    """'Arisdonk 10c (Lot 2)' -> {'2': 'Arisdonk 10c'}"""
    out = {}
    for l in lines:
        m = re.match(r"^(.+?\d+\s?[a-zA-Z]?)\s*\((?:Lot|Kavel)\s*(\w+)\)$", l)
        if m:
            out.setdefault(m.group(2).lower(), m.group(1).strip())
    return out


def _town(address: str) -> str:
    """The municipality part of a card address ('Arisdonk 10A-10C, Lievegem' -> 'Lievegem')."""
    if "," in address:
        return address.rsplit(",", 1)[1].strip()
    return ""


def _geo_query(address: str) -> str:
    a = address.strip(" ,")
    if "," not in a and len(a.split()) == 1:          # a bare street name: sogent works in Ghent
        a += ", Gent"
    return a


def _content(page: str, title: str) -> list[str]:
    """Visible text of the detail page body, without the menu and the contact block."""
    lines = text_lines(page)
    idxs = [i for i, l in enumerate(lines) if title and l == title]
    start = next((i for i in idxs if i and lines[i - 1] == "Contact"), idxs[0] if idxs else 0)
    end = next((i for i in range(start, len(lines)) if lines[i].lower() in ("meer info", "documenten")), len(lines))
    return lines[start:end]


def parse_sogent_all(url: str, page: str, now: datetime, card: Optional[Card] = None) -> list[Listing]:
    """All listings on a detail page: one per available lot with its own price and area, else one
    for the whole property at the overview price (the lowest one for a project with several units)."""
    card = card or Card(url=url)
    if not card.title:
        h1 = re.search(r"<h1\b[^>]*>(.*?)</h1>", page, re.S)
        card.title = _txt(h1.group(1)) if h1 else ""
    lines = _content(page, card.title)
    text = "\n".join(lines)
    slug = card.slug
    if card.price is None:                             # page reached without its overview card
        m = re.search(r"(?:minimumprijs|instelprijs|vanafprijs|prijs) van\s*(?:€\s*)?([\d.]+)\s*(?:euro|EUR)?", text, re.I)
        card.price = euro(m.group(1)) if m else None
        card.prefix = card.prefix or (m.group(0).split(" van")[0] if m else "")
    title = card.title or slug.replace("-", " ").capitalize()
    pscore = re.search(r"P-score\s*:?\s*([A-D])\b", text)
    gscore = re.search(r"G-score\s*:?\s*([A-D])\b", text)
    epc = re.search(r"\bEPC(?:[- ]?(?:label|score))?\s*:?\s*(A\+\+|A\+|[A-G])(?![\w+])", text)
    zname = _zoning(text)
    deadline = _deadline(lines)
    common = dict(
        source="sogent", source_name=SOURCE_NAME, source_url=url, nis="", lat=0.0, lon=0.0,
        epc=epc.group(1) if epc else None, flood_p=flood_letter(pscore.group(1)) if pscore else None,
        flood_g=flood_letter(gscore.group(1)) if gscore else None,
        zoning=zoning_class(zname), zoning_name=zname, zoning_source="seller" if zname else None,
        deadline=deadline, fetched_at=now.isoformat(timespec="seconds"),
    )
    card_kind = _price_kind(card.prefix)
    if card_kind[0] == "asking" and not card.prefix and re.search(r"gesloten omslag|minimumprijs|instelprijs", text, re.I):
        card_kind = ("minimum_bid", "public_sale")
    town = _town(card.address)
    out: list[Listing] = []

    lots = _lots(lines)
    priced = [lt for lt in lots if lt.price and lt.area and lt.status != "sold"]
    if priced:
        addr_of = _lot_addresses(lines)
        used: dict[str, int] = {}
        for lt in priced:
            used[lt.key] = used.get(lt.key, 0) + 1
            key = lt.key if used[lt.key] == 1 else f"{lt.key}-{used[lt.key]}"
            words = lt.rest.lower()
            kind = _price_kind(words) if any(k in words for k in BID_WORDS) else (
                ("minimum_bid", "public_sale") if re.search(r"gesloten omslag|minimumprijs|instelprijs", card.prefix, re.I)
                else ("asking", "private"))
            street = addr_of.get(lt.key[1:])
            address = f"{street}, {town}" if street and town else street or card.address
            l = Listing(id=f"SG-{slug}-{key}"[:80], title=f"{title} – {lt.label}"[:120],
                        property_type=_classify(f"{lt.rest} {title}"), asking_price=lt.price, address=address,
                        kind_label=f"{lt.label} of {len(lots)}", status=lt.status,
                        price_kind=kind[0], sale_type=kind[1], **common)
            _set_area(l, lt.area, lt.unit)
            out.append(l)
    else:
        if not card.price or card.price < 1000:
            return []
        ptype = _classify(title, None) or _classify(text[:600])
        avail = [lt for lt in lots if lt.status != "sold"]
        kind_label = card.prefix
        if len(avail) > 1:
            kind_label = f"Project with {len(avail)} units – lowest price shown ({card.prefix or 'vanaf'})"
        l = Listing(id=f"SG-{slug}"[:80], title=title[:120], property_type=ptype, asking_price=card.price,
                    address=card.address, kind_label=kind_label, status=_status(card.label),
                    price_kind=card_kind[0], sale_type=card_kind[1], **common)
        if len(avail) <= 1:
            area_txt = re.search(r"oppervlakte(?:\s+van)?(?:\s+(?:ongeveer|circa|ca\.))?\s*"
                                 r"((?:\d+\s*ha\s*)?(?:\d+\s*a\s*)?(?:\d+\s*ca)|[\d.]+(?:,\d+)?\s*m²)", text, re.I)
            if area_txt:
                area, unit = area_m2(area_txt.group(1))
                _set_area(l, area, unit)
            elif avail and avail[0].area:
                _set_area(l, avail[0].area, avail[0].unit)
        out.append(l)
    return out


def parse_sogent(url: str, page: str, now: datetime, card: Optional[Card] = None) -> Optional[Listing]:
    """The first listing on a detail page (see parse_sogent_all for pages with several lots)."""
    items = parse_sogent_all(url, page, now, card)
    return items[0] if items else None


def locate(l: Listing) -> Optional[Listing]:
    """Geocode the address (Digitaal Vlaanderen) and set the municipality; None if not found."""
    latlon = government.geocode(_geo_query(l.address))
    if not latlon:
        return None
    l.lat, l.lon = latlon
    if not re.search(r"\d", l.address.split(",")[0]):
        l.location_precision = "street"
    return l


# ---------------------------------------------------------------- extract
def extract_sogent(now: datetime) -> tuple[list[Listing], EtlReport]:
    rep, out = EtlReport("sogent"), []
    cards, skipped = sogent_cards()
    rep.sold += sum("verkocht" in c.label.lower() or "sold" in c.label.lower() for c in skipped)
    for card in cards:
        rep.seen += 1
        try:
            page = fetch(card.url, max_age_s=3 * 3600)
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                rep.removed += 1
            else:
                rep.failed += 1
            continue
        except Exception:
            rep.failed += 1
            continue
        try:
            items = parse_sogent_all(card.url, page, now, card)
        except Exception:
            rep.failed += 1
            continue
        if not items:
            if not card.price:
                rep.no_price += 1
            else:
                rep.failed += 1
            continue
        for l in items:
            if l.status == "sold" or (l.deadline and l.deadline < now):
                rep.sold += 1
                continue
            if locate(l) is None:
                rep.failed += 1
                continue
            if government._place(l) is None:
                rep.outside += 1
                continue
            out.append(l)
            rep.kept += 1
    return out, rep
