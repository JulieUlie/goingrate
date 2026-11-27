"""FastAPI app: the same read API as the Cloudflare Worker, served from the scored data.

Run: python -m goingrate.cli serve   (http://127.0.0.1:8132/docs)
The production demo runs the identical API in worker/index.js on the exported data.json.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

DATA = Path(__file__).resolve().parents[2] / "worker" / "data.json"
RISK_ORDER = {"low": 0, "medium": 1, "high": 2}
SUMMARY_FIELDS = ("id", "lat", "lon", "title", "property_type", "facades", "asking_price", "expected_price",
                  "score", "band", "strong", "risk_level", "confidence", "municipality", "sale_type",
                  "living_area", "plot_area", "epc")

app = FastAPI(title="Going Rate API", version="1.0.0",
              description="Deal scores for Flemish listings. Not investment advice. Listings are sample data.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"])


@lru_cache(maxsize=1)
def bundle() -> dict:
    return json.loads(DATA.read_text(encoding="utf8"))


def summary(l: dict) -> dict:
    s = {k: l.get(k) for k in SUMMARY_FIELDS}
    s["area"] = l["plot_area"] if l["property_type"] == "land" else l["living_area"]
    s["flags"] = [f["title"] for f in l["flags"] if f["level"] in ("high", "medium")][:3]
    s["flag_count"] = len(l["flags"])
    return s


EPC_VALUES = {"A", "B", "C", "D", "E", "F", "none", "land"}


def epc_key(l: dict) -> str:
    """Building land needs no EPC; homes without a label count as 'none'."""
    return "land" if l["property_type"] == "land" else (l["epc"] or "none")


def matches(l: dict, types, min_price, max_price, min_area, max_area, min_discount, max_risk, bands, bbox,
            epc=None) -> bool:
    area = l["plot_area"] if l["property_type"] == "land" else l["living_area"]
    if types and l["property_type"] not in types:
        return False
    if min_price is not None and l["asking_price"] < min_price:
        return False
    if max_price is not None and l["asking_price"] > max_price:
        return False
    if min_area is not None and (area or 0) < min_area:
        return False
    if max_area is not None and (area or 0) > max_area:
        return False
    if min_discount is not None and (l["score"] is None or l["band"] == "not_comparable" or l["score"] * 100 < min_discount):
        return False
    if max_risk and RISK_ORDER[l["risk_level"]] > RISK_ORDER[max_risk]:
        return False
    if bands and l["band"] not in bands:
        return False
    if epc and epc_key(l) not in epc:
        return False
    if bbox:
        w, s, e, n = bbox
        if not (w <= l["lon"] <= e and s <= l["lat"] <= n):
            return False
    return True


@app.get("/api/meta")
def meta() -> dict:
    return bundle()["meta"]


@app.get("/api/listings")
def listings(type: Optional[str] = None, min_price: Optional[float] = None, max_price: Optional[float] = None,
             min_area: Optional[float] = None, max_area: Optional[float] = None,
             min_discount: Optional[float] = Query(None, description="minimum % under the going rate"),
             max_risk: Optional[str] = Query(None, pattern="^(low|medium|high)$"),
             band: Optional[str] = None, bbox: Optional[str] = Query(None, description="west,south,east,north"),
             epc: Optional[str] = Query(None, description="EPC labels A-F, 'none' (no label) and/or 'land'")) -> dict:
    types = set(type.split(",")) if type else None
    bands = set(band.split(",")) if band else None
    box = tuple(float(x) for x in bbox.split(",")) if bbox else None
    epcs = set(epc.split(",")) if epc else None
    if epcs and not epcs <= EPC_VALUES:
        raise HTTPException(400, "epc must be a list of A-F, none, land")
    items = [summary(l) for l in bundle()["listings"]
             if matches(l, types, min_price, max_price, min_area, max_area, min_discount, max_risk, bands, box, epcs)]
    return {"count": len(items), "items": items}


@app.get("/api/listings/{listing_id}")
def listing(listing_id: str) -> dict:
    for l in bundle()["listings"]:
        if l["id"] == listing_id:
            return l
    raise HTTPException(404, "listing not found")


@app.get("/api/municipalities")
def municipalities() -> list[dict]:
    return bundle()["municipalities"]


@app.get("/api/municipalities/{nis}")
def municipality(nis: str) -> dict:
    for m in bundle()["municipalities"]:
        if m["nis"] == nis:
            return m
    raise HTTPException(404, "municipality not found")
