import json

import pytest

from routelab.distance import (
    CacheMissError,
    CachedDistanceProvider,
    DistanceComputation,
    DistanceMatrix,
    EuclideanDistanceProvider,
    OSRMDistanceProvider,
    PolylineGeometryProvider,
    StraightLineGeometryProvider,
    load_computation,
    save_computation,
)
from routelab.domain import GeographicLocation

LOCS = [GeographicLocation(31.62 + k * 0.003, -8.0 + (k % 2) * 0.004, f"L{k}") for k in range(5)]


def test_euclidean_provider_symmetric_and_zero_diagonal():
    comp = EuclideanDistanceProvider().compute(LOCS)
    m = comp.matrix
    assert m.is_symmetric() and m.size == 5
    assert m.values[0, 1] == pytest.approx(LOCS[0].distance_to(LOCS[1]))
    assert isinstance(comp.geometry, StraightLineGeometryProvider)


def test_route_geometry_follows_chromosome_order():
    geom = StraightLineGeometryProvider(LOCS)
    g = geom.route_for_genes((3, 1, 2), 3)
    assert g.sequence == (0, 3, 1, 2, 4)
    stops = [g.coordinates[i] for i in g.stop_vertex_indices]
    assert stops == [LOCS[i].to_lonlat() for i in (0, 3, 1, 2, 4)]
    assert len(g.stop_vertex_indices) == 5
    assert g.cumulative_m[-1] == pytest.approx(sum(LOCS[a].distance_to(LOCS[b]) for a, b in
                                                   zip((0, 3, 1, 2), (3, 1, 2, 4))), rel=1e-6)


def _toy_polyline_provider():
    # road nodes 10-11-12-13 on a line; legs share segment 11-12 in opposite directions
    pts = {10: (0.0, 0.0), 11: (0.001, 0.0), 12: (0.002, 0.0), 13: (0.003, 0.0)}
    legs = {
        (0, 1): [pts[10], pts[11], pts[12]], (1, 2): [pts[12], pts[11]], (2, 3): [pts[11], pts[12], pts[13]],
        (0, 2): [pts[10], pts[11]], (2, 1): [pts[11], pts[12]], (1, 3): [pts[12], pts[13]],
    }
    edges = {
        (0, 1): [(10, 11), (11, 12)], (1, 2): [(12, 11)], (2, 3): [(11, 12), (12, 13)],
        (0, 2): [(10, 11)], (2, 1): [(11, 12)], (1, 3): [(12, 13)],
    }
    egeo = {(10, 11): [pts[10], pts[11]], (11, 12): [pts[11], pts[12]], (12, 13): [pts[12], pts[13]]}
    return PolylineGeometryProvider(legs, edges, egeo)


def test_repeated_road_segments_are_detected_not_double_visits():
    prov = _toy_polyline_provider()
    g = prov.route((0, 1, 2, 3))
    # road 11-12 is driven three times (->, <-, ->): repeated, though every employee is visited once
    assert len(g.repeated_segments) == 1
    assert g.repeated_length_m == pytest.approx(2 * LOCS[0].__class__(0, 0.001).distance_to(GeographicLocation(0, 0.002)),
                                                rel=1e-3)
    clean = prov.route((0, 2, 1, 3))
    assert clean.repeated_segments == ()
    # joint vertices are not duplicated
    assert len(clean.coordinates) == len(set(clean.coordinates))


def test_polyline_provider_serialisation_roundtrip():
    prov = _toy_polyline_provider()
    back = PolylineGeometryProvider.from_dict(json.loads(json.dumps(prov.to_dict())))
    a, b = prov.route((0, 1, 2, 3)), back.route((0, 1, 2, 3))
    assert a.stop_vertex_indices == b.stop_vertex_indices
    for p, q in zip(a.coordinates, b.coordinates):
        assert abs(p[0] - q[0]) < 1e-5 and abs(p[1] - q[1]) < 1e-5
    assert len(b.repeated_segments) == 1


def test_cached_provider_miss_then_hit(tmp_path):
    calls = {"n": 0}

    class Counting(EuclideanDistanceProvider):
        name = "road"  # pretend, to exercise the default key

        def compute(self, locations, labels=None):
            calls["n"] += 1
            comp = super().compute(locations, labels)
            comp.geometry = PolylineGeometryProvider(
                {(i, j): [locations[i].to_lonlat(), locations[j].to_lonlat()]
                 for i in range(len(locations)) for j in range(len(locations)) if i != j})
            return comp

    cached = CachedDistanceProvider(tmp_path, Counting())
    a = cached.compute(LOCS)
    b = cached.compute(LOCS)
    assert calls["n"] == 1 and b.from_cache and not a.from_cache
    assert b.matrix.fingerprint() == a.matrix.fingerprint()
    assert b.geometry.route((0, 1, 2, 3, 4)).stop_vertex_indices == a.geometry.route((0, 1, 2, 3, 4)).stop_vertex_indices
    # different points must never be served from the same cache entry
    moved = [*LOCS[:-1], GeographicLocation(31.7, -8.1)]
    cached.compute(moved)
    assert calls["n"] == 2


def test_cached_provider_offline_miss(tmp_path):
    with pytest.raises(CacheMissError):
        CachedDistanceProvider(tmp_path).compute(LOCS)


def test_save_load_computation(tmp_path):
    comp = EuclideanDistanceProvider().compute(LOCS)
    save_computation(comp, tmp_path / "c.json")
    back = load_computation(tmp_path / "c.json")
    assert back.matrix.fingerprint() == comp.matrix.fingerprint()


def test_osrm_provider_with_fake_server():
    calls = []

    def fake_get(url):
        calls.append(url)
        if "/table/" in url:
            n = len(LOCS)
            return {"code": "Ok", "distances": [[0 if i == j else 100 * (i + 1) + j for j in range(n)] for i in range(n)]}
        return {"code": "Ok", "routes": [{"geometry": {"coordinates": [[-8.0, 31.62], [-8.001, 31.621]]}}]}

    p = OSRMDistanceProvider("http://osrm.local", min_interval_s=0, http_get=fake_get)
    comp = p.compute(LOCS)
    assert len(calls) == 1 and "annotations=distance" in calls[0]
    assert not comp.matrix.is_symmetric()
    assert any("fastest" in n for n in comp.notes)
    comp.geometry.leg(0, 1)
    comp.geometry.leg(0, 1)  # cached: no second request
    assert len(calls) == 2


def test_osrm_unreachable_raises():
    def fake_get(url):
        return {"code": "Ok", "distances": [[0, None, 5], [1, 0, 1], [1, 1, 0]]}

    from routelab.distance import UnreachableLocationError

    with pytest.raises(UnreachableLocationError):
        OSRMDistanceProvider("http://x", min_interval_s=0, http_get=fake_get).compute(LOCS[:3])
