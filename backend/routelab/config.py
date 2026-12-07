"""Runtime configuration (environment variables) and configurable limits."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("ROUTELAB_DATA_DIR", BACKEND_DIR / "data"))


def _flag(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    return default if v is None else v.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Limits:
    max_employees: int = 60
    max_population: int = 400
    max_generations: int = 2000
    max_history_generations: int = 2000
    max_benchmark_seeds: int = 30
    max_benchmark_seconds: float = 300.0
    max_exact_employees: int = 13  # Held-Karp reference optimum for optimality gaps
    max_concurrent_jobs: int = 2


@dataclass(frozen=True)
class Settings:
    data_dir: Path = DATA_DIR
    allow_osm_download: bool = field(default_factory=lambda: _flag("ROUTELAB_ALLOW_OSM_DOWNLOAD", False))
    # Load bundled offline road graphs in a background thread at startup (first request is then fast).
    preload_graphs: bool = field(default_factory=lambda: _flag("ROUTELAB_PRELOAD_GRAPHS", True))
    osrm_url: str | None = field(default_factory=lambda: os.environ.get("ROUTELAB_OSRM_URL") or None)
    cors_origins: tuple[str, ...] = field(default_factory=lambda: tuple(
        os.environ.get("ROUTELAB_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")))
    max_snap_distance_m: float = float(os.environ.get("ROUTELAB_MAX_SNAP_M", "400"))
    limits: Limits = field(default_factory=Limits)

    @property
    def graphs_dir(self) -> Path:
        return self.data_dir / "graphs"

    @property
    def scenarios_dir(self) -> Path:
        return self.data_dir / "scenarios"

    @property
    def matrix_cache_dir(self) -> Path:
        return self.data_dir / "matrix_cache"

    @property
    def benchmarks_dir(self) -> Path:
        return self.data_dir / "benchmarks"

    def cities(self) -> dict:
        return json.loads((self.data_dir / "cities.json").read_text(encoding="utf-8"))


@lru_cache
def get_settings() -> Settings:
    return Settings()
