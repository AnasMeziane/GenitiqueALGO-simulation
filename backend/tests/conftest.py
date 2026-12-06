import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from routelab.distance import DistanceMatrix  # noqa: E402
from routelab.scenarios import ScenarioGenerator  # noqa: E402

GRAPH = Path(__file__).resolve().parent.parent / "data" / "graphs" / "marrakech_center.graphml"


@pytest.fixture
def asym_matrix() -> DistanceMatrix:
    """10 employees, strongly asymmetric."""
    return ScenarioGenerator(5).synthetic_matrix(10, asymmetry=0.6)


@pytest.fixture
def sym_matrix() -> DistanceMatrix:
    return ScenarioGenerator(6).synthetic_matrix(9, asymmetry=0.0)


def random_perm(n: int, rng: np.random.Generator) -> tuple[int, ...]:
    return tuple(int(x) for x in rng.permutation(n) + 1)


@pytest.fixture(scope="session")
def marrakech_network():
    if not GRAPH.exists():
        pytest.skip("bundled Marrakech graph missing")
    from routelab.distance import RoadNetwork

    return RoadNetwork.from_graphml(GRAPH)
