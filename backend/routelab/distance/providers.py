"""DistanceProvider abstraction and implementations.

Every provider turns an ordered list of locations (station, employees...,
company) into a ``DistanceComputation``: the matrix the optimizer uses plus a
``RouteGeometryProvider`` for drawing the exact roads behind each leg.
Optimizers never call providers — the matrix is computed once, before
optimization, and every chromosome evaluation is a matrix lookup.
"""

from __future__ import annotations

import json
import math
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Sequence

import numpy as np

from ..domain.geo import GeographicLocation
from .geometry import PolylineGeometryProvider, RouteGeometryProvider, StraightLineGeometryProvider
from .matrix import DistanceMatrix
from .road_network import RoadNetwork, SnapResult


class LocationTooFarFromRoadError(ValueError):
    def __init__(self, offenders: list[SnapResult], limit_m: float):
        self.offenders = offenders
        msg = ", ".join(f"#{s.index} ({s.snap_distance_m:.0f} m)" for s in offenders[:6])
        super().__init__(f"locations farther than {limit_m:.0f} m from any drivable road: {msg}")


@dataclass
class DistanceComputation:
    matrix: DistanceMatrix
    geometry: RouteGeometryProvider
    provider: str
    snapped: list[SnapResult] = field(default_factory=list)
    preprocessing_seconds: float = 0.0  # time spent in this call (cache load time when cached)
    notes: list[str] = field(default_factory=list)
    from_cache: bool = False
    original_preprocessing_seconds: float | None = None  # time it took when first computed

    @property
    def computed_seconds(self) -> float:
        return self.original_preprocessing_seconds if self.original_preprocessing_seconds is not None             else self.preprocessing_seconds


class DistanceProvider(ABC):
    name: str = "abstract"
    description: str = ""

    @abstractmethod
    def compute(self, locations: Sequence[GeographicLocation], labels: Sequence[str] | None = None) -> DistanceComputation:
        ...

    def build_matrix(self, locations: Sequence[GeographicLocation]) -> DistanceMatrix:
        return self.compute(locations).matrix


# ---------------------------------------------------------------------- Euclidean
class EuclideanDistanceProvider(DistanceProvider):
    """Straight-line (great-circle) distances. Symmetric. For teaching and unit tests only."""

    name = "euclidean"
    description = "Straight-line distance between points; ignores roads. Educational baseline."

    def compute(self, locations, labels=None):
        t0 = time.perf_counter()
        n = len(locations)
        m = np.zeros((n, n))
        for i in range(n):
            for j in range(n):
                if i != j:
                    m[i, j] = locations[i].distance_to(locations[j])
        return DistanceComputation(
            matrix=DistanceMatrix(m, tuple(labels or ())),
            geometry=StraightLineGeometryProvider(locations),
            provider=self.name,
            preprocessing_seconds=time.perf_counter() - t0,
            notes=["Euclidean distances ignore the road network; routes are drawn as straight lines."],
        )


