"""Load data, score every listing and export what the web app serves."""
from __future__ import annotations

import json
from dataclasses import asdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Optional

from .adapters import sample, statbel
from .adapters.registry import SOURCES
from .config import DATA_DIR, INCLUDED_PROVINCES
from .geo import MUNICIPALITIES, PROVINCES
from .models import Listing
from .scoring.baseline import REF_AREA, StatsIndex
from .scoring.costs import RULES
from .scoring.hedonic import DEFAULT_ASK_MARGIN, DEFAULT_COEFS
from .scoring.score import FAIR_BAND, Scorer

DISCLAIMER = (
    "Going Rate is a listings-and-data tool, not investment, legal or tax advice. Scores compare an asking "
    "price with a statistical estimate from public sale statistics and can be wrong. The listings in this "
    "demo are invented. Always visit the property, read the sale conditions and ask a notary."
)


def build_index() -> StatsIndex:
    stats = statbel.read_csv(DATA_DIR / "statbel_sales.csv")
    base = StatsIndex(stats)
    return StatsIndex(stats + sample.land_stats(base))


def build(as_of: Optional[date] = None, now: Optional[datetime] = None):
    as_of = as_of or date.today()
    index = build_index()
    scorer = Scorer(index, as_of)

    def price_of(l: Listing):
        l.asking_price = 1
        return scorer.score(l, now).expected_price

    items = sample.listings(index, price_of)
    scored = [(l, scorer.score(l, now)) for l in items]
    return index, scorer, scored


def _listing_json(l: Listing, r) -> dict:
    d = l.to_dict()
    d["municipality"] = MUNICIPALITIES[l.nis].name
    d["province"] = MUNICIPALITIES[l.nis].province
    d.update({k: v for k, v in r.to_dict().items() if k != "listing_id"})
    return d


def export(out_dir: Path, as_of: Optional[date] = None) -> dict:
    as_of = as_of or date.today()
    index, scorer, scored = build(as_of)
    listings = [_listing_json(l, r) for l, r in scored]

    munis = []
    for nis, m in sorted(MUNICIPALITIES.items()):
        row = {"nis": nis, "name": m.name, "province": m.province}
        for key in ("house_23", "house_4", "house", "apartment", "land"):
            b = scorer.baseline(nis, key)
            if b:
                row[key] = {"median": b.median_price, "m2": round(b.price_m2), "n": b.n_local,
                            "confidence": b.confidence, "fallback": b.fallback, "trend": b.quarterly_trend,
                            "source": b.source}
        munis.append(row)

    meta = {
        "app": "Going Rate", "version": "1.0.0", "as_of": as_of.isoformat(),
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "statbel_window_end": f"{index.last // 4}Q{index.last % 4 + 1}",
        "provinces": [PROVINCES[p] for p in sorted(INCLUDED_PROVINCES)],
        "disclaimer": DISCLAIMER,
        "method": {"fair_band": FAIR_BAND, "ref_area": REF_AREA, "ask_margin": DEFAULT_ASK_MARGIN,
                   "coefficients": DEFAULT_COEFS.to_dict(), "costs": RULES},
        "sources": [asdict(s) for s in SOURCES],
        "counts": {"listings": len(listings), "municipalities": len(munis)},
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    bundle = {"meta": meta, "listings": listings, "municipalities": munis}
    (out_dir / "data.json").write_text(json.dumps(bundle, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    return meta
