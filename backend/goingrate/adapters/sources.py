"""Every open listing source in one run: extract each, isolate failures, merge duplicates.

Sources (all public sites, facts only, every listing links back):
- finimmoweb, vastgoedtransacties: federal and Flemish government sales (government.py);
- regie: Regie der Gebouwen, federal Buildings Agency;
- agvespa: AG Vespa, property sales of the City of Antwerp;
- sogent: sogent, city development company of Ghent;
- igean: IGEAN plots and houses (market and 'betaalbaar wonen' plots);
- woonhaven: Woonhaven Antwerpen social purchase projects.

One source raising (site down, layout change) never stops the others: its report gets
failed += 1 and an `error` note, and the run continues. The same property on two sites
(within 150 m, price within 10 %) becomes one listing with `also_on` links (government.dedupe).
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Callable, Optional

from ..models import Listing
from . import agvespa, government, igean, regie, sogent, woonhaven
from .government import EtlReport

Extractor = Callable[[datetime], "tuple[list[Listing], EtlReport]"]

EXTRACTORS: list[tuple[str, Extractor]] = [
    ("finimmoweb", government.extract_finimmoweb),
    ("vastgoedtransacties", government.extract_vastgoed),
    (regie.INFO.id, regie.extract_regie),
    (agvespa.INFO.id, agvespa.extract_agvespa),
    (sogent.INFO.id, sogent.extract_sogent),
    (igean.INFO.id, igean.extract_igean),
    (woonhaven.INFO.id, woonhaven.extract_woonhaven),
]


def extract_all_sources(now: Optional[datetime] = None,
                        extractors: Optional[list[tuple[str, Extractor]]] = None
                        ) -> tuple[list[Listing], list[EtlReport]]:
    """(deduplicated listings, one EtlReport per source in EXTRACTORS order).

    A report carries `merged`: how many of that source's listings were folded into a richer
    record from another source."""
    now = now or datetime.now(timezone.utc)
    items: list[Listing] = []
    reports: list[EtlReport] = []
    for source, extract in extractors or EXTRACTORS:
        try:
            got, rep = extract(now)
        except Exception as e:                              # one broken source must not stop the run
            rep = EtlReport(source, failed=1, error=f"{type(e).__name__}: {e}"[:300])
            got = []
        items += got
        reports.append(rep)
    kept = government.dedupe(items)
    kept_ids = {id(l) for l in kept}
    for rep in reports:
        rep.merged = sum(1 for l in items if l.source == rep.source and id(l) not in kept_ids)
    return kept, reports
