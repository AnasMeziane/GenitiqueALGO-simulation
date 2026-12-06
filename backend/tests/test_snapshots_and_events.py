import dataclasses
import json

import pytest

from routelab.optimization import GAConfig, GeneticAlgorithm
from routelab.simulation import SimulationEngine


@pytest.fixture
def run(asym_matrix):
    return SimulationEngine(GeneticAlgorithm(GAConfig(population_size=20, generations=10))).run(asym_matrix, seed=3)


def test_snapshots_are_immutable(run):
    snap = run.result.history.snapshots[3]
    with pytest.raises(dataclasses.FrozenInstanceError):
        snap.best_distance = 0  # type: ignore[misc]
    assert isinstance(snap.best_genes, tuple)
    assert isinstance(snap.population_distances, tuple)
    with pytest.raises(TypeError):
        snap.best_genes[0] = 99  # type: ignore[index]


def test_reproduction_records_are_immutable(run):
    rep = run.result.history.reproductions[0]
    with pytest.raises(dataclasses.FrozenInstanceError):
        rep.parent1 = ()  # type: ignore[misc]
    if rep.crossover:
        with pytest.raises(dataclasses.FrozenInstanceError):
            rep.crossover.cut_start = 0  # type: ignore[misc]


def test_later_generations_do_not_alter_earlier_snapshots(asym_matrix):
    """A snapshot taken at generation g must stay identical after the run continues."""
    captured = {}

    def grab(ev):
        if ev.type == "GenerationCompleted" and ev.generation == 2:
            captured["json"] = json.dumps(ev.snapshot.to_dict())
            captured["obj"] = ev.snapshot

    eng = SimulationEngine(GeneticAlgorithm(GAConfig(population_size=20, generations=30)))
    eng.subscribe(grab)
    eng.run(asym_matrix, seed=0)
    assert json.dumps(captured["obj"].to_dict()) == captured["json"]


def test_events_serialise_to_json(run):
    for ev in run.events:
        d = ev.to_dict()
        assert d["type"] == ev.type
        json.dumps(d)
    json.dumps([s.to_dict() for s in run.result.history.snapshots])
    json.dumps([r.to_dict() for r in run.result.history.reproductions])


def test_engine_counts_and_bounds(asym_matrix):
    eng = SimulationEngine(GeneticAlgorithm(GAConfig(population_size=20, generations=10)), max_events=5)
    r = eng.run(asym_matrix, seed=0)
    assert len(r.events) == 5
    assert r.event_counts["GenerationCompleted"] == 11
