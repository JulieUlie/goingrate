"""FastAPI app: the same read API as the Cloudflare Worker, for local use.

Run: python -m goingrate.cli serve   (http://127.0.0.1:8132/docs)
Production runs worker/index.js on Cloudflare: worker/model.json (Statbel going rates) plus the live
government listings in Workers KV (36-hour expiry) and /api/score. Here the live listings are collected
on demand and kept in memory only.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

WORKER = Path(__file__).resolve().parents[2] / "worker"
LIVE_TTL_S = 36 * 3600            # real listings live only in memory, like the Worker's 36-hour cache
RISK_ORDER = {"low": 0, "medium": 1, "high": 2}
SUMMARY_FIELDS = ("id", "lat", "lon", "title", "property_type", "facades", "asking_price", "expected_price",
                  "score", "band", "strong", "risk_level", "confidence", "municipality", "sale_type",
                  "living_area", "plot_area", "epc", "is_sample", "source_name", "status", "price_kind", "deadline")

app = FastAPI(title="Going Rate API", version="1.0.0",
              description="Deal scores for Flemish listings. Not investment advice. Listings are real government sales, loaded live.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"])


_live: dict = {"at": 0.0, "listings": []}


def _model() -> dict:
    return json.loads((WORKER / "model.json").read_text(encoding="utf8"))


@lru_cache(maxsize=1)
def _static() -> dict:
    return _model()


def live_listings() -> list[dict]:
    """Real government listings, collected on demand and kept only in memory (set GR_LIVE=0 to skip)."""
    import os
    import time
    if os.environ.get("GR_LIVE_FILE"):                    # tests: a fixture shaped like the KV value
        return json.loads(Path(os.environ["GR_LIVE_FILE"]).read_text(encoding="utf8"))["listings"]
    if os.environ.get("GR_LIVE", "1") == "0":
        return []
    if time.time() - _live["at"] > LIVE_TTL_S:
        from .adapters import government
        from .pipeline import _listing_json, build_index
        from .scoring.score import Scorer
        from datetime import date
        items, _ = government.extract_all()
        scorer = Scorer(build_index(), date.today())
        _live.update(at=time.time(), listings=[_listing_json(l, scorer.score(l)) for l in items])
    return _live["listings"]


def bundle() -> dict:
    model = _static()
    return {"meta": model["meta"], "municipalities": model["municipalities"], "listings": live_listings()}


def summary(l: dict) -> dict:
    s = {k: l.get(k) for k in SUMMARY_FIELDS}
    s["area"] = l["plot_area"] if l["property_type"] == "land" else l["living_area"]
    s["flags"] = [f["title"] for f in l["flags"] if f["level"] in ("high", "medium")][:3]
    s["flag_count"] = len(l["flags"])
    return s


EPC_VALUES = {"A++", "A+", "A", "B", "C", "D", "E", "F", "G", "none", "land"}


def epc_key(l: dict) -> str:
    """Building land needs no EPC; homes without a label count as 'none'."""
    return "land" if l["property_type"] == "land" else (l["epc"] or "none")


def matches(l: dict, types, min_price, max_price, min_area, max_area, min_discount, max_risk, bands, bbox,
            epc=None, sources=None) -> bool:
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
    if sources and ("sample" if l["is_sample"] else "real") not in sources:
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
             epc: Optional[str] = Query(None, description="EPC labels A++ to G, 'none' (no label) and/or 'land'"),
             source: Optional[str] = Query(None, description="real and/or sample")) -> dict:
    types = set(type.split(",")) if type else None
    bands = set(band.split(",")) if band else None
    box = tuple(float(x) for x in bbox.split(",")) if bbox else None
    epcs = set(epc.split(",")) if epc else None
    if epcs and not epcs <= EPC_VALUES:
        raise HTTPException(400, "epc must be a list of A++, A+, A-G, none, land")
    sources = set(source.split(",")) if source else None
    if sources and not sources <= {"real", "sample"}:
        raise HTTPException(400, "source must be real and/or sample")
    items = [summary(l) for l in bundle()["listings"]
             if matches(l, types, min_price, max_price, min_area, max_area, min_discount, max_risk, bands, box, epcs, sources)]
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
