"""Steps 1, 2 and 6 of the deal score: baseline, trend roll-forward and thin-data fallback.

Baseline = the recent typical sale price for one municipality and baseline key
(house_23, house_4, house, apartment from Statbel; Statbel publishes no building land).

- Statbel publishes quarters (Q), half years (S) and years (Y). For each municipality we
  pick the set of cells covering the most recent sales with a published median: the last
  four quarters, the last two half years, or the last full year plus what came after it.
  Each cell is rolled forward to the end of the window with the trend and weighted by its
  number of sales.
- Thin samples are shrunk toward a prior: the pooled neighbours (centres within 12 km),
  or the province when the neighbours are thin as well. With n local sales and prior
  strength k: baseline = (n * local + k * prior) / (n + k).
- The trend is a weighted log-linear fit on the province's quarterly medians, which are
  always published; the result is rolled forward from the window end to `as_of`.

Pooling medians by a weighted mean is an approximation (the median of a union is not the
mean of medians); it is stable and good enough for a going rate.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date
from math import exp, log
from typing import Iterable, Optional

from ..geo import MUNICIPALITIES, neighbours
from ..models import Baseline, PriceStat

TREND_WINDOW = 8           # quarters used to estimate the trend
PRIOR_STRENGTH = 20        # k: pseudo-sales given to the prior
MIN_PRIOR_N = 40           # neighbours need this many sales to serve as prior
TREND_CAP = 0.03           # max +-3 % per quarter
HIGH_N, MEDIUM_N = 60, 16  # confidence thresholds on local sales with a published median
# Typical living area (or plot) behind a Statbel median. Statbel publishes no areas, so
# these are assumptions; replace them with EPC or cadastral medians when licensed.
REF_AREA = {"house_23": 145.0, "house_4": 195.0, "house": 165.0, "apartment": 85.0, "land": 600.0}


def parse_period(period: str) -> tuple[float, int, int]:
    """'2026Q2' -> (mid quarter index, first quarter index, length in quarters)."""
    year = int(period[:4])
    kind = period[4]
    base = year * 4
    if kind == "Q":
        q = base + int(period[5]) - 1
        return float(q), q, 1
    if kind == "S":
        first = base + (0 if period[5] == "1" else 2)
        return first + 0.5, first, 2
    return base + 1.5, base, 4                                   # 'Y'


def quarter_label(index: int) -> str:
    return f"{index // 4}Q{index % 4 + 1}"


def quarter_end(index: int) -> date:
    year, q = divmod(index, 4)
    return [date(year, 3, 31), date(year, 6, 30), date(year, 9, 30), date(year, 12, 31)][q]


class StatsIndex:
    """Price statistics indexed by (area code, key)."""

    def __init__(self, stats: Iterable[PriceStat]):
        self.cells: dict[tuple[str, str], list[PriceStat]] = defaultdict(list)
        last = None
        self.sources: dict[str, str] = {}
        for s in stats:
            self.cells[(s.nis, s.key)].append(s)
            self.sources[s.key] = s.source
            if s.period[4] == "Q" and s.median:
                i = int(parse_period(s.period)[0])
                last = i if last is None else max(last, i)
        if last is None:
            raise ValueError("no quarterly price statistics")
        self.last = last
        self.units = {s.key: s.unit for cell in self.cells.values() for s in cell}

    def series(self, nis: str, key: str) -> list[PriceStat]:
        return self.cells.get((nis, key), [])


def estimate_trend(index: StatsIndex, area: str, key: str, window: int = TREND_WINDOW) -> float:
    """Quarterly growth from a weighted log-linear fit on one area's quarterly medians."""
    pts = []
    for s in index.series(area, key):
        if s.period[4] != "Q" or not s.median or s.n <= 0:
            continue
        t = parse_period(s.period)[0]
        if index.last - window < t <= index.last:
            pts.append((t, log(s.median), s.n))
    if len(pts) < 3:
        return 0.0
    sw = sum(w for *_, w in pts)
    tm = sum(t * w for t, _, w in pts) / sw
    ym = sum(y * w for _, y, w in pts) / sw
    den = sum(w * (t - tm) ** 2 for t, _, w in pts)
    slope = sum(w * (t - tm) * (y - ym) for t, y, w in pts) / den if den else 0.0
    return max(-TREND_CAP, min(TREND_CAP, exp(slope) - 1))


