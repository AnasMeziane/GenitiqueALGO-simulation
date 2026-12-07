import pytest

from routelab.benchmark import BenchmarkConfig, BenchmarkInstance, BenchmarkRunner, best_so_far_at
from routelab.benchmark.runner import INITIAL_ROUTE_SEED_OFFSET
from routelab.optimization import CancelToken, random_route
from routelab.scenarios import ScenarioGenerator


def test_best_so_far_sampling():
    curve = [(1, 100.0), (5, 80.0), (20, 60.0)]
    assert best_so_far_at(curve, [0, 1, 4, 5, 19, 20, 100]) == [None, 100, 100, 80, 80, 60, 60]


def test_ga_vs_sa_equal_budgets_exact_gaps_and_pairing():
    inst = [BenchmarkInstance("s7", ScenarioGenerator(1).synthetic_matrix(7, asymmetry=0.3))]
    cfg = BenchmarkConfig(seeds=[0, 1, 2], evaluation_budget=2000, ga={"population_size": 30},
                          sa={"neighborhood": "inversion"}, checkpoints=10)
    rep = BenchmarkRunner(cfg).run(inst)
    assert rep["status"] == "completed" and rep["format"] == "routelab.benchmark/2"
    assert rep["instances"][0]["optimum_m"] is not None
    assert {a["algorithm"] for a in rep["aggregates"]} == {"genetic", "simulated_annealing"}
    for a in rep["aggregates"]:
        assert a["runs"] == 3 and a["mean_gap_percent"] >= -1e-6  # nothing beats the exact optimum
    for r in rep["runs"]:
        assert r["evaluations"] == 2000  # identical budgets, SA calibration included
        # both algorithms of a seed started from the same shared random route
        start = random_route(7, INITIAL_ROUTE_SEED_OFFSET + r["seed"])
        assert r["initial_distance_m"] == pytest.approx(inst[0].matrix.route_length(start), abs=0.01)
        assert r["best_distance_m"] <= r["initial_distance_m"] + 1e-6
    sa_runs = [r for r in rep["runs"] if r["algorithm"] == "simulated_annealing"]
    assert all(r["extra"]["calibration_evaluations"] > 0 for r in sa_runs)
    curves = rep["convergence"]["curves"]["s7"]
    assert set(curves) == {"genetic", "simulated_annealing"}
    assert len(curves["simulated_annealing"]["mean"]) == len(rep["convergence"]["checkpoints"])
    (cmp_,) = rep["comparison"]
    assert cmp_["pairs"] == 3 and cmp_["sa_wins"] + cmp_["ga_wins"] + cmp_["ties"] == 3


def test_removed_algorithms_are_unknown():
    for alg in ("random_search", "nearest_neighbor", "nearest_neighbor_2opt", "brute_force"):
        with pytest.raises(ValueError):
            BenchmarkConfig(algorithms=[alg])


def test_runner_cancellation():
    tok = CancelToken()
    tok.cancel()
    rep = BenchmarkRunner(BenchmarkConfig(seeds=[0])).run(
        [BenchmarkInstance("x", ScenarioGenerator(0).synthetic_matrix(5))], cancel=tok)
    assert rep["status"] == "cancelled" and rep["runs"] == []


def test_no_exact_reference_on_large_instance():
    rep = BenchmarkRunner(BenchmarkConfig(seeds=[0], evaluation_budget=500)).run(
        [BenchmarkInstance("big", ScenarioGenerator(0).synthetic_matrix(15))])
    assert rep["instances"][0]["optimum_m"] is None
    assert all(r["gap_percent"] is None for r in rep["runs"])
