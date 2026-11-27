"""Reference geography: the municipalities covered by the app (2025 merged codes).

Loaded from data/municipalities.json, built by `python -m goingrate.cli fetch-municipalities`
from the VRBG2025 service of Digitaal Vlaanderen. Codes are Statbel REFNIS codes.
"""
from __future__ import annotations

import json
from functools import lru_cache
from math import asin, cos, radians, sin, sqrt

from .config import DATA_DIR
from .models import Municipality


def _load() -> dict[str, Municipality]:
    rows = json.loads((DATA_DIR / "municipalities.json").read_text(encoding="utf8"))
    return {r["nis"]: Municipality(r["nis"], r["name"], r["province"], r["province_nis"], r["lat"], r["lon"])
            for r in rows}


MUNICIPALITIES: dict[str, Municipality] = _load()
PROVINCES = {m.province_nis: m.province for m in MUNICIPALITIES.values()}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    dlat, dlon = radians(lat2 - lat1), radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 6371.0 * 2 * asin(sqrt(a))


@lru_cache(maxsize=None)
def neighbours(nis: str, radius_km: float = 12.0) -> tuple[str, ...]:
    """Municipalities whose centre lies within radius_km, nearest first (excluding itself)."""
    me = MUNICIPALITIES[nis]
    near = sorted(
        (haversine_km(me.lat, me.lon, m.lat, m.lon), m.nis)
        for m in MUNICIPALITIES.values() if m.nis != nis
    )
    return tuple(code for d, code in near if d <= radius_km)


def in_province(province_nis: str) -> list[str]:
    return [m.nis for m in MUNICIPALITIES.values() if m.province_nis == province_nis]