def _candidate_sets(cells: list[PriceStat], last: int) -> list[list[PriceStat]]:
    pub = [s for s in cells if s.median and s.n > 0]
    by_kind = defaultdict(list)
    for s in pub:
        mid, first, length = parse_period(s.period)
        by_kind[s.period[4]].append((first, first + length - 1, s))
    quarters = [s for f, e, s in by_kind["Q"] if last - 3 <= f and e <= last]
    halves = [s for f, e, s in by_kind["S"] if last - 3 <= f and e <= last]
    sets = [quarters, halves]
    years = sorted((e, f, s) for f, e, s in by_kind["Y"] if e <= last)
    if years:
        e, f, y = years[-1]
        if e >= last - 7:
            after_s = [s for f2, e2, s in by_kind["S"] if f2 > e and e2 <= last]
            after_q = [s for f2, e2, s in by_kind["Q"] if f2 > e and e2 <= last]
            after = after_s if sum(s.n for s in after_s) >= sum(s.n for s in after_q) else after_q
            sets.append([y, *after])
    return sets


def pool(cells: list[PriceStat], last: int, trend: float) -> tuple[int, Optional[float], list[str]]:
    """Best set of cells: most published sales, ties go to the freshest (quarters first)."""
    best = (0, None, [])
    for cand in _candidate_sets(cells, last):
        n = sum(s.n for s in cand)
        if n > best[0]:
            acc = sum(s.n * s.median * (1 + trend) ** (last - parse_period(s.period)[0]) for s in cand)
            best = (n, acc / n, sorted(s.period for s in cand))
    return best


def _pool_many(index: StatsIndex, codes: Iterable[str], key: str, trend: float) -> tuple[int, Optional[float]]:
    n_total, acc = 0, 0.0
    for code in codes:
        n, level, _ = pool(index.series(code, key), index.last, trend)
        if level:
            n_total += n
            acc += n * level
    return n_total, (acc / n_total if n_total else None)


def compute_baseline(index: StatsIndex, nis: str, key: str, as_of: date) -> Optional[Baseline]:
    muni = MUNICIPALITIES[nis]
    last = index.last
    trend = estimate_trend(index, muni.province_nis, key)
    if trend == 0.0 and key != "house":
        trend = estimate_trend(index, muni.province_nis, "house")

    n, local, periods = pool(index.series(nis, key), last, trend)
    near_n, near = _pool_many(index, neighbours(nis), key, trend)
    prov_n, prov, _ = pool(index.series(muni.province_nis, key), last, trend)

    if near_n >= MIN_PRIOR_N and near:
        prior, prior_name = near, "neighbours"
    elif prov:
        prior, prior_name = prov, "province"
    elif near:
        prior, prior_name = near, "neighbours"
    else:
        prior, prior_name = None, "province"

    if local is None and prior is None:
        return None
    if prior is None:
        level, w_prior = local, 0.0
    elif local is None:
        level, w_prior = prior, 1.0
    else:
        w_prior = PRIOR_STRENGTH / (n + PRIOR_STRENGTH)
        level = (1 - w_prior) * local + w_prior * prior

    fallback = "none" if w_prior < 0.35 else prior_name
    confidence = "high" if n >= HIGH_N else "medium" if n >= MEDIUM_N else "low"
    unit = index.units.get(key, "total")
    source = index.sources.get(key, "statbel")
    if source != "statbel":
        confidence = "low"                         # sample baselines are never high confidence

    q = max(0.0, (as_of - quarter_end(last)).days / 91.3125)
    rolled = level * (1 + trend) ** q
    price_m2 = rolled if unit == "m2" else rolled / REF_AREA[key]

    return Baseline(
        nis=nis, key=key, as_of=as_of, price_m2=round(price_m2, 2),
        median_price=None if unit == "m2" else round(rolled, -2), raw_level=round(level, 2), unit=unit,
        quarterly_trend=round(trend, 5), window_end=quarter_label(last), periods_used=periods,
        n_local=n, prior_weight=round(w_prior, 3), fallback=fallback, confidence=confidence, source=source,
    )
