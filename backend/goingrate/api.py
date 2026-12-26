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
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

WORKER = Path(__file__).resolve().parents[2] / "worker"
LIVE_TTL_S = 36 * 3600            # real listings live only in memory, like the Worker's 36-hour cache
RISK_ORDER = {"low": 0, "medium": 1, "high": 2}
SUMMARY_FIELDS = ("id", "lat", "lon", "title", "property_type", "facades", "asking_price", "expected_price",
                  "score", "band", "strong", "risk_level", "confidence", "municipality", "sale_type",
                  "living_area", "plot_area", "epc", "is_sample", "source", "source_name", "status", "price_kind", "deadline", "also_on_sources")

app = FastAPI(title="Going Rate API", version="1.0.0",
              description="Deal scores for Flemish listings. Not investment advice. Listings are real public-sector sales (government, municipal, housing), loaded live.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"])


_live: dict = {"at": 0.0, "listings": [], "fetched_at": None, "reports": []}


def _model() -> dict:
    return json.loads((WORKER / "model.json").read_text(encoding="utf8"))


@lru_cache(maxsize=1)
def _static() -> dict:
    return _model()


def live_data() -> Optional[dict]:
    """The live value, shaped like the Worker's KV entry ({fetched_at, reports, listings}), or None when
    there is none. Collected on demand and kept only in memory (set GR_LIVE=0 to skip)."""
    import os
    import time
    if os.environ.get("GR_LIVE_FILE"):                    # tests: a fixture shaped like the KV value
        return json.loads(Path(os.environ["GR_LIVE_FILE"]).read_text(encoding="utf8"))
    if os.environ.get("GR_LIVE", "1") == "0":
        return None
    if time.time() - _live["at"] > LIVE_TTL_S:
        from dataclasses import asdict
        from datetime import date, datetime, timezone
        from .adapters import government
        from .pipeline import _listing_json, build_index
        from .scoring.score import Scorer
        now = datetime.now(timezone.utc)
        from .adapters.sources import extract_all_sources
        items, reports = extract_all_sources(now)
        scorer = Scorer(build_index(), date.today())
        _live.update(at=time.time(), listings=[_listing_json(l, scorer.score(l)) for l in items],
                     fetched_at=now.isoformat(timespec="seconds"), reports=[asdict(r) for r in reports])
    return {"fetched_at": _live["fetched_at"], "reports": _live["reports"], "listings": _live["listings"]}


def live_listings() -> list[dict]:
    live = live_data()
    return (live or {}).get("listings") or []


def _host(url) -> str:
    host = (urlparse(url).hostname or "") if isinstance(url, str) else ""
    return host[4:] if host.startswith("www.") else host


def _short(name) -> str:
    return str(name or "").split(" (")[0].split(" – ")[0].strip().lower()


def with_also_on_sources(listings: list[dict], sources: list[dict]) -> list[dict]:
    """Adds also_on_sources: the source ids of the other sites a merged listing is also on, from
    also_on[].source when given, else from the link's host or the source name (learnt from the listings
    themselves and the sources in meta, so a new source needs no change here). Same as worker/index.js."""
    hosts, names = {}, {}
    for s in sources:
        names.setdefault(_short(s.get("name")), s["id"])
    for l in listings:
        if l.get("source") and _host(l.get("source_url")):
            hosts.setdefault(_host(l["source_url"]), l["source"])
        if l.get("source") and l.get("source_name"):
            names[_short(l["source_name"])] = l["source"]
    out = []
    for l in listings:
        ids = []
        for a in l.get("also_on") or []:
            sid = a.get("source") or hosts.get(_host(a.get("source_url"))) or names.get(_short(a.get("source_name")))
            if sid and sid != l.get("source") and sid not in ids:
                ids.append(sid)
        out.append({**l, "also_on_sources": ids})
    return out


def bundle() -> dict:
    model = _static()
    live = live_data()
    listings = with_also_on_sources((live or {}).get("listings") or [], model["meta"].get("sources") or [])
    meta = {
        **model["meta"],
        "counts": {"municipalities": sum(m.get("map", True) for m in model["municipalities"]), "real": len(listings), "listings": len(listings)},
        "real_refreshed": (live or {}).get("fetched_at"),
        "live_status": "ok" if live else "empty",
        "etl": (live or {}).get("reports") or [],
    }
    return {"meta": meta, "municipalities": model["municipalities"], "listings": listings}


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


def from_source(l: dict, ids: set) -> bool:
    """A listing matches a source id when it comes from it (or is also listed there, for merged twins).
    Unknown ids match nothing; "real" and "sample" stay as aliases for the older real/sample switch."""
    if l.get("source") in ids or ("sample" if l.get("is_sample") else "real") in ids:
        return True
    return any(s in ids for s in l.get("also_on_sources") or [])


def matches(l: dict, types, min_price, max_price, min_area, max_area, min_discount, max_risk, bands, bbox,
            epc=None, sources=None) -> bool:
    area = l["plot_area"] if l["property_type"] == "land" else l["living_area"]
    if types and l["property_type"] not in types:
        return False
    if min_price is not None and l["asking_price"] < min_price:
        return False
    if max_price is not None and l["asking_price"] > max_price:
        return False
    if min_area is not None and area is not None and area < min_area:   # unknown area stays visible
        return False
    if max_area is not None and area is not None and area > max_area:
        return False
    if min_discount is not None and (l["score"] is None or l["band"] == "not_comparable" or l["score"] * 100 < min_discount):
        return False
    if max_risk and RISK_ORDER[l["risk_level"]] > RISK_ORDER[max_risk]:
        return False
    if bands and l["band"] not in bands:
        return False
    if epc and epc_key(l) not in epc:
        return False
    if sources and not from_source(l, sources):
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
             source: Optional[str] = Query(None, description="listing source ids, comma-separated (e.g. finimmoweb,vastgoedtransacties); unknown ids match nothing")) -> dict:
    types = set(type.split(",")) if type else None
    bands = set(band.split(",")) if band else None
    box = tuple(float(x) for x in bbox.split(",")) if bbox else None
    epcs = set(epc.split(",")) if epc else None
    if epcs and not epcs <= EPC_VALUES:
        raise HTTPException(400, "epc must be a list of A++, A+, A-G, none, land")
    # Only commas ("source=,") leaves an empty list: no filter, like the Worker.
    sources = {x.strip() for x in source.split(",") if x.strip()} if source else None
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
    """The municipalities of the map; the rest of Belgium (map: false) only has a detail page."""
    return [m for m in bundle()["municipalities"] if m.get("map", True)]


@app.get("/api/municipalities/{nis}")
def municipality(nis: str) -> dict:
    for m in bundle()["municipalities"]:
        if m["nis"] == nis:
            return m
    raise HTTPException(404, "municipality not found")
