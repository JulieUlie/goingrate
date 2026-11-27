"""Statbel: sales of real estate by nature of the deed (notarial data).

Dataset: "Verkopen vastgoed volgens aard in de verkoopsakte - Belgie"
https://statbel.fgov.be/nl/open-data/verkopen-vastgoed-volgens-aard-de-verkoopsakte-belgie
Licence: CC BY 4.0. Attribution: "Source: Statbel (Directorate-General Statistics -
Statistics Belgium)". We filter the file to Flanders and keep only the columns we use.

The file gives the number of sales and the 25th/50th/75th percentile of the total price per
municipality, type and period. There is no price per m2 and no building land. Medians are
left empty when fewer than 16 sales had a valid price.
"""
from __future__ import annotations

import csv
import io
import urllib.request
import zipfile
from pathlib import Path
from typing import Iterable

from ..config import INCLUDED_PROVINCES
from ..models import PriceStat
from .vlaanderen import USER_AGENT

URL = "https://statbel.fgov.be/sites/default/files/files/opendata/immo/vastgoed_2010_9999.zip"
TYPES = {
    "Huizen met 2 of 3 gevels": "house_23",
    "Huizen met 4 of meer gevels": "house_4",
    "Alle huizen": "house",
    "Appartementen": "apartment",
}
FIRST_YEAR = 2022            # enough history for trends; keeps the extract small
CSV_FIELDS = ["nis", "key", "period", "n", "median"]


def _province(nis: str) -> str:
    return {"1": "10000", "3": "30000", "4": "40000", "7": "70000"}.get(nis[0], "20001")


def is_flemish_municipality(nis: str) -> bool:
    return nis[0] in "1347" or nis[:2] in ("23", "24")


def _key(type_nl: str) -> str | None:
    for prefix, key in TYPES.items():
        if type_nl.startswith(prefix):
            return key
    return None


def parse(lines: Iterable[str]) -> list[PriceStat]:
    out = []
    for r in csv.DictReader(lines, delimiter="|"):
        level, nis = r["CD_niveau_refnis"], r["CD_REFNIS"]
        if int(r["CD_YEAR"]) < FIRST_YEAR:
            continue
        if not ((level == "5" and is_flemish_municipality(nis) and _province(nis) in INCLUDED_PROVINCES)
                or (level == "3" and nis in INCLUDED_PROVINCES)):
            continue
        key = _key(r["CD_TYPE_NL"])
        if key is None or r["CD_CLASS_SURFACE"].split(" ")[0] != "totaal":
            continue
        p = r["CD_PERIOD"]
        period = f"{r['CD_YEAR']}{p}" if p != "Y" else f"{r['CD_YEAR']}Y"
        median = float(r["MS_P_50_median"]) if r["MS_P_50_median"] else None
        out.append(PriceStat(nis, key, period, int(r["MS_TOTAL_TRANSACTIONS"] or 0), median))
    return out


def download_and_extract(out_csv: Path) -> int:
    req = urllib.request.Request(URL, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=180) as r:
        raw = r.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        name = next(n for n in z.namelist() if n.endswith(".txt"))
        text = z.read(name).decode("latin-1")
    stats = parse(io.StringIO(text))
    write_csv(stats, out_csv)
    return len(stats)


def write_csv(stats: list[PriceStat], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf8") as f:
        w = csv.writer(f)
        w.writerow(CSV_FIELDS)
        for s in stats:
            w.writerow([s.nis, s.key, s.period, s.n, "" if s.median is None else int(s.median)])


def read_csv(path: Path) -> list[PriceStat]:
    with path.open(encoding="utf8") as f:
        return [PriceStat(r["nis"], r["key"], r["period"], int(r["n"]), float(r["median"]) if r["median"] else None)
                for r in csv.DictReader(f)]
