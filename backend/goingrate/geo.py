"""Reference geography: every Belgian municipality (2025 merged codes, Statbel REFNIS).

- data/municipalities.json: the four provinces of the map (MAP_MUNICIPALITIES), from VRBG2025 of
  Digitaal Vlaanderen, built by `python -m goingrate.cli fetch-municipalities`.
- data/municipalities_rest.json: West-Vlaanderen, Brussels and Wallonia, for scoring only, built by
  `python -m goingrate.cli fetch-rest` (adapters/belgium.py).
"""
from __future__ import annotations

import json
from functools import lru_cache
from math import asin, cos, radians, sin, sqrt

from .config import DATA_DIR
from .models import Municipality


def _load(name: str) -> dict[str, Municipality]:
    rows = json.loads((DATA_DIR / name).read_text(encoding="utf8"))
    return {r["nis"]: Municipality(r["nis"], r["name"], r["province"], r["province_nis"], r["lat"], r["lon"])
            for r in rows}


MAP_MUNICIPALITIES: dict[str, Municipality] = _load("municipalities.json")
MUNICIPALITIES: dict[str, Municipality] = {**MAP_MUNICIPALITIES, **_load("municipalities_rest.json")}
PROVINCES = {m.province_nis: m.province for m in MUNICIPALITIES.values()}


def region_of(nis: str) -> str:
    """flanders, brussels or wallonia, from the first digits of the NIS code."""
    if nis[:2] == "21":
        return "brussels"
    return "wallonia" if nis[:2] == "25" or nis[0] in "5689" else "flanders"


def _pool_of(nis: str) -> tuple[str, bool]:
    return region_of(nis), nis in MAP_MUNICIPALITIES


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    dlat, dlon = radians(lat2 - lat1), radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 6371.0 * 2 * asin(sqrt(a))


@lru_cache(maxsize=None)
def neighbours(nis: str, radius_km: float = 12.0) -> tuple[str, ...]:
    """Municipalities whose centre lies within radius_km, nearest first (excluding itself).

    Only within the same region (and, in Flanders, the same side of the map's edge): prices jump at the
    regional border, and the going rates of the map provinces do not change with the rest of the country.
    """
    me = MUNICIPALITIES[nis]
    near = sorted(
        (haversine_km(me.lat, me.lon, m.lat, m.lon), m.nis)
        for m in MUNICIPALITIES.values() if m.nis != nis and _pool_of(m.nis) == _pool_of(nis)
    )
    return tuple(code for d, code in near if d <= radius_km)


def in_province(province_nis: str) -> list[str]:
    return [m.nis for m in MUNICIPALITIES.values() if m.province_nis == province_nis]
