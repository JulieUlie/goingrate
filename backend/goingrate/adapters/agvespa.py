"""REAL listings from AG Vespa, the real-estate company of the City of Antwerp (extract + transform).

https://www.agvespa.be/te-koop-te-huur lists the city's property for sale and for rent (Drupal view,
"Meer laden" paging via ?page=1, ?page=2 ...). Each index card carries a sale/rent badge, a status
("Nieuw", "Verkocht", "Concessie", "Via Biddit", ...), the price and the address; the detail page adds
the price kind, structured fields (living area, EPC) and a free-text block with floor areas, build year,
zoning (RUP) and the bid deadline.

Only items for sale are kept: rentals, concessions and use agreements are skipped at the index, as are
items marked "Verkocht". We keep only facts (price, price kind, type, area, EPC, flood scores, zoning,
deadline, address, status), no photos, descriptions or contact details, and every listing links back
to its AG Vespa page.
"""
from __future__ import annotations

import html as htmllib
import re
import urllib.error
from datetime import datetime, timezone
from typing import Optional

from ..models import Listing
from . import government
from .base import SourceInfo
from .government import EtlReport, _set_area, flood_letter, zoning_class
from .web import area_m2, euro, fetch, text_lines

INFO = SourceInfo("agvespa", "AG Vespa – property sales of the City of Antwerp", "municipal", "open",
                  "Public site of the city's autonomous real-estate company; robots.txt allows the listing pages; "
                  "no reuse restrictions found (checked 29 Nov 2026). Facts only, linked back.")
BASE = "https://www.agvespa.be"
INDEX = f"{BASE}/te-koop-te-huur"
SOURCE_NAME = "AG Vespa (Stad Antwerpen)"

_RENTAL = re.compile(r"te huur|huurprijs|concessie|gebruiksovereenkomst|verhuurd|/\s*(jaar|maand)\b|per (jaar|maand)", re.I)
_MONTHS = {m: i + 1 for i, m in enumerate(("januari", "februari", "maart", "april", "mei", "juni", "juli",
                                           "augustus", "september", "oktober", "november", "december"))}
_DAYS = ("maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag")
EPCS = ("A++", "A+", "A", "B", "C", "D", "E", "F", "G")


# ---------------------------------------------------------------- discovery
def _cards(html: str) -> list[dict]:
    """The list cards of one index page: url, badge (Te koop/Te huur), status, title, price text."""
    out = []
    for m in re.finditer(r'<div class="views-row">(.*?)</a>', html, re.S):
        block = m.group(1)
        href = re.findall(r'href="([^"#?]+)"', block)
        if not href:
            continue

        def field(name: str) -> str:
            f = re.search(rf'views-field-field-tkth-{name}"[^>]*>(.*?)</div>\s*</div>', block, re.S)
            return " ".join(text_lines(f.group(1))) if f else ""

        url = href[-1] if href[-1].startswith("http") else BASE + href[-1]
        out.append({"url": url, "badge": field("rent-or-sale"), "status": field("status"),
                    "price": field("price")})
    return out


def card_skip_reason(card: dict) -> Optional[str]:
    """'rental' for rentals/concessions/use agreements, 'sold' for sold items, None to keep."""
    text = f"{card.get('badge', '')} {card.get('status', '')} {card.get('price', '')}"
    if _RENTAL.search(text):
        return "rental"
    status, price = card.get("status", "").strip().lower(), card.get("price", "").strip().lower()
    if status == "verkocht" or price == "verkocht":       # "50% Verkocht" projects still have units for sale
        return "sold"
    return None


def agvespa_items(max_pages: int = 10) -> list[tuple[str, Optional[str]]]:
    """(detail url, skip reason) for every card on the index pages, in index order."""
    seen: dict[str, Optional[str]] = {}
    for page in range(max_pages):
        html = fetch(INDEX if page == 0 else f"{INDEX}?page={page}", max_age_s=3 * 3600)
        new = [c for c in _cards(html) if c["url"] not in seen]
        for c in new:
            seen[c["url"]] = card_skip_reason(c)
        if not new or 'rel="next"' not in html:
            break
    return list(seen.items())


def agvespa_urls(max_pages: int = 10) -> list[str]:
    """Detail pages of the items for sale (sold items, rentals and concessions skipped)."""
    return [u for u, why in agvespa_items(max_pages) if why is None]


# ---------------------------------------------------------------- transform helpers
def _field(page: str, name: str) -> str:
    """Text of a Drupal field (field--name-<name>), '' when absent."""
    m = re.search(rf'field--name-{name}(?=[\s"])[^>]*>(.*?)</div>', page, re.S)
    return " ".join(text_lines(m.group(1))) if m else ""


def _info_fields(page: str) -> dict[str, str]:
    """The structured label/value pairs (Bewoonbare oppervlakte, EPC, ...), labels lower-cased."""
    return {htmllib.unescape(k).strip().lower(): " ".join(text_lines(v))
            for k, v in re.findall(r'<div class="field__label">(.*?)</div>\s*<div class="field__item">(.*?)</div>', page, re.S)}


