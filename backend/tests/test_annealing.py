import math
import threading

import numpy as np
import pytest

from routelab.benchmark import exact_optimum
from routelab.distance import DistanceMatrix
from routelab.optimization import (
    CancelToken,
    GeometricCoolingSchedule,
    InsertionNeighborhood,
    InversionNeighborhood,
    LinearCoolingSchedule,
    MetropolisAcceptanceCriterion,
    MixedNeighborhood,
    RouteObjective,
    SAConfig,
    SimulatedAnnealing,
    SwapNeighborhood,
    metropolis_probability,
    neighborhood_by_name,
)
from routelab.optimization.rand import BufferedRandom
from routelab.scenarios import ScenarioGenerator
from routelab.simulation import (
    SA_EVENT_TYPES,
    AnnealingStarted,
    MoveEvaluated,
    SimulationEngine,
    TemperatureLevelCompleted,
)

FAST = SAConfig(max_iterations=3000, iterations_per_temperature=50)


# ---------------------------------------------------------------------- acceptance
def test_metropolis_probability_formula_and_edge_cases():
    assert metropolis_probability(-5.0, 10.0) == 1.0
    assert metropolis_probability(0.0, 10.0) == 1.0
    assert metropolis_probability(100.0, 50.0) == pytest.approx(math.exp(-2))
    assert metropolis_probability(100.0, 0.0) == 0.0  # zero temperature: no division by zero
    assert metropolis_probability(100.0, -1.0) == 0.0
    assert metropolis_probability(100.0, math.inf) == 0.0
    assert metropolis_probability(1e9, 1e-3) == 0.0  # would underflow; no exception


def test_metropolis_decisions_and_reasons():
    acc = MetropolisAcceptanceCriterion()
    rng = BufferedRandom(0)
    assert acc.decide(-3.0, 10.0, rng).reason == "improved"
    eq = acc.decide(0.0, 10.0, rng)
    assert eq.accepted and eq.reason == "equal" and eq.random_value is None
    d = acc.decide(5.0, 0.0, rng)
    assert not d.accepted and d.reason == "rejected" and d.probability == 0.0
    # a worsening move is accepted iff the uniform draw is below exp(-delta/T)
    outcomes = [acc.decide(50.0, 100.0, rng) for _ in range(4000)]
    for o in outcomes:
        assert o.accepted == (o.random_value < o.probability)
    rate = sum(o.accepted for o in outcomes) / len(outcomes)
    assert rate == pytest.approx(math.exp(-0.5), abs=0.03)


# ---------------------------------------------------------------------- neighbourhoods
@pytest.mark.parametrize("op,positions,expected", [
    (SwapNeighborhood(), (1, 5), (1, 6, 3, 4, 5, 2, 7)),
    (InversionNeighborhood(), (1, 4), (1, 5, 4, 3, 2, 6, 7)),
    (InsertionNeighborhood(), (1, 4), (1, 3, 4, 5, 2, 6, 7)),
])
def test_neighbourhood_examples_from_the_specification(op, positions, expected):
    rec = op.propose((1, 2, 3, 4, 5, 6, 7), BufferedRandom(0), positions=positions)
    assert rec.after == expected and rec.before == (1, 2, 3, 4, 5, 6, 7)


@pytest.mark.parametrize("name", ["swap", "inversion", "insertion", "mixed"])
def test_neighbours_are_permutations_and_differ(name):
    op = neighborhood_by_name(name)
    rng = BufferedRandom(3)
    genes = tuple(range(1, 13))
    for _ in range(500):
        rec = op.propose(genes, rng)
        assert sorted(rec.after) == list(range(1, 13))  # every employee exactly once
        assert rec.after != rec.before  # distinct positions always change the route
        genes = rec.after


def test_mixed_neighbourhood_uses_every_operator():
    rng = BufferedRandom(1)
    seen = {MixedNeighborhood().propose(tuple(range(1, 9)), rng).operator for _ in range(200)}
    assert seen == {"swap", "inversion", "insertion"}


def test_unknown_neighbourhood():
    with pytest.raises(ValueError):
        neighborhood_by_name("two_opt")


