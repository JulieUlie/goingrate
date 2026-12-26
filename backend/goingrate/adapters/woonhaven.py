"""REAL listings from Woonhaven Antwerpen purchase projects (extract + transform).

Woonhaven Antwerpen is a social housing company. Its "koopprojecten" are SOCIAL or MODEST
("bescheiden") sales: buyers must meet income and no-other-property conditions, and the
prices are regulated. So every listing gets price_kind "regulated" and a kind label that says
conditions apply; the price is not a market asking price.

- The index page lists one card per project (name, short facts, a status tag such as
  "Nu te koop") and a map with the project coordinates (window.MARKERS).
- A project page repeats the facts and, for some projects, states the price (range) and the
  plot or unit areas in its body text. Projects whose price is only in a PDF infofiche are
  counted as "no_price" and skipped: we do not read PDFs.

robots.txt allows the listing pages; no reuse restrictions found (checked 29 Nov 2026). We keep
only facts (price, type, area, EPC, build year, address, status), no photos, no descriptions
beyond a short title, no contact details, and every listing links back to its project page.
"""
from __future__ import annotations

import html as htmllib
import json
import re
import urllib.error
from datetime import datetime
from typing import Optional

from ..geo import MAP_MUNICIPALITIES as MUNICIPALITIES
from ..models import Listing
from . import government
from .base import SourceInfo
from .government import EtlReport, _place, _set_area
from .web import euro, fetch, text_lines

INFO = SourceInfo("woonhaven", "Woonhaven Antwerpen – social purchase projects (sociale huisvestingsmaatschappij)",
                  "housing", "open",
                  "Public site of a social housing company; robots.txt allows the listing pages; no reuse "
                  "restrictions found (checked 29 Nov 2026). Facts only, linked back. Social sales: income "
                  "and ownership conditions apply, prices are regulated.")
SOURCE_NAME = "Woonhaven Antwerpen (sociale huisvestingsmaatschappij)"
BASE = "https://woonhaven.be"
INDEX = f"{BASE}/onze-woningen/?type=koopprojecten&te-koop=ja&in-opbouw=ja"

_SKIP_TAG = re.compile(r"\b(verkocht|uitverkocht|sold|concessie|te huur|huurwoning)\b", re.I)
_NAMES = {m.name.lower(): m.name for m in MUNICIPALITIES.values()}
# Districts of the city of Antwerp that Woonhaven uses as place names.
_NAMES.update({d.lower(): d for d in ("Deurne", "Borgerhout", "Merksem", "Ekeren", "Berchem", "Hoboken",
                                      "Wilrijk", "Berendrecht", "Zandvliet", "Lillo", "Nieuwmoer")})
_STREET = re.compile(r"(straat|lei|laan|plein|weg|dreef|steenweg|kaai|baan|hof|wijk|veld|singel)\b|\d", re.I)
# Body text after these headings is about buyer conditions (income limits in EUR), not prices.
_STOP = re.compile(r"^(voorwaarden|band met de gemeente|verplichtingen)", re.I)
_NOT_PRICE = re.compile(r"inkomen|alleenstaande|persoon ten laste|minstens|maximum|huur|lening|premie", re.I)


# ---------------------------------------------------------------- discovery
def project_cards(max_pages: int = 5) -> list[dict]:
    """Every project card on the index (all pages): url, slug, title, tag, lat, lon, skip."""
    cards: list[dict] = []
    seen: set[str] = set()
    for n in range(1, max_pages + 1):
        html = fetch(INDEX if n == 1 else f"{INDEX}&paged={n}", max_age_s=3 * 3600)
        new = [c for c in parse_index(html) if c["url"] not in seen]
        if not new:
            break
        for c in new:
            seen.add(c["url"])
        cards += new
    return cards


def parse_index(html: str) -> list[dict]:
    markers = {}
    m = re.search(r"window\.MARKERS\s*=\s*(\[.*?\]);", html, re.S)
    if m:
        try:
            for mk in json.loads(m.group(1)):
                markers[mk["url"].rstrip("/") + "/"] = mk
        except (ValueError, KeyError, TypeError):
            markers = {}
    cards = []
    for a in re.finditer(r'<a\s+href="(https://woonhaven\.be/koopprojecten/[^"#?]+)"[^>]*?title="([^"]*)"[^>]*>(.*?)</a>',
                         html, re.S):
        url = a.group(1).rstrip("/") + "/"
        tag = re.search(r'rounded-full[^"]*"[^>]*>\s*([^<]+?)\s*</div>', a.group(3))
        tag_txt = htmllib.unescape(tag.group(1)) if tag else ""
        mk = markers.get(url, {})
        btype = str(mk.get("buildingType", ""))
        cards.append({
            "url": url, "slug": url.rstrip("/").rsplit("/", 1)[-1], "title": htmllib.unescape(a.group(2)).strip(),
            "tag": tag_txt, "lat": mk.get("latitude"), "lon": mk.get("longitude"),
            "skip": bool(_SKIP_TAG.search(tag_txt)) or "sold" in btype or "rent" in btype,
        })
    return cards


def woonhaven_urls() -> list[str]:
    """Project pages that are not marked sold / for rent / concession on the index."""
    return [c["url"] for c in project_cards() if not c["skip"]]


