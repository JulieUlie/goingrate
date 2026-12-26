import io

from goingrate.adapters.registry import LISTING_SOURCES
from goingrate.adapters.base import SourceBlocked
from goingrate.adapters.statbel import parse

import pytest

HEADER = "CD_YEAR|CD_TYPE_NL|CD_TYPE_FR|CD_REFNIS|CD_REFNIS_NL|CD_REFNIS_FR|CD_PERIOD|CD_CLASS_SURFACE|MS_TOTAL_TRANSACTIONS|MS_P_25|MS_P_50_median|MS_P_75|CD_niveau_refnis"
ROWS = [
    "2026|Appartementen|Appartements|11002|ANTWERPEN|ANVERS|Q2|totaal / total|1645|200000|255000|320000|5",
    "2026|Appartementen|Appartements|44021|GENT|GAND|S1|totaal / total|11||||5",               # suppressed
    "2025|Huizen met 4 of meer gevels (open bebouwing)|x|24062|LEUVEN|LOUVAIN|Y|totaal / total|185|1|552800|1|5",
    "2026|Appartementen|Appartements|31005|BRUGGE|BRUGES|Q2|totaal / total|500|1|300000|1|5",     # West-Vlaanderen
    "2026|Appartementen|Appartements|62063|LUIK|LIEGE|Q2|totaal / total|500|1|200000|1|5",        # Wallonia
    "2026|Appartementen|Appartements|10000|PROVINCIE ANTWERPEN|x|Q2|totaal / total|5000|1|260000|1|3",
    "2026|Appartementen|Appartements|04000|BRUSSELS HOOFDSTEDELIJK GEWEST|x|Q2|totaal / total|3000|1|270000|1|2",  # Brussels has no province
    "2026|Appartementen|Appartements|02000|VLAAMS GEWEST|x|Q2|totaal / total|9000|1|250000|1|2",
    "2019|Appartementen|Appartements|11002|ANTWERPEN|ANVERS|Q2|totaal / total|1500|1|200000|1|5",  # too old
]


def test_parse_keeps_all_of_belgium_and_maps_types_and_periods():
    stats = parse(io.StringIO("\n".join([HEADER, *ROWS])))
    got = {(s.nis, s.key, s.period): (s.n, s.median) for s in stats}
    assert got == {
        ("11002", "apartment", "2026Q2"): (1645, 255000.0),
        ("44021", "apartment", "2026S1"): (11, None),
        ("24062", "house_4", "2025Y"): (185, 552800.0),
        ("31005", "apartment", "2026Q2"): (500, 300000.0),
        ("62063", "apartment", "2026Q2"): (500, 200000.0),
        ("10000", "apartment", "2026Q2"): (5000, 260000.0),
        ("04000", "apartment", "2026Q2"): (3000, 270000.0),
    }


@pytest.mark.parametrize("source", ["immoweb", "zimmo", "immovlan", "biddit"])
def test_blocked_sources_refuse_to_fetch(source):
    with pytest.raises(SourceBlocked):
        list(LISTING_SOURCES[source].fetch())
