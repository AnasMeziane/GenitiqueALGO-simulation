import threading

import numpy as np
import pytest

from routelab.distance import DistanceMatrix, EuclideanDistanceProvider
from routelab.domain import GeographicLocation
from routelab.benchmark import exact_optimum
from routelab.optimization import CancelToken, GAConfig, GeneticAlgorithm
from routelab.scenarios import ScenarioGenerator
from routelab.simulation import (
    GA_EVENT_TYPES,
    BestSolutionImproved,
    GenerationCompleted,
    OptimizationCompleted,
    PopulationInitialized,
    SimulationEngine,
)

SMALL = GAConfig(population_size=40, generations=60)


def test_reproducible_with_same_seed(asym_matrix):
    a = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=7)
    b = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=7)
    assert a.best_genes == b.best_genes and a.best_distance == b.best_distance
    assert [s.best_so_far_distance for s in a.history.snapshots] == [s.best_so_far_distance for s in b.history.snapshots]
    assert [r.to_dict() for r in a.history.reproductions] == [r.to_dict() for r in b.history.reproductions]


def test_different_seeds_explore_differently(asym_matrix):
    a = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=1)
    b = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=2)
    assert a.history.snapshots[0].mean_distance != b.history.snapshots[0].mean_distance


def test_best_route_is_valid_and_correctly_scored(asym_matrix):
    r = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=3)
    assert sorted(r.best_genes) == list(range(1, 11))
    assert r.best_distance == pytest.approx(asym_matrix.route_length(r.best_genes))


def test_best_so_far_is_monotone_and_elitism_keeps_best(asym_matrix):
    r = GeneticAlgorithm(GAConfig(population_size=30, generations=80, elite_count=1)).optimize(asym_matrix, seed=4)
    bsf = [s.best_so_far_distance for s in r.history.snapshots]
    assert all(b <= a + 1e-9 for a, b in zip(bsf, bsf[1:]))
    gen_best = [s.best_distance for s in r.history.snapshots]
    # with elitism the population's best never gets worse either
    assert all(b <= a + 1e-9 for a, b in zip(gen_best, gen_best[1:]))
    # 'improved' flags are honest
    for prev, cur in zip(r.history.snapshots, r.history.snapshots[1:]):
        assert cur.improved == (cur.best_so_far_distance < prev.best_so_far_distance - 1e-9)


def test_finds_exact_optimum_on_small_asymmetric_instance():
    m = ScenarioGenerator(11).synthetic_matrix(8, asymmetry=0.5)
    _, opt = exact_optimum(m)
    r = GeneticAlgorithm(GAConfig(population_size=60, generations=150)).optimize(m, seed=0)
    assert r.best_distance == pytest.approx(opt)


def test_dependency_injection_same_instance_on_different_matrices(sym_matrix, asym_matrix):
    """One GA instance, unchanged, on a synthetic matrix and on a geographic (Euclidean-provider) matrix."""
    ga = GeneticAlgorithm(SMALL)
    locs = [GeographicLocation(31.62 + 0.004 * np.sin(k), -8.0 + 0.004 * np.cos(k)) for k in range(9)]
    geo_matrix = EuclideanDistanceProvider().build_matrix(locs)
    for m in (sym_matrix, asym_matrix, geo_matrix):
        r = ga.optimize(m, seed=0)
        assert sorted(r.best_genes) == list(range(1, m.n_employees + 1))


def test_evaluation_budget_is_respected(asym_matrix):
    r = GeneticAlgorithm(GAConfig(population_size=50, generations=10_000)).optimize(asym_matrix, seed=0,
                                                                                      max_evaluations=1234)
    assert r.evaluations == 1234


def test_cancellation_stops_promptly(asym_matrix):
    token = CancelToken()
    seen = []

    def listener(ev):
        seen.append(ev)
        if isinstance(ev, GenerationCompleted) and ev.generation == 5:
            token.cancel()

    r = GeneticAlgorithm(GAConfig(population_size=20, generations=10_000)).optimize(
        asym_matrix, seed=0, listener=listener, cancel=token)
    assert r.status == "cancelled"
    assert r.extra["generations_run"] == 5
    assert isinstance(seen[-1], OptimizationCompleted) and seen[-1].status == "cancelled"


