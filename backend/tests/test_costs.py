import pytest

from goingrate.scoring.costs import notary_costs, notary_fee, total_cost


def test_notary_fee_matches_the_2026_scales_at_300k():
    # Worked example from the consolidated fee decree (9 Feb 2026).
    assert round(notary_fee(300_000, "J")) == 1848
    assert round(notary_fee(300_000, "Jbis")) == 1721


def test_notary_fee_is_degressive():
    assert notary_fee(600_000) / 600_000 < notary_fee(150_000) / 150_000


def test_notary_costs_add_admin_vat_and_disbursements():
    c = notary_costs(300_000)
    assert c["admin"] == 855
    assert c["vat"] == round((1848.5 + 855) * 0.21)
    assert c["total"] == c["fee"] + c["admin"] + c["vat"] + c["disbursements"]


def test_home_has_standard_and_own_home_scenarios():
    t = total_cost(300_000, "house")
    std, own = t["scenarios"]
    assert std["duties"] == 36_000 and own["duties"] == 6_000
    assert std["extra_pct"] == pytest.approx(0.132, abs=0.002)
    assert own["extra_pct"] == pytest.approx(0.031, abs=0.002)


def test_building_land_never_gets_the_reduced_rate():
    t = total_cost(100_000, "land")
    assert [s["key"] for s in t["scenarios"]] == ["duties_standard"]


def test_auction_uses_public_sale_costs():
    t = total_cost(200_000, "house", "auction")
    assert t["scenarios"][0]["total"] == 230_000
