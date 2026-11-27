import pytest

from goingrate.scoring.hedonic import (DEFAULT_ASK_MARGIN, DEFAULT_COEFS, REF_AREA, adjustment,
                                       calibrate_ask_margin, fit)

from conftest import TRUE


def test_fit_recovers_the_coefficients_behind_the_sample_sales(sold_rows):
    c = fit(sold_rows)
    assert c.fitted_on == len(sold_rows)
    for t in ("house", "apartment", "land"):
        assert c.size[t] == pytest.approx(TRUE["size"][t], abs=0.03)
    for lab in "ABCEF":
        assert c.epc[lab] == pytest.approx(TRUE["epc"][lab], abs=0.025)
    for band in (">2015", "<1946"):
        assert c.age[band] == pytest.approx(TRUE["age"][band], abs=0.025)
    assert c.plot == pytest.approx(TRUE["plot"], abs=0.02)


def test_fit_keeps_defaults_when_data_is_thin(sold_rows):
    assert fit(sold_rows[:20]) is DEFAULT_COEFS


def test_reference_property_needs_no_adjustment():
    adj = adjustment("apartment", REF_AREA["apartment"], "D", 2000, None)
    assert adj.factor == pytest.approx(1.0)


def test_price_per_m2_falls_with_size_and_rises_with_epc():
    small = adjustment("house", 100, "D", 2000, None, ref_area=145).factor
    big = adjustment("house", 250, "D", 2000, None, ref_area=145).factor
    assert small > 1 > big
    assert adjustment("house", 145, "A", 2000, None, ref_area=145).factor > adjustment("house", 145, "F", 2000, None, ref_area=145).factor


def test_land_ignores_epc_and_age():
    adj = adjustment("land", 600, "F", 1900, None)
    assert set(adj.parts) == {"size"}


def test_ask_margin_calibration_uses_median_and_needs_twenty_pairs():
    pairs = [("house", 106_000 + i * 10, 100_000) for i in range(25)]
    m = calibrate_ask_margin(pairs)
    assert m["house"] == pytest.approx(0.0612, abs=1e-3)
    assert m["apartment"] == DEFAULT_ASK_MARGIN["apartment"]
    assert calibrate_ask_margin(pairs[:5])["house"] == DEFAULT_ASK_MARGIN["house"]