def _description(page: str) -> list[str]:
    m = re.search(r'field--name-field-tkth-description[^>]*>(.*?)<div class="field field--name-field-tkth-address', page, re.S)
    return text_lines(m.group(1)) if m else []


def _address(page: str) -> str:
    m = re.search(r'field--name-field-tkth-address[^>]*>(.*?)</div>', page, re.S)
    if not m:
        return ""
    lines = [l for l in text_lines(m.group(1)) if "kaart" not in l.lower()]
    return ", ".join(lines).replace(" - ", ", ").replace(",,", ",").strip(" ,")


def nl_date(text: str) -> Optional[datetime]:
    """'dinsdag 15 december 2026 om 14 uur', '4/12/2026 om 11 uur', '15.12.2026' -> datetime (UTC-labelled
    like government._date; 23:59 when no hour is given)."""
    m = re.search(r"(?:(" + "|".join(_DAYS) + r")\s+)?(\d{1,2})\s+(" + "|".join(_MONTHS) + r")\s+(\d{4})", text, re.I)
    if m:
        d, mo, y = int(m.group(2)), _MONTHS[m.group(3).lower()], int(m.group(4))
        if m.group(1):                    # 'donderdag 28 januari 2026' when the 28th is a Thursday only in 2027:
            wd = _DAYS.index(m.group(1).lower())          # a year typo; trust the weekday (+/- 1 year)
            try:
                if datetime(y, mo, d).weekday() != wd:
                    y = next((yy for yy in (y + 1, y - 1) if datetime(yy, mo, d).weekday() == wd), y)
            except ValueError:
                return None
    else:
        m = re.search(r"\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b", text)
        if not m:
            return None
        d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    t = re.search(r"om\s+(\d{1,2})(?:[.:u](\d{2}))?\s*(?:uur|u\b|h\b)?", text[m.end():m.end() + 30])
    h, mi = (int(t.group(1)), int(t.group(2) or 0)) if t else (23, 59)
    try:
        return datetime(y, mo, d, h, mi, tzinfo=timezone.utc)
    except ValueError:
        return None


def price_kind(price_text: str, page_text: str = "") -> tuple[str, str]:
    """(price_kind, sale_type) from the published price wording.

    'vaste prijs(zen) (vanaf)' -> asking / private; 'vanaf', 'minimumbod', 'gesloten omslag', 'hoger bod',
    'bod' -> minimum_bid / public_sale; a sale via Biddit or a notary's public sale -> sale_type auction."""
    p = price_text.lower()
    if re.search(r"vaste prij(s|zen)", p):
        kind, sale = "asking", "private"
    elif re.search(r"vanaf|minimumbod|minimum bod|gesloten omslag|hoger bod|\bbod\b|bieding|instelprijs", p):
        kind, sale = "minimum_bid", "public_sale"
    else:
        kind, sale = "asking", "private"
    if re.search(r"biddit|openbare verkoop via (de )?notaris|notariële openbare verkoop", f"{p} {page_text.lower()}"):
        kind, sale = "minimum_bid", "auction"
    return kind, sale


def classify(title: str) -> str:
    t = title.lower()
    if re.search(r"appartementsgebouw|opbrengsteigendom|pand\b|projecteigendom|kantoor|handelsruimte|loods|"
                 r"magazijn|garage|staanplaats|boerderij|bedrijfs", t):
        return "other"
    if re.search(r"eengezinswoning|burgerhuis|herenhuis|rijhuis|woning\b", t) and "appartement" not in t:
        return "house"
    return government.classify(title, title)


def _floor_area(lines: list[str], text: str) -> Optional[float]:
    """Gross floor area: 'totale bruto vloeroppervlakte van 665 m²', else the sum of the per-level areas."""
    m = re.search(r"(?:bruto\s+)?(?:vloer)?oppervlakte\s+van\s+(?:ca\.?\s*|ongeveer\s*)?(\d[\d.]*)\s*m", text, re.I)
    if m:
        return area_m2(m.group(1))[0]
    levels = [area_m2(x.group(1))[0] for l in lines
              for x in re.finditer(r"\b(?:kelder|gelijkvloers|\d+(?:ste|de|e)\s+verdieping|verdieping\s*\d*|zolder|dak\w*)"
                                   r"\s*[-:–]?\s*(\d[\d.]*)\s*m", l, re.I)]
    return sum(levels) if levels else None


def _coords(page: str) -> Optional[tuple[float, float]]:
    m = re.search(r'data-centre-lat="(-?\d+\.\d+)"\s+data-centre-lng="(-?\d+\.\d+)"', page) \
        or re.search(r'data-lat="(-?\d+\.\d+)"\s+data-lng="(-?\d+\.\d+)"', page)
    return (float(m.group(1)), float(m.group(2))) if m else None


