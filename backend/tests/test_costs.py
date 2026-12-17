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


# ---------------------------------------------------------------- v17: own-home rate by date, extra costs
from datetime import date

from goingrate.scoring.costs import EXTRA, all_in, extra_costs, own_home_rate


def test_own_home_rate_follows_the_agreement_date():
    assert own_home_rate(date(2026, 12, 31)) == 0.02
    assert own_home_rate(date(2027, 1, 1)) == 0.03
    t = total_cost(300_000, "house", today=date(2027, 3, 1))
    assert t["scenarios"][1]["label"] == "Only own home (3 %)" and t["scenarios"][1]["duties"] == 9_000
    assert "2 % if signed before" in t["note"]


def test_mortgage_duty_is_one_percent_of_the_secured_sum():
    m = extra_costs("house", 300_000)["items"][0]
    assert m["key"] == "mortgage_duty" and m["loan"] == 240_000
    assert m["amount"] == round(240_000 * 1.10 * 0.01)


def test_renovation_scales_with_living_area_and_only_for_e_f_g():
    small = {i["key"]: i for i in extra_costs("house", 200_000, 100, 2, "F")["items"]}["renovation"]
    big = {i["key"]: i for i in extra_costs("house", 200_000, 200, 2, "F")["items"]}["renovation"]
    assert big["amount"] == pytest.approx(2 * small["amount"], abs=1)
    assert small["per_m2"] == round(EXTRA["renovation_m2"]["house_23"] * 1.06, 2)
    for epc in ("A", "C", "D", None):
        assert "renovation" not in [i["key"] for i in extra_costs("house", 200_000, 150, 2, epc)["items"]]
    apt = {i["key"]: i for i in extra_costs("apartment", 200_000, 80, None, "E")["items"]}["renovation"]
    assert apt["model"] == "apartment" and apt["per_m2"] > small["per_m2"]


def test_energy_uses_the_epc_figure_area_and_heating():
    by_label = {i["key"]: i for i in extra_costs("house", 1, 150, 3, "C")["items"]}["energy"]
    assert by_label["kwh_m2"] == 250 and by_label["fuel_assumed"] and by_label["kwh_source"] == "label"
    assert by_label["amount"] == round(250 * 150 * 0.0534)
    own = {i["key"]: i for i in extra_costs("house", 1, 150, 3, "C", 300, "heat_pump")["items"]}["energy"]
    assert own["kwh_source"] == "listing" and own["fuel"] == "electricity" and not own["fuel_assumed"]
    assert own["amount"] == round(300 * 150 / 2.5 * 0.3586)
    # no sourced price for fuel oil, and no area: no energy line
    assert "energy" not in [i["key"] for i in extra_costs("house", 1, 150, 3, "C", None, "fuel_oil")["items"]]
    assert "energy" not in [i["key"] for i in extra_costs("house", 1, None, 3, "C")["items"]]


def test_condition_to_renovate_is_listed_as_not_included():
    assert extra_costs("house", 1, 100, condition="to_renovate")["not_included"][0] == "general_renovation"
    assert "general_renovation" not in extra_costs("house", 1, 100, condition="good")["not_included"]


def test_all_in_adds_one_off_costs_to_the_own_home_scenario():
    c = total_cost(300_000, "house", today=date(2026, 12, 16))
    x = extra_costs("house", 300_000, 150, 2, "F")
    a = all_in(c, x, 150)
    assert a["scenario"] == "duties_own_home"
    assert a["total"] == c["scenarios"][1]["total"] + x["once_total"]
    assert a["per_m2"] == round(a["total"] / 150)


def test_mortgage_deed_scale_g_bis_and_cash_needed():
    from goingrate.scoring.costs import all_in, extra_costs, total_cost
    x = extra_costs("house", 300_000, 150, 3, "C", None, "gas", None)
    deed = next(i for i in x["items"] if i["key"] == "mortgage_deed")
    assert deed["scale"] == "Gbis" and deed["mortgage_fee"] == 792          # 0.3 % of 240k x 1.1
    assert deed["amount"] == deed["fee"] + deed["admin"] + deed["vat"] + deed["mortgage_fee"] + deed["disbursements"]
    a = all_in(total_cost(300_000, "house"), x, 150)
    assert a["loan"] == 240_000 and a["cash_needed"] == a["total"] - 240_000
    land = extra_costs("land", 300_000)
    assert next(i for i in land["items"] if i["key"] == "mortgage_deed")["scale"] == "G"