# ---------------------------------------------------------------------- Road network
class RoadNetworkDistanceProvider(DistanceProvider):
    """Shortest-*distance* paths on a directed OSM driving graph (Dijkstra on edge length)."""

    name = "road"
    description = "Shortest-distance paths on the directed OpenStreetMap driving graph (OSMnx + NetworkX)."

    def __init__(self, network: RoadNetwork, max_snap_distance_m: float = 400.0):
        self.network = network
        self.max_snap_distance_m = max_snap_distance_m

    def compute(self, locations, labels=None):
        t0 = time.perf_counter()
        snaps = self.network.snap_all(locations)
        far = [s for s in snaps if s.snap_distance_m > self.max_snap_distance_m]
        if far:
            raise LocationTooFarFromRoadError(far, self.max_snap_distance_m)
        nodes = [s.node for s in snaps]
        n = len(nodes)
        m = np.full((n, n), math.inf)
        legs: dict[tuple[int, int], list] = {}
        edges: dict[tuple[int, int], list[tuple[int, int]]] = {}
        edge_geoms: dict[tuple[int, int], list] = {}
        for i, src in enumerate(nodes):
            dist, paths = self.network.shortest_paths_from(src, nodes)
            for j, dst in enumerate(nodes):
                if i == j:
                    m[i, j] = 0.0
                    continue
                if dst not in dist:
                    continue  # stays inf -> reported by validate_reachability
                m[i, j] = dist[dst]
                path = paths[dst]
                legs[(i, j)] = self.network.path_polyline(path)
                pairs = list(zip(path[:-1], path[1:]))
                edges[(i, j)] = pairs
                for u, v in pairs:
                    k = (u, v) if u <= v else (v, u)
                    if k not in edge_geoms:
                        edge_geoms[k] = self.network.edge_polyline(u, v)
        matrix = DistanceMatrix(m, tuple(labels or ()))
        matrix.validate_reachability()
        notes = []
        shared = len(set(nodes)) != len(nodes)
        if shared:
            notes.append("Some locations snapped to the same road node (zero-length legs).")
        notes.append(f"Matrix asymmetry: {matrix.asymmetry_ratio():.0%} of ordered pairs differ (one-way streets).")
        return DistanceComputation(
            matrix=matrix,
            geometry=PolylineGeometryProvider(legs=legs, edges=edges, edge_geometries=edge_geoms),
            provider=self.name,
            snapped=snaps,
            preprocessing_seconds=time.perf_counter() - t0,
            notes=notes,
        )


# ---------------------------------------------------------------------- OSRM
class OSRMDistanceProvider(DistanceProvider):
    """Optional integration with an OSRM server (/table + /route).

    IMPORTANT: OSRM's table service returns distances along the *fastest*
    route for the profile, which are generally NOT the shortest-distance
    paths. Results from this provider must not be described as shortest road
    distances. Use a self-hosted OSRM; the public demo server has a strict
    usage policy. Requests: 1 table call + 1 route call per pair, issued once
    per scenario preparation (never per chromosome), with a minimum interval.
    """

    name = "osrm"
    description = "OSRM table distances (fastest-route distances, not shortest-distance paths)."

    def __init__(self, base_url: str, profile: str = "driving", min_interval_s: float = 1.0,
                 http_get: Callable[[str], dict] | None = None, timeout_s: float = 20.0):
        self.base_url = base_url.rstrip("/")
        self.profile = profile
        self.min_interval_s = min_interval_s
        self.timeout_s = timeout_s
        self._http_get = http_get or self._default_get
        self._last = 0.0

    def _default_get(self, url: str) -> dict:
        import httpx

        r = httpx.get(url, timeout=self.timeout_s, headers={"User-Agent": "RouteLab/1.0 (educational)"})
        r.raise_for_status()
        return r.json()

    def _get(self, url: str) -> dict:
        wait = self.min_interval_s - (time.monotonic() - self._last)
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()
        data = self._http_get(url)
        if data.get("code") != "Ok":
            raise RuntimeError(f"OSRM error: {data.get('code')} {data.get('message', '')}")
        return data

    def compute(self, locations, labels=None):
        t0 = time.perf_counter()
        coords = ";".join(f"{l.lon:.6f},{l.lat:.6f}" for l in locations)
        data = self._get(f"{self.base_url}/table/v1/{self.profile}/{coords}?annotations=distance")
        raw = data["distances"]
        n = len(locations)
        m = np.array([[math.inf if raw[i][j] is None else float(raw[i][j]) for j in range(n)] for i in range(n)])
        np.fill_diagonal(m, 0.0)
        matrix = DistanceMatrix(m, tuple(labels or ()))
        matrix.validate_reachability()
        geometry = _LazyOSRMGeometry(self, locations)
        return DistanceComputation(
            matrix=matrix, geometry=geometry, provider=self.name,
            preprocessing_seconds=time.perf_counter() - t0,
            notes=["OSRM distances follow the fastest route of the profile; they are not shortest-distance paths."],
        )


