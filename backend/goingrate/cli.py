"""Command line: python -m goingrate.cli <command>

  fetch-statbel          download the Statbel file and write data/statbel_sales.csv
  fetch-municipalities   download VRBG2025 boundaries and write data/municipalities.*
  build-context          look up zoning and flood maps for the sample listings (network)
  export [out_dir]       score everything and write data.json for the web app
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
    elif cmd == "export":
        from .pipeline import export
        out = Path(argv[1]) if len(argv) > 1 else ROOT / "worker"
        meta = export(out)
        shutil.copyfile(DATA_DIR / "municipalities.geojson", ROOT / "site" / "data" / "municipalities.geojson")
        print("exported", meta["counts"], "to", out)
    elif cmd == "serve":
        import uvicorn
        uvicorn.run("goingrate.api:app", host="127.0.0.1", port=8132)
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
