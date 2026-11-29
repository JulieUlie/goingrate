from datetime import datetime, timedelta, timezone

import pytest

from goingrate.geo import MUNICIPALITIES
from goingrate.scoring.baseline import StatsIndex
from goingrate.scoring.score import FAIR_BAND, Scorer, classify

from conftest import AS_OF, cells, make_listing

NOW = datetime(2026, 6, 30, 12, tzinfo=timezone.utc)
ANTWERPEN = "11002"
PROV = MUNICIPALITIES[ANTWERPEN].province_nis


@pytest.fixture
def scorer():
    stats = (cells(ANTWERPEN, "house_23", 300_000, 400) + cells(PROV, "house_23", 300_000, 3000)
             + cells(ANTWERPEN, "apartment", 250_000, 400) + cells(PROV, "apartment", 250_000, 3000)
             + cells(ANTWERPEN, "land", 500, 60, unit="m2", source="sample")
             + cells(PROV, "land", 500, 900, unit="m2", source="sample"))
    return Scorer(StatsIndex(stats), AS_OF)


def going_rate(scorer, **kw):
    l = make_listing(asking_price=1, **kw)
    return scorer.score(l, NOW).expected_price


def test_classify_bands_and_wider_band_for_thin_data():
    assert classify(0.0, "high") == ("fair", False)
    assert classify(0.09, "high") == ("under", False)
    assert classify(0.09, "low") == ("fair", False)              # thin data: wider fair band
    assert classify(-0.2, "high") == ("over", True)
    assert FAIR_BAND["low"] > FAIR_BAND["medium"] > FAIR_BAND["high"]


def test_reference_house_is_priced_at_the_median_plus_ask_margin(scorer):
    r = scorer.score(make_listing(), NOW)
    # 145 m2 house_23 at the reference size, EPC C (+2 %), built 1998 (ref band), plot 250 (= ref)
    assert r.expected_sold == pytest.approx(300_000 * 1.0202, rel=2e-3)
    assert r.expected_price == pytest.approx(r.expected_sold * 1.06, rel=1e-3)


def test_score_formula_and_fair_band(scorer):
    exp = going_rate(scorer)
    r = scorer.score(make_listing(asking_price=exp), NOW)
    assert r.score == pytest.approx(0, abs=1e-4) and r.band == "fair"
    r = scorer.score(make_listing(asking_price=round(exp * 0.75)), NOW)
    assert r.score == pytest.approx(0.25, abs=1e-3)
    assert r.band == "under" and r.strong


def test_low_price_always_comes_with_a_flag(scorer):
    exp = going_rate(scorer)
    r = scorer.score(make_listing(asking_price=round(exp * 0.78)), NOW)
    codes = {f.code for f in r.flags}
    assert "low_price" in codes
    r = scorer.score(make_listing(asking_price=round(exp * 0.88)), NOW)
    assert r.band == "under" and r.flags, "an 'under' listing must never be shown without flags"


def test_overpriced_listing_is_red(scorer):
    exp = going_rate(scorer)
    assert scorer.score(make_listing(asking_price=round(exp * 1.2)), NOW).band == "over"


def test_bare_ownership_is_not_comparable(scorer):
    r = scorer.score(make_listing(asking_price=150_000, ownership="bare"), NOW)
    assert r.band == "not_comparable" and r.risk_level == "high"
    assert "Bare ownership" in r.comparable_reason


def test_farmland_is_not_building_land(scorer):
    r = scorer.score(make_listing(property_type="land", living_area=None, plot_area=2000, facades=None,
                                  epc=None, build_year=None, zoning="agricultural", asking_price=40_000), NOW)
    assert r.band == "not_comparable"
    assert any(f.code == "zoning" and f.level == "high" for f in r.flags)
    assert not any(f.code == "sample_baseline" for f in r.flags)


def test_auction_starting_bid_is_not_a_price_and_costs_use_the_going_rate(scorer):
    r = scorer.score(make_listing(asking_price=200_000, sale_type="auction", auction_phase="bidding",
                                  deadline=NOW + timedelta(days=5)), NOW)
    assert r.band == "not_comparable" and r.costs["basis"] == "expected"
    auction = next(f for f in r.flags if f.code == "auction")
    assert "in 5 days" in auction.detail
    assert auction.title == "Online auction (bidding)" and "8 days" in auction.detail


STARTING = "Starting price of a public sale or auction, not a selling price: bidding usually ends higher."


def test_auction_without_a_phase_gets_a_generic_public_sale_flag(scorer):
    r = scorer.score(make_listing(asking_price=200_000, sale_type="auction", deadline=NOW + timedelta(days=5)), NOW)
    assert r.band == "not_comparable" and r.comparable_reason == STARTING
    auction = next(f for f in r.flags if f.code == "auction")
    assert (auction.level, auction.title) == ("medium", "Public sale")
    assert auction.detail.startswith("Sold at a public sale (notary or online auction). The price shown is a starting price;")
    assert "in 5 days" in auction.detail
    for biddit_only in ("8 days", "5 minutes", "loan condition", "6 weeks"):
        assert biddit_only not in auction.detail
    assert r.costs["scenarios"][0]["key"] == "public_sale" and r.costs["basis"] == "expected"


