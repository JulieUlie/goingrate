"""Load data, score every listing and export what the web app serves."""
from __future__ import annotations

import json
import os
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
    "price with a statistical estimate from public sale statistics and can be wrong. "
    "Real listings come from government property sales (Finimmoweb, Vastgoedtransacties); sample listings are invented "
    "and marked as such. Always visit the property, read the sale conditions and ask a notary."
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
    for l in items:
        l.is_sample, l.source_name = True, "Sample listing (invented)"
    scored = [(l, scorer.score(l, now)) for l in items]
    return index, scorer, scored


def _listing_json(l: Listing, r) -> dict:
    d = l.to_dict()
    d["municipality"] = MUNICIPALITIES[l.nis].name
    d["province"] = MUNICIPALITIES[l.nis].province
    d.update({k: v for k, v in r.to_dict().items() if k != "listing_id"})
    return d


def export(out_dir: Path, as_of: Optional[date] = None) -> dict:
    """Write what the Worker needs and nothing about real places:
    model.json  - Statbel going rates per municipality and type, model settings, cost rules
    sample.json - the invented demo listings, already scored
    Real listings are collected live by the Worker (worker/live.js) and never written to disk."""
    as_of = as_of or date.today()
    index, scorer, scored = build(as_of)
    samples = [_listing_json(l, r) for l, r in scored]

    munis = []
    for nis, m in sorted(MUNICIPALITIES.items()):
        row = {"nis": nis, "name": m.name, "province": m.province}
        for key in ("house_23", "house_4", "house", "apartment", "land"):
            b = scorer.baseline(nis, key)
            if b:
                row[key] = {"median": b.median_price, "m2": round(b.price_m2), "price_m2": b.price_m2,
                            "n": b.n_local, "confidence": b.confidence, "fallback": b.fallback,
                            "prior_weight": b.prior_weight, "trend": b.quarterly_trend, "periods": b.periods_used,
                            "window_end": b.window_end, "unit": b.unit, "source": b.source}
        munis.append(row)

    from .scoring.costs import _BREAKS
    from .scoring.hedonic import REF_PLOT_BY_KEY
    from .scoring.score import STRONG_MULTIPLIER
    meta = {
        "app": "Going Rate", "version": "2.0.0", "as_of": as_of.isoformat(),
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "statbel_window_end": f"{index.last // 4}Q{index.last % 4 + 1}",
        "provinces": [PROVINCES[p] for p in sorted(INCLUDED_PROVINCES)],
        "disclaimer": DISCLAIMER,
        "method": {"fair_band": FAIR_BAND, "strong_multiplier": STRONG_MULTIPLIER, "ref_area": REF_AREA,
                   "ref_plot": REF_PLOT_BY_KEY, "ask_margin": DEFAULT_ASK_MARGIN,
                   "coefficients": DEFAULT_COEFS.to_dict(), "costs": {**RULES, "breaks": _BREAKS}},
        "sources": [asdict(s) for s in SOURCES],
        "counts": {"municipalities": len(munis), "sample": len(samples)},
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    dump = lambda obj: json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    (out_dir / "model.json").write_text(dump({"meta": meta, "municipalities": munis}), encoding="utf8")
    (out_dir / "sample.json").write_text(dump({"listings": samples}), encoding="utf8")
    old = out_dir / "data.json"
    if old.exists():
        old.unlink()
    return meta


def parity_cases(out: Path) -> int:
    """Invented test listings scored by Python, for the JS parity test (tests/parity.spec.ts)."""
    from datetime import timedelta
    index = build_index()
    scorer = Scorer(index, date.today())
    now = datetime.now(timezone.utc)
    base = dict(source="test", source_url="", title="Test", asking_price=300_000, lat=51.2, lon=4.4)
    cases = [
        dict(id="P1", property_type="house", nis="11002", living_area=150, plot_area=300, facades=2, epc="C", build_year=1998, zoning="residential", flood_p="A", flood_g="A"),
        dict(id="P2", property_type="house", nis="44021", living_area=None, plot_area=507, epc="D", zoning="residential", flood_p="B", flood_g="B",
             sale_type="public_sale", price_kind="minimum_bid", cost_pct=0.14, asking_price=195_000, deadline=now + timedelta(days=3)),
        dict(id="P3", property_type="apartment", nis="24062", living_area=85, epc="F", build_year=1965, zoning="residential", asking_price=180_000, flood_zone="rain"),
        dict(id="P4", property_type="land", nis="71072", plot_area=700, zoning="agricultural", asking_price=60_000),
        dict(id="P5", property_type="land", nis="12025", plot_area=650, zoning="residential", asking_price=220_000),
        dict(id="P6", property_type="other", nis="44021", living_area=900, asking_price=1_000_000, sale_type="public_sale", price_kind="minimum_bid"),
        dict(id="P7", property_type="apartment", nis="11002", living_area=60, epc=None, asking_price=120_000, location_precision="municipality",
             description="contact via WhatsApp"),
        dict(id="P8", property_type="house", nis="13040", living_area=190, plot_area=900, facades=4, epc="A", build_year=2020, asking_price=640_000, zoning=None),
        dict(id="P9", property_type="apartment", nis="24062", living_area=95, epc="B", ownership="bare", asking_price=150_000),
    ]
    out_rows = []
    for c in cases:
        l = Listing(**{**base, **c})
        r = scorer.score(l, now)
        d = l.to_dict()
        out_rows.append({"listing": d, "result": r.to_dict()})
    out.write_text(json.dumps({"now": now.isoformat(), "cases": out_rows}, ensure_ascii=False, indent=1), encoding="utf8")
    return len(out_rows)


# ---------------------------------------------------------------- live real listings (never written to disk)
LIVE_TTL_S = 36 * 3600
LIVE_NAMESPACE_ID = "06127cec40ed468eb65a3e840ae6e681"      # Workers KV namespace GOINGRATE_LIVE


def live_payload() -> dict:
    """Collect government-sale listings now, add map context, score them. Returns JSON-ready data."""
    from concurrent.futures import ThreadPoolExecutor
    from .adapters import government, vlaanderen
    now = datetime.now(timezone.utc)
    items, reports = government.extract_all(now)

    def context(l: Listing) -> None:
        try:
            z = vlaanderen.zoning_at(l.lat, l.lon)
            if z and l.zoning in (None, "other"):          # the map fills what the seller did not state
                l.zoning, l.zoning_name = z["class"], z["name"]
                l.zoning_source = {"GWP": "gewestplan"}.get(z["plan"], z["plan"])
        except Exception:
            pass
        try:
            hits = vlaanderen.flood_at(l.lat, l.lon)
            if hits:
                l.flood_zone = ",".join(hits)
        except Exception:
            pass

    with ThreadPoolExecutor(max_workers=4) as ex:
        list(ex.map(context, items))
    scorer = Scorer(build_index(), date.today())
    listings = [_listing_json(l, scorer.score(l, now)) for l in items]
    return {"fetched_at": now.isoformat(timespec="seconds"), "ttl_s": LIVE_TTL_S,
            "reports": [asdict(r) for r in reports], "listings": listings}


def push_live(payload: dict, app_dir: Path) -> None:
    """Put the payload into Workers KV with a 36-hour expiry via Wrangler; the temp file is deleted."""
    import subprocess
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        tmp = f.name
    try:
        cmd = ["npx", "wrangler", "kv", "key", "put", "live", f"--namespace-id={LIVE_NAMESPACE_ID}",
               f"--path={tmp}", f"--ttl={LIVE_TTL_S}", "--remote"]
        subprocess.run(cmd, cwd=app_dir, check=True, shell=os.name == "nt")
    finally:
        os.unlink(tmp)
