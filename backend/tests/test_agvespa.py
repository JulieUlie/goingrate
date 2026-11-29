"""Transform tests for the AG Vespa adapter (City of Antwerp), on synthetic pages (no network).

The fixtures are small hand-written pages: only the layout and labels the parser needs mimic the real
site; every value (street, prices, dates, URLs) is invented."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from goingrate.adapters import agvespa, government

FIX = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 11, 29, 10, tzinfo=timezone.utc)
ANTWERPEN = (51.2230, 4.4360)
BASE = "https://www.agvespa.be"


def _page(name: str) -> str:
    return (FIX / name).read_text(encoding="utf8")


@pytest.fixture
def geo(monkeypatch):
    calls = []

    def fake(address):
        calls.append(address)
        return ANTWERPEN
    monkeypatch.setattr(government, "geocode", fake)
    return calls


def test_closed_bid_detail_page(geo):
    url = f"{BASE}/te-koop-te-huur/voorbeeld-pand"
    l = agvespa.parse_agvespa(url, _page("agvespa_synthetic.html"), NOW)
    assert geo == ["Voorbeeldstraat 1, 2060 Antwerpen"]
    assert l.id == "AV-voorbeeld-pand" and l.source == "agvespa" and l.source_url == url
    assert l.source_name == "AG Vespa (Stad Antwerpen)"
    assert l.title == "Te renoveren pand in Voorbeeldwijk" and l.kind_label == l.title
    assert l.address == "Voorbeeldstraat 1, 2060 Antwerpen" and l.location_precision == "address"
    assert l.property_type == "other" and l.asking_price == 250000
    assert l.price_kind == "minimum_bid" and l.sale_type == "public_sale" and l.status == "for_sale"
    assert l.living_area == 320 and l.plot_area is None             # kelder 40 + gelijkvloers 200 + 1ste 80
    assert l.build_year == 1958 and l.epc is None
    assert (l.flood_p, l.flood_g) == ("B", "A")
    assert l.zoning_name == "RUP Voorbeeld" and l.zoning == "other" and l.zoning_source == "seller"
    assert l.deadline == datetime(2026, 12, 15, 14, 0, tzinfo=timezone.utc)
    assert l.auction_phase is None and l.cost_pct is None and l.description == ""
    assert (l.lat, l.lon) == ANTWERPEN and not l.is_sample
    assert government._place(l) is not None and l.nis.startswith("11")     # Antwerpen, province Antwerpen


def test_fixed_price_detail_page(geo):
    l = agvespa.parse_agvespa(f"{BASE}/te-koop/voorbeeld-appartementen", _page("agvespa_fixed.html"), NOW)
    assert l.id == "AV-voorbeeld-appartementen" and l.property_type == "apartment"
    assert l.asking_price == 275000 and l.price_kind == "asking" and l.sale_type == "private"
    assert l.living_area == 95 and l.epc == "A" and l.deadline is None
    assert l.address == "Voorbeeldstraat 1, 2170 Merksem" and l.zoning is None


def test_biddit_sale_is_an_auction(geo):
    l = agvespa.parse_agvespa(f"{BASE}/te-koop-te-huur/voorbeeld-biddit", _page("agvespa_biddit.html"), NOW)
    assert l.address == "Voorbeeldstraat 1, 2531 Vremde"
    assert l.property_type == "land" and l.plot_area == 620 and l.living_area is None
    assert l.asking_price == 120000 and l.price_kind == "minimum_bid" and l.sale_type == "auction"
    assert l.deadline == datetime(2026, 12, 9, 11, 0, tzinfo=timezone.utc)
    assert l.auction_phase == "announced"                             # bidding starts 1 Dec
    assert agvespa.parse_agvespa(l.source_url, _page("agvespa_biddit.html"),
                                 datetime(2026, 12, 2, tzinfo=timezone.utc)).auction_phase == "bidding"


def test_geocoder_failure_falls_back_to_the_page_map(monkeypatch):
    monkeypatch.setattr(government, "geocode", lambda address: None)
    l = agvespa.parse_agvespa(f"{BASE}/te-koop-te-huur/voorbeeld-pand", _page("agvespa_synthetic.html"), NOW)
    assert (l.lat, l.lon) == (51.2230, 4.4360)
    assert agvespa.parse_agvespa(f"{BASE}/x", _page("agvespa_fixed.html"), NOW) is None   # no map, no geocode


@pytest.mark.parametrize("text,expected", [
    ("Bieding onder gesloten omslag Vanaf 405.000 euro", ("minimum_bid", "public_sale")),
    ("Bieding onder gesloten omslag 230.001 euro", ("minimum_bid", "public_sale")),
    ("Minimumbod 150.000 euro", ("minimum_bid", "public_sale")),
    ("Hoger bod vanaf 200.000 euro", ("minimum_bid", "public_sale")),
    ("Vaste prijzen vanaf 311.500 euro", ("asking", "private")),
    ("Vaste prijs 199.000 euro", ("asking", "private")),
    ("Prijs 210.000 euro", ("asking", "private")),
])
def test_price_kind_mapping(text, expected):
    assert agvespa.price_kind(text) == expected


@pytest.mark.parametrize("text,expected", [
    ("tot uiterlijk dinsdag 15 december 2026 om 14 uur.", datetime(2026, 12, 15, 14, 0, tzinfo=timezone.utc)),
    ("Sluiting van de biedingen : 4/12/2026 om 11 uur", datetime(2026, 12, 4, 11, 0, tzinfo=timezone.utc)),
    ("ten laatste op 3 maart 2027", datetime(2027, 3, 3, 23, 59, tzinfo=timezone.utc)),
    # year typo on the site: the 28th of January is a Thursday in 2027, not in 2026
    ("tot uiterlijk donderdag 28 januari 2026 om 11 uur", datetime(2027, 1, 28, 11, 0, tzinfo=timezone.utc)),
    ("geen datum", None),
])
def test_dutch_deadline_dates(text, expected):
    assert agvespa.nl_date(text) == expected


def test_land_uses_the_cadastral_area(geo):
    page = _page("agvespa_biddit.html").replace("met een perceel van 6 a 20 ca.", "Kadastrale oppervlakte: 180 m&sup2;")
    l = agvespa.parse_agvespa(f"{BASE}/x", page, NOW)
    assert l.property_type == "land" and l.plot_area == 180


def test_notary_or_biddit_wording_makes_an_auction():
    assert agvespa.price_kind("Minimumbod vanaf 950.000", "De verkoop gebeurt via Biddit.") == ("minimum_bid", "auction")
    assert agvespa.price_kind("Instelprijs 100.000 euro", "Openbare verkoop via notaris X.") == ("minimum_bid", "auction")


def test_index_skips_sold_rentals_and_concessions(monkeypatch):
    pages = {agvespa.INDEX: _page("agvespa_index.html"), f"{agvespa.INDEX}?page=1": "<html></html>"}
    monkeypatch.setattr(agvespa, "fetch", lambda url, max_age_s=None: pages[url])
    items = dict(agvespa.agvespa_items())
    assert items == {
        f"{BASE}/te-koop-te-huur/voorbeeld-pand": None,
        f"{BASE}/te-koop-te-huur/voorbeeld-verkocht": "sold",
        f"{BASE}/te-koop-te-huur/voorbeeld-huur": "rental",
        f"{BASE}/te-koop-te-huur/voorbeeld-concessie": "rental",
        f"{BASE}/te-koop/voorbeeld-appartementen": None,              # "50% Verkocht": units still for sale
    }
    assert agvespa.agvespa_urls() == [f"{BASE}/te-koop-te-huur/voorbeeld-pand", f"{BASE}/te-koop/voorbeeld-appartementen"]


def test_rental_detail_page_is_not_a_listing(geo):
    page = _page("agvespa_synthetic.html").replace("Bieding onder gesloten omslag</div>", "Maandelijkse huurprijs</div>", 1)
    assert agvespa.parse_agvespa(f"{BASE}/te-koop-te-huur/x", page, NOW) is None


def _fake_site(monkeypatch, coords):
    pages = {agvespa.INDEX: _page("agvespa_index.html"), f"{agvespa.INDEX}?page=1": "<html></html>",
             f"{BASE}/te-koop-te-huur/voorbeeld-pand": _page("agvespa_synthetic.html"),
             f"{BASE}/te-koop/voorbeeld-appartementen": _page("agvespa_fixed.html")}
    monkeypatch.setattr(agvespa, "fetch", lambda url, max_age_s=None: pages[url])
    monkeypatch.setattr(government, "geocode", lambda address: coords)


def test_extract_counts(monkeypatch):
    _fake_site(monkeypatch, ANTWERPEN)
    items, rep = agvespa.extract_agvespa(NOW)
    assert [l.id for l in items] == ["AV-voorbeeld-pand", "AV-voorbeeld-appartementen"]
    assert (rep.source, rep.seen, rep.kept, rep.sold, rep.outside, rep.failed) == ("agvespa", 3, 2, 1, 0, 0)
    # after the bid deadline the closed-bid item counts as expired
    items, rep = agvespa.extract_agvespa(datetime(2026, 12, 16, tzinfo=timezone.utc))
    assert [l.id for l in items] == ["AV-voorbeeld-appartementen"] and rep.sold == 2


def test_point_outside_the_four_provinces_is_dropped(monkeypatch):
    _fake_site(monkeypatch, (50.633, 5.567))                          # Liège
    items, rep = agvespa.extract_agvespa(NOW)
    assert items == [] and rep.outside == 2 and rep.kept == 0
