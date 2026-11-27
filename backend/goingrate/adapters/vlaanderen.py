"""Digitaal Vlaanderen / Departement Omgeving / VMM services.

- Municipality boundaries (2025 mergers): VRBG2025 WFS, Digitaal Vlaanderen.
  Licence: Modellicentie gratis hergebruik v1.0.
- Zoning: Mercator WMS layer lu:lu_si_gv (gewestplan + RUP + BPA), Departement Omgeving.
  Licence: Gratis open data licentie Vlaanderen v1.2. Informative, not legally binding.
- Flood-prone areas: VMM informatieplicht maps (river, rain, sea). Licence: Modellicentie
  gratis hergebruik. "Bron: VMM".

Municipality boundaries are fetched once into backend/data (no listing data). Zoning and flood
status are looked up live for each government listing during live-push and never written to disk.
"""
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional

from ..config import INCLUDED_PROVINCES

USER_AGENT = "GoingRate-MVP/0.1 (open-data research prototype)"
VRBG_WFS = "https://geo.api.vlaanderen.be/VRBG2025/wfs"
MERCATOR_WMS = "https://www.mercator.vlaanderen.be/raadpleegdienstenmercatorpubliek/ows"
FLOOD_WMS = {
    "river": "https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_fluviaal/MapServer/WMSServer",
    "rain": "https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_pluviaal/MapServer/WMSServer",
    "sea": "https://inspirepub.waterinfo.be/arcgis/services/informatieplicht/overstromingsgevoelige_gebieden_vanuit_de_zee/MapServer/WMSServer",
}
PROVINCES = {  # first digits of the NIS code -> (province, province NIS)
    "1": ("Antwerpen", "10000"), "23": ("Vlaams-Brabant", "20001"), "24": ("Vlaams-Brabant", "20001"),
    "3": ("West-Vlaanderen", "30000"), "4": ("Oost-Vlaanderen", "40000"), "7": ("Limburg", "70000"),
}
# Gewestplan/RUP categories -> our zoning classes.
ZONING_CLASSES = {
    "WON": "residential", "LDB": "agricultural", "NAT": "nature", "BOS": "forest", "REC": "recreation",
    "PAR": "park", "IND": "industrial", "KMO": "industrial", "BED": "industrial", "GEM": "community",
    "LIN": "infrastructure", "OPS": "other", "RES": "other", "ZZZ": "other",
}
PLAN_PRIORITY = {"gemRUP": 4, "BPA": 4, "provRUP": 3, "gewRUP": 3, "GWP": 1}


def province_of(nis: str) -> tuple[str, str]:
    return PROVINCES.get(nis[:2]) or PROVINCES[nis[0]]


def _get(url: str, timeout: int = 40, attempts: int = 3) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception:
            if attempt == attempts - 1:
                raise
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("unreachable")


# ---------------------------------------------------------------- municipalities
def _point_in_ring(lon: float, lat: float, ring: list) -> bool:
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def point_in_multipolygon(lon: float, lat: float, coords: list) -> bool:
    for poly in coords:
        if _point_in_ring(lon, lat, poly[0]) and not any(_point_in_ring(lon, lat, h) for h in poly[1:]):
            return True
    return False


def _interior_point(coords: list) -> tuple[float, float]:
    """Centroid of the largest ring if it is inside, else the inside grid point nearest to it."""
    ring = max((p[0] for p in coords), key=len)
    cx = sum(x for x, _ in ring) / len(ring)
    cy = sum(y for _, y in ring) / len(ring)
    if point_in_multipolygon(cx, cy, coords):
        return cx, cy
    xs, ys = [x for x, _ in ring], [y for _, y in ring]
    best = None
    for i in range(1, 40):
        for j in range(1, 40):
            x = min(xs) + (max(xs) - min(xs)) * i / 40
            y = min(ys) + (max(ys) - min(ys)) * j / 40
            if point_in_multipolygon(x, y, coords):
                d = (x - cx) ** 2 + (y - cy) ** 2
                if best is None or d < best[0]:
                    best = (d, x, y)
    return (best[1], best[2]) if best else (cx, cy)


