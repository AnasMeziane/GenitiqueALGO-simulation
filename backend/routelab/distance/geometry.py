"""Route geometry: turning an index sequence into a drawable, animatable polyline.

``RouteGeometryProvider`` supplies one polyline per *leg* (i -> j). A route
geometry is the concatenation of the legs of ``(0, *genes, n+1)``, so the map
always shows exactly the chromosome being displayed.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import Counter
from dataclasses import dataclass, field
from typing import Sequence

from ..domain.geo import GeographicLocation, haversine_m
from . import polyline

Coord = tuple[float, float]  # (lon, lat)


@dataclass(frozen=True)
class RouteGeometry:
    coordinates: tuple[Coord, ...]
    cumulative_m: tuple[float, ...]  # geometric length along the polyline
    stop_vertex_indices: tuple[int, ...]  # vertex index where each stop of the sequence is reached
    sequence: tuple[int, ...]
    repeated_segments: tuple[tuple[Coord, ...], ...] = ()
    repeated_length_m: float = 0.0

    @property
    def length_m(self) -> float:
        return self.cumulative_m[-1] if self.cumulative_m else 0.0

    def to_dict(self) -> dict:
        return {
            "sequence": list(self.sequence),
            "polyline": polyline.encode(self.coordinates),
            "stop_vertex_indices": list(self.stop_vertex_indices),
            "geometric_length_m": round(self.length_m, 1),
            "repeated_segments": [polyline.encode(seg) for seg in self.repeated_segments],
            "repeated_length_m": round(self.repeated_length_m, 1),
        }


def _cumulative(coords: Sequence[Coord]) -> list[float]:
    cum = [0.0]
    for (lon1, lat1), (lon2, lat2) in zip(coords[:-1], coords[1:]):
        cum.append(cum[-1] + haversine_m(lat1, lon1, lat2, lon2))
    return cum


class RouteGeometryProvider(ABC):
    """Supplies per-leg polylines; builds full route geometries from them."""

    @abstractmethod
    def leg(self, i: int, j: int) -> list[Coord]:
        """Polyline from location index i to location index j (inclusive endpoints)."""

    def leg_edges(self, i: int, j: int) -> list[tuple[int, int]]:
        """Road-graph edges (u, v) traversed by the leg. Empty when unknown."""
        return []

    def route(self, sequence: Sequence[int]) -> RouteGeometry:
        coords: list[Coord] = []
        stops: list[int] = []
        edges: list[tuple[int, int]] = []
        for a, b in zip(sequence[:-1], sequence[1:]):
            leg = self.leg(a, b)
            if not coords:
                coords.extend(leg)
                stops.append(0)
            else:
                # drop the duplicated joint vertex
                coords.extend(leg[1:] if leg and coords[-1] == leg[0] else leg)
            stops.append(len(coords) - 1)
            for e in self.leg_edges(a, b):
                edges.append(e)
        if len(sequence) == 1:
            stops = [0]
        cum = _cumulative(coords)

        # Repeated road segments: the same physical street (either direction)
        # driven more than once. This is *not* visiting an employee twice.
        undirected = Counter(tuple(sorted(e)) for e in edges)
        repeated_keys = {k for k, c in undirected.items() if c > 1}
        coords_of = self.edge_coordinates()
        rep_segments: list[tuple[Coord, ...]] = []
        rep_len = 0.0
        for k in sorted(repeated_keys):
            seg = coords_of.get(k)
            if seg:
                rep_segments.append(tuple(seg))
                rep_len += _cumulative(seg)[-1] * (undirected[k] - 1)
        return RouteGeometry(
            coordinates=tuple(coords),
            cumulative_m=tuple(cum),
            stop_vertex_indices=tuple(stops),
            sequence=tuple(sequence),
            repeated_segments=tuple(rep_segments),
            repeated_length_m=rep_len,
        )

    def edge_coordinates(self) -> dict[tuple[int, int], list[Coord]]:
        """Polyline of each undirected road edge (for repeated-segment display)."""
        return {}

    def route_for_genes(self, genes: Sequence[int], n_employees: int) -> RouteGeometry:
        return self.route((0, *genes, n_employees + 1))


class StraightLineGeometryProvider(RouteGeometryProvider):
    """Legs are straight lines — used with the Euclidean provider."""

    def __init__(self, locations: Sequence[GeographicLocation]):
        self._pts = [loc.to_lonlat() for loc in locations]

    def leg(self, i: int, j: int) -> list[Coord]:
        return [self._pts[i], self._pts[j]]


@dataclass
class PolylineGeometryProvider(RouteGeometryProvider):
    """Legs stored explicitly (road paths). Serialisable for the offline cache."""

    legs: dict[tuple[int, int], list[Coord]]
    edges: dict[tuple[int, int], list[tuple[int, int]]] = field(default_factory=dict)
    edge_geometries: dict[tuple[int, int], list[Coord]] = field(default_factory=dict)

    def leg(self, i: int, j: int) -> list[Coord]:
        if i == j:
            return []
        try:
            return self.legs[(i, j)]
        except KeyError as exc:
            raise KeyError(f"no cached geometry for leg {i}->{j}") from exc

    def leg_edges(self, i: int, j: int) -> list[tuple[int, int]]:
        return self.edges.get((i, j), [])

    def edge_coordinates(self) -> dict[tuple[int, int], list[Coord]]:
        return self.edge_geometries

    # ------------------------------------------------------------------ serialisation
    def to_dict(self) -> dict:
        return {
            "legs": {f"{i},{j}": polyline.encode(c) for (i, j), c in self.legs.items()},
            "edges": {f"{i},{j}": [list(e) for e in es] for (i, j), es in self.edges.items()},
            "edge_geometries": {f"{u},{v}": polyline.encode(c) for (u, v), c in self.edge_geometries.items()},
        }

    @classmethod
    def from_dict(cls, data: dict) -> "PolylineGeometryProvider":
        def key(s: str) -> tuple[int, int]:
            a, b = s.split(",")
            return int(a), int(b)

        return cls(
            legs={key(k): polyline.decode(v) for k, v in data["legs"].items()},
            edges={key(k): [tuple(e) for e in v] for k, v in data.get("edges", {}).items()},
            edge_geometries={key(k): polyline.decode(v) for k, v in data.get("edge_geometries", {}).items()},
        )
