from datetime import date

import pytest

from goingrate.geo import MUNICIPALITIES, neighbours
from goingrate.models import PriceStat
from goingrate.scoring.baseline import (PRIOR_STRENGTH, REF_AREA, StatsIndex, compute_baseline,
                                        estimate_trend, parse_period, pool, quarter_label)

from conftest import AS_OF, cells

ANTWERPEN = "11002"
PROV = MUNICIPALITIES[ANTWERPEN].province_nis


def index_with(*groups):
    return StatsIndex([c for g in groups for c in g])


def test_parse_period_quarter_half_year_and_year():
    assert parse_period("2026Q2") == (2026 * 4 + 1, 2026 * 4 + 1, 1)
    assert parse_period("2026S1") == (2026 * 4 + 0.5, 2026 * 4, 2)
    assert parse_period("2025Y") == (2025 * 4 + 1.5, 2025 * 4, 4)
    assert quarter_label(2026 * 4 + 1) == "2026Q2"


def test_trend_recovers_one_percent_per_quarter():
    ix = index_with(cells(PROV, "house", 300_000, 2000, growth=0.01))
    assert estimate_trend(ix, PROV, "house") == pytest.approx(0.01, abs=1e-4)


def test_trend_is_capped():
    ix = index_with(cells(PROV, "house", 300_000, 2000, growth=0.10))
    assert estimate_trend(ix, PROV, "house") == pytest.approx(0.03)


def test_flat_market_with_lots_of_data_gives_local_median_and_high_confidence():
    ix = index_with(cells(ANTWERPEN, "house_23", 290_000, 400), cells(PROV, "house_23", 250_000, 3000))
    b = compute_baseline(ix, ANTWERPEN, "house_23", AS_OF)
    assert b.confidence == "high" and b.fallback == "none"
    w = PRIOR_STRENGTH / (1600 + PRIOR_STRENGTH)
    assert b.median_price == pytest.approx(round((1 - w) * 290_000 + w * 250_000, -2))
    assert b.price_m2 == pytest.approx(b.raw_level / REF_AREA["house_23"], rel=1e-3)


def test_baseline_rolls_forward_to_as_of_with_the_trend():
    ix = index_with(cells(ANTWERPEN, "house", 300_000, 400, growth=0.01), cells(PROV, "house", 300_000, 3000, growth=0.01))
    later = date(2026, 12, 30)                                  # two quarters after the window end
    b0 = compute_baseline(ix, ANTWERPEN, "house", AS_OF)
    b2 = compute_baseline(ix, ANTWERPEN, "house", later)
    assert b2.median_price / b0.median_price == pytest.approx(1.01 ** 2, rel=2e-3)


def test_suppressed_quarters_fall_back_to_half_years():
    q = cells(ANTWERPEN, "apartment", 0, 10)                    # n=10 -> medians suppressed
    s = [PriceStat(ANTWERPEN, "apartment", "2025S2", 20, 200_000), PriceStat(ANTWERPEN, "apartment", "2026S1", 20, 210_000)]
    n, level, periods = pool(q + s, StatsIndex(q + s + cells(PROV, "apartment", 1, 999)).last, 0.0)
    assert n == 40 and level == pytest.approx(205_000) and periods == ["2025S2", "2026S1"]


def test_year_plus_later_half_year_is_used_when_it_covers_more_sales():
    data = [PriceStat(ANTWERPEN, "house_4", "2025Y", 30, 400_000), PriceStat(ANTWERPEN, "house_4", "2026S1", 18, 420_000)]
    ix = index_with(data, cells(PROV, "house_4", 1, 999))
    n, level, periods = pool(data, ix.last, 0.0)
    assert periods == ["2025Y", "2026S1"] and n == 48


def test_empty_municipality_leans_fully_on_neighbours():
    near = neighbours(ANTWERPEN)
    assert near, "Antwerpen should have neighbours within 12 km"
    groups = [cells(nb, "apartment", 250_000, 60) for nb in near]
    ix = index_with(*groups, cells(PROV, "apartment", 200_000, 3000))
    b = compute_baseline(ix, ANTWERPEN, "apartment", AS_OF)
    assert b.n_local == 0 and b.prior_weight == 1.0
    assert b.fallback == "neighbours" and b.confidence == "low"
    assert b.median_price == pytest.approx(250_000, rel=1e-3)


def test_thin_neighbours_fall_back_to_province():
    ix = index_with(cells(PROV, "apartment", 200_000, 3000))
    b = compute_baseline(ix, ANTWERPEN, "apartment", AS_OF)
    assert b.fallback == "province" and b.median_price == pytest.approx(200_000, rel=1e-3)


def test_shrinkage_weight_halves_at_prior_strength():
    one_quarter = [PriceStat(ANTWERPEN, "house", "2026Q2", PRIOR_STRENGTH, 400_000)]
    ix = index_with(one_quarter, cells(PROV, "house", 200_000, 3000))
    b = compute_baseline(ix, ANTWERPEN, "house", AS_OF)
    assert b.prior_weight == pytest.approx(0.5)
    assert b.median_price == pytest.approx(300_000, rel=1e-3)
    assert b.confidence == "medium"


def test_sample_sources_are_never_high_confidence():
    ix = index_with(cells(ANTWERPEN, "land", 500, 400, unit="m2", source="sample"),
                    cells(PROV, "land", 400, 3000, unit="m2", source="sample"))
    b = compute_baseline(ix, ANTWERPEN, "land", AS_OF)
    assert b.source == "sample" and b.confidence == "low" and b.unit == "m2" and b.median_price is None
