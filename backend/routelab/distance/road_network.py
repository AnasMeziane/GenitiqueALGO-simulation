"""RoadNetwork — a directed OSM driving graph (OSMnx + NetworkX).

Edges carry ``length`` in metres. One-way streets are single directed edges,
which is why distance matrices built here are generally asymmetric.

Network access is opt-in: the bundled Marrakech graph is loaded from GraphML;
downloading a new area requires ``allow_download=True`` and uses OSMnx's
on-disk HTTP cache so the same Overpass query is never sent twice.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Sequence

import networkx as nx
import numpy as np

from ..domain.geo import GeographicLocation, haversine_m
from .geometry import Coord


class RoadNetworkUnavailableError(RuntimeError):
    pass


class OutsideCoverageError(RoadNetworkUnavailableError):
    """Some locations lie outside every available road graph and downloading is disabled."""

    def __init__(self, message: str, outside: list[dict], bounds: tuple[float, float, float, float]):
        super().__init__(message)
        self.outside = outside
        self.bounds = bounds


@dataclass(frozen=True)
class SnapResult:
    index: int
    original: GeographicLocation
    node: int
    snapped: GeographicLocation
    snap_distance_m: float

    def to_dict(self) -> dict:
        return {
            "index": self.index,
            "original": self.original.to_dict(),
            "node": self.node,
            "snapped": self.snapped.to_dict(),
            "snap_distance_m": round(self.snap_distance_m, 1),
        }


class RoadNetwork:
    def __init__(self, graph: nx.MultiDiGraph, name: str = "road-network", strongly_connected_only: bool = True):
        if graph.number_of_nodes() == 0:
            raise ValueError("road graph is empty")
        self.name = name
        self.full_graph = graph
        if strongly_connected_only:
            # Restrict snapping to the largest strongly connected component so that
            # every snapped point can reach every other one (no dead-end islands).
            largest = max(nx.strongly_connected_components(graph), key=len)
            self.graph = graph.subgraph(largest).copy()
        else:
            self.graph = graph
        self._node_ids = np.fromiter(self.graph.nodes, dtype=np.int64)
        self._xs = np.array([self.graph.nodes[n]["x"] for n in self._node_ids], dtype=np.float64)
        self._ys = np.array([self.graph.nodes[n]["y"] for n in self._node_ids], dtype=np.float64)

    # ------------------------------------------------------------------ construction
    @classmethod
    def from_graphml(cls, path: str | Path, name: str | None = None) -> "RoadNetwork":
        import osmnx as ox

        path = Path(path)
        if not path.exists():
            raise RoadNetworkUnavailableError(f"road graph file not found: {path}")
        return cls(ox.load_graphml(path), name=name or path.stem)

    @classmethod
    def from_bbox(
        cls,
        bbox: tuple[float, float, float, float],
        *,
        cache_dir: str | Path,
        allow_download: bool,
        name: str = "downloaded",
        max_area_km2: float = 60.0,
    ) -> "RoadNetwork":
        """bbox = (west, south, east, north). Downloads only when allowed, then caches as GraphML."""
        import osmnx as ox

        west, south, east, north = bbox
        cache_dir = Path(cache_dir)
        key = f"{west:.4f}_{south:.4f}_{east:.4f}_{north:.4f}".replace("-", "m")
        graph_file = cache_dir / f"bbox_{key}.graphml"
        if graph_file.exists():
            return cls.from_graphml(graph_file, name=name)
        if not allow_download:
            raise RoadNetworkUnavailableError(
                "no cached road graph for this area and network downloads are disabled "
                "(set ROUTELAB_ALLOW_OSM_DOWNLOAD=1 to allow a single cached Overpass request)"
            )
        width = haversine_m(south, west, south, east) / 1000
        height = haversine_m(south, west, north, west) / 1000
        if width * height > max_area_km2:
            raise ValueError(f"requested area {width * height:.1f} km² exceeds limit {max_area_km2} km²")
        ox.settings.use_cache = True
        ox.settings.cache_folder = str(cache_dir / "http")
        try:
            graph = ox.graph_from_bbox(bbox, network_type="drive", simplify=True)
        except Exception as exc:  # network errors, empty result, Overpass overload ...
            raise RoadNetworkUnavailableError(f"could not download road network: {exc}") from exc
        cache_dir.mkdir(parents=True, exist_ok=True)
        ox.save_graphml(graph, graph_file)
        return cls(graph, name=name)

    # ------------------------------------------------------------------ queries
    @property
    def bounds(self) -> tuple[float, float, float, float]:
        return (float(self._xs.min()), float(self._ys.min()), float(self._xs.max()), float(self._ys.max()))

    def contains(self, loc: GeographicLocation, margin_deg: float = 0.002) -> bool:
        w, s, e, n = self.bounds
        return (w - margin_deg) <= loc.lon <= (e + margin_deg) and (s - margin_deg) <= loc.lat <= (n + margin_deg)

    def node_location(self, node: int) -> GeographicLocation:
        d = self.graph.nodes[node]
        return GeographicLocation(lat=float(d["y"]), lon=float(d["x"]))

    def snap(self, loc: GeographicLocation, index: int = 0) -> SnapResult:
        """Nearest drivable node (equirectangular metric, accurate at city scale)."""
        coslat = math.cos(math.radians(loc.lat))
        dx = (self._xs - loc.lon) * coslat
        dy = self._ys - loc.lat
        k = int(np.argmin(dx * dx + dy * dy))
        node = int(self._node_ids[k])
        snapped = self.node_location(node)
        return SnapResult(index, loc, node, snapped, loc.distance_to(snapped))

    def snap_all(self, locations: Sequence[GeographicLocation]) -> list[SnapResult]:
        return [self.snap(loc, i) for i, loc in enumerate(locations)]

    def random_nodes(self, rng: np.random.Generator, k: int, min_separation_m: float = 150.0) -> list[int]:
        """Distinct random nodes, spread out so pickups are not on top of each other."""
        chosen: list[int] = []
        order = rng.permutation(len(self._node_ids))
        for idx in order:
            node = int(self._node_ids[idx])
            loc = self.node_location(node)
            if all(loc.distance_to(self.node_location(c)) >= min_separation_m for c in chosen):
                chosen.append(node)
                if len(chosen) == k:
                    return chosen
        raise ValueError(f"could not place {k} points with {min_separation_m} m separation")

    def shortest_paths_from(self, source: int, targets: Iterable[int]) -> tuple[dict[int, float], dict[int, list[int]]]:
        """Dijkstra on edge length. Returns distances and node paths for the targets."""
        dist, paths = nx.single_source_dijkstra(self.graph, source, weight="length")
        tset = set(targets)
        return (
            {t: float(dist[t]) for t in tset if t in dist},
            {t: paths[t] for t in tset if t in paths},
        )

    def _best_edge(self, u: int, v: int) -> dict:
        data = self.graph.get_edge_data(u, v)
        return min(data.values(), key=lambda d: d.get("length", math.inf))

    def edge_polyline(self, u: int, v: int) -> list[Coord]:
        d = self._best_edge(u, v)
        geom = d.get("geometry")
        if geom is not None:
            coords = [(float(x), float(y)) for x, y in geom.coords]
            # OSMnx geometries go from u to v; be defensive anyway.
            start = (self.graph.nodes[u]["x"], self.graph.nodes[u]["y"])
            if coords and (abs(coords[0][0] - start[0]) + abs(coords[0][1] - start[1])) > 1e-7:
                coords.reverse()
            return coords
        return [
            (float(self.graph.nodes[u]["x"]), float(self.graph.nodes[u]["y"])),
            (float(self.graph.nodes[v]["x"]), float(self.graph.nodes[v]["y"])),
        ]

    def path_polyline(self, nodes: Sequence[int]) -> list[Coord]:
        if len(nodes) == 1:
            n = nodes[0]
            p = (float(self.graph.nodes[n]["x"]), float(self.graph.nodes[n]["y"]))
            return [p, p]
        coords: list[Coord] = []
        for u, v in zip(nodes[:-1], nodes[1:]):
            seg = self.edge_polyline(u, v)
            coords.extend(seg if not coords else seg[1:])
        return coords

    def render_edges(self) -> list[list[Coord]]:
        """One polyline per undirected street segment, for offline road-graph rendering."""
        seen: set[tuple[int, int]] = set()
        out = []
        for u, v in self.full_graph.edges():
            k = (u, v) if u <= v else (v, u)
            if k in seen:
                continue
            seen.add(k)
            data = min(self.full_graph.get_edge_data(u, v).values(), key=lambda d: d.get("length", math.inf))
            geom = data.get("geometry")
            if geom is not None:
                out.append([(float(x), float(y)) for x, y in geom.coords])
            else:
                g = self.full_graph.nodes
                out.append([(g[u]["x"], g[u]["y"]), (g[v]["x"], g[v]["y"])])
        return out
