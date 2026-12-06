"""ScenarioGenerator — reproducible fictional scenarios.

* ``on_road_network``: pickup points sampled from drivable nodes of a real OSM
  graph (always valid: they lie on the strongly-connected driving network).
* ``synthetic_matrix``: random planar instances (optionally asymmetric) for
  benchmarks across problem sizes and for unit tests.
"""

from __future__ import annotations

from typing import Optional

import numpy as np

from ..distance.matrix import DistanceMatrix
from ..distance.road_network import RoadNetwork
from ..domain import Bus, Employee, GeographicLocation
from .models import Scenario

# Fictional people: common first names + an invented initial. No real identities.
FIRST_NAMES = [
    "Amina", "Youssef", "Salma", "Omar", "Imane", "Hamza", "Nadia", "Karim", "Leila", "Mehdi",
    "Sara", "Rachid", "Zineb", "Anas", "Hiba", "Tariq", "Meryem", "Ilyas", "Kenza", "Bilal",
    "Lina", "Adam", "Noura", "Samir", "Rania", "Ayoub", "Fatima", "Walid", "Yasmine", "Hassan",
    "Dounia", "Reda", "Malak", "Soufiane", "Ghita", "Zakaria", "Aya", "Nabil", "Chaima", "Idris",
]
INITIALS = "ABCDEFGHIJKLMNOPRSTZ"


def fictional_names(n: int, rng: np.random.Generator) -> list[str]:
    order = rng.permutation(len(FIRST_NAMES))
    names = []
    for k in range(n):
        first = FIRST_NAMES[order[k % len(FIRST_NAMES)]]
        names.append(f"{first} {INITIALS[int(rng.integers(len(INITIALS)))]}.")
    return names


class ScenarioGenerator:
    def __init__(self, seed: Optional[int] = None):
        self.seed = seed
        self.rng = np.random.default_rng(seed)

    def random_road_points(self, network: RoadNetwork, n: int, min_separation_m: float = 150.0,
                           exclude: tuple[GeographicLocation, ...] = ()) -> list[GeographicLocation]:
        nodes = network.random_nodes(self.rng, n + len(exclude) * 2, min_separation_m)
        pts = [network.node_location(x) for x in nodes]
        pts = [p for p in pts if all(p.distance_to(e) >= min_separation_m for e in exclude)]
        if len(pts) < n:
            raise ValueError("could not place enough points away from station/company")
        return pts[:n]

    def on_road_network(self, network: RoadNetwork, n: int, *, station: GeographicLocation,
                        company: GeographicLocation, scenario_id: str, name: str, city: str,
                        description: str = "", min_separation_m: float = 150.0) -> Scenario:
        points = self.random_road_points(network, n, min_separation_m, exclude=(station, company))
        names = fictional_names(n, self.rng)
        employees = [Employee(f"e{k + 1:02d}", names[k], GeographicLocation(p.lat, p.lon, names[k]))
                     for k, p in enumerate(points)]
        return Scenario(scenario_id, name, city, station, company, employees, description,
                        Bus(capacity=max(50, n)), fictional=True)

    def synthetic_matrix(self, n: int, *, extent_m: float = 8000.0, asymmetry: float = 0.0,
                         detour: float = 1.3) -> DistanceMatrix:
        """Random points in a square; distances = Euclidean * detour factor.

        ``asymmetry`` in [0, 1): each ordered pair gets an independent extra
        factor in [1, 1 + asymmetry], mimicking one-way streets.
        """
        pts = self.rng.random((n + 2, 2)) * extent_m
        base = np.linalg.norm(pts[:, None, :] - pts[None, :, :], axis=2) * detour
        if asymmetry > 0:
            base = base * (1.0 + asymmetry * self.rng.random(base.shape))
        np.fill_diagonal(base, 0.0)
        labels = ("Station", *(f"E{k + 1}" for k in range(n)), "Company")
        return DistanceMatrix(base, labels)
