"""Transform tests for the real-listing adapters, on synthetic pages (no network).

The two fixture pages are small hand-written pages: only the layout and labels the parsers need
mimic the real sites; every value (street, coordinates, prices, URLs) is invented."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from goingrate.adapters import government
from goingrate.adapters.web import area_m2, euro

FIX = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 11, 27, 10, tzinfo=timezone.utc)


@pytest.mark.parametrize("text,expected", [
    ("108 m²", (108, "m2")), ("1.609 m²", (1609, "m2")), ("3980", (3980, "m2")),
    ("1 ha 13 a 80 ca", (11380, "are")), ("05 a 51 ca", (551, "are")), ("3a02ca", (302, "are")),
    ("1 are 58", (158, "are")), ("4ha98a32ca", (49832, "are")),
])
def test_area_parsing(text, expected):
    assert area_m2(text) == expected


@pytest.mark.parametrize("text,expected", [("€98 000", 98000), ("€ 1.264.000", 1264000), ("195.000,- euro", 195000), ("€2.200.000", 2200000)])
def test_euro_parsing(text, expected):
    assert euro(text) == expected


def test_finimmoweb_detail_page():
    url = "https://www.finimmoweb.be/nl/aanbod/voorbeeld"
    l = government.parse_finimmoweb(url, (FIX / "finimmoweb_synthetic.html").read_text(encoding="utf8"), NOW)
    assert l.property_type == "apartment" and l.asking_price == 98000 and l.living_area == 108
    assert l.epc == "C" and (l.flood_p, l.flood_g) == ("C", "C") and l.zoning == "residential"
    assert l.cost_pct == 0.14 and l.address == "Voorbeeldstraat 1, 9800 Deinze" and l.kind_label == "Appartement"
    assert l.id == "FI-voorbeeld" and l.title == "Appartement met twee slaapkamers"
    assert l.price_kind == "minimum_bid" and l.sale_type == "public_sale" and l.status == "for_sale"
    assert l.deadline.date().isoformat() == "2026-11-30"
    assert (round(l.lat, 3), round(l.lon, 3)) == (50.985, 3.53)
    assert government._place(l) is not None and l.nis.startswith("44")     # Deinze centre, Oost-Vlaanderen
    assert not l.is_sample and l.source_url == url


def test_vastgoedtransacties_detail_page(monkeypatch):
    monkeypatch.setattr(government, "geocode", lambda address: (51.3840, 4.4740))
    url = "https://vastgoedtransacties.be/gebouwen_te_koop/voorbeeld/"
    l = government.parse_vastgoed(url, (FIX / "vastgoed_synthetic.html").read_text(encoding="utf8"), NOW)
    assert l.address == "Voorbeeldstraat 1, 2920 Kalmthout" and l.id == "VT-voorbeeld"
    assert l.property_type == "house" and l.asking_price == 195000
    assert l.plot_area == 507 and l.living_area is None and not l.living_area_known   # only the plot is published
    assert l.epc == "D" and (l.flood_p, l.flood_g) == ("B", "B")
    assert l.zoning == "residential" and l.zoning_name == "Woongebied" and l.cost_pct == 0.14
    assert l.title == "Te renoveren woning" and l.status == "for_sale"
    assert l.deadline == datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)
    assert government._place(l) is not None and l.nis.startswith("11")     # Kalmthout centre, Antwerpen


def test_points_outside_the_covered_provinces_are_dropped():
    assert government.municipality_at(51.209, 3.225) is None       # Brugge, West-Vlaanderen
    assert government.municipality_at(50.633, 5.567) is None       # Liège


def test_same_property_on_both_sites_is_shown_once():
    from goingrate.models import Listing
    a = Listing(id="FI-x", source="finimmoweb", source_url="https://www.finimmoweb.be/nl/aanbod/x", title="Provinciehuis",
                property_type="other", asking_price=11_000_000, nis="44021", lat=51.0540, lon=3.7250,
                source_name="Finimmoweb (FOD Financiën)", living_area=5329)
    b = Listing(id="VT-y", source="vastgoedtransacties", source_url="https://vastgoedtransacties.be/x/", title="Provinciehuis",
                property_type="other", asking_price=11_000_000, nis="44021", lat=51.0545, lon=3.7255,
                source_name="Vastgoedtransacties (Vlaamse Belastingdienst)")
    c = Listing(id="VT-z", source="vastgoedtransacties", source_url="https://vastgoedtransacties.be/z/", title="Other",
                property_type="house", asking_price=300_000, nis="44021", lat=51.0545, lon=3.7255)
    out = government.dedupe([b, a, c])
    assert len(out) == 2
    kept = next(l for l in out if l.asking_price == 11_000_000)
    assert kept.id == "FI-x"                                            # richer record kept
    assert kept.also_on == [{"source_name": b.source_name, "source_url": b.source_url}]
