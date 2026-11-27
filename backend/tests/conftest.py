"""Statbel-style sample data for the unit tests (deterministic, no network)."""
from __future__ import annotations

import math
import random
from datetime import date

import pytest

from goingrate.models import Listing, PriceStat
from goingrate.scoring.hedonic import REF_AREA, REF_PLOT, SoldRow, age_band

LAST = (2026, 2)
AS_OF = date(2026, 6, 30)          # the end of the last quarter: no roll-forward unless asked


def quarters(n: int = 8) -> list[str]:
    y, q = LAST
    out = []
    for _ in range(n):
        out.append(f"{y}Q{q}")
        y, q = (y - 1, 4) if q == 1 else (y, q - 1)
    return out[::-1]


def cells(nis: str, key: str, level: float, n: int, growth: float = 0.0, k: int = 8,
          unit: str = "total", source: str = "statbel") -> list[PriceStat]:
    """k quarterly cells ending at LAST, each with n sales; level is the LAST-quarter median."""
    ps = quarters(k)
    out = []
    for i, p in enumerate(ps):
        back = len(ps) - 1 - i
        med = level * (1 + growth) ** (-back) if n >= 16 else None
        out.append(PriceStat(nis, key, p, n, med, unit, source))
    return out


def make_listing(**kw) -> Listing:
    base = dict(id="T1", source="sample", source_url="", title="Test", property_type="house",
                asking_price=300_000, nis="11002", lat=51.2, lon=4.4, living_area=145.0, plot_area=250.0,
                facades=2, build_year=1998, epc="C", zoning="residential", flood_p="A", flood_g="A")
    base.update(kw)
    return Listing(**base)


TRUE = {
    "size": {"house": -0.22, "apartment": -0.12, "land": -0.30},
    "epc": {"A": 0.09, "B": 0.06, "C": 0.03, "D": 0.0, "E": -0.06, "F": -0.11},
    "age": {"<1946": -0.07, "1946-1970": -0.05, "1971-1990": -0.02, "1991-2005": 0.0, "2006-2015": 0.05, ">2015": 0.09},
    "plot": 0.12,
}


@pytest.fixture(scope="session")
def sold_rows() -> list[SoldRow]:
    """Transactions generated from known coefficients plus 12 % noise."""
    rng = random.Random(7)
    rows = []
    for _ in range(4000):
        ptype = rng.choice(["house", "house", "apartment", "land"])
        area = rng.lognormvariate(math.log(REF_AREA[ptype]), 0.35)
        epc = year = plot = None
        x = TRUE["size"][ptype] * math.log(area / REF_AREA[ptype])
        if ptype != "land":
            epc = rng.choice("ABCDEF")
            year = rng.choice([1920, 1960, 1980, 1995, 2010, 2020])
            x += TRUE["epc"][epc] + TRUE["age"][age_band(year)]
        if ptype == "house":
            plot = rng.lognormvariate(math.log(REF_PLOT), 0.6)
            x += TRUE["plot"] * math.log(plot / REF_PLOT)
        median = rng.uniform(1500, 4000) if ptype != "land" else rng.uniform(150, 700)
        price = median * area * math.exp(x + rng.gauss(0, 0.12))
        rows.append(SoldRow(ptype, price, area, median, epc, year, plot))
    return rows