def test_objective_matches_matrix_and_asymmetric_moves_are_scored_exactly(asym_matrix):
    obj = RouteObjective(asym_matrix)
    rng = np.random.default_rng(0)
    for _ in range(200):
        g = tuple(int(x) for x in rng.permutation(10) + 1)
        assert obj(g) == pytest.approx(asym_matrix.route_length(g), abs=1e-6)
    # a symmetric-only 2-opt delta would mis-score an inversion on one-way streets
    m = ScenarioGenerator(3).synthetic_matrix(6, asymmetry=0.9)
    seq = (0, 1, 2, 3, 4, 5, 6, 7)
    d = m.values
    i, j = 2, 5
    naive = d[seq[i - 1], seq[j]] + d[seq[i], seq[j + 1]] - d[seq[i - 1], seq[i]] - d[seq[j], seq[j + 1]]
    rec = InversionNeighborhood().propose(seq[1:-1], BufferedRandom(0), positions=(i - 1, j - 1))
    true = RouteObjective(m)(rec.after) - RouteObjective(m)(rec.before)
    assert true == pytest.approx(m.route_length(rec.after) - m.route_length(rec.before))
    assert abs(naive - true) > 1.0


# ---------------------------------------------------------------------- cooling
def test_cooling_schedules():
    g = GeometricCoolingSchedule(0.9)
    assert g.next(100.0) == pytest.approx(90.0)
    lin = LinearCoolingSchedule(30.0)
    assert lin.next(100.0) == pytest.approx(70.0) and lin.next(10.0) == 0.0
    for bad in (0.0, 1.0, 1.5):
        with pytest.raises(ValueError):
            GeometricCoolingSchedule(bad)
    with pytest.raises(ValueError):
        LinearCoolingSchedule(0.0)


@pytest.mark.parametrize("cls", [GeometricCoolingSchedule, LinearCoolingSchedule])
def test_fitted_schedule_reaches_min_temperature_on_last_level(cls):
    s = cls.fitted(1000.0, 1.0, 50)
    t = 1000.0
    for _ in range(49):
        t = s.next(t)
    assert t == pytest.approx(1.0, rel=1e-6)


# ---------------------------------------------------------------------- the algorithm
def test_reproducible_with_same_seed(asym_matrix):
    a = SimulatedAnnealing(FAST).optimize(asym_matrix, seed=7)
    b = SimulatedAnnealing(FAST).optimize(asym_matrix, seed=7)
    assert a.best_genes == b.best_genes and a.best_distance == b.best_distance
    def strip(snaps):
        return [{k: v for k, v in s.to_dict().items() if k != "elapsed_s"} for s in snaps]

    assert strip(a.history.snapshots) == strip(b.history.snapshots)
    assert [m.to_dict() for m in a.history.moves] == [m.to_dict() for m in b.history.moves]
    assert a.history.trace == b.history.trace
    c = SimulatedAnnealing(FAST).optimize(asym_matrix, seed=8)
    assert c.history.initial_genes != a.history.initial_genes


def test_best_so_far_never_worsens_and_is_returned(asym_matrix):
    r = SimulatedAnnealing(FAST).optimize(asym_matrix, seed=2)
    snaps = r.history.snapshots
    bsf = [s.best_so_far_distance for s in snaps]
    assert all(b <= a + 1e-9 for a, b in zip(bsf, bsf[1:]))
    for s in snaps:
        assert s.best_so_far_distance <= s.current_distance + 1e-9
        assert s.best_so_far_distance <= s.level_min_distance + 1e-9
    assert r.best_distance == pytest.approx(asym_matrix.route_length(r.best_genes))
    assert r.best_distance <= min(c for _, c, _, _ in r.history.trace) + 1e-6
    assert sorted(r.best_genes) == list(range(1, 11))
    # the current route really does go uphill at high temperature
    assert sum(s.accepted_worse for s in snaps) > 0
    assert any(b[1] > a[1] for a, b in zip(r.history.trace, r.history.trace[1:]))


def test_evaluation_budget_includes_calibration(asym_matrix):
    cfg = SAConfig(max_iterations=None, calibration_samples=100)
    r = SimulatedAnnealing(cfg).optimize(asym_matrix, seed=0, max_evaluations=4321)
    cal = r.history.calibration
    assert r.evaluations == 4321
    assert r.extra["iterations"] == 4321 - 1 - cal.samples
    assert r.extra["stop_reason"] == "evaluation_budget"
    # calibration never eats more than 10% of a budget
    tiny = SimulatedAnnealing(cfg).optimize(asym_matrix, seed=0, max_evaluations=200)
    assert tiny.history.calibration.samples <= 20 and tiny.evaluations == 200


