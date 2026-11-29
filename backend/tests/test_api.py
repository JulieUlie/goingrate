import json
import os

from pathlib import Path

# Unit tests never hit the government sites: serve the live-shaped test fixture instead.
os.environ["GR_LIVE_FILE"] = str(Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "live.json")

from fastapi.testclient import TestClient

from goingrate.api import app

client = TestClient(app)


def test_meta_has_disclaimer_and_sources():
    m = client.get("/api/meta").json()
    assert "not investment" in m["disclaimer"]
    assert any(s["id"] == "statbel" and s["access"] == "open" for s in m["sources"])
    assert not any(s["access"] == "sample" for s in m["sources"])
    assert "West-Vlaanderen" not in m["provinces"]


def test_filters_narrow_the_list():
    everything = client.get("/api/listings").json()["count"]
    cheap = client.get("/api/listings", params={"max_price": 200000}).json()
    assert 0 < cheap["count"] < everything
    assert all(i["asking_price"] <= 200000 for i in cheap["items"])
    deals = client.get("/api/listings", params={"min_discount": 10, "max_risk": "medium"}).json()["items"]
    assert all(i["score"] >= 0.10 and i["risk_level"] != "high" for i in deals)
    land = client.get("/api/listings", params={"type": "land"}).json()["items"]
    assert land and all(i["property_type"] == "land" for i in land)


def test_every_listing_under_the_going_rate_carries_flags():
    for item in client.get("/api/listings", params={"band": "under"}).json()["items"]:
        assert item["flag_count"] > 0


def test_detail_and_404():
    first = client.get("/api/listings").json()["items"][0]
    detail = client.get(f"/api/listings/{first['id']}").json()
    assert detail["costs"]["scenarios"] and "explanation" in detail
    assert client.get("/api/listings/NOPE").status_code == 404


def test_epc_filter_keeps_good_labels_and_land():
    items = client.get("/api/listings", params={"epc": "A,B,land", "min_area": 55}).json()["items"]
    assert items
    for i in items:
        assert i["property_type"] == "land" or i["epc"] in ("A", "B")
        assert i["area"] >= 55
    assert client.get("/api/listings", params={"epc": "Z"}).status_code == 400


def test_source_filter_takes_source_ids():
    everything = client.get("/api/listings").json()["items"]
    assert all(isinstance(i["source"], str) for i in everything)
    on = lambda i, ids: i["source"] in ids or any(s in ids for s in i["also_on_sources"])
    fi = client.get("/api/listings", params={"source": "finimmoweb"}).json()
    assert fi["count"] == sum(1 for i in everything if on(i, {"finimmoweb"})) > 0
    assert all(on(i, {"finimmoweb"}) for i in fi["items"])
    gov = client.get("/api/listings", params={"source": "finimmoweb,vastgoedtransacties"}).json()
    assert gov["count"] == sum(1 for i in everything if on(i, {"finimmoweb", "vastgoedtransacties"}))
    unknown = client.get("/api/listings", params={"source": "no-such-source"})
    assert unknown.status_code == 200 and unknown.json()["count"] == 0


FIXTURE = json.loads(Path(os.environ["GR_LIVE_FILE"]).read_text(encoding="utf8"))


def test_meta_matches_the_worker_shape():
    m = client.get("/api/meta").json()
    n = len(FIXTURE["listings"])
    assert m["counts"]["real"] == n and m["counts"]["listings"] == n
    assert m["counts"]["municipalities"] == len(client.get("/api/municipalities").json())
    assert m["real_refreshed"] == FIXTURE["fetched_at"]
    assert m["live_status"] == "ok"
    assert m["etl"] == FIXTURE["reports"]


def test_meta_without_live_data_is_empty(monkeypatch):
    monkeypatch.delenv("GR_LIVE_FILE")
    monkeypatch.setenv("GR_LIVE", "0")
    m = client.get("/api/meta").json()
    assert m["live_status"] == "empty" and m["real_refreshed"] is None and m["etl"] == []
    assert m["counts"]["real"] == 0 and m["counts"]["listings"] == 0
    assert client.get("/api/listings").json()["count"] == 0


def test_only_commas_in_source_is_no_filter():
    everything = client.get("/api/listings").json()["count"]
    for q in (",", " , ,", ""):
        assert client.get("/api/listings", params={"source": q}).json()["count"] == everything


def test_merged_listing_counts_for_both_sources():
    twin = next(i for i in client.get("/api/listings").json()["items"] if i["id"] == "VT-tweeling")
    assert twin["source"] == "vastgoedtransacties" and twin["also_on_sources"] == ["finimmoweb"]
    for src in ("finimmoweb", "vastgoedtransacties"):
        ids = [i["id"] for i in client.get("/api/listings", params={"source": src}).json()["items"]]
        assert "VT-tweeling" in ids
    assert "VT-tweeling" not in [i["id"] for i in client.get("/api/listings", params={"source": "test"}).json()["items"]]
    others = [i for i in client.get("/api/listings").json()["items"] if not i["also_on_sources"]]
    assert len(others) == len(FIXTURE["listings"]) - 1
    assert client.get("/api/listings/VT-tweeling").json()["also_on_sources"] == ["finimmoweb"]
