import math

import numpy as np
import pytest

from routelab.distance import DistanceMatrix, UnreachableLocationError


def tiny_asym() -> DistanceMatrix:
    # 0 station, 1-2 employees, 3 company. 1->2 is cheap, 2->1 is expensive (one-way street).
    return DistanceMatrix(np.array([
        [0, 10, 50, 99],
        [10, 0, 1, 40],
        [50, 100, 0, 5],
        [99, 40, 5, 0],
    ], dtype=float))


def test_direction_matters():
    m = tiny_asym()
    assert not m.is_symmetric()
    assert m.route_length([1, 2]) == 10 + 1 + 5
    assert m.route_length([2, 1]) == 50 + 100 + 40
    assert m.values[1, 2] != m.values[2, 1]


def test_batch_matches_scalar(asym_matrix):
    rng = np.random.default_rng(0)
    genes = np.array([rng.permutation(10) + 1 for _ in range(50)])
    batch = asym_matrix.batch_route_lengths(genes)
    for g, d in zip(genes, batch):
        assert d == pytest.approx(asym_matrix.route_length(g))


def test_leg_lengths_sum(asym_matrix):
    g = list(range(1, 11))
    assert sum(asym_matrix.leg_lengths(g)) == pytest.approx(asym_matrix.route_length(g))


def test_matrix_is_immutable():
    m = tiny_asym()
    with pytest.raises(ValueError):
        m.values[0, 1] = 3.0


def test_input_array_is_copied():
    a = np.zeros((3, 3))
    a[0, 1] = 5
    m = DistanceMatrix(a)
    a[0, 1] = 999
    assert m.values[0, 1] == 5


@pytest.mark.parametrize("bad", [
    np.zeros((3, 4)),
    np.array([[0, -1, 1], [1, 0, 1], [1, 1, 0]], dtype=float),
    np.array([[1, 1, 1], [1, 0, 1], [1, 1, 0]], dtype=float),
    np.array([[0, math.nan, 1], [1, 0, 1], [1, 1, 0]], dtype=float),
])
def test_invalid_matrices(bad):
    with pytest.raises(ValueError):
        DistanceMatrix(bad)


def test_unreachable_detected_and_reported():
    v = tiny_asym().values.copy()
    v[2, 3] = math.inf  # employee 2 cannot reach the company
    m = DistanceMatrix(v, ("S", "A", "B", "C"))
    with pytest.raises(UnreachableLocationError) as exc:
        m.validate_reachability()
    assert (2, 3) in exc.value.pairs
    assert "B -> C" in str(exc.value)


def test_unused_directions_are_not_required():
    v = tiny_asym().values.copy()
    v[1, 0] = math.inf  # returning to the station is never needed
    v[3, 1] = math.inf  # leaving the company is never needed
    v[0, 3] = math.inf  # station -> company directly is never used when n >= 1
    DistanceMatrix(v).validate_reachability()


def test_serialisation_roundtrip_with_inf():
    v = tiny_asym().values.copy()
    v[3, 0] = math.inf
    m = DistanceMatrix(v, ("S", "A", "B", "C"))
    back = DistanceMatrix.from_dict(m.to_dict())
    assert back.labels == m.labels
    assert np.array_equal(np.isinf(back.values), np.isinf(m.values))
    assert back.fingerprint() == m.fingerprint()


def test_asymmetry_ratio():
    assert DistanceMatrix(np.array([[0, 1, 2], [1, 0, 3], [2, 3, 0]], dtype=float)).asymmetry_ratio() == 0.0
    assert tiny_asym().asymmetry_ratio() > 0
