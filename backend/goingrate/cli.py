"""Command line: python -m goingrate.cli <command>

  fetch-statbel          download the Statbel file and write data/statbel_sales.csv
  fetch-municipalities   download VRBG2025 boundaries and write data/municipalities.*
  fetch-rest             write data/municipalities_rest.json (West-Vlaanderen, Brussels, Wallonia; scoring only)
  etl                    try the Python reference collector for real listings (prints, stores nothing)
  export [out_dir]       write worker/model.json (Statbel going rates and settings; no listings)
  test-fixture           write tests/fixtures/live.json: synthetic, live-shaped test listings (tests only)
  live-push              collect real listings now, score them and put them in Workers KV for 36 h (network)
  serve                  run the FastAPI app on http://127.0.0.1:8132
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

from .config import DATA_DIR

ROOT = Path(__file__).resolve().parents[2]          # apps/goingrate


def main(argv: list[str]) -> int:
    cmd = argv[0] if argv else "help"
    if cmd == "fetch-statbel":
        from .adapters import statbel
        print("cells:", statbel.download_and_extract(DATA_DIR / "statbel_sales.csv"))
    elif cmd == "fetch-municipalities":
        from .adapters import vlaanderen
        print("municipalities:", vlaanderen.fetch_municipalities(DATA_DIR))
    elif cmd == "fetch-rest":
        from .adapters import belgium
        print("municipalities:", belgium.fetch_rest(DATA_DIR / "municipalities_rest.json"))
    elif cmd == "etl":
        from .adapters.sources import extract_all_sources        # prints only; nothing written to disk
        items, reports = extract_all_sources()
        for r in reports:
            print(r)
        for l in items:
            print(l.id, l.source, l.property_type, l.price_kind, l.asking_price, l.nis, l.title)
    elif cmd == "export":
        from .pipeline import export
        out = Path(argv[1]) if len(argv) > 1 else ROOT / "worker"
        meta = export(out)
        shutil.copyfile(DATA_DIR / "municipalities.geojson", ROOT / "site" / "data" / "municipalities.geojson")
        print("exported", meta["counts"], "to", out)
        from .pipeline import parity_cases
        print("parity cases:", parity_cases(ROOT / "tests" / "fixtures" / "parity.json"))
    elif cmd == "live-push":
        from .pipeline import live_payload, push_live
        payload = live_payload()
        for r in payload["reports"]:
            print(r)
        print("real listings:", len(payload["listings"]))
        push_live(payload, ROOT)
        print("pushed to Workers KV (expires in 36 h); nothing written to disk")
    elif cmd == "test-fixture":
        # Live-shaped KV value built from the two synthetic test pages (no network), for local tests.
        import json
        from datetime import date, datetime, timedelta, timezone
        from .adapters import government
        from .pipeline import _listing_json, build_index
        from .scoring.score import Scorer
        fx = ROOT / "backend" / "tests" / "fixtures"
        now = datetime(2026, 11, 27, 10, tzinfo=timezone.utc)
        government.geocode = lambda address: (51.3840, 4.4740)            # Kalmthout centre, fictitious address
        a = government.parse_finimmoweb("https://www.finimmoweb.be/nl/aanbod/voorbeeld",
                                        (fx / "finimmoweb_synthetic.html").read_text(encoding="utf8"), now)
        b = government.parse_vastgoed("https://vastgoedtransacties.be/gebouwen_te_koop/voorbeeld/",
                                      (fx / "vastgoed_synthetic.html").read_text(encoding="utf8"), now)
        scorer = Scorer(build_index(), date.today())
        rows = []
        for l in (a, b):
            government._place(l)
            l.deadline = datetime.now(timezone.utc) + timedelta(days=10)      # keep the fixture "open"
            rows.append(_listing_json(l, scorer.score(l)))
        # Fictitious test listings (fake addresses at town centres) so UI tests have every band.
        from .geo import MUNICIPALITIES
        from .models import Listing
        specs = [  # nis, type, living, plot, facades, epc, year, price factor vs going rate, kind
            ("11002", "apartment", 85, None, None, "A", 2018, 0.80, "asking"),
            ("11002", "apartment", 70, None, None, "B", 2010, 1.00, "asking"),
            ("44021", "house", 150, 300, 2, "B", 2005, 1.25, "asking"),
            ("44021", "apartment", 95, None, None, "C", 1995, 0.85, "asking"),
            ("24062", "house", 190, 800, 4, "A", 2020, 0.95, "asking"),
            ("12025", "house", 130, 220, 2, "E", 1965, 0.70, "asking"),
            ("13040", "apartment", 60, None, None, None, 1980, 1.05, "asking"),
            ("71072", "land", None, 650, None, None, None, None, "asking"),
            ("23088", "house", 140, 250, 3, "F", 1930, 0.60, "minimum_bid"),
            ("41002", "apartment", 50, None, None, "B", 2015, 0.98, "asking"),
        ]
        for i, (nis, ptype, liv, plot, fac, epc, year, factor, kind) in enumerate(specs, start=1):
            m = MUNICIPALITIES[nis]
            l = Listing(id=f"T{i:02d}", source="test", source_url=f"https://example.org/test/T{i:02d}",
                        source_name="Test fixture (fictitious)", title=f"Test listing {i}", property_type=ptype,
                        asking_price=1, nis=nis, lat=m.lat + 0.002 * i, lon=m.lon, living_area=liv, plot_area=plot,
                        facades=fac, epc=epc, build_year=year, zoning="residential", flood_p="A",
                        sale_type="public_sale" if kind == "minimum_bid" else "private", price_kind=kind,
                        address=f"Teststraat {i}, {m.name}")
            going = scorer.score(l).expected_price
            l.asking_price = round((going or 150_000) * (factor or 1) / 1000) * 1000
            rows.append(_listing_json(l, scorer.score(l)))
        out = ROOT / "tests" / "fixtures" / "live.json"
        out.write_text(json.dumps({"fetched_at": now.isoformat(), "ttl_s": 129600, "reports": [], "listings": rows},
                                  ensure_ascii=False), encoding="utf8")
        print("wrote", out)
    elif cmd == "serve":
        import uvicorn
        uvicorn.run("goingrate.api:app", host="127.0.0.1", port=8132)
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