class _LazyOSRMGeometry(RouteGeometryProvider):
    """Fetches a leg geometry only when it is drawn; cached per leg."""

    def __init__(self, provider: OSRMDistanceProvider, locations: Sequence[GeographicLocation]):
        self._p = provider
        self._locs = list(locations)
        self._cache: dict[tuple[int, int], list] = {}

    def leg(self, i, j):
        if (i, j) not in self._cache:
            a, b = self._locs[i], self._locs[j]
            url = (f"{self._p.base_url}/route/v1/{self._p.profile}/{a.lon:.6f},{a.lat:.6f};{b.lon:.6f},{b.lat:.6f}"
                   "?overview=full&geometries=geojson")
            data = self._p._get(url)
            self._cache[(i, j)] = [tuple(c) for c in data["routes"][0]["geometry"]["coordinates"]]
        return self._cache[(i, j)]


# ---------------------------------------------------------------------- Cache
class CacheMissError(KeyError):
    pass


class CachedDistanceProvider(DistanceProvider):
    """Reproducible offline provider: serves matrices and geometries from JSON files.

    The cache key is a hash of the (rounded) input coordinates plus the inner
    provider name, so a cached file can never be served for different points.
    On a miss it delegates to ``inner`` (if given) and stores the result.
    """

    name = "cached"
    description = "Pre-computed matrices and road geometries read from disk (offline, reproducible)."

    def __init__(self, cache_dir: str | Path, inner: DistanceProvider | None = None):
        self.cache_dir = Path(cache_dir)
        self.inner = inner

    @staticmethod
    def key_for(locations: Sequence[GeographicLocation], provider: str) -> str:
        import hashlib

        payload = provider + "|" + ";".join(f"{l.lat:.6f},{l.lon:.6f}" for l in locations)
        return hashlib.sha256(payload.encode()).hexdigest()[:20]

    def _path(self, key: str) -> Path:
        return self.cache_dir / f"matrix_{key}.json"

    def compute(self, locations, labels=None):
        provider_name = self.inner.name if self.inner else "road"
        key = self.key_for(locations, provider_name)
        path = self._path(key)
        if path.exists():
            t0 = time.perf_counter()
            comp = load_computation(path)
            comp.preprocessing_seconds = time.perf_counter() - t0
            comp.notes = [*comp.notes, f"Loaded from offline cache ({path.name})."]
            return comp
        if self.inner is None:
            raise CacheMissError(f"no cached matrix for these locations (key {key})")
        comp = self.inner.compute(locations, labels)
        save_computation(comp, path)
        # Re-load what was written so a cache miss and a later cache hit return
        # bit-identical matrices (the file stores centimetre precision).
        stored = load_computation(path)
        stored.from_cache = False
        stored.preprocessing_seconds = comp.preprocessing_seconds
        stored.original_preprocessing_seconds = comp.preprocessing_seconds
        return stored


def save_computation(comp: DistanceComputation, path: str | Path) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not isinstance(comp.geometry, PolylineGeometryProvider):
        geometry = None
    else:
        geometry = comp.geometry.to_dict()
    data = {
        "format": "routelab.distance-computation/1",
        "provider": comp.provider,
        "matrix": comp.matrix.to_dict(),
        "geometry": geometry,
        "snapped": [s.to_dict() for s in comp.snapped],
        "original_preprocessing_seconds": comp.computed_seconds,
        "notes": comp.notes,
    }
    path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")


def load_computation(path: str | Path) -> DistanceComputation:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    matrix = DistanceMatrix.from_dict(data["matrix"])
    snapped = []
    for s in data.get("snapped", []):
        o, sn = s["original"], s["snapped"]
        snapped.append(SnapResult(s["index"], GeographicLocation(o["lat"], o["lon"], o.get("label", "")), s["node"],
                                  GeographicLocation(sn["lat"], sn["lon"]), s["snap_distance_m"]))
    if data.get("geometry"):
        geometry: RouteGeometryProvider = PolylineGeometryProvider.from_dict(data["geometry"])
    else:
        geometry = StraightLineGeometryProvider([s.snapped for s in snapped]) if snapped else _NoGeometry()
    return DistanceComputation(matrix, geometry, data["provider"], snapped, 0.0, list(data.get("notes", [])),
                               from_cache=True,
                               original_preprocessing_seconds=data.get("original_preprocessing_seconds"))


class _NoGeometry(RouteGeometryProvider):
    def leg(self, i, j):
        raise KeyError("this cached computation has no geometry")