# ---------------------------------------------------------------- parse
def parse_agvespa(url: str, page: str, now: datetime) -> Optional[Listing]:
    title_m = re.search(r'<h1[^>]*>(.*?)</h1>', page, re.S)
    title = " ".join(text_lines(title_m.group(1))) if title_m else ""
    price_title = _field(page, "field-tkth-price-title")
    price_txt = _field(page, "field-tkth-price")
    both = f"{price_title} {price_txt}".strip()
    if _RENTAL.search(both):
        return None                                       # rental / concession / use agreement
    status = "sold" if "verkocht" in price_txt.lower() else "option" if "optie" in both.lower() else "for_sale"
    price = euro(price_txt) or euro(price_title)
    address = _address(page)
    if not price or price < 1000 or not address:
        return None
    lines = _description(page)
    text = "\n".join(lines)
    info = _info_fields(page)
    kind, sale = price_kind(both, f"{title}\n{text}")

    ptype = classify(title)
    area = area_m2(info.get("bewoonbare oppervlakte"))[0] if info.get("bewoonbare oppervlakte") else None
    unit = "m2"
    if area is None:
        area = _floor_area(lines, text)
    plot = re.search(r"(?:kadastrale\s+oppervlakte|perceel(?:oppervlakte)?|grondoppervlakte)\s*(?:van|:)?\s*"
                     r"(\d[\d.,]*\s*(?:m|a\b|are|ca|ha)[^\n.;]{0,20})", text, re.I)
    if plot and (area is None or ptype == "land"):
        area, unit = area_m2(plot.group(1))

    epc = (info.get("epc") or "").strip().upper().replace(" ", "")
    epc = epc if epc in EPCS else None
    year = re.search(r"Bouwjaar\s*:?\s*(\d{4})\b", text)            # 'voor 1962' is not an exact year
    pscore = re.search(r"perceel(?:\s*)score\s*:?\s*([A-D])\b", text, re.I)
    gscore = re.search(r"gebouw(?:en)?score\s*:?\s*([A-D])\b", text, re.I)
    zone = re.search(r"\b((?:gem|prov|gew)?RUP|BPA|bijzonder plan van aanleg)\s+([\"'“]?[\w\-]+(?:\s[A-Z0-9][\w\-]*)*[\"'”]?)", text)
    zone_name = f"{zone.group(1)} {zone.group(2).strip(chr(34) + chr(39) + '“”')}" if zone else None
    gew = re.search(r"(?:gewestplan|bestemming)\s*:?\s*[“\"]?([A-Za-zé\- ]{4,60}?)[”\".\n,]", text, re.I)
    if not zone_name and gew:
        zone_name = gew.group(1).strip()

    deadline = None
    for l in lines:
        if re.search(r"uiterlijk|sluiting van de biedingen|ten laatste|deadline|tot en met", l, re.I):
            deadline = nl_date(l)
            if deadline:
                break
    phase = None
    if sale == "auction":
        start = next((nl_date(l) for l in lines if re.search(r"start van de biedingen", l, re.I)), None)
        phase = "closed" if deadline and deadline < now else "announced" if start and now < start else "bidding"
    cost = re.search(r"(\d+(?:,\d+)?)\s*%\s*(?:aankoop|akte|notaris)?kosten", text, re.I)

    latlon = government.geocode(address) or _coords(page)
    if not latlon:
        return None
    slug = url.rstrip("/").rsplit("/", 1)[-1]
    l = Listing(
        id="AV-" + slug[:60], source=INFO.id, source_url=url, source_name=SOURCE_NAME,
        title=title[:120] or "Sale by the City of Antwerp", property_type=ptype, asking_price=price, nis="",
        lat=latlon[0], lon=latlon[1], address=address, kind_label=title[:60], status=status,
        sale_type=sale, price_kind=kind, auction_phase=phase, deadline=deadline, epc=epc,
        build_year=int(year.group(1)) if year else None,
        flood_p=flood_letter(pscore.group(1)) if pscore else None,
        flood_g=flood_letter(gscore.group(1)) if gscore else None,
        zoning=zoning_class(zone_name) if zone_name else None, zoning_name=zone_name,
        zoning_source="seller" if zone_name else None,
        cost_pct=float(cost.group(1).replace(",", ".")) / 100 if cost else None,
        location_precision="address" if re.search(r"\d", address.split(",")[0]) else "street",
        fetched_at=now.isoformat(timespec="seconds"),
    )
    _set_area(l, area, unit)
    return l


# ---------------------------------------------------------------- extract
def extract_agvespa(now: datetime) -> tuple[list[Listing], EtlReport]:
    """Rentals/concessions are not sale listings and are not counted; sold cards count as 'sold'."""
    rep, out = EtlReport(INFO.id), []
    for url, why in agvespa_items():
        if why == "rental":
            continue
        rep.seen += 1
        if why == "sold":
            rep.sold += 1
            continue
        try:
            page = fetch(url, max_age_s=3 * 3600)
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
            l = parse_agvespa(url, page, now)
        except Exception:
            l = None
        if l is None:
            if not euro(_field(page, "field-tkth-price")) and not euro(_field(page, "field-tkth-price-title")):
                rep.no_price += 1
            else:
                rep.failed += 1
            continue
        if l.status == "sold" or (l.deadline and l.deadline < now):
            rep.sold += 1
            continue
        if government._place(l) is None:
            rep.outside += 1
            continue
        out.append(l)
        rep.kept += 1
    return out, rep