# ---------------------------------------------------------------- transform
def _facts(page: str) -> list[str]:
    """The bullet facts of a project page (the details_building_for_sale list)."""
    items = re.findall(r'<li[^>]*details_building_for_sale[^>]*>(.*?)</li>', page, re.S)
    return [re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", i))).strip() for i in items]


def _body(page: str) -> list[str]:
    """Text lines of the project's content section, cut before the buyer conditions."""
    m = re.search(r'<section[^>]*id="content"[^>]*>(.*?)</section>', page, re.S)
    out = []
    for line in text_lines(m.group(1)) if m else []:
        if _STOP.match(line):
            break
        out.append(line)
    return out


def _prices(lines: list[str]) -> list[float]:
    text = "\n".join(l for l in lines if not _NOT_PRICE.search(l))
    num = r"(\d{1,3}(?:[. ]\d{3})+|\d{5,7})(?:,(?:-|\d{2}))?"
    found = re.findall(rf"€\s*{num}", text)
    found += re.findall(rf"{num}\s*(?:euro|EUR)\b", text, re.I)
    found += [x for pair in re.findall(rf"tussen\s+(?:€\s*)?{num}\s+en\s+(?:€\s*)?{num}", text, re.I) for x in pair]
    vals = [euro(f) for f in found]
    return sorted({v for v in vals if v and 30_000 <= v <= 2_000_000})


def _areas(lines: list[str]) -> list[float]:
    text = "\n".join(lines)
    vals = [float(x.replace(".", "")) for x in re.findall(r"(?<![\d/])(\d{1,3}(?:\.\d{3})?|\d{2,5})\s*m(?:²|2)\b", text)]
    return sorted(v for v in vals if 15 <= v <= 20_000)


def _ptype(text: str) -> str:
    t = text.lower()
    if re.search(r"bouwgrond|kavel|perce(e)?l", t):
        return "land"
    if "appartement" in t or "studio" in t:
        return "apartment"
    if "woning" in t or "huis" in t:
        return "house"
    return "other"


def _kind_label(ptype: str, text: str) -> str:
    t = text.lower()
    adj = "Bescheiden" if "bescheiden" in t and "sociale" not in t else "Sociale"
    noun = {"land": "bouwgrond", "apartment": "koopappartement", "house": "koopwoning"}.get(ptype, "koopwoning")
    if adj == "Sociale" and noun == "koopappartement":
        return "Sociaal koopappartement (voorwaarden)"
    return f"{adj} {noun} (voorwaarden)"


def _municipality(facts: list[str], title: str) -> str:
    for f in facts + [title]:
        head = f.split(" - ")[0].split(",")[0].strip().lower()
        if head in _NAMES:
            return _NAMES[head]
    for f in facts + [title]:
        for word in re.findall(r"[A-Z][\w\-]+", f):
            if word.lower() in _NAMES:
                return _NAMES[word.lower()]
    return ""


def parse_woonhaven(url: str, page: str, now: datetime, card: Optional[dict] = None) -> Optional[Listing]:
    """One Listing per project for sale with a published price; None when there is no price
    or no location. `card` (from the index) adds the status tag and the map coordinates."""
    card = card or {}
    h1 = re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S)
    name = re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", "", h1.group(1)))).strip() if h1 else card.get("title", "")
    facts = _facts(page)
    body = _body(page)
    tag = card.get("tag", "")
    status = "for_sale"
    if _SKIP_TAG.search(" ".join([tag] + facts)):
        status = "sold" if re.search(r"verkocht|sold", " ".join([tag] + facts), re.I) else "not_for_sale"
    prices = _prices(facts + body)
    if not prices:
        return None
    all_text = " ".join([name] + facts + body[:6])
    ptype = _ptype(" ".join(facts) + " " + name)
    if ptype == "other":
        ptype = _ptype(all_text)
    areas = _areas(facts + body)
    epc = re.search(r"\bEPC:?\s*(A\+\+|A\+|[A-G])\b", " ".join(facts))
    year = re.search(r"Bouwjaar:?\s*(\d{4})", " ".join(facts))
    muni = _municipality(facts, name)
    street = name if _STREET.search(name) else ""
    address = ", ".join(x for x in (street, muni) if x)
    if card.get("lat") is not None and card.get("lon") is not None:
        latlon = (float(card["lat"]), float(card["lon"]))
    else:
        latlon = government.geocode(address or name) if (address or name) else None
    if not latlon:
        return None
    units = next((f for f in facts if re.match(r"(nog\s+)?\d+\s", f, re.I)
                  and re.search(r"woning|appartement|bouwgrond|kavel|grond", f, re.I)), "")
    title = f"{name} – {units}" if units and units.lower() not in name.lower() else name
    l = Listing(
        id="WH-" + url.rstrip("/").rsplit("/", 1)[-1][:60], source=INFO.id, source_url=url,
        source_name=SOURCE_NAME, title=title[:120], property_type=ptype, asking_price=prices[0],
        nis="", lat=latlon[0], lon=latlon[1], address=address, kind_label=_kind_label(ptype, " ".join(facts + body[:3])),
        status=status, sale_type="private", price_kind="regulated",
        epc=epc.group(1) if epc else None, build_year=int(year.group(1)) if year else None,
        location_precision="address" if re.search(r"\d", street) else "street",
        fetched_at=now.isoformat(timespec="seconds"),
    )
    # The lowest price goes with the smallest unit / plot (the cheapest one), when areas are given.
    if areas:
        _set_area(l, areas[0], "m2")
    return l


def extract_woonhaven(now: datetime) -> tuple[list[Listing], EtlReport]:
    rep, out = EtlReport(INFO.id), []
    for card in project_cards():
        rep.seen += 1
        if card["skip"]:
            rep.sold += 1
            continue
        try:
            page = fetch(card["url"], max_age_s=3 * 3600)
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
            l = parse_woonhaven(card["url"], page, now, card)
        except Exception:
            rep.failed += 1
            continue
        if l is None:
            if not _prices(_facts(page) + _body(page)):
                rep.no_price += 1
            else:
                rep.failed += 1
            continue
        if l.status != "for_sale":
            rep.sold += 1
            continue
        if _place(l) is None:
            rep.outside += 1
            continue
        out.append(l)
        rep.kept += 1
    return out, rep
