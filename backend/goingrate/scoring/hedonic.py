"""Steps 3 and 4: expected price from the baseline, and asking-vs-sold calibration.

A simple log-linear (hedonic) regression explains how far a property's price per m2 sits
from its municipality's median:

    log(price_m2 / median_m2) = b_size * log(area / ref_area)
                              + b_epc[label] + b_age[band]
                              + b_plot * log(plot / ref_plot)      (houses only)

Coefficients are fitted with ordinary least squares on sold transactions (`fit`), or fall
back to DEFAULT_COEFS. The model predicts *sold* prices; listings carry *asking* prices,
which sit above sold prices by a negotiation margin, calibrated from matched pairs.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from math import exp, log
from statistics import median
from typing import Iterable, Optional

import numpy as np

EPC_LABELS = ("A++", "A+", "A", "B", "C", "D", "E", "F", "G")   # full Immoweb/PEB scale; D is the reference
AGE_BANDS = ("<1946", "1946-1970", "1971-1990", "1991-2005", "2006-2015", ">2015")  # 1991-2005 is the reference
REF_AREA = {"house": 160.0, "apartment": 90.0, "land": 600.0}
REF_PLOT = 400.0
REF_PLOT_BY_KEY = {"house_23": 250.0, "house_4": 900.0, "house": 450.0}


def age_band(year: Optional[int]) -> Optional[str]:
    if year is None:
        return None
    if year < 1946: return "<1946"
    if year <= 1970: return "1946-1970"
    if year <= 1990: return "1971-1990"
    if year <= 2005: return "1991-2005"
    if year <= 2015: return "2006-2015"
    return ">2015"


@dataclass
class Coefficients:
    size: dict[str, float]
    epc: dict[str, float]
    age: dict[str, float]
    plot: float
    fitted_on: int = 0                       # number of transactions; 0 = defaults

    def to_dict(self) -> dict:
        return {"size": self.size, "epc": self.epc, "age": self.age, "plot": self.plot, "fitted_on": self.fitted_on}


DEFAULT_COEFS = Coefficients(
    size={"house": -0.20, "apartment": -0.10, "land": -0.35},
    epc={"A++": 0.12, "A+": 0.10, "A": 0.08, "B": 0.05, "C": 0.02, "D": 0.0, "E": -0.05, "F": -0.10, "G": -0.15},
    age={"<1946": -0.06, "1946-1970": -0.05, "1971-1990": -0.02, "1991-2005": 0.0, "2006-2015": 0.04, ">2015": 0.08},
    plot=0.10,
)

# Asking prices sit above final sale prices. Defaults until calibrated on matched pairs.
DEFAULT_ASK_MARGIN = {"house": 0.06, "apartment": 0.04, "land": 0.05}


@dataclass
class SoldRow:
    property_type: str
    price: float
    area: float                  # living area, or plot for land
    median_m2: float             # municipality median for that type and quarter
    epc: Optional[str] = None
    build_year: Optional[int] = None
    plot: Optional[float] = None


def _features(ptype: str, area: float, epc: Optional[str], build_year: Optional[int],
              plot: Optional[float], types: tuple[str, ...]) -> list[float]:
    """Design row: size per type, EPC dummies (excl. D), age dummies (excl. 1991-2005), plot."""
    row = [log(area / REF_AREA[ptype]) if ptype == t else 0.0 for t in types]
    row += [1.0 if epc == lab else 0.0 for lab in EPC_LABELS if lab != "D"]
    band = age_band(build_year)
    row += [1.0 if band == b else 0.0 for b in AGE_BANDS if b != "1991-2005"]
    row.append(log(plot / REF_PLOT) if ptype == "house" and plot else 0.0)
    return row


def fit(rows: Iterable[SoldRow]) -> Coefficients:
    """OLS on log(price_m2 / median_m2). Missing EPC/age simply leave the dummies at 0."""
    rows = [r for r in rows if r.price > 0 and r.area > 0 and r.median_m2 > 0]
    types = ("house", "apartment", "land")
    if len(rows) < 50:
        return DEFAULT_COEFS
    X = np.array([_features(r.property_type, r.area, r.epc, r.build_year, r.plot, types) for r in rows])
    y = np.array([log(r.price / r.area / r.median_m2) for r in rows])
    X = np.column_stack([np.ones(len(rows)), X])       # intercept absorbs the mean offset
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    b = list(beta[1:])
    size = {t: round(float(b.pop(0)), 4) for t in types}
    epc = {lab: (0.0 if lab == "D" else round(float(b.pop(0)), 4)) for lab in EPC_LABELS}
    age = {band: (0.0 if band == "1991-2005" else round(float(b.pop(0)), 4)) for band in AGE_BANDS}
    plot = round(float(b.pop(0)), 4)
    return Coefficients(size=size, epc=epc, age=age, plot=plot, fitted_on=len(rows))


def calibrate_ask_margin(pairs: Iterable[tuple[str, float, float]]) -> dict[str, float]:
    """Median of asking/sold - 1 per type from (type, asking, sold) pairs; defaults when thin."""
    by: dict[str, list[float]] = {}
    for ptype, asking, sold in pairs:
        if asking > 0 and sold > 0:
            by.setdefault(ptype, []).append(asking / sold - 1)
    out = dict(DEFAULT_ASK_MARGIN)
    for ptype, vals in by.items():
        if len(vals) >= 20:
            out[ptype] = round(median(vals), 4)
    return out


@dataclass
class Adjustment:
    factor: float
    parts: dict[str, float] = field(default_factory=dict)   # name -> multiplicative factor


def adjustment(ptype: str, area: float, epc: Optional[str], build_year: Optional[int],
               plot: Optional[float], coefs: Coefficients = DEFAULT_COEFS,
               ref_area: Optional[float] = None, ref_plot: Optional[float] = None) -> Adjustment:
    """Multiplicative correction of the baseline price per m2 for one property.

    ref_area/ref_plot: the typical size behind the baseline (defaults per property type).
    """
    parts: dict[str, float] = {}
    parts["size"] = exp(coefs.size[ptype] * log(area / (ref_area or REF_AREA[ptype])))
    if ptype != "land":
        if epc in coefs.epc:
            parts["epc"] = exp(coefs.epc[epc])
        band = age_band(build_year)
        if band:
            parts["age"] = exp(coefs.age[band])
    if ptype == "house" and plot:
        parts["plot"] = exp(coefs.plot * log(plot / (ref_plot or REF_PLOT)))
    factor = 1.0
    for v in parts.values():
        factor *= v
    return Adjustment(factor=factor, parts={k: round(v, 4) for k, v in parts.items()})
