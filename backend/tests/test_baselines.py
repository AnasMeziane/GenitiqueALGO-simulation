import itertools

import numpy as np
import pytest

from routelab.distance import DistanceMatrix
from routelab.optimization import (
    BruteForce,
    HeldKarp,
    NearestNeighbor,
    NearestNeighborTwoOpt,
    RandomSearch,
    held_karp,
    nearest_neighbor_route,
    two_opt,
    two_opt_delta,
)
from routelab.optimization.baselines import _prefix
from routelab.scenarios import ScenarioGenerator


def brute(m: DistanceMatrix):
    n = m.n_employees
    return min((m.route_length(p), p) for p in itertools.permutations(range(1, n + 1)))


@pytest.mark.parametrize("seed", range(10))
def test_two_opt_delta_exact_on_asymmetric(seed):
    """The O(1) delta must equal a full re-evaluation, including the reversed internal edges."""
    m = ScenarioGenerator(seed).synthetic_matrix(9, asymmetry=0.8)
    rng = np.random.default_rng(seed)
    genes = rng.permutation(9) + 1
    seq = np.array((0, *genes, 10))
    fwd, bwd = _prefix(seq, m.values)
    base = m.route_length(genes)
    for i in range(1, len(seq) - 2):
        for j in range(i + 1, len(seq) - 1):
            new = seq.copy()
            new[i:j + 1] = new[i:j + 1][::-1]
            assert two_opt_delta(seq, m.values, fwd, bwd, i, j) == pytest.approx(m.route_length(new[1:-1]) - base)


def test_symmetric_only_delta_would_be_wrong():
    """Documents why the internal term matters: ignoring it mis-scores reversals on one-way streets."""
    m = ScenarioGenerator(3).synthetic_matrix(6, asymmetry=0.9)
    seq = np.array((0, 1, 2, 3, 4, 5, 6, 7))
    d = m.values
    i, j = 2, 5
    naive = d[seq[i - 1], seq[j]] + d[seq[i], seq[j + 1]] - d[seq[i - 1], seq[i]] - d[seq[j], seq[j + 1]]
    new = seq.copy()
    new[i:j + 1] = new[i:j + 1][::-1]
    true = m.route_length(new[1:-1]) - m.route_length(seq[1:-1])
    assert abs(naive - true) > 1.0


def test_two_opt_reaches_local_optimum(asym_matrix):
    genes, moves, cancelled = two_opt(asym_matrix, tuple(range(1, 11)))
    assert not cancelled and moves > 0
    seq = np.array((0, *genes, 11))
    fwd, bwd = _prefix(seq, asym_matrix.values)
    for i in range(1, len(seq) - 2):
        for j in range(i + 1, len(seq) - 1):
            assert two_opt_delta(seq, asym_matrix.values, fwd, bwd, i, j) >= -1e-6


def test_nearest_neighbor_uses_outgoing_direction():
    # From the station, employee 2 is closest outbound (d[0,2]=1) though inbound d[2,0]=100.
    v = np.array([
        [0, 5, 1, 50],
        [5, 0, 2, 10],
        [100, 2, 0, 10],
        [50, 10, 10, 0],
    ], dtype=float)
    assert nearest_neighbor_route(DistanceMatrix(v)) == (2, 1)


def test_held_karp_equals_brute_force():
    for seed in range(5):
        m = ScenarioGenerator(seed).synthetic_matrix(7, asymmetry=0.5)
        genes, val = held_karp(m)
        bval, _ = brute(m)
        assert val == pytest.approx(bval)
        assert m.route_length(genes) == pytest.approx(bval)


def test_brute_force_optimizer_and_limit():
    m = ScenarioGenerator(1).synthetic_matrix(6, asymmetry=0.3)
    r = BruteForce().optimize(m)
    assert r.best_distance == pytest.approx(brute(m)[0])
    assert r.evaluations == 720
    with pytest.raises(ValueError):
        BruteForce(max_employees=5).optimize(m)


def test_exact_optimizer_bounds_all_others(asym_matrix):
    exact = HeldKarp().optimize(asym_matrix).best_distance
    for opt in (NearestNeighbor(), NearestNeighborTwoOpt(), RandomSearch(2000)):
        r = opt.optimize(asym_matrix, seed=0)
        assert r.best_distance >= exact - 1e-6
        assert r.best_distance == pytest.approx(asym_matrix.route_length(r.best_genes))


def test_random_search_budget_and_curve(asym_matrix):
    r = RandomSearch(3000).optimize(asym_matrix, seed=4)
    assert r.evaluations == 3000
    xs = [e for e, _ in r.convergence]
    ys = [d for _, d in r.convergence]
    assert xs == sorted(xs) and all(b <= a for a, b in zip(ys, ys[1:]))
    assert ys[-1] == r.best_distance


def test_nn_2opt_never_worse_than_nn(asym_matrix):
    a = NearestNeighbor().optimize(asym_matrix).best_distance
    b = NearestNeighborTwoOpt().optimize(asym_matrix).best_distance
    assert b <= a + 1e-9
