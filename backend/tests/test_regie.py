"""Transform tests for the Regie der Gebouwen adapter, on synthetic pages (no network).

The fixtures are small hand-written pages: only the layout and labels the parser needs mimic
the real site; every value (street, prices, areas, URLs) is invented."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from goingrate.adapters import government, regie

FIX = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 11, 29, 10, tzinfo=timezone.utc)
ZOUTLEEUW, MOL, BRUGGE = (50.8330, 5.1040), (51.1910, 5.1160), (51.209, 3.225)


def _read(name: str) -> str:
    return (FIX / name).read_text(encoding="utf8")


def _geo(address: str):
    return ZOUTLEEUW if "Zoutleeuw" in address else MOL if "Mol" in address else BRUGGE if "Brugge" in address else None


def test_office_detail_page(monkeypatch):
    monkeypatch.setattr(government, "geocode", _geo)
    url = "https://www.regiedergebouwen.be/nl/buildings/kantoorgebouw-voorbeeld"
    l = regie.parse_regie(url, _read("regie_synthetic.html"), NOW)
    assert l.id == "RG-kantoorgebouw-voorbeeld" and l.source == "regie" and l.source_url == url
    assert l.source_name == "Regie der Gebouwen (federal Buildings Agency)"
    assert l.title == "Voormalig kantoorgebouw te Zoutleeuw" and l.kind_label == "Kantoorgebouw"
    assert l.property_type == "other" and l.asking_price == 450000
    assert l.price_kind == "minimum_bid" and l.sale_type == "public_sale" and l.status == "for_sale"
    assert l.address == "Voorbeeldstraat 1, 3440 Zoutleeuw" and l.location_precision == "address"
    assert l.living_area == 480 and l.plot_area == 1250
    assert l.epc is None                                   # kWh only, non-residential: no label invented
    assert (l.flood_p, l.flood_g) == ("C", "A")
    # the RUP overrides the gewestplan ('woongebied') when both are published
    assert l.zoning == "community" and l.zoning_name == "zone voor gemeenschapsvoorzieningen" and l.zoning_source == "seller"
    assert l.cost_pct == 0.125
    assert l.deadline == datetime(2027, 1, 15, 23, 59, tzinfo=timezone.utc)
    assert (l.lat, l.lon) == ZOUTLEEUW and not l.is_sample and l.fetched_at.startswith("2026-11-29")
    assert government._place(l) is not None and l.nis.startswith("24")      # Zoutleeuw, Vlaams-Brabant


def test_house_in_public_sale(monkeypatch):
    monkeypatch.setattr(government, "geocode", _geo)
    url = "https://www.regiedergebouwen.be/nl/buildings/huis-te-koop-voorbeeld"
    l = regie.parse_regie(url, _read("regie_house_synthetic.html"), NOW)
    assert l.property_type == "house" and l.kind_label == "Woning" and l.asking_price == 210000
    assert l.price_kind == "starting_bid" and l.sale_type == "auction"
    assert l.living_area == 165 and l.plot_area == 540 and l.living_area_known
    assert l.epc == "E" and (l.flood_p, l.flood_g) == ("B", "B")
    assert l.zoning == "residential" and l.zoning_name == "Woongebied met landelijk karakter"
    assert l.cost_pct is None and l.deadline is None
    assert government._place(l) is not None and l.nis.startswith("13")      # Mol, Antwerpen


def test_map_link_is_the_fallback_location(monkeypatch):
    monkeypatch.setattr(government, "geocode", lambda address: None)
    l = regie.parse_regie("https://x/nl/buildings/k", _read("regie_synthetic.html"), NOW)
    assert (l.lat, l.lon) == ZOUTLEEUW
    page = _read("regie_house_synthetic.html")                              # no map link, no geocode
    assert regie.parse_regie("https://x/nl/buildings/h", page, NOW) is None


@pytest.mark.parametrize("text,kind", [
    ("Instelprijs 590.000 euro", "minimum_bid"), ("INSTELPRIJS: € 27.000,00", "minimum_bid"),
    ("Startprijs €3.000.000", "starting_bid"), ("Vraagprijs 250.000 euro", "asking"), ("€ 120.000", "minimum_bid"),
])
def test_price_kind_mapping(text, kind):
    assert regie.price_kind_of(text) == kind


@pytest.mark.parametrize("badge,title,status", [
    ("Te koop", "Huis te koop", "for_sale"), ("Verkocht", "", "sold"), ("Biedingen afgesloten", "", "closed"),
    ("Verkoop uitgesteld", "", "closed"), ("Te huur", "", "rental"), ("Te koop", "Kantoor te huur", "rental"),
    ("Concessie", "", "rental"), ("In optie", "", "option"), ("", "", "for_sale"),
])
def test_status_mapping(badge, title, status):
    assert regie.status_of(badge, title) == status


@pytest.mark.parametrize("kind,title,ptype", [
    ("Kantoorgebouw", "Voormalige rijkswachtsite te Zoutleeuw", "other"),
    ("Andere, Kantoorgebouw, Opbrengsteigendom", "Verkoop historisch Provinciehuis", "other"),
    ("Terrein", "Perceel (bouw)grond van 698 m²", "land"), ("Woning", "Huis te koop", "house"),
    ("", "Huis te koop in Theux", "house"), ("Appartement", "Appartement met terras", "apartment"),
    ("", "Magazijn met 12 bovengelegen appartementen", "other"), ("School", "Voormalige school", "other"),
])
def test_property_types(kind, title, ptype):
    assert regie.classify(kind, title) == ptype


def test_multi_value_building_type():
    page = _read("regie_synthetic.html").replace(
        '<div class="field__item"><a href="/nl/building-type/kantoorgebouw">Kantoorgebouw</a></div>',
        '<ul class="field__items"><li class="field__item"><a>Andere</a></li><li class="field__item"><a>Kantoorgebouw</a></li></ul>')
    assert regie._field_items(page, "field-type-de-b-timent") == ["Andere", "Kantoorgebouw"]


def test_index_rows():
    entries = regie.parse_index(_read("regie_index_synthetic.html"))
    assert len(entries) == 8
    first = entries[0]
    assert first.url == "https://www.regiedergebouwen.be/nl/buildings/kantoorgebouw-voorbeeld"
    assert first.status == "for_sale" and first.postcode == "3440" and first.address == "Voorbeeldstraat 1, 3440 Zoutleeuw"
    assert first.deadline.date().isoformat() == "2027-01-15" and first.price_text == "Instelprijs 450.000 euro"
    assert [e.status for e in entries] == ["for_sale", "for_sale", "sold", "rental", "closed", "for_sale", "for_sale", "for_sale"]
    assert entries[1].deadline is None and entries[7].postcode is None


def test_extract_skips_sold_rentals_expired_and_outside(monkeypatch):
    monkeypatch.setattr(government, "geocode", _geo)
    pages = {
        regie.INDEX: _read("regie_index_synthetic.html"),
        regie.BASE + "/nl/buildings/kantoorgebouw-voorbeeld": _read("regie_synthetic.html"),
        regie.BASE + "/nl/buildings/huis-te-koop-voorbeeld": _read("regie_house_synthetic.html"),
        # no postcode in the index: opened, but the address lies in Brugge (West-Vlaanderen)
        regie.BASE + "/nl/buildings/grond-voorbeeld-buiten": _read("regie_house_synthetic.html").replace("2400 Mol", "8000 Brugge"),
    }
    fetched = []

    def fake_fetch(url, max_age_s=None):
        fetched.append(url)
        return pages[url]

    monkeypatch.setattr(regie, "fetch", fake_fetch)
    items, rep = regie.extract_regie(NOW)
    assert [l.id for l in items] == ["RG-kantoorgebouw-voorbeeld", "RG-huis-te-koop-voorbeeld"]
    assert (rep.seen, rep.kept, rep.sold, rep.outside, rep.failed, rep.no_price, rep.removed) == (8, 2, 4, 2, 0, 0, 0)
    assert not any("verkocht" in u or "huur" in u or "wallonie" in u or "verlopen" in u for u in fetched)
    assert all(l.nis for l in items)


def test_points_outside_the_covered_provinces_are_dropped(monkeypatch):
    monkeypatch.setattr(government, "geocode", lambda address: BRUGGE)
    l = regie.parse_regie("https://x/nl/buildings/b", _read("regie_house_synthetic.html"), NOW)
    assert l is not None and government._place(l) is None
    assert not regie.covered_postcode("5000") and not regie.covered_postcode("8000") and not regie.covered_postcode("1050")
    assert regie.covered_postcode("3440") and regie.covered_postcode("9000") and regie.covered_postcode(None)