def test_closed_auction_keeps_the_biddit_text_and_is_comparable(scorer):
    r = scorer.score(make_listing(sale_type="auction", auction_phase="closed"), NOW)
    assert r.comparable_reason is None and r.band in ("under", "fair", "over")
    auction = next(f for f in r.flags if f.code == "auction")
    assert auction.title == "Online auction (closed)" and "5 minutes" in auction.detail


def test_private_listing_with_a_starting_price_is_not_comparable(scorer):
    # Immoweb interactive sale: a private sale published with a starting price.
    exp = going_rate(scorer)
    r = scorer.score(make_listing(asking_price=round(exp * 0.7), price_kind="starting_bid"), NOW)
    assert r.band == "not_comparable" and r.comparable_reason == STARTING
    assert not any(f.code in ("auction", "low_price", "scam") for f in r.flags)
    assert [s["key"] for s in r.costs["scenarios"]] == ["duties_standard", "duties_own_home"]
    assert r.costs["basis"] == "expected" and r.costs["price"] == round(exp)
    # a starting price above the going rate: the costs stay on the price itself
    r = scorer.score(make_listing(asking_price=round(exp * 1.2), price_kind="starting_bid"), NOW)
    assert r.comparable_reason == STARTING and r.costs["basis"] == "asking"


def test_epc_f_triggers_the_six_year_renovation_obligation(scorer):
    r = scorer.score(make_listing(epc="F"), NOW)
    flag = next(f for f in r.flags if f.code == "renovation")
    assert flag.level == "high" and "6 years" in flag.detail


def test_flood_map_hit_is_flagged(scorer):
    r = scorer.score(make_listing(flood_zone="river,rain"), NOW)
    assert any(f.code == "flood" and f.level == "high" for f in r.flags)


def test_scam_pattern_is_flagged(scorer):
    exp = going_rate(scorer)
    r = scorer.score(make_listing(asking_price=round(exp * 0.5), location_precision="municipality",
                                  description="Contact via WhatsApp"), NOW)
    assert r.flags[0].code == "scam" and r.risk_level == "high"


def test_unknown_area_is_not_comparable(scorer):
    r = scorer.score(make_listing(living_area=None), NOW)
    assert r.band == "not_comparable" and r.score is None


def test_house_with_only_a_plot_gets_a_low_confidence_typical_house_rate(scorer):
    from goingrate.models import PriceStat
    from goingrate.scoring.baseline import StatsIndex
    from conftest import cells
    stats = cells(ANTWERPEN, "house", 320_000, 400) + cells(PROV, "house", 320_000, 3000)
    s = Scorer(StatsIndex(stats), AS_OF)
    l = make_listing(living_area=None, facades=None, plot_area=450, epc="D", build_year=None,
                     sale_type="public_sale", price_kind="minimum_bid", living_area_known=False)
    r = s.score(l, NOW)
    assert r.confidence == "low" and r.band == "not_comparable"          # a minimum bid is not a price
    assert "Minimum bid" in r.comparable_reason and r.costs["basis"] == "expected"
    assert r.expected_sold == pytest.approx(320_000, rel=1e-3)           # typical size, plot at reference
    assert r.explanation["asking_m2"] is None
    codes = {f.code for f in r.flags}
    assert {"living_area", "public_sale"} <= codes


def test_offices_are_shown_but_not_scored(scorer):
    r = scorer.score(make_listing(property_type="other", living_area=900, plot_area=None, facades=None), NOW)
    assert r.band == "not_comparable" and "offices" in r.comparable_reason


def test_seller_cost_provision_is_shown_first(scorer):
    r = scorer.score(make_listing(sale_type="public_sale", price_kind="asking", cost_pct=0.14), NOW)
    first = r.costs["scenarios"][0]
    assert first["key"] == "stated" and first["total"] == round(300_000 * 1.14)


REGULATED = ("Social or affordable-housing sale with buyer conditions and a regulated price: "
             "not comparable with market sales.")


@pytest.mark.parametrize("sale_type", ["private", "auction"])
def test_regulated_social_housing_price_is_not_comparable_and_costs_stay_on_the_price(scorer, sale_type):
    exp = going_rate(scorer)
    price = round(exp * 0.6)                                # far below market: still no "under" band or scam flag
    r = scorer.score(make_listing(asking_price=price, price_kind="regulated", sale_type=sale_type), NOW)
    assert r.band == "not_comparable" and r.comparable_reason == REGULATED and not r.strong
    assert not any(f.code in ("low_price", "scam", "checked") for f in r.flags)
    flag = next(f for f in r.flags if f.code == "regulated")
    assert (flag.level, flag.title) == ("medium", "Buyer conditions apply")
    assert flag.detail == ("Sold under social or affordable-housing rules (income, ownership or local-ties "
                           "conditions). The price is regulated and not a market price.")
    assert r.costs["basis"] == "asking" and r.costs["price"] == price
    assert r.risk_level in ("medium", "high")


def test_regulated_flag_sorts_right_after_ownership(scorer):
    r = scorer.score(make_listing(price_kind="regulated", ownership="leasehold", epc=None), NOW)
    codes = [f.code for f in r.flags if f.level == "medium"]
    assert codes.index("regulated") < codes.index("epc")
    assert r.comparable_reason == REGULATED
