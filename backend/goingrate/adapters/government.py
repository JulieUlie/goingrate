"""REAL listings from government property sales (extract + transform).

- Finimmoweb (https://www.finimmoweb.be): federal sales by the Federaal comité tot aankoop,
  FOD Financiën. Each page publishes coordinates, price, area, EPC, flood scores, zoning.
- Vastgoedtransacties (https://vastgoedtransacties.be): Flemish government sales by the
  Vlaamse Belastingdienst. Listed in a public sitemap; addresses are geocoded with the
  Digitaal Vlaanderen geolocation service.

Both are public government sites without reuse restrictions in their terms (checked
27 Nov 2026), and their robots.txt allows the listing pages. We keep only facts (price,
type, area, EPC, flood scores, zoning, deadline, address), no photos or descriptions beyond a
short headline, and every listing links back to its source page.
"""
from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterator, Optional

from ..geo import MUNICIPALITIES
from ..models import Listing
from . import vlaanderen
from .base import SourceInfo
from .web import after, area_m2, euro, fetch, text_lines

FINIMMOWEB = SourceInfo("finimmoweb", "Finimmoweb – federal government property sales (FOD Financiën)", "government",
                        "open", "Public government site; no reuse restrictions found; robots.txt allows /nl/aanbod. "
                        "Facts only, linked back to the source page.")
VASTGOED = SourceInfo("vastgoedtransacties", "Vastgoedtransacties – Flemish government property sales (Vlaamse Belastingdienst)",
                      "government", "open", "Public government site; disclaimer has no reuse restrictions; robots.txt "
                      "allows the listing pages. Facts only, linked back to the source page.")
GEOCODER = "https://geo.api.vlaanderen.be/geolocation/v4/Location"


# ---------------------------------------------------------------- shared helpers
_POLYS: Optional[dict] = None


def municipality_at(lat: float, lon: float) -> Optional[str]:
    """NIS code of the covered municipality containing the point (None outside coverage)."""
    global _POLYS
    if _POLYS is None:
        from ..config import DATA_DIR
        gj = json.loads((DATA_DIR / "municipalities.geojson").read_text(encoding="utf8"))
        _POLYS = {f["properties"]["nis"]: f["geometry"]["coordinates"] for f in gj["features"]}
    for nis, coords in _POLYS.items():
        if vlaanderen.point_in_multipolygon(lon, lat, coords):
            return nis
    return None


def geocode(address: str) -> Optional[tuple[float, float]]:
    url = f"{GEOCODER}?{urllib.parse.urlencode({'q': address, 'c': 1})}"
    try:
        data = json.loads(fetch(url, max_age_s=30 * 86400))
        loc = data["LocationResult"][0]["Location"]
        return loc["Lat_WGS84"], loc["Lon_WGS84"]
    except Exception:
        return None


def classify(kind: str, headline: str = "") -> str:
    k = f"{kind} {headline}".lower()
    if "appartement" in k or "studio" in k or "flat" in k:
        return "apartment"
    if re.search(r"\b(bouwgrond|grond|perce(e)?l|weiland|akker|bos)\b", kind.lower()):
        return "land"
    if re.search(r"woning|huis|villa|hoeve|bungalow|rijwoning", k):
        return "house"
    return "other"


