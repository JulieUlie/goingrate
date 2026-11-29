"""Transform tests for the IGEAN adapter, on synthetic pages (no network).

The fixture pages are small hand-written pages: only the layout and wording the parser needs
mimic the real site; every value (streets, prices, areas, dates, URLs) is invented."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from goingrate.adapters import government, igean

FIX = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 11, 29, 10, tzinfo=timezone.utc)
SCHELLE = (51.1262, 4.3412)          # inside Antwerpen province
BRUGGE = (51.209, 3.225)             # West-Vlaanderen: outside coverage


def page(name: str) -> str:
    return (FIX / name).read_text(encoding="utf8")


@pytest.fixture
def geo(monkeypatch):
    calls = []

    def fake(address):
        calls.append(address)
        return BRUGGE if "Brugge" in address else SCHELLE
    monkeypatch.setattr(government, "geocode", fake)
    return calls


def test_index_keeps_only_projects_on_sale():
    cards = igean.parse_index(page("igean_index_synthetic.html"))
    by = {c["title"]: c for c in cards}
    assert len(cards) == 5
    assert by["Schelle, Voorbeeldstraat 1"]["available"] and by["Schelle, Voorbeeldstraat 1"]["url"] == "https://www.igean.be/voorbeeld-kavels"
    assert not by["Hemiksem, Voorbeeldstraat 1"]["available"] and by["Hemiksem, Voorbeeldstraat 1"]["sold"]
    assert not by["Niel, Voorbeeldstraat 1 (te huur)"]["available"]          # rentals are skipped
    assert not by["Boom, Voorbeeldstraat"]["available"]                      # planned, not on sale yet
    assert by["Brugge, Voorbeeldstraat"]["available"]


def test_market_price_lots(geo):
    url = "https://www.igean.be/voorbeeld-kavels"
    items = igean.parse_igean(url, page("igean_synthetic.html"), NOW, regulated=False)
    assert [l.id for l in items] == ["IG-voorbeeld-kavels-lot3", "IG-voorbeeld-kavels-lot4"]   # lot 5 is sold
    a, b = items
    assert geo == ["Voorbeeldstraat 1, Schelle"]                             # one geocode per project
    assert a.source == "igean" and a.source_name == "IGEAN (intercommunale)" and a.source_url == url
    assert a.title == "Schelle, Voorbeeldstraat 1 – lot 3" and a.address == "Voorbeeldstraat 1, Schelle"
    assert a.property_type == "land" and a.asking_price == 120500 and a.plot_area == 250 and a.living_area is None
    assert a.price_kind == "asking" and a.sale_type == "private" and a.status == "for_sale"
    assert a.facades == 2 and a.kind_label == "Bouwgrond, gesloten bebouwing"
    assert b.plot_area == 1020 and b.asking_price == 150000 and b.facades == 3 and b.kind_label == "Bouwgrond, halfopen bebouwing"
    assert (a.flood_p, a.flood_g) == ("A", "A") and a.zoning == "residential" and a.zoning_name == "woongebied"
    assert a.zoning_source == "seller" and a.epc is None                     # no EPC for land
    assert a.deadline == datetime(2026, 12, 15, 23, 59, tzinfo=timezone.utc)
    assert (a.lat, a.lon) == SCHELLE and a.location_precision == "address" and a.nis == ""
    assert not a.is_sample and a.fetched_at == NOW.isoformat(timespec="seconds")
    assert government._place(a) is not None and a.nis.startswith("11")      # Schelle, Antwerpen


def test_betaalbaar_wonen_lots_are_regulated(geo):
    url = "https://www.igean.be/vastgoed/verkoop-kavels-en-woningen/betaalbaar-wonen/voorbeeld"
    items = igean.parse_igean(url, page("igean_regulated_synthetic.html"), NOW)
    assert [(l.id, l.asking_price, l.plot_area) for l in items] == [
        ("IG-voorbeeld-lot7", 85000, 280), ("IG-voorbeeld-lot9", 91000, 300)]
    l = items[0]
    assert l.price_kind == "regulated" and l.sale_type == "private" and l.property_type == "land"
    assert "betaalbaar wonen (voorwaarden)" in l.kind_label
    assert l.location_precision == "street" and l.address == "Voorbeeldstraat, Wuustwezel"   # no house number


def test_betaalbaar_wording_on_market_index_page_is_regulated_too(geo):
    html = page("igean_synthetic.html").replace("in een rustige straat", "volgens het systeem van betaalbaar wonen")
    items = igean.parse_igean("https://www.igean.be/voorbeeld-kavels", html, NOW, regulated=False)
    assert items and all(l.price_kind == "regulated" for l in items)


def test_single_apartment_page(geo):
    url = "https://www.igean.be/vastgoed/verkoop-woningen-en-gronden/voorbeeld-appartement"
    (l,) = igean.parse_igean(url, page("igean_house_synthetic.html"), NOW)
    assert l.id == "IG-voorbeeld-appartement" and l.property_type == "apartment"
    assert l.asking_price == 175000 and l.price_kind == "asking" and l.sale_type == "private"
    assert l.title == "Niel, Voorbeeldstraat 1: tweeslaapkamer appartement" and l.address == "Voorbeeldstraat 1, Niel"
    assert l.epc == "C"                                                      # 250 kWh/m² on the Flemish scale
    assert l.zoning is None                                                  # "in aanvraag" is not a zone
    assert l.kind_label == "Appartement"


@pytest.mark.parametrize("tag", ["VERKOCHT", "TOEGEWEZEN", "TE HUUR", "CONCESSIE"])
def test_page_with_a_closed_status_gives_nothing(geo, tag):
    html = page("igean_synthetic.html").replace("<strong>IN VERKOOP</strong>", f"<strong>{tag}</strong>")
    assert igean.parse_igean("https://www.igean.be/x", html, NOW) == []


def test_geocode_falls_back_to_the_municipality(monkeypatch):
    monkeypatch.setattr(government, "geocode", lambda a: None if "," in a else SCHELLE)
    items = igean.parse_igean("https://www.igean.be/voorbeeld-kavels", page("igean_synthetic.html"), NOW)
    assert items and all(l.location_precision == "municipality" for l in items)


def test_extract_counts_and_drops_points_outside_coverage(geo, monkeypatch):
    pages = {
        igean.INDEXES[0][0]: page("igean_index_synthetic.html"),
        igean.INDEXES[1][0]: "<main></main>",
        igean.INDEXES[2][0]: "<main></main>",
        "https://www.igean.be/voorbeeld-kavels": page("igean_synthetic.html"),
        "https://www.igean.be/vastgoed/voorbeeld-ver": page("igean_synthetic.html").replace("Schelle", "Brugge"),
    }
    monkeypatch.setattr(igean, "_get", lambda url: pages[url])
    items, rep = igean.extract_igean(NOW)
    assert [l.id for l in items] == ["IG-voorbeeld-kavels-lot3", "IG-voorbeeld-kavels-lot4"]
    assert all(l.nis.startswith("11") for l in items)
    assert rep.outside == 2                                                  # the two Brugge lots
    assert rep.kept == 2 and rep.sold == 3                                   # sold project + a sold lot on each page
    assert rep.seen == 3 + 3 + 3 and rep.failed == 0                         # 3 cards without page + 3 lots per page


def test_sealed_bid_lots_with_a_shared_minimum_price(geo):
    url = "https://www.igean.be/voorbeeld-bod"
    items = igean.parse_igean(url, page("igean_minimum_synthetic.html"), NOW, regulated=False)
    assert [(l.id, l.asking_price, l.plot_area) for l in items] == [
        ("IG-voorbeeld-bod-lot1", 110000, 195), ("IG-voorbeeld-bod-lot2", 110000, 205)]   # the 'tezamen' price is ignored
    l = items[0]
    assert l.price_kind == "minimum_bid" and l.sale_type == "private" and l.property_type == "land"
    assert l.facades == 2 and "minimumprijs" in l.kind_label                 # the only building type on the page


def test_house_number_range_and_initials_are_retried(monkeypatch):
    calls = []
    monkeypatch.setattr(government, "geocode", lambda a: calls.append(a) or (SCHELLE if a == "Voorbeeldstraat 1, Boom" else None))
    items = igean.parse_igean("https://www.igean.be/voorbeeld-bod", page("igean_minimum_synthetic.html"), NOW)
    assert calls == ["Voorbeeldstraat 1-3, Boom", "Voorbeeldstraat 1, Boom"] and items[0].location_precision == "address"
    calls.clear()
    html = page("igean_synthetic.html").replace("Schelle, Voorbeeldstraat 1", "Schelle, V. Voorbeeldlaan")
    monkeypatch.setattr(government, "geocode", lambda a: calls.append(a) or (SCHELLE if a.startswith("Voorbeeldlaan") else None))
    items = igean.parse_igean("https://www.igean.be/x", html, NOW)
    assert calls == ["V. Voorbeeldlaan, Schelle", "Voorbeeldlaan, Schelle"] and items[0].location_precision == "street"


@pytest.mark.parametrize("fixture,kind", [
    ("igean_synthetic.html", "asking"), ("igean_regulated_synthetic.html", "regulated"),
    ("igean_minimum_synthetic.html", "minimum_bid"), ("igean_house_synthetic.html", "asking"),
])
def test_price_kind_mapping(geo, fixture, kind):
    items = igean.parse_igean("https://www.igean.be/vastgoed/voorbeeld", page(fixture), NOW,
                              regulated=True if kind == "regulated" else None)
    assert items and {l.price_kind for l in items} == {kind}


def test_unregistered_house_number_falls_back_to_the_street(monkeypatch):
    calls = []
    monkeypatch.setattr(government, "geocode", lambda a: calls.append(a) or (SCHELLE if a == "Voorbeeldstraat, Boom" else None))
    items = igean.parse_igean("https://www.igean.be/voorbeeld-bod", page("igean_minimum_synthetic.html"), NOW)
    assert calls[-1] == "Voorbeeldstraat, Boom" and items[0].location_precision == "street"
