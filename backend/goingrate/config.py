"""App-wide settings."""
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# Provinces covered by the app (Statbel province codes). West-Vlaanderen (30000) is left
# out on purpose (Julie, 27 Nov 2026); add "30000" back to cover all of Flanders.
INCLUDED_PROVINCES = {"10000", "20001", "40000", "70000"}
