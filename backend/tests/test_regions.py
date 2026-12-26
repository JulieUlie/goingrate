"""Brussels, Wallonia and West-Vlaanderen (v25): their own duties, EPC scales, flags and confidence."""
from datetime import date

import pytest

from goingrate.geo import MAP_MUNICIPALITIES, MUNICIPALITIES, neighbours, region_of
from goingrate.pipeline import build_index
from goingrate.scoring.costs import extra_costs, total_cost
from goingrate.scoring.score import Scorer

from conftest import make_listing

TODAY = date(2026, 12, 26)


@pytest.fixture(scope="module")
def scorer():
    return Scorer(build_index(), TODAY)


def scenarios(price, ptype, region, **kw):
    return {s["key"]: s for s in total_cost(price, ptype, today=TODAY, region=region, **kw)["scenarios"]}


def test_every_belgian_municipality_is_there():
    assert len(MUNICIPALITIES) == 565 and len(MAP_MUNICIPALITIES) == 223
    assert [region_of(n) for n in ("11002", "31005", "24062", "21004", "25112", "62063", "57081", "82039", "92094")] \
        == ["flanders"] * 3 + ["brussels"] + ["wallonia"] * 5
    counts = {r: sum(region_of(n) == r for n in MUNICIPALITIES) for r in ("flanders", "brussels", "wallonia")}
    assert counts == {"flanders": 285, "brussels": 19, "wallonia": 261}


def test_neighbours_stay_in_their_region_and_the_map_does_not_change():
    assert neighbours("21004") and all(region_of(n) == "brussels" for n in neighbours("21004"))
    assert all(n in MAP_MUNICIPALITIES for n in neighbours("44021"))       # Gent, next to West-Vlaanderen
    assert all(region_of(n) == "wallonia" for n in neighbours("25112"))    # Wavre, next to Vlaams-Brabant


def test_wallonia_duties():
    s = scenarios(200_000, "house", "wallonia")
    assert s["duties_standard"]["duties"] == 25_000 and s["duties_own_home"]["duties"] == 6_000
    assert scenarios(100_000, "land", "wallonia")["duties_own_home"]["duties"] == 3_000


@pytest.mark.parametrize("price,ptype,own", [
    (300_000, "house", 12_500), (150_000, "apartment", 0), (600_000, "house", 50_000), (600_001, "house", None),
    (300_000, "land", 25_000), (300_001, "land", None)])
def test_brussels_abatement(price, ptype, own):
    s = scenarios(price, ptype, "brussels")
    assert s["duties_standard"]["duties"] == round(price * 0.125)
    assert (s["duties_own_home"]["duties"] if own is not None else s.get("duties_own_home")) == own


def test_flanders_keeps_its_rates():
    assert scenarios(200_000, "house", "flanders")["duties_standard"]["duties"] == 24_000


def test_label_d_means_other_energy_use_per_region():
    use = {r: next(i["amount"] for i in extra_costs("house", 300_000, 100, None, "D", None, "gas", region=r)["items"]
                   if i["key"] == "energy") for r in ("wallonia", "brussels")}
    assert use["wallonia"] > use["brussels"]


@pytest.mark.parametrize("nis,duty", [("62063", False), ("21004", False), ("31005", True), ("11002", True)])
def test_only_flanders_has_the_renovation_duty(scorer, nis, duty):
    r = scorer.score(make_listing(nis=nis, epc="F"))
    codes = {f.code for f in r.flags}
    assert ("renovation" in codes) is duty and ("region" in codes) is not duty
    assert any(i["key"] == "renovation" for i in r.costs["extra"]["items"]) is duty
    if not duty:
        assert r.confidence != "high" and "epc" in codes


def test_every_municipality_has_a_going_rate(scorer):
    for nis in MUNICIPALITIES:
        for key in ("house_23", "house", "apartment"):
            b = scorer.baseline(nis, key)
            assert b and 500 < b.price_m2 < 12_000, (nis, key)
