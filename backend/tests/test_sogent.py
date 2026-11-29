"""Transform tests for the sogent adapter, on synthetic pages (no network).

The fixture pages are small hand-written pages: only the card markup and the wording the parser
needs mimic sogent.be; every value (streets, prices, areas, URLs) is invented."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from goingrate.adapters import government, sogent

FIX = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 11, 29, 10, tzinfo=timezone.utc)
GENT, LIEVEGEM, BRUGGE = (51.054, 3.725), (51.120, 3.620), (51.209, 3.225)


def _read(name: str) -> str:
    return (FIX / name).read_text(encoding="utf8")


@pytest.fixture
def cards() -> dict:
    return {c.slug: c for c in sogent.parse_index(_read("sogent_index_synthetic.html"))}


def test_index_cards_and_skips(cards):
    assert list(cards) == ["voorbeeld-grond", "voorbeeld-kantoor-te-huur", "voorbeeld-verkocht",
                           "voorbeeld-loten", "voorbeeld-project", "voorbeeld-parking"]
    c = cards["voorbeeld-grond"]
    assert (c.label, c.prefix, c.price) == ("Te koop", "Minimumprijs", 123000)
    assert c.address == "Voorbeeldstraat 1, 9000 Gent" and c.title == "Te ontwikkelen woongebied"
    assert c.url == "https://sogent.be/immo/voorbeeld-grond"
    skipped = {s for s, c in cards.items() if c.skipped}
    assert skipped == {"voorbeeld-kantoor-te-huur", "voorbeeld-verkocht"}       # te huur and verkocht


def test_single_plot_detail_page(monkeypatch, cards):
    monkeypatch.setattr(government, "geocode", lambda address: GENT)
    c = cards["voorbeeld-grond"]
    l = sogent.parse_sogent(c.url, _read("sogent_synthetic.html"), NOW, c)
    assert l.id == "SG-voorbeeld-grond" and l.source == "sogent" and l.source_name == "sogent (Stad Gent)"
    assert l.source_url == c.url and l.title == "Te ontwikkelen woongebied"
    assert l.property_type == "land" and l.asking_price == 123000 and l.plot_area == 1234 and l.living_area is None
    assert l.price_kind == "minimum_bid" and l.sale_type == "public_sale" and l.status == "for_sale"
    assert l.kind_label == "Minimumprijs" and l.address == "Voorbeeldstraat 1, 9000 Gent"
    assert l.flood_p == "A" and l.flood_g is None and l.epc is None
    assert l.zoning == "residential" and l.zoning_name == "woongebied met landelijk karakter" and l.zoning_source == "seller"
    assert l.deadline == datetime(2027, 1, 26, 14, 0, tzinfo=timezone.utc)
    assert l.cost_pct is None and not l.is_sample and l.description == ""
    assert sogent.locate(l) is l and (l.lat, l.lon) == GENT and l.location_precision == "address"
    assert government._place(l) is not None and l.nis == "44021"


def test_one_listing_per_available_lot(monkeypatch, cards):
    seen = []
    monkeypatch.setattr(government, "geocode", lambda address: seen.append(address) or LIEVEGEM)
    c = cards["voorbeeld-loten"]
    items = sogent.parse_sogent_all(c.url, _read("sogent_lots_synthetic.html"), NOW, c)
    assert [l.id for l in items] == ["SG-voorbeeld-loten-l2", "SG-voorbeeld-loten-l4"]   # sold + unpriced option skipped
    a, b = items
    assert (a.asking_price, a.plot_area, b.asking_price, b.plot_area) == (150000, 650, 160000, 810)
    assert a.address == "Voorbeeldstraat 3, Lievegem" and b.address == "Voorbeeldstraat 5, Lievegem"
    assert a.title == "Twee voorbeeldige bouwgronden – Lot 2" and a.kind_label == "Lot 2 of 4"
    assert all(l.property_type == "land" and l.price_kind == "minimum_bid" and l.sale_type == "public_sale"
               and l.flood_p == "A" and l.zoning == "residential" for l in items)
    for l in items:
        sogent.locate(l)
        assert government._place(l) is not None and l.nis == "44085"
    assert seen == ["Voorbeeldstraat 3, Lievegem", "Voorbeeldstraat 5, Lievegem"]


def test_fixed_price_units_are_asking_prices(cards):
    c = cards["voorbeeld-project"]
    items = sogent.parse_sogent_all(c.url, _read("sogent_units_synthetic.html"), NOW, c)
    assert [l.id for l in items] == ["SG-voorbeeld-project-v1", "SG-voorbeeld-project-v2", "SG-voorbeeld-project-v2-2"]
    assert all(l.property_type == "apartment" and l.price_kind == "asking" and l.sale_type == "private" for l in items)
    assert [(l.asking_price, l.living_area) for l in items] == [(300000, 100), (320000, 105), (320000, 105)]


def test_project_without_own_lot_prices_shows_lowest_price(cards):
    c = cards["voorbeeld-project"]
    page = _read("sogent_units_synthetic.html").replace(", € 300.000 (exclusief kosten)", "") \
        .replace(", € 320.000 (exclusief kosten)", "")
    items = sogent.parse_sogent_all(c.url, page, NOW, c)
    assert len(items) == 1
    l = items[0]
    assert l.id == "SG-voorbeeld-project" and l.asking_price == 300000 and l.living_area is None
    assert "lowest price" in l.kind_label and "3 units" in l.kind_label


@pytest.mark.parametrize("prefix,expected", [
    ("Minimumprijs", ("minimum_bid", "public_sale")), ("Instelprijs", ("minimum_bid", "public_sale")),
    ("Vanaf", ("minimum_bid", "public_sale")), ("Bieding onder gesloten omslag - Vanafprijs", ("minimum_bid", "public_sale")),
    ("Excl. btw en notariskosten", ("asking", "private")), ("", ("asking", "private")),
])
def test_price_kind_mapping(prefix, expected):
    assert sogent._price_kind(prefix) == expected


def test_plain_price_card_is_private_asking(cards):
    c = cards["voorbeeld-parking"]
    page = "<html><body><a>Contact</a><h1>Ondergrondse parkeerplaatsen</h1><p>Parkeerplaats in een voorbeeldgarage.</p></body></html>"
    l = sogent.parse_sogent(c.url, page, NOW, c)
    assert l.property_type == "other" and l.price_kind == "asking" and l.sale_type == "private" and l.asking_price == 25000


def test_point_outside_the_covered_provinces_is_dropped(monkeypatch, cards):
    monkeypatch.setattr(government, "geocode", lambda address: BRUGGE)
    c = cards["voorbeeld-grond"]
    l = sogent.locate(sogent.parse_sogent(c.url, _read("sogent_synthetic.html"), NOW, c))
    assert government._place(l) is None


def test_extract_counts(monkeypatch):
    pages = {sogent.INDEX: _read("sogent_index_synthetic.html"),
             "https://sogent.be/immo/voorbeeld-grond": _read("sogent_synthetic.html"),
             "https://sogent.be/immo/voorbeeld-loten": _read("sogent_lots_synthetic.html"),
             "https://sogent.be/immo/voorbeeld-project": _read("sogent_units_synthetic.html")}

    def fake_fetch(url, max_age_s=None):
        if url not in pages:
            import urllib.error
            raise urllib.error.HTTPError(url, 404, "gone", None, None)
        return pages[url]

    monkeypatch.setattr(sogent, "fetch", fake_fetch)
    monkeypatch.setattr(government, "geocode", lambda a: LIEVEGEM if "Lievegem" in a else BRUGGE if "kaai" in a else GENT)
    items, rep = sogent.extract_sogent(NOW)
    assert [l.id for l in items] == ["SG-voorbeeld-grond", "SG-voorbeeld-loten-l2", "SG-voorbeeld-loten-l4"]
    assert (rep.seen, rep.kept, rep.sold, rep.removed, rep.outside) == (4, 3, 1, 1, 3)
