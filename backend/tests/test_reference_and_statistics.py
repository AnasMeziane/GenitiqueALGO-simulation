import itertools
import math

import pytest

from routelab.benchmark import compare_paired, exact_optimum, vargha_delaney_a12, wilcoxon_signed_rank
from routelab.benchmark.statistics import average_ranks, min_attainable_p
from routelab.scenarios import ScenarioGenerator


def brute(m):
    n = m.n_employees
    return min(m.route_length(p) for p in itertools.permutations(range(1, n + 1)))


def test_exact_reference_equals_exhaustive_enumeration():
    for seed in range(5):
        m = ScenarioGenerator(seed).synthetic_matrix(7, asymmetry=0.5)
        genes, val = exact_optimum(m)
        assert val == pytest.approx(brute(m))
        assert m.route_length(genes) == pytest.approx(val)
    with pytest.raises(ValueError):
        exact_optimum(ScenarioGenerator(0).synthetic_matrix(8), max_employees=7)


def test_average_ranks_with_ties():
    assert average_ranks([10, 20, 20, 30]) == [1, 2.5, 2.5, 4]


def test_wilcoxon_exact_textbook_values():
    # all 6 differences negative -> W+ = 0, exact two-sided p = 2/64
    r = wilcoxon_signed_rank([-1, -2, -3, -4, -5, -6])
    assert r["method"] == "exact" and r["w_plus"] == 0 and r["p_value"] == pytest.approx(2 / 64)
    # independent oracle: enumerate all 2^10 sign patterns of ranks 1..10
    r = wilcoxon_signed_rank([1, 2, -3, 4, 5, 6, 7, 8, -9, 10])
    below = sum(1 for k in range(11) for c in itertools.combinations(range(1, 11), k) if sum(c) <= 12)
    assert r["w_minus"] == 12 and r["p_value"] == pytest.approx(2 * below / 1024)
    assert min_attainable_p(5) == pytest.approx(0.0625)


def test_wilcoxon_zero_and_tied_differences():
    assert wilcoxon_signed_rank([0, 0, 0])["p_value"] is None
    r = wilcoxon_signed_rank([-1, -1, -2, -2, -3, 3, -4, -4])
    assert r["method"] == "normal approximation" and 0 < r["p_value"] < 1


def test_vargha_delaney():
    assert vargha_delaney_a12([1, 2], [3, 4]) == 1.0
    assert vargha_delaney_a12([3, 4], [1, 2]) == 0.0
    assert vargha_delaney_a12([1, 2], [1, 2]) == 0.5


def test_compare_paired_verdicts():
    ga = {s: 1000.0 + s for s in range(10)}
    sa_better = {s: v - 50 - s for s, v in ga.items()}
    c = compare_paired("x", ga, sa_better)
    assert c["sa_wins"] == 10 and c["verdict"] == "sa_better" and c["mean_difference_m"] < 0
    c = compare_paired("x", ga, dict(ga))
    assert c["ties"] == 10 and c["verdict"] == "no_significant_difference"
    few = compare_paired("x", {0: 10.0, 1: 10.0, 2: 10.0}, {0: 5.0, 1: 5.0, 2: 5.0})
    assert few["verdict"] == "no_significant_difference" and math.isclose(few["min_attainable_p"], 0.25)
