"""Command line: python -m goingrate.cli <command>

  fetch-statbel          download the Statbel file and write data/statbel_sales.csv
  fetch-municipalities   download VRBG2025 boundaries and write data/municipalities.*
  build-context          look up zoning and flood maps for the sample listings (network)
  etl                    try the Python reference collector for real listings (prints, stores nothing)
  export [out_dir]       write worker/model.json (going rates, settings) and worker/sample.json (demo listings)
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
    elif cmd == "build-context":
        from .adapters import sample
        from .pipeline import build_index
        print("looked up:", sample.build_context(build_index()))
    elif cmd == "etl":
        from .adapters import government
        items, reports = government.extract_all()
        for r in reports:
            print(r)
        for l in items:
            print(l.id, l.property_type, l.asking_price, l.title)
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
        # Live-shaped KV value built from the two saved test pages (no network), for local tests.
        import json
        from datetime import date, datetime, timedelta, timezone
        from .adapters import government
        from .pipeline import _listing_json, build_index
        from .scoring.score import Scorer
        fx = ROOT / "backend" / "tests" / "fixtures"
        now = datetime(2026, 11, 27, 10, tzinfo=timezone.utc)
        government.geocode = lambda address: (51.3963, 4.4710)            # town centre area, fictitious address
        a = government.parse_finimmoweb("https://www.finimmoweb.be/nl/aanbod/deinze_nevele_voorbeeldstraat_1_bus_101",
                                        (fx / "finimmoweb_deinze.html").read_text(encoding="utf8"), now)
        b = government.parse_vastgoed("https://vastgoedtransacties.be/gebouwen_te_koop/woning-te-2920-kalmthout-voorbeelddreef-1/",
                                      (fx / "vastgoed_kalmthout.html").read_text(encoding="utf8"), now)
        scorer = Scorer(build_index(), date.today())
        rows = []
        for l in (a, b):
            government._place(l)
            l.deadline = datetime.now(timezone.utc) + timedelta(days=10)      # keep the fixture "open"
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
