"""The rest of Belgium for scoring only: West-Vlaanderen, Brussels and Wallonia.

The map and its listings stay with INCLUDED_PROVINCES (config.py); the scorer covers every municipality, so
listings on Immoweb and the other Belgian sites get a going rate anywhere in the country.

- Names and codes: BeST address register, https://best.pr.fedservices.be (federal open data).
- A point inside each municipality (to find its neighbours): Eurostat GISCO LAU 2024, (c) EuroGeographics.
  Municipalities that merged on 1 Jan 2025 take the point of the largest of their predecessors.
"""
from __future__ import annotations

import json
import urllib.request
from pathlib import Path

from .vlaanderen import USER_AGENT, _interior_point

BEST = "https://best.pr.fedservices.be/api/opendata/best/v1/belgianAddress/v2/municipalities"
LAU = "https://gisco-services.ec.europa.eu/distribution/v2/lau/geojson/LAU_RG_01M_2024_4326.geojson"
PROVINCES = {   # first digits of the NIS code -> (province, province NIS); Brussels is a region without provinces
    "21": ("Brussels", "04000"), "25": ("Brabant wallon", "20002"), "3": ("West-Vlaanderen", "30000"),
    "5": ("Hainaut", "50000"), "6": ("Liège", "60000"), "8": ("Luxembourg", "80000"), "9": ("Namur", "90000"),
}
MERGED = {"37021": "37018", "37022": "37015", "82039": "82003"}   # Wingene, Tielt, Bastogne: code before the merger


def display_name(nis: str, names: dict) -> str:
    """Dutch in West-Vlaanderen, French in Wallonia, both in Brussels."""
    fr, nl = names.get("fr"), names.get("nl")
    if nis[0] == "3":
        return nl or fr
    if nis[:2] == "21" and fr and nl and fr != nl:
        return f"{fr} / {nl}"
    return fr or nl or names.get("de")


def _get_json(url: str, timeout: int = 180):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def fetch_rest(out: Path) -> int:
    names, page = {}, 1
    while True:
        d = _get_json(f"{BEST}?page={page}")
        for m in d["items"]:
            names[m.get("nisCode") or m["bestidentifier"]["objectIdentifier"]] = m["name"]
        if page >= d.get("totalPages", 1):
            break
        page += 1
    shapes = {f["properties"]["GISCO_ID"][3:]: f["geometry"] for f in _get_json(LAU)["features"]
              if f["properties"]["CNTR_CODE"] == "BE"}
    rows = []
    for nis, n in sorted(names.items()):
        prov = PROVINCES.get(nis[:2]) or PROVINCES.get(nis[0])
        if not prov:
            continue
        geom = shapes[nis if nis in shapes else MERGED[nis]]
        coords = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        lon, lat = _interior_point(coords)
        rows.append({"nis": nis, "name": display_name(nis, n), "province": prov[0], "province_nis": prov[1],
                     "lat": round(lat, 5), "lon": round(lon, 5)})
    out.write_text(json.dumps(rows, ensure_ascii=False, indent=0), encoding="utf8")
    return len(rows)