def test_automatic_calibration_formula(asym_matrix):
    r = SimulatedAnnealing(SAConfig(initial_acceptance=0.8, max_iterations=500)).optimize(asym_matrix, seed=1)
    cal = r.history.calibration
    assert cal.method == "automatic" and cal.positive_samples > 0 and not cal.fallback
    assert cal.initial_temperature == pytest.approx(-cal.representative_delta / math.log(0.8))
    assert cal.min_temperature == pytest.approx(cal.initial_temperature * 1e-3)
    assert r.history.snapshots[0].temperature == pytest.approx(cal.initial_temperature)
    # fitted to the 500-iteration horizon: the last level runs at T_min
    assert cal.fitted_to_budget and cal.planned_levels == 5
    assert r.history.snapshots[-1].temperature == pytest.approx(cal.min_temperature, rel=1e-6)


def test_calibration_fallback_when_no_move_is_worse():
    v = np.full((7, 7), 100.0)
    np.fill_diagonal(v, 0.0)
    r = SimulatedAnnealing(SAConfig(max_iterations=200)).optimize(DistanceMatrix(v), seed=0)
    cal = r.history.calibration
    assert cal.fallback and cal.positive_samples == 0 and cal.initial_temperature > 0 and cal.note
    assert r.best_distance == pytest.approx(600.0)


def test_manual_temperature_and_explicit_cooling_rate(asym_matrix):
    cfg = SAConfig(initial_temperature=2000.0, min_temperature=20.0, cooling_rate=0.8, max_iterations=None,
                   iterations_per_temperature=10)
    r = SimulatedAnnealing(cfg).optimize(asym_matrix, seed=0)
    temps = [s.temperature for s in r.history.snapshots]
    assert temps[0] == 2000.0 and r.history.calibration.method == "manual" and r.history.calibration.samples == 0
    assert all(b == pytest.approx(a * 0.8) for a, b in zip(temps, temps[1:]))
    assert r.extra["stop_reason"] == "min_temperature" and temps[-1] >= 20.0 > temps[-1] * 0.8
    assert len(temps) == math.floor(math.log(20 / 2000) / math.log(0.8)) + 1


def test_linear_cooling_constant_step(asym_matrix):
    r = SimulatedAnnealing(SAConfig(cooling_schedule="linear", max_iterations=2000,
                                    iterations_per_temperature=100)).optimize(asym_matrix, seed=0)
    temps = [s.temperature for s in r.history.snapshots]
    steps = [a - b for a, b in zip(temps, temps[1:])]
    assert all(s == pytest.approx(steps[0]) for s in steps) and steps[0] > 0


def test_zero_temperature_is_pure_descent(asym_matrix):
    r = SimulatedAnnealing(SAConfig(initial_temperature=0.0, max_iterations=2000)).optimize(asym_matrix, seed=3)
    assert sum(s.accepted_worse for s in r.history.snapshots) == 0
    currents = [c for _, c, _, _ in r.history.trace]
    assert all(b <= a + 1e-9 for a, b in zip(currents, currents[1:]))


def test_levels_and_iterations_are_distinct(asym_matrix):
    r = SimulatedAnnealing(SAConfig(max_iterations=1234, iterations_per_temperature=100)).optimize(asym_matrix, seed=0)
    snaps = r.history.snapshots
    assert r.extra["iterations"] == 1234 and len(snaps) == 13  # 12 full levels + a partial one
    assert [s.proposed for s in snaps] == [100] * 12 + [34]
    for s in snaps:
        assert s.accepted_improving + s.accepted_equal + s.accepted_worse + s.rejected == s.proposed


def test_stagnation_limit(asym_matrix):
    r = SimulatedAnnealing(SAConfig(initial_temperature=0.0, max_iterations=100_000, stagnation_limit=300)
                           ).optimize(asym_matrix, seed=0)
    assert r.extra["stop_reason"] == "stagnation" and r.extra["iterations"] < 100_000


def test_needs_a_stopping_condition(asym_matrix):
    with pytest.raises(ValueError):
        SimulatedAnnealing(SAConfig(initial_temperature=0.0, max_iterations=None)).optimize(asym_matrix, seed=0)


