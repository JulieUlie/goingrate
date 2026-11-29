"""Transform tests for the Woonhaven Antwerpen adapter, on synthetic pages (no network).

The fixture pages are small hand-written pages: only the card, map and fact-list layout the parser
needs mimics the real site; every value (street, coordinates, prices, areas) is invented."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from goingrate.adapters import government, woonhaven

FIX = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 11, 29, 10, tzinfo=timezone.utc)
BASE = "https://woonhaven.be/koopprojecten/"


def page(name: str) -> str:
    return (FIX / name).read_text(encoding="utf8")


def cards() -> dict:
    return {c["slug"]: c for c in woonhaven.parse_index(page("woonhaven_index_synthetic.html"))}


@pytest.fixture(autouse=True)
def no_geocoder(monkeypatch):
    monkeypatch.setattr(government, "geocode", lambda address: None)


def test_index_cards_and_skips():
    c = cards()
    assert list(c) == ["voorbeeld-bouwgronden", "voorbeeldstraat-1", "voorbeeld-verkocht", "voorbeeld-huur",
                       "voorbeeld-opbouw", "voorbeeld-elders"]
    assert c["voorbeeld-bouwgronden"]["tag"] == "Nu te koop" and not c["voorbeeld-bouwgronden"]["skip"]
    assert (c["voorbeeld-bouwgronden"]["lat"], c["voorbeeld-bouwgronden"]["lon"]) == (51.468, 4.452)
    assert c["voorbeeldstraat-1"]["tag"] == "Nog 1 bescheiden appartement te koop" and not c["voorbeeldstraat-1"]["skip"]
    assert c["voorbeeld-verkocht"]["skip"] and c["voorbeeld-huur"]["skip"]       # sold / for rent
    assert c["voorbeeld-opbouw"]["tag"] == "" and not c["voorbeeld-opbouw"]["skip"]
    assert c["voorbeeld-elders"]["lat"] is None                                   # no map marker


def test_social_building_plots_page():
    url = BASE + "voorbeeld-bouwgronden/"
    l = woonhaven.parse_woonhaven(url, page("woonhaven_synthetic.html"), NOW, cards()["voorbeeld-bouwgronden"])
    assert l.id == "WH-voorbeeld-bouwgronden" and l.source == "woonhaven" and l.source_url == url
    assert l.source_name == "Woonhaven Antwerpen (sociale huisvestingsmaatschappij)"
    assert l.title == "Bouwen in Voorbeeld – 4 sociale bouwgronden"
    assert l.property_type == "land" and l.kind_label == "Sociale bouwgrond (voorwaarden)"
    assert l.asking_price == 85000                       # lowest of the range; income limits are ignored
    assert l.plot_area == 280 and l.living_area is None  # smallest plot goes with the lowest price
    assert l.price_kind == "regulated" and l.sale_type == "private" and l.status == "for_sale"
    assert l.address == "Essen" and l.location_precision == "street"
    assert (l.lat, l.lon) == (51.468, 4.452) and l.epc is None and l.deadline is None and l.cost_pct is None
    assert l.fetched_at == NOW.isoformat(timespec="seconds") and not l.is_sample and l.description == ""
    assert government._place(l) is not None and l.nis.startswith("11")       # Essen, Antwerpen


def test_apartment_page_geocoded_without_marker(monkeypatch):
    calls = []
    monkeypatch.setattr(government, "geocode", lambda address: calls.append(address) or (51.2300, 4.4200))
    url = BASE + "voorbeeldstraat-1/"
    l = woonhaven.parse_woonhaven(url, page("woonhaven_apartment_synthetic.html"), NOW)
    assert calls == ["Voorbeeldstraat 1"]
    assert l.id == "WH-voorbeeldstraat-1" and l.title == "Voorbeeldstraat 1"
    assert l.property_type == "apartment" and l.kind_label == "Sociaal koopappartement (voorwaarden)"
    assert l.asking_price == 165000 and l.living_area == 78 and l.plot_area is None
    assert l.epc == "C" and l.build_year == 2010 and l.price_kind == "regulated"
    assert l.address == "Voorbeeldstraat 1" and l.location_precision == "address"
    assert government._place(l) is not None and l.nis == "11002"              # Antwerpen


def test_project_without_price_is_skipped():
    assert woonhaven.parse_woonhaven(BASE + "voorbeeld-opbouw/", page("woonhaven_noprice_synthetic.html"), NOW,
                                     cards()["voorbeeld-opbouw"]) is None


def test_sold_tag_marks_the_listing_sold():
    card = dict(cards()["voorbeeld-bouwgronden"], tag="Verkocht")
    l = woonhaven.parse_woonhaven(BASE + "voorbeeld-bouwgronden/", page("woonhaven_synthetic.html"), NOW, card)
    assert l.status == "sold"


@pytest.mark.parametrize("text,ptype,label", [
    ("6 sociale bouwgronden", "land", "Sociale bouwgrond (voorwaarden)"),
    ("Kavel voor halfopen woning", "land", "Sociale bouwgrond (voorwaarden)"),
    ("Nog 1 bescheiden koopappartement te koop", "apartment", "Bescheiden koopappartement (voorwaarden)"),
    ("16 sociale koopwoningen", "house", "Sociale koopwoning (voorwaarden)"),
    ("10 bescheiden koopwoningen", "house", "Bescheiden koopwoning (voorwaarden)"),
])
def test_type_and_kind_label(text, ptype, label):
    assert woonhaven._ptype(text) == ptype and woonhaven._kind_label(ptype, text) == label


@pytest.mark.parametrize("lines,expected", [
    (["met prijzen tussen 80.000 en 110.000 euro inclusief btw"], [80000, 110000]),
    (["Prijzen vanaf € 149.500"], [149500]),
    (["Verkoopprijs: 210.000,- euro"], [210000]),
    (["je belastbaar inkomen is minstens € 11.767 en maximum € 49.263"], []),     # buyer conditions, not a price
    (["EPC: B, 103 kWh/m² jaar", "Bouwjaar: 2007"], []),
])
def test_price_kind_and_price_extraction(lines, expected):
    assert woonhaven._prices(lines) == expected


def test_extract_counts_and_drops_points_outside_coverage(monkeypatch):
    pages = {
        woonhaven.INDEX: "woonhaven_index_synthetic.html",
        BASE + "voorbeeld-bouwgronden/": "woonhaven_synthetic.html",
        BASE + "voorbeeldstraat-1/": "woonhaven_apartment_synthetic.html",
        BASE + "voorbeeld-opbouw/": "woonhaven_noprice_synthetic.html",
        BASE + "voorbeeld-elders/": "woonhaven_apartment_synthetic.html",
    }

    def fake_fetch(url, max_age_s=None):
        if url not in pages:
            if "paged=" in url:
                return "<html></html>"
            raise AssertionError(f"unexpected fetch {url}")
        return page(pages[url])

    monkeypatch.setattr(woonhaven, "fetch", fake_fetch)
    monkeypatch.setattr(government, "geocode", lambda address: (51.209, 3.225))   # Brugge: outside coverage
    items, rep = woonhaven.extract_woonhaven(NOW)
    assert [l.id for l in items] == ["WH-voorbeeld-bouwgronden", "WH-voorbeeldstraat-1"]
    assert all(l.price_kind == "regulated" and l.nis for l in items)
    assert (rep.seen, rep.kept, rep.sold, rep.no_price, rep.outside, rep.failed, rep.removed) == (6, 2, 2, 1, 1, 0, 0)
