import math

import pytest

from routelab.distance import polyline
from routelab.domain import Bus, Employee, GeographicLocation, Route, RoutingProblem, haversine_m


def test_location_validation():
    with pytest.raises(ValueError):
        GeographicLocation(91, 0)
    with pytest.raises(ValueError):
        GeographicLocation(0, 181)
    with pytest.raises(ValueError):
        GeographicLocation(math.nan, 0)


def test_lonlat_conversion_roundtrip():
    loc = GeographicLocation(31.63, -8.0, "x")
    lon, lat = loc.to_lonlat()
    assert (lon, lat) == (-8.0, 31.63)  # GeoJSON order is lon, lat
    assert GeographicLocation.from_lonlat(lon, lat) == GeographicLocation(31.63, -8.0)


def test_haversine_known_distance():
    # 1 degree of latitude ~ 111.2 km
    assert haversine_m(0, 0, 1, 0) == pytest.approx(111_195, rel=1e-3)
    assert haversine_m(31.6, -8.0, 31.6, -8.0) == 0


def test_polyline_roundtrip_precision():
    coords = [(-8.00123, 31.63456), (-8.0, 31.6), (-7.98765, 31.65432), (-7.98765, 31.65432)]
    back = polyline.decode(polyline.encode(coords))
    assert len(back) == len(coords)
    for (a, b), (c, d) in zip(coords, back):
        assert abs(a - c) < 1e-5 and abs(b - d) < 1e-5


def test_polyline_known_google_example():
    # Example from Google's documentation (lat,lng order inside the string)
    pts = [(-120.2, 38.5), (-120.95, 40.7), (-126.453, 43.252)]
    assert polyline.encode(pts) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"


def test_problem_index_convention_and_validation():
    s, c = GeographicLocation(31.6, -8.0), GeographicLocation(31.62, -8.01)
    emps = tuple(Employee(f"e{i}", f"E{i}", GeographicLocation(31.6 + i / 1000, -8.0)) for i in range(3))
    p = RoutingProblem(s, c, emps)
    assert p.locations()[0] == s and p.locations()[-1] == c and p.company_index == 4
    with pytest.raises(ValueError):
        RoutingProblem(s, c, emps, Bus(capacity=2))
    with pytest.raises(ValueError):
        RoutingProblem(s, c, (emps[0], emps[0]))


def test_route_validation():
    Route.validate_genes([2, 1, 3], 3)
    for bad in ([1, 1, 3], [1, 2], [0, 1, 2], [1, 2, 4]):
        with pytest.raises(ValueError):
            Route.validate_genes(bad, 3)


def test_bus_travel_time():
    assert Bus(average_speed_kmh=36).travel_time_s(1000) == pytest.approx(100)
