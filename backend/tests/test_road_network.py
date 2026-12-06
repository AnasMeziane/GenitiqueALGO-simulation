"""Tests on the real bundled Marrakech OSM graph and on hand-built graphs."""

import networkx as nx
import numpy as np
import pytest

from routelab.distance import (
    LocationTooFarFromRoadError,
    RoadNetwork,
    RoadNetworkDistanceProvider,
    UnreachableLocationError,
)
from routelab.domain import GeographicLocation
from routelab.scenarios import ScenarioGenerator


def line_graph(oneway: bool) -> nx.MultiDiGraph:
    g = nx.MultiDiGraph(crs="epsg:4326")
    for n, x in enumerate([0.0, 0.001, 0.002, 0.003]):
        g.add_node(n, x=-8.0 + x, y=31.6)
    for u in range(3):
        g.add_edge(u, u + 1, length=100.0)
        if not oneway:
            g.add_edge(u + 1, u, length=100.0)
    if oneway:
        # long way back around a block
        g.add_node(9, x=-7.9985, y=31.601)
        g.add_edge(3, 9, length=250.0)
        g.add_edge(9, 0, length=250.0)
    return g


def test_one_way_streets_make_matrix_asymmetric():
    net = RoadNetwork(line_graph(oneway=True), strongly_connected_only=True)
    locs = [GeographicLocation(31.6, -8.0), GeographicLocation(31.6, -7.999), GeographicLocation(31.6, -7.997)]
    m = RoadNetworkDistanceProvider(net).compute(locs).matrix
    assert m.values[0, 1] == 100 and m.values[1, 0] == 200 + 500
    assert not m.is_symmetric()


def test_disconnected_locations_are_reported():
    g = line_graph(oneway=False)
    g.add_node(50, x=-7.996, y=31.6)
    g.add_node(51, x=-7.9955, y=31.6)
    g.add_edge(50, 51, length=40.0)
    g.add_edge(51, 50, length=40.0)
    net = RoadNetwork(g, strongly_connected_only=False)
    locs = [GeographicLocation(31.6, -8.0), GeographicLocation(31.6, -7.996), GeographicLocation(31.6, -7.997)]
    with pytest.raises(UnreachableLocationError):
        RoadNetworkDistanceProvider(net).compute(locs)


def test_strongly_connected_restriction_avoids_islands():
    g = line_graph(oneway=False)
    g.add_node(50, x=-7.996, y=31.6)
    g.add_edge(3, 50, length=40.0)  # dead-end one-way: you can enter but never leave
    net = RoadNetwork(g, strongly_connected_only=True)
    assert 50 not in net.graph
    assert net.snap(GeographicLocation(31.6, -7.996)).node == 3


def test_far_location_rejected():
    net = RoadNetwork(line_graph(oneway=False))
    with pytest.raises(LocationTooFarFromRoadError):
        RoadNetworkDistanceProvider(net, max_snap_distance_m=50).compute(
            [GeographicLocation(31.6, -8.0), GeographicLocation(31.7, -8.0), GeographicLocation(31.6, -7.997)])


@pytest.mark.slow
def test_real_marrakech_matrix_and_geometry_consistency(marrakech_network):
    gen = ScenarioGenerator(123)
    pts = gen.random_road_points(marrakech_network, 6)
    comp = RoadNetworkDistanceProvider(marrakech_network).compute(pts)
    m = comp.matrix
    assert np.all(np.isfinite(m.values))
    assert m.asymmetry_ratio() > 0  # Marrakech has one-way streets
    genes = (3, 1, 4, 2)
    seq = (0, *genes, 5)
    g = comp.geometry.route(seq)
    # every stop vertex sits exactly on its snapped road node
    for idx, vi in zip(seq, g.stop_vertex_indices):
        snapped = comp.snapped[idx].snapped
        lon, lat = g.coordinates[vi]
        assert abs(lon - snapped.lon) < 1e-6 and abs(lat - snapped.lat) < 1e-6
    # the drawn polyline has the same length as the matrix says (edge lengths come from these geometries)
    assert g.length_m == pytest.approx(m.route_length(genes), rel=0.02)
    for a, b in zip(seq[:-1], seq[1:]):
        leg = comp.geometry.leg(a, b)
        from routelab.distance.geometry import _cumulative

        assert _cumulative(leg)[-1] == pytest.approx(m.values[a, b], rel=0.02, abs=5)


@pytest.mark.slow
def test_snapping_on_real_graph(marrakech_network):
    loc = GeographicLocation(31.6295, -8.0080)
    s = marrakech_network.snap(loc)
    assert s.snap_distance_m < 200
    assert s.node in marrakech_network.graph
    w, so, e, n = marrakech_network.bounds
    assert w < loc.lon < e and so < loc.lat < n


@pytest.mark.slow
def test_preload_loads_only_bundled_graphs(monkeypatch):
    """Startup preloading parses offline graphs and never triggers a download."""
    from routelab.config import Settings
    from routelab.scenarios.service import ScenarioService

    def no_download(*a, **k):
        raise AssertionError("preload must never download")

    monkeypatch.setattr(RoadNetwork, "from_bbox", classmethod(lambda cls, *a, **k: no_download()))
    service = ScenarioService(Settings(allow_osm_download=False))
    service.preload_offline_networks()
    offline = {c for c, cfg in service.cities().items() if cfg.get("graph")}
    assert offline and set(service._networks) == offline
