"""ScenarioService — scenario storage, road networks per city, and matrix preparation.

Preparation pipeline (run once per scenario + provider, then cached):
    1. snap every location to an accessible node of the strongly-connected driving graph
    2. validate connectivity (unreachable pairs -> UnreachableLocationError)
    3. compute the pairwise (asymmetric) shortest-distance matrix
    4. cache matrix + leg geometries on disk (CachedDistanceProvider)
    5. hand the matrix to optimizers
"""

from __future__ import annotations

import json
import threading
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from ..config import Settings
from ..distance import (
    CachedDistanceProvider,
    DistanceComputation,
    DistanceProvider,
    EuclideanDistanceProvider,
    OSRMDistanceProvider,
    OutsideCoverageError,
    RoadNetwork,
    RoadNetworkDistanceProvider,
    RoadNetworkUnavailableError,
)
from ..domain import GeographicLocation
from .generator import ScenarioGenerator
from .models import Scenario


class ScenarioNotFoundError(KeyError):
    pass


@dataclass
class PreparedScenario:
    scenario: Scenario
    computation: DistanceComputation
    provider: str

    @property
    def matrix(self):
        return self.computation.matrix


class ScenarioService:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._scenarios: dict[str, Scenario] = {}
        self._prepared: dict[tuple[str, str], PreparedScenario] = {}
        self._networks: dict[str, RoadNetwork] = {}
        self._lock = threading.RLock()
        self._load_presets()

    # ------------------------------------------------------------------ scenarios
    def _load_presets(self) -> None:
        d = self.settings.scenarios_dir
        if not d.exists():
            return
        for f in sorted(d.glob("*.scenario.json")):
            s = Scenario.from_dict(json.loads(f.read_text(encoding="utf-8")))
            s.preset = True
            self._scenarios[s.id] = s

    def list(self) -> list[Scenario]:
        return list(self._scenarios.values())

    def get(self, scenario_id: str) -> Scenario:
        try:
            return self._scenarios[scenario_id]
        except KeyError as exc:
            raise ScenarioNotFoundError(f"scenario {scenario_id!r} not found") from exc

    def add(self, scenario: Scenario) -> Scenario:
        if not scenario.id:
            scenario.id = f"s-{uuid.uuid4().hex[:10]}"
        scenario.problem()  # validates
        with self._lock:
            if scenario.id in self._scenarios and self._scenarios[scenario.id].preset:
                scenario.id = f"s-{uuid.uuid4().hex[:10]}"  # never overwrite a preset
            self._scenarios[scenario.id] = scenario
            # invalidate any preparation for an id that was replaced
            for key in [k for k in self._prepared if k[0] == scenario.id]:
                del self._prepared[key]
        return scenario

    # ------------------------------------------------------------------ networks
    def cities(self) -> dict:
        return self.settings.cities()

    def network_for_city(self, city: str) -> RoadNetwork:
        with self._lock:
            if city in self._networks:
                return self._networks[city]
            cfg = self.cities().get(city)
            if cfg is None:
                raise RoadNetworkUnavailableError(f"unknown city {city!r}")
            if cfg.get("graph"):
                net = RoadNetwork.from_graphml(self.settings.data_dir / cfg["graph"], name=city)
            else:
                net = RoadNetwork.from_bbox(tuple(cfg["bbox"]), cache_dir=self.settings.graphs_dir / "downloaded",
                                            allow_download=self.settings.allow_osm_download, name=city)
            self._networks[city] = net
            return net

    def preload_offline_networks(self) -> None:
        """Parse every bundled (offline) road graph once; never downloads anything."""
        for city, cfg in self.cities().items():
            if cfg.get("graph"):
                try:
                    self.network_for_city(city)
                except Exception:  # a broken bundled graph surfaces on first real use instead
                    pass

    def network_for_locations(self, city: str, locations: list[GeographicLocation]) -> RoadNetwork:
        """City network if it covers all points; otherwise a (cached / opt-in downloaded) bbox network."""
        city_net: Optional[RoadNetwork] = None
        try:
            city_net = net = self.network_for_city(city)
            if all(net.contains(l) for l in locations):
                return net
        except RoadNetworkUnavailableError:
            pass
        for name, net in list(self._networks.items()):
            if all(net.contains(l) for l in locations):
                return net
        lats = [l.lat for l in locations]
        lons = [l.lon for l in locations]
        pad = 0.01
        bbox = (min(lons) - pad, min(lats) - pad, max(lons) + pad, max(lats) + pad)
        try:
            net = RoadNetwork.from_bbox(bbox, cache_dir=self.settings.graphs_dir / "downloaded",
                                        allow_download=self.settings.allow_osm_download, name=f"bbox-{city}")
        except RoadNetworkUnavailableError as exc:
            if city_net is None or self.settings.allow_osm_download:
                raise
            # Tell the user exactly which points are off the offline map instead of a generic failure.
            outside = [{"index": k, "label": l.label or f"point {k}", "lat": l.lat, "lon": l.lon}
                       for k, l in enumerate(locations) if not city_net.contains(l)]
            w, s_, e, n = city_net.bounds
            names = ", ".join(o["label"] for o in outside)
            raise OutsideCoverageError(
                f"{len(outside)} point(s) are outside the offline road map of {city} "
                f"(lon {w:.4f} to {e:.4f}, lat {s_:.4f} to {n:.4f}): {names}. "
                "Move them inside the dashed area on the map, or allow a one-off OpenStreetMap download "
                "with ROUTELAB_ALLOW_OSM_DOWNLOAD=1.",
                outside, city_net.bounds) from exc
        with self._lock:
            self._networks[f"bbox:{bbox}"] = net
        return net

    # ------------------------------------------------------------------ preparation
    def provider_for(self, scenario: Scenario, provider: str) -> DistanceProvider:
        if provider == "euclidean":
            return EuclideanDistanceProvider()
        if provider == "osrm":
            if not self.settings.osrm_url:
                raise RoadNetworkUnavailableError("OSRM is not configured (set ROUTELAB_OSRM_URL)")
            return CachedDistanceProvider(self.settings.matrix_cache_dir,
                                          OSRMDistanceProvider(self.settings.osrm_url))
        if provider == "road":
            net = self.network_for_locations(scenario.city, scenario.locations())
            inner = RoadNetworkDistanceProvider(net, self.settings.max_snap_distance_m)
            return CachedDistanceProvider(self.settings.matrix_cache_dir, inner)
        raise ValueError(f"unknown provider {provider!r} (road | euclidean | osrm)")

    def prepare(self, scenario_id: str, provider: str = "road") -> PreparedScenario:
        scenario = self.get(scenario_id)
        key = (scenario_id, provider)
        with self._lock:
            if key in self._prepared:
                return self._prepared[key]
        prov = self.provider_for(scenario, provider)
        comp = prov.compute(scenario.locations(), scenario.labels())
        prepared = PreparedScenario(scenario, comp, provider)
        with self._lock:
            self._prepared[key] = prepared
        return prepared

    def get_prepared(self, scenario_id: str, provider: str = "road") -> Optional[PreparedScenario]:
        return self._prepared.get((scenario_id, provider))

    # ------------------------------------------------------------------ helpers
    def random_points(self, city: str, n: int, seed: Optional[int], exclude=()) -> list[GeographicLocation]:
        net = self.network_for_city(city)
        return ScenarioGenerator(seed).random_road_points(net, n, exclude=tuple(exclude))

    def validate_locations(self, city: str, locations: list[GeographicLocation]) -> list[dict]:
        net = self.network_for_locations(city, locations)
        out = []
        for s in net.snap_all(locations):
            d = s.to_dict()
            d["valid"] = s.snap_distance_m <= self.settings.max_snap_distance_m
            d["network"] = net.name
            out.append(d)
        return out


def save_scenario(scenario: Scenario, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(scenario.to_dict(), indent=1, ensure_ascii=False), encoding="utf-8")