def zoning_class(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    t = text.lower()
    for word, c in (("woon", "residential"), ("agrar", "agricultural"), ("landbouw", "agricultural"),
                    ("natuur", "nature"), ("bos", "forest"), ("park", "park"), ("recreat", "recreation"),
                    ("industr", "industrial"), ("bedrijv", "industrial"), ("gemeenschaps", "community"),
                    ("openbaar nut", "community")):
        if word in t:
            return c
    return "other"


def flood_letter(text: Optional[str]) -> Optional[str]:
    m = re.match(r"\s*([A-D])\b", text or "")
    return m.group(1) if m else None


def _date(text: Optional[str]) -> Optional[datetime]:
    if not text:
        return None
    m = re.search(r"(\d{2})[.\-/](\d{2})[.\-/](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?", text)
    if not m:
        return None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    y += 2000 if y < 100 else 0
    h, mi = (int(m.group(4)), int(m.group(5))) if m.group(4) else (23, 59)
    try:
        return datetime(y, mo, d, h, mi, tzinfo=timezone.utc)
    except ValueError:
        return None


def _place(l: Listing) -> Optional[Listing]:
    nis = municipality_at(l.lat, l.lon)
    if not nis:
        return None                                   # outside the covered provinces
    l.nis = nis
    return l


@dataclass
class EtlReport:
    source: str
    seen: int = 0
    kept: int = 0
    outside: int = 0
    sold: int = 0
    removed: int = 0          # still in the sitemap, but the page is gone (404)
    no_price: int = 0         # price on request
    failed: int = 0
    merged: int = 0           # folded into the same property on another source (also_on)
    error: Optional[str] = None   # the source failed as a whole (site down, layout change)


# ---------------------------------------------------------------- Finimmoweb
FI_BASE = "https://www.finimmoweb.be"


def finimmoweb_urls(max_pages: int = 15) -> list[str]:
    urls: list[str] = []
    for page in range(max_pages):
        html = fetch(f"{FI_BASE}/nl/aanbod?page={page}")
        found = sorted({u.strip() for u in re.findall(r'href="((?:https://www\.finimmoweb\.be)?/nl/aanbod/[^"?#]+)', html)})
        new = [u if u.startswith("http") else FI_BASE + u for u in found]
        new = [u for u in new if u not in urls]
        if not new:
            break
        urls += new
    return urls


def parse_finimmoweb(url: str, page: str, now: datetime) -> Optional[Listing]:
    lines = text_lines(page)
    title = re.search(r"<title>([^<]+)</title>", page)
    title_txt = title.group(1).split("|")[0].strip() if title else ""
    kind = title_txt.rsplit(" - ", 1)[-1] if " - " in title_txt else ""
    coords = re.search(r"\b(5[01]\.\d{4,})\s*,\s*([2-6]\.\d{4,})\b", "\n".join(lines))
    if not coords:
        return None
    lat, lon = float(coords.group(1)), float(coords.group(2))
    # The block after the menu: [badge], street line, "postcode town", sale type, "€ price", headline
    start = next((i for i, l in enumerate(lines) if l.lower() == "nuttige links"), 0) + 1
    block = lines[start:start + 12]
    status = "for_sale"
    badge = block[0].lower() if block else ""
    if badge in ("verkocht",):
        status = "sold"
    elif badge in ("optie", "in optie"):
        status = "option"
    price_i = next((i for i, l in enumerate(block) if l.startswith("€")), None)
    if price_i is None:
        return None
    price = euro(block[price_i])
    sale_line = block[price_i - 1] if price_i >= 1 else ""
    headline = block[price_i + 1] if price_i + 1 < len(block) else ""
    addr_lines = [l for l in block[:price_i - 1] if l.lower() not in ("nieuw", "update", "optie", "verkocht")]
    address = " ".join(addr_lines).replace(" ,", ",").strip(" ,")
    ptype = classify(after(lines, "Type vastgoed") or kind, f"{kind} {headline}")
    area, unit = area_m2(after(lines, "Oppervlakte"))
    text = "\n".join(lines)
    epc = re.search(r"\bEPC (A\+\+|A\+|[A-G])(?=\s|$)", text, re.M)
    flood = re.search(r"perceel- en gebouwenscore ([A-D])", text) or re.search(r"perceelscore ([A-D])", text)
    gscore = re.search(r"gebouwenscore ([A-D])|gebouwscore ([A-D])", text)
    zoning = re.search(r"stedenbouwkundige bestemming:\s*([^.\n]+)", text)
    cost = re.search(r"Kosten:\s*(\d+(?:,\d+)?)\s*%", text)
    deadline = _date(after(lines, "Uiterste biedingsdatum"))
    if not price or price < 1000:
        return None
    l = Listing(
        id="FI-" + url.rstrip("/").rsplit("/", 1)[-1][:60], source="finimmoweb", source_url=url,
        source_name="Finimmoweb (FOD Financiën)", title=headline[:120] or kind or "Government sale",
        property_type=ptype, asking_price=price, nis="", lat=lat, lon=lon,
        address=address, kind_label=kind, status=status, sale_type="public_sale", price_kind="minimum_bid",
        deadline=deadline, epc=epc.group(1) if epc else None,
        flood_p=flood.group(1) if flood else None,
        flood_g=(gscore.group(1) or gscore.group(2)) if gscore else (flood.group(1) if flood and "gebouwenscore" in flood.group(0) else None),
        zoning=zoning_class(zoning.group(1)) if zoning else None, zoning_name=zoning.group(1).strip() if zoning else None,
        zoning_source="seller" if zoning else None,
        cost_pct=float(cost.group(1).replace(",", ".")) / 100 if cost else None,
        fetched_at=now.isoformat(timespec="seconds"),
    )
    _set_area(l, area, unit)
    return l


def _set_area(l: Listing, area: Optional[float], unit: str) -> None:
    if area is None:
        return
    if l.property_type in ("land", "other"):
        l.plot_area = area if l.property_type == "land" else None
        l.living_area = area if l.property_type == "other" else None
    elif l.property_type == "apartment":
        l.living_area = area
    else:                                             # houses: 'a/ca' or a large m2 value is the plot
        if unit == "are" or area > 350:
            l.plot_area, l.living_area_known = area, False
        else:
            l.living_area = area


def extract_finimmoweb(now: datetime) -> tuple[list[Listing], EtlReport]:
    rep, out = EtlReport("finimmoweb"), []
    for url in finimmoweb_urls():
        rep.seen += 1
        try:
            l = parse_finimmoweb(url, fetch(url, max_age_s=3 * 3600), now)
        except urllib.error.HTTPError as e:
            rep.removed += e.code in (404, 410)
            rep.failed += e.code not in (404, 410)
            continue
        except Exception:
            rep.failed += 1
            continue
        if l is None:
            rep.failed += 1
            continue
        if l.status == "sold":
            rep.sold += 1
            continue
        if _place(l) is None:
            rep.outside += 1
            continue
        out.append(l)
        rep.kept += 1
    return out, rep


# ---------------------------------------------------------------- Vastgoedtransacties
VT_SITEMAP = "https://vastgoedtransacties.be/gebouwen_te_koop-sitemap.xml"


def vastgoed_urls(max_age_days: int = 240) -> list[str]:
    xml = fetch(VT_SITEMAP)
    now = datetime.now(timezone.utc)
    urls = []
    for loc, mod in re.findall(r"<url>\s*<loc>([^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>", xml):
        try:
            age = (now - datetime.fromisoformat(mod)).days
        except ValueError:
            age = 0
        if age <= max_age_days:
            urls.append(loc.strip())
    return urls


def parse_vastgoed(url: str, page: str, now: datetime) -> Optional[Listing]:
    lines = text_lines(page)
    text = "\n".join(lines)
    try:
        i = lines.index("CONTACT", lines.index("HOME") + 1) + 1
    except ValueError:
        i = 0
    while i < len(lines) and lines[i] in ("HOME", "CONTACT"):
        i += 1
    head = lines[i:i + 10]
    kind = head[0] if head else ""
    status_line = next((l for l in head if re.match(r"(TE KOOP|VERKOCHT|IN OPTIE|OPTIE)", l, re.I)), "")
    status = "sold" if status_line.upper().startswith("VERKOCHT") else "option" if "OPTIE" in status_line.upper() else "for_sale"
    headline = status_line.split(" - ", 1)[1] if " - " in status_line else (lines[0].split("|")[0] if lines else "")
    address = after(lines, "Adres") or ""
    price = euro(after(lines, "Minimaal schriftelijk bod")) or euro(after(lines, "Instelprijs")) \
        or euro(after(lines, "Prijs")) or euro(after(lines, "Vraagprijs"))
    if not address or not price:
        return None
    ptype = classify(kind, headline)
    area, unit = area_m2(after(lines, "Oppervlakte"))
    epc = (after(lines, "EPC Label") or "").strip().upper().replace(" ", "") or None
    epc = epc if epc in ("A++", "A+", "A", "B", "C", "D", "E", "F", "G") else None
    pscore = flood_letter(after(lines, "Watertoets Perceelscore"))
    gscore = flood_letter(after(lines, "Gebouwscore"))
    z = re.search(r"Gewestplan[^:\n]*:\s*[“\"]?([^”\"\n–-]+)", text)
    deadline = _date(after(lines, "Datum schriftelijk bod")) or _date(after(lines, "Datum verkoopzitting"))
    latlon = geocode(address)
    if not latlon:
        return None
    slug = url.rstrip("/").rsplit("/", 1)[-1]
    l = Listing(
        id="VT-" + slug[:60], source="vastgoedtransacties", source_url=url,
        source_name="Vastgoedtransacties (Vlaamse Belastingdienst)", title=headline[:120] or kind,
        property_type=ptype, asking_price=price, nis="", lat=latlon[0], lon=latlon[1],
        address=address, kind_label=kind, status=status, sale_type="public_sale", price_kind="minimum_bid",
        deadline=deadline, epc=epc, flood_p=pscore, flood_g=gscore,
        zoning=zoning_class(z.group(1)) if z else None, zoning_name=z.group(1).strip() if z else None,
        zoning_source="seller" if z else None, cost_pct=0.14 if "provisie van 14%" in text else None,
        fetched_at=now.isoformat(timespec="seconds"),
    )
    _set_area(l, area, unit)
    return l


def extract_vastgoed(now: datetime) -> tuple[list[Listing], EtlReport]:
    rep, out = EtlReport("vastgoedtransacties"), []
    for url in vastgoed_urls():
        rep.seen += 1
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
        l = parse_vastgoed(url, page, now)
        if l is None:
            lines = text_lines(page)
            if not euro(after(lines, "Minimaal schriftelijk bod")) and not euro(after(lines, "Instelprijs")):
                rep.no_price += 1
            else:
                rep.failed += 1
            continue
        if l.status == "sold" or (l.deadline and l.deadline < now):
            rep.sold += 1
            continue
        if _place(l) is None:
            rep.outside += 1
            continue
        out.append(l)
        rep.kept += 1
    return out, rep


def _richness(l: Listing) -> int:
    return sum(x is not None for x in (l.living_area, l.plot_area, l.epc, l.flood_p, l.zoning, l.deadline))


def dedupe(items: list[Listing], max_m: float = 150, max_price_gap: float = 0.10) -> list[Listing]:
    """The same property on two sites (within 150 m, prices within 10 %) becomes one listing.

    The richest record is kept; the other source is added to `also_on` so both links show.
    Two records from the SAME source are never merged: one site lists a property once, so they are
    different lots or units (plots in one subdivision, flats in one building at similar prices)."""
    from ..geo import haversine_km
    kept: list[Listing] = []
    for l in sorted(items, key=_richness, reverse=True):
        twin = next((k for k in kept
                     if k.source != l.source
                     and haversine_km(k.lat, k.lon, l.lat, l.lon) * 1000 <= max_m
                     and abs(k.asking_price - l.asking_price) <= max_price_gap * max(k.asking_price, l.asking_price)), None)
        if twin is None:
            kept.append(l)
        elif l.source_url != twin.source_url and all(a["source_url"] != l.source_url for a in twin.also_on):
            twin.also_on.append({"source_name": l.source_name, "source_url": l.source_url})
    return kept


def extract_all(now: Optional[datetime] = None) -> tuple[list[Listing], list[EtlReport]]:
    now = now or datetime.now(timezone.utc)
    a, ra = extract_finimmoweb(now)
    b, rb = extract_vastgoed(now)
    return dedupe(a + b), [ra, rb]