def test_invalid_configs():
    for kw in ({"initial_acceptance": 1.0}, {"cooling_rate": 1.0}, {"iterations_per_temperature": 0},
               {"neighborhood": "2opt"}, {"cooling_schedule": "log"}, {"initial_temperature": -1.0}):
        with pytest.raises(ValueError):
            SAConfig(**kw)
    with pytest.raises(ValueError):  # T_min above T0
        SimulatedAnnealing(SAConfig(initial_temperature=10.0, min_temperature=50.0)).optimize(
            ScenarioGenerator(0).synthetic_matrix(5), seed=0)


def test_explicit_initial_solution(asym_matrix):
    start = tuple(range(10, 0, -1))
    r = SimulatedAnnealing(FAST).optimize(asym_matrix, seed=0, initial_solution=start)
    assert r.history.initial_genes == start
    assert r.history.initial_distance == pytest.approx(asym_matrix.route_length(start))
    with pytest.raises(ValueError):
        SimulatedAnnealing(FAST).optimize(asym_matrix, seed=0, initial_solution=(1, 2, 3))


def test_single_employee():
    m = ScenarioGenerator(0).synthetic_matrix(1)
    r = SimulatedAnnealing(FAST).optimize(m, seed=0)
    assert r.best_genes == (1,) and r.extra["stop_reason"] == "no_neighbours"


def test_recorded_moves_obey_the_metropolis_rule(asym_matrix):
    r = SimulatedAnnealing(SAConfig(max_iterations=3000, record_initial_moves=200)).optimize(asym_matrix, seed=5)
    moves = r.history.moves
    assert len(moves) >= 200 and {m.decision for m in moves} >= {"improved", "accepted_worse", "rejected"}
    obj = RouteObjective(asym_matrix)
    for mv in moves:
        assert mv.delta == pytest.approx(mv.candidate_distance - mv.current_distance)
        assert mv.candidate_distance == pytest.approx(obj(mv.after))
        assert sorted(mv.after) == sorted(mv.before)
        if mv.decision == "accepted_worse":
            assert mv.delta > 0 and mv.random_value < mv.probability
            assert mv.probability == pytest.approx(math.exp(-mv.delta / mv.temperature))
        elif mv.decision == "rejected":
            assert mv.delta > 0 and (mv.random_value is None or mv.random_value >= mv.probability)
        else:
            assert mv.delta <= 1e-9 and mv.probability == 1.0
    # consecutive recorded moves chain: the next move starts from the accepted (or kept) route
    for a, b in zip(moves, moves[1:]):
        if b.iteration == a.iteration + 1:
            assert b.before == (a.after if a.decision != "rejected" else a.before)


def test_finds_exact_optimum_on_small_asymmetric_instance():
    m = ScenarioGenerator(11).synthetic_matrix(8, asymmetry=0.5)
    _, opt = exact_optimum(m)
    r = SimulatedAnnealing(SAConfig(neighborhood="inversion", max_iterations=20_000)).optimize(m, seed=0)
    assert r.best_distance == pytest.approx(opt)


def test_events_through_simulation_engine(asym_matrix):
    run = SimulationEngine(SimulatedAnnealing(FAST)).run(asym_matrix, seed=1)
    c = run.event_counts
    assert set(c) == {t.type for t in SA_EVENT_TYPES}
    assert c["AnnealingStarted"] == 1 and c["OptimizationCompleted"] == 1
    assert c["TemperatureLevelCompleted"] == len(run.result.history.snapshots)
    assert c["MoveEvaluated"] == len(run.result.history.moves)
    assert any(isinstance(e, AnnealingStarted) for e in run.events)
    assert any(isinstance(e, MoveEvaluated) for e in run.events)
    assert not any(isinstance(e, TemperatureLevelCompleted) for e in run.events)  # bulky: kept in history only
    started = next(e for e in run.events if isinstance(e, AnnealingStarted))
    assert started.to_dict()["calibration"]["method"] == "automatic"


def test_cancellation_stops_promptly(asym_matrix):
    token = CancelToken()
    out = {}

    def work():
        out["r"] = SimulatedAnnealing(SAConfig(max_iterations=5_000_000)).optimize(asym_matrix, seed=0, cancel=token)

    t = threading.Thread(target=work)
    t.start()
    token.cancel()
    t.join(timeout=10)
    assert not t.is_alive() and out["r"].status == "cancelled"
