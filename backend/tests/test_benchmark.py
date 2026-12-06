import pytest

from routelab.benchmark import BenchmarkConfig, BenchmarkInstance, BenchmarkRunner, best_so_far_at
from routelab.optimization import CancelToken
from routelab.scenarios import ScenarioGenerator


def test_best_so_far_sampling():
    curve = [(1, 100.0), (5, 80.0), (20, 60.0)]
    assert best_so_far_at(curve, [0, 1, 4, 5, 19, 20, 100]) == [None, 100, 100, 80, 80, 60, 60]


def test_runner_small_instances_with_exact_gaps():
    inst = [BenchmarkInstance("s7", ScenarioGenerator(1).synthetic_matrix(7, asymmetry=0.3))]
    cfg = BenchmarkConfig(seeds=[0, 1], evaluation_budget=2000, ga={"population_size": 30}, checkpoints=10)
    rep = BenchmarkRunner(cfg).run(inst)
    assert rep["status"] == "completed"
    assert rep["instances"][0]["optimum_m"] is not None
    by_alg = {a["algorithm"]: a for a in rep["aggregates"]}
    assert set(by_alg) == {"random_search", "nearest_neighbor", "nearest_neighbor_2opt", "genetic", "brute_force"}
    assert by_alg["brute_force"]["mean_gap_percent"] == pytest.approx(0, abs=1e-6)
    for a in rep["aggregates"]:
        assert a["mean_gap_percent"] >= -1e-6  # nothing beats the exact optimum
    for r in rep["runs"]:
        if r["algorithm"] in ("genetic", "random_search"):
            assert r["evaluations"] == 2000  # equal budgets
    curves = rep["convergence"]["curves"]["s7"]
    assert len(curves["genetic"]["mean"]) == len(rep["convergence"]["checkpoints"])


def test_runner_cancellation():
    tok = CancelToken()
    tok.cancel()
    rep = BenchmarkRunner(BenchmarkConfig(seeds=[0])).run(
        [BenchmarkInstance("x", ScenarioGenerator(0).synthetic_matrix(5))], cancel=tok)
    assert rep["status"] == "cancelled" and rep["runs"] == []


def test_brute_force_skipped_on_large_instance():
    rep = BenchmarkRunner(BenchmarkConfig(seeds=[0], evaluation_budget=500, algorithms=["brute_force", "nearest_neighbor"])).run(
        [BenchmarkInstance("big", ScenarioGenerator(0).synthetic_matrix(15))])
    assert {r["algorithm"] for r in rep["runs"]} == {"nearest_neighbor"}
    assert rep["instances"][0]["optimum_m"] is None