def fetch_municipalities(out_dir: Path) -> int:
    """Download generalised boundaries; write municipalities.json (+ .geojson for the map)."""
    q = urllib.parse.urlencode({
        "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": "VRBG2025:RefgemG100",
        "outputFormat": "application/json", "srsName": "EPSG:4326",
    })
    data = json.loads(_get(f"{VRBG_WFS}?{q}", timeout=120))
    rows, feats = [], []
    for f in data["features"]:
        nis, name = f["properties"]["NISCODE"], f["properties"]["NAAM"]
        geom = f["geometry"]
        coords = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        coords = [[[[round(x, 4), round(y, 4)] for x, y in ring] for ring in poly] for poly in coords]
        lon, lat = _interior_point(coords)
        prov, prov_nis = province_of(nis)
        if prov_nis not in INCLUDED_PROVINCES:
            continue
        rows.append({"nis": nis, "name": name, "province": prov, "province_nis": prov_nis,
                     "lat": round(lat, 5), "lon": round(lon, 5)})
        feats.append({"type": "Feature", "properties": {"nis": nis, "name": name},
                      "geometry": {"type": "MultiPolygon", "coordinates": coords}})
    rows.sort(key=lambda r: r["nis"])
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "municipalities.json").write_text(json.dumps(rows, ensure_ascii=False, indent=0), encoding="utf8")
    (out_dir / "municipalities.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf8")
    return len(rows)


# ---------------------------------------------------------------- point lookups
def _gfi(base: str, layer: str, lat: float, lon: float, fmt: str) -> bytes:
    d = 0.0004
    q = urllib.parse.urlencode({
        "service": "WMS", "version": "1.3.0", "request": "GetFeatureInfo", "layers": layer,
        "query_layers": layer, "styles": "", "crs": "EPSG:4326",
        "bbox": f"{lat - d},{lon - d},{lat + d},{lon + d}", "width": 101, "height": 101,
        "i": 50, "j": 50, "info_format": fmt, "feature_count": 5,
    })
    return _get(f"{base}?{q}", timeout=15, attempts=2)


def zoning_at(lat: float, lon: float) -> Optional[dict]:
    """Most specific plan that applies at the point: RUP/BPA beat the gewestplan."""
    data = json.loads(_gfi(MERCATOR_WMS, "lu:lu_si_gv", lat, lon, "application/json"))
    best = None
    for f in data.get("features", []):
        p = f["properties"]
        rank = PLAN_PRIORITY.get(p.get("dossiertype"), 2)
        if best is None or rank > best[0]:
            best = (rank, p)
    if not best:
        return None
    p = best[1]
    cat = p.get("categorie") or "ZZZ"
    name = p.get("svnaam") or ""
    cls = ZONING_CLASSES.get(cat, "other")
    # RUP zones often carry category ZZZ; recognise the common words in their names.
    if cls == "other":
        low = name.lower()
        for word, c in (("wonen", "residential"), ("woon", "residential"), ("agrar", "agricultural"),
                        ("landbouw", "agricultural"), ("natuur", "nature"), ("bos", "forest"), ("park", "park"),
                        ("recreat", "recreation"), ("bedrijv", "industrial")):
            if word in low:
                cls = c
                break
    return {"class": cls, "name": name, "plan": p.get("dossiertype") or "", "category": cat}


def flood_at(lat: float, lon: float) -> list[str]:
    """Which VMM flood-prone maps cover the point."""
    hits = []
    for kind, base in FLOOD_WMS.items():
        data = json.loads(_gfi(base, "0", lat, lon, "application/geo+json"))
        if data.get("features"):
            hits.append(kind)
    return hits
