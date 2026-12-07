"""Typed simulation events emitted by optimizers through an ``EventListener``.

The ``generation`` field is the optimizer's own step counter: a GA generation,
or a Simulated Annealing temperature level.

Granularity: per-generation events (FitnessEvaluated, ElitePreserved,
GenerationCompleted, BestSolutionImproved) are emitted every generation.
Per-reproduction events (ParentsSelected, CrossoverStarted, SegmentInherited,
ChildGenerated, MutationApplied) are emitted only for the reproductions the
GA was configured to record (``record_reproductions_per_generation``), to keep
event volume bounded. Those are real reproductions, not re-enactments.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import ClassVar, Optional, Protocol

from .records import (
    AnnealingEvent,
    AnnealingSnapshot,
    ChildTrace,
    FillStep,
    GenerationSnapshot,
    Genes,
    MutationRecord,
    TemperatureCalibration,
    TournamentRecord,
    _plain,
)


@dataclass(frozen=True)
class SimulationEvent:
    generation: int
    type: ClassVar[str] = "SimulationEvent"

    def to_dict(self) -> dict:
        d = _plain(asdict(self))
        d["type"] = self.type
        return d


@dataclass(frozen=True)
class PopulationInitialized(SimulationEvent):
    population: tuple[Genes, ...] = ()
    type: ClassVar[str] = "PopulationInitialized"


@dataclass(frozen=True)
class FitnessEvaluated(SimulationEvent):
    distances: tuple[float, ...] = ()
    evaluations: int = 0
    type: ClassVar[str] = "FitnessEvaluated"


@dataclass(frozen=True)
class ParentsSelected(SimulationEvent):
    reproduction_index: int = 0
    tournaments: tuple[TournamentRecord, ...] = ()
    type: ClassVar[str] = "ParentsSelected"


@dataclass(frozen=True)
class CrossoverStarted(SimulationEvent):
    reproduction_index: int = 0
    operator: str = "order"
    parent1: Genes = ()
    parent2: Genes = ()
    cut_start: int = 0
    cut_end: int = 0
    type: ClassVar[str] = "CrossoverStarted"


@dataclass(frozen=True)
class SegmentInherited(SimulationEvent):
    reproduction_index: int = 0
    child: int = 1
    from_parent: int = 1
    positions: tuple[int, ...] = ()
    genes: Genes = ()
    type: ClassVar[str] = "SegmentInherited"


@dataclass(frozen=True)
class ChildGenerated(SimulationEvent):
    reproduction_index: int = 0
    child: int = 1
    genes: Genes = ()
    fill_steps: tuple[FillStep, ...] = ()
    type: ClassVar[str] = "ChildGenerated"


@dataclass(frozen=True)
class MutationApplied(SimulationEvent):
    reproduction_index: int = 0
    child: int = 1
    mutation: Optional[MutationRecord] = None
    type: ClassVar[str] = "MutationApplied"


@dataclass(frozen=True)
class ElitePreserved(SimulationEvent):
    elites: tuple[Genes, ...] = ()
    distances: tuple[float, ...] = ()
    type: ClassVar[str] = "ElitePreserved"


@dataclass(frozen=True)
class GenerationCompleted(SimulationEvent):
    snapshot: Optional[GenerationSnapshot] = None
    type: ClassVar[str] = "GenerationCompleted"


@dataclass(frozen=True)
class BestSolutionImproved(SimulationEvent):
    genes: Genes = ()
    distance: float = 0.0
    previous_distance: Optional[float] = None
    type: ClassVar[str] = "BestSolutionImproved"


@dataclass(frozen=True)
class OptimizationCompleted(SimulationEvent):
    best_genes: Genes = ()
    best_distance: float = 0.0
    evaluations: int = 0
    runtime_s: float = 0.0
    status: str = "completed"
    type: ClassVar[str] = "OptimizationCompleted"


@dataclass(frozen=True)
class AnnealingStarted(SimulationEvent):
    initial_genes: Genes = ()
    initial_distance: float = 0.0
    calibration: Optional[TemperatureCalibration] = None
    type: ClassVar[str] = "AnnealingStarted"


@dataclass(frozen=True)
class MoveEvaluated(SimulationEvent):
    """Emitted only for the moves the annealer was configured to record (bounded volume)."""

    move: Optional[AnnealingEvent] = None
    type: ClassVar[str] = "MoveEvaluated"


@dataclass(frozen=True)
class TemperatureLevelCompleted(SimulationEvent):
    snapshot: Optional[AnnealingSnapshot] = None
    type: ClassVar[str] = "TemperatureLevelCompleted"


class EventListener(Protocol):
    def __call__(self, event: SimulationEvent) -> None: ...


def child_events(generation: int, idx: int, trace: ChildTrace, child: int) -> list[SimulationEvent]:
    return [
        SegmentInherited(generation, idx, child, trace.segment_parent, trace.inherited_positions,
                         tuple(trace.genes[p] for p in trace.inherited_positions)),
        ChildGenerated(generation, idx, child, trace.genes, trace.steps),
    ]


GA_EVENT_TYPES = [
    PopulationInitialized, FitnessEvaluated, ParentsSelected, CrossoverStarted, SegmentInherited,
    ChildGenerated, MutationApplied, ElitePreserved, GenerationCompleted, BestSolutionImproved,
    OptimizationCompleted,
]
SA_EVENT_TYPES = [AnnealingStarted, MoveEvaluated, TemperatureLevelCompleted, BestSolutionImproved,
                  OptimizationCompleted]
ALL_EVENT_TYPES = list(dict.fromkeys(GA_EVENT_TYPES + SA_EVENT_TYPES))
