"""extract_all_sources: failure isolation and cross-source dedupe (no network, invented listings)."""
from datetime import datetime, timezone

from goingrate.adapters import registry, sources
from goingrate.adapters.government import EtlReport
from goingrate.models import Listing

NOW = datetime(2026, 11, 29, 10, tzinfo=timezone.utc)


def mk(id, source, price, lat=51.1262, lon=4.3412, **kw):
    return Listing(id=id, source=source, source_url=f"https://example.test/{source}/{id}", title="Test",
                   property_type=kw.pop("property_type", "land"), asking_price=price, nis="11037", lat=lat, lon=lon,
                   source_name=source.title(), **kw)


def fake(source, items):
    def run(now):
        assert now == NOW
        rep = EtlReport(source, seen=len(items), kept=len(items))
        return list(items), rep
    return run


def broken(now):
    raise ConnectionError("site down")


def test_one_failing_source_does_not_stop_the_others():
    out, reps = sources.extract_all_sources(NOW, [
        ("a", fake("a", [mk("A1", "a", 100_000)])),
        ("b", broken),
        ("c", fake("c", [mk("C1", "c", 500_000, lat=51.2)])),
    ])
    assert [l.id for l in out] == ["A1", "C1"] or sorted(l.id for l in out) == ["A1", "C1"]
    assert [r.source for r in reps] == ["a", "b", "c"]
    assert reps[1].failed == 1 and reps[1].kept == 0 and "site down" in reps[1].error
    assert reps[0].error is None and reps[2].failed == 0


def test_same_property_on_two_sources_merges_and_richer_record_wins():
    poor = mk("X1", "regie", 200_000)
    rich = mk("Y1", "agvespa", 190_000, lat=51.1270, plot_area=500, zoning="residential", epc=None)
    other = mk("Z1", "sogent", 400_000)                                    # same spot, price too far apart
    out, reps = sources.extract_all_sources(NOW, [("regie", fake("regie", [poor])),
                                                  ("agvespa", fake("agvespa", [rich])),
                                                  ("sogent", fake("sogent", [other]))])
    assert sorted(l.id for l in out) == ["Y1", "Z1"]
    kept = next(l for l in out if l.id == "Y1")
    assert kept.also_on == [{"source_name": poor.source_name, "source_url": poor.source_url}]
    assert {r.source: r.merged for r in reps} == {"regie": 1, "agvespa": 0, "sogent": 0}


def test_lots_of_one_source_are_never_merged():
    lots = [mk(f"IG-x-lot{i}", "igean", 95_000 + i * 1000, plot_area=400, price_kind="regulated") for i in range(4)]
    out, reps = sources.extract_all_sources(NOW, [("igean", fake("igean", lots))])
    assert len(out) == 4 and reps[0].merged == 0


def test_every_extractor_is_registered_as_an_open_source():
    ids = {s.id: s for s in registry.SOURCES}
    for source, _ in sources.EXTRACTORS:
        assert ids[source].access == "open"
    assert {ids[s].kind for s in ("agvespa", "sogent")} == {"municipal"}
    assert {ids[s].kind for s in ("igean", "woonhaven")} == {"housing"}
    assert ids["regie"].kind == "government"
