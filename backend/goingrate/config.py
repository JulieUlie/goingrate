"""App-wide settings."""
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# Provinces on the map and in its listings (Statbel province codes). West-Vlaanderen (30000) is left
# out there on purpose (Julie, 27 Nov 2026). The scorer behind the extension covers all of Belgium
# since v25 (Julie, 26 Dec 2026): see geo.py.
INCLUDED_PROVINCES = {"10000", "20001", "40000", "70000"}