def test_stagnation_limit(asym_matrix):
    r = GeneticAlgorithm(GAConfig(population_size=30, generations=5000, stagnation_limit=15)).optimize(asym_matrix,
                                                                                                         seed=0)
    assert r.extra["generations_run"] < 5000
    tail = r.history.snapshots[-15:]
    assert not any(s.improved for s in tail)


def test_event_stream_types_and_order(asym_matrix):
    engine = SimulationEngine(GeneticAlgorithm(GAConfig(population_size=20, generations=8,
                                                        record_reproductions_per_generation=2)))
    received = []
    engine.subscribe(received.append)
    run = engine.run(asym_matrix, seed=1)
    assert isinstance(received[0], PopulationInitialized)
    assert isinstance(received[-1], OptimizationCompleted)
    types = {e.type for e in received}
    assert types == {t.type for t in GA_EVENT_TYPES}
    gens = [e.generation for e in received if isinstance(e, GenerationCompleted)]
    assert gens == list(range(9))
    assert run.event_counts["ParentsSelected"] == 16  # 2 recorded per generation x 8
    improvements = [e for e in received if isinstance(e, BestSolutionImproved)]
    assert all(b.distance < a.distance for a, b in zip(improvements, improvements[1:]))


def test_recorded_reproductions_are_real(asym_matrix):
    """Every recorded child must be reproducible from its parents and recorded operator decisions."""
    from routelab.optimization import OrderCrossover, mutation_by_name

    r = GeneticAlgorithm(GAConfig(population_size=20, generations=30)).optimize(asym_matrix, seed=9)
    assert len(r.history.reproductions) == 30
    for rep in r.history.reproductions:
        for t in rep.tournaments:
            assert t.distances[t.winner_position] == min(t.distances)
        snap = r.history.snapshots[rep.generation]
        assert sorted(rep.parent_distances[0:1])[0] >= snap.best_distance - 1e-6
        if rep.crossover:
            t = OrderCrossover().crossover(rep.parent1, rep.parent2, np.random.default_rng(0),
                                           cut=(rep.crossover.cut_start, rep.crossover.cut_end))
            assert (t.child1.genes, t.child2.genes) == rep.children_before_mutation
        for before, mut, final, d in zip(rep.children_before_mutation, rep.mutations, rep.children,
                                         rep.child_distances):
            if mut is None:
                assert final == before
            else:
                assert mutation_by_name(mut.operator).mutate(before, np.random.default_rng(0),
                                                             positions=mut.positions).after == final
            assert d == pytest.approx(asym_matrix.route_length(final))


def test_population_statistics_consistent(asym_matrix):
    r = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=2)
    for s in r.history.snapshots:
        pd = s.population_distances
        assert len(pd) == SMALL.population_size
        assert min(pd) == round(s.best_distance)
        assert s.best_distance <= s.quantiles[0] <= s.median_distance <= s.quantiles[4] <= s.worst_distance
        assert 0 <= s.diversity <= 1 and 0 < s.unique_ratio <= 1


def test_ga_thread_safety_parallel_runs(asym_matrix):
    results = {}

    def go(seed):
        results[seed] = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=seed).best_distance

    threads = [threading.Thread(target=go, args=(s,)) for s in (1, 1, 2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    solo = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=1).best_distance
    assert results[1] == solo


@pytest.mark.parametrize("bad", [
    dict(population_size=2), dict(tournament_size=0), dict(crossover_rate=1.5), dict(elite_count=100),
    dict(mutation_operator="nope"), dict(generations=-1),
])
def test_invalid_config(bad):
    with pytest.raises(ValueError):
        GAConfig(**bad)


def test_single_employee_problem():
    m = DistanceMatrix(np.array([[0, 5, 9], [5, 0, 3], [9, 3, 0]], dtype=float))
    r = GeneticAlgorithm(GAConfig(population_size=4, generations=3)).optimize(m, seed=0)
    assert r.best_genes == (1,) and r.best_distance == 8


def test_shared_initial_solution_joins_population(asym_matrix):
    start = tuple(range(10, 0, -1))
    r = GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=0, initial_solution=start)
    assert r.history.snapshots[0].best_so_far_distance <= asym_matrix.route_length(start) + 1e-9
    with pytest.raises(ValueError):
        GeneticAlgorithm(SMALL).optimize(asym_matrix, seed=0, initial_solution=(1, 1, 2))
