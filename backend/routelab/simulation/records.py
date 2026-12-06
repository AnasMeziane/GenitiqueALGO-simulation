"""Immutable records of what the algorithm actually did.

These are the raw material for every animation: the frontend never invents a
tournament, a crossover or a mutation — it replays these records.
All containers are tuples, all dataclasses are frozen: snapshots cannot be
mutated after they are taken (tested in ``test_snapshots.py``).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Literal, Optional

Genes = tuple[int, ...]


def _plain(obj):
    """asdict + tuples -> lists, floats rounded for compact JSON."""
    if isinstance(obj, float):
        return round(obj, 2)
    if isinstance(obj, (list, tuple)):
        return [_plain(x) for x in obj]
    if isinstance(obj, dict):
        return {k: _plain(v) for k, v in obj.items()}
    return obj


class Record:
    def to_dict(self) -> dict:
        return _plain(asdict(self))  # type: ignore[arg-type]


@dataclass(frozen=True)
class TournamentRecord(Record):
    participant_indices: tuple[int, ...]  # indices in the current population
    participants: tuple[Genes, ...]
    distances: tuple[float, ...]
    winner_position: int  # index into participants

    @property
    def winner(self) -> Genes:
        return self.participants[self.winner_position]


@dataclass(frozen=True)
class FillStep(Record):
    """One step of the circular scan of the *other* parent during Order Crossover."""

    donor_position: int
    gene: int
    action: Literal["place", "skip"]
    child_position: Optional[int]


@dataclass(frozen=True)
class ChildTrace(Record):
    genes: Genes
    segment_parent: int  # 1 or 2: parent whose segment is copied
    fill_parent: int  # the other parent, scanned circularly
    inherited_positions: tuple[int, ...]
    steps: tuple[FillStep, ...]


@dataclass(frozen=True)
class CrossoverTrace(Record):
    operator: str
    cut_start: int  # inclusive
    cut_end: int  # inclusive
    parent1: Genes
    parent2: Genes
    child1: ChildTrace
    child2: ChildTrace


@dataclass(frozen=True)
class MutationRecord(Record):
    operator: str  # swap | inversion | insertion
    positions: tuple[int, int]
    before: Genes
    after: Genes


@dataclass(frozen=True)
class ReproductionEvent(Record):
    """Everything about producing two children from two parents in one generation."""

    generation: int  # generation whose population the parents were drawn from
    index: int  # reproduction number within the generation
    tournaments: tuple[TournamentRecord, TournamentRecord]
    parent1: Genes
    parent2: Genes
    parent_distances: tuple[float, float]
    crossover: Optional[CrossoverTrace]  # None when crossover was skipped (crossover_rate)
    children_before_mutation: tuple[Genes, Genes]
    distances_before_mutation: tuple[float, float]  # diagnostic lookups, not counted as evaluations
    mutations: tuple[Optional[MutationRecord], Optional[MutationRecord]]
    children: tuple[Genes, Genes]
    child_distances: tuple[float, float]


@dataclass(frozen=True)
class GenerationSnapshot(Record):
    generation: int
    best_genes: Genes  # best of this generation's population
    best_distance: float
    best_so_far_genes: Genes
    best_so_far_distance: float
    mean_distance: float
    std_distance: float
    median_distance: float
    worst_distance: float
    quantiles: tuple[float, float, float, float, float]  # p10, p25, p50, p75, p90
    diversity: float  # mean pairwise share of directed edges not shared (0 = clones)
    unique_ratio: float  # distinct chromosomes / population size
    evaluations: int  # cumulative objective evaluations
    elapsed_s: float
    improved: bool  # did best-so-far strictly improve in this generation?
    population_distances: Optional[tuple[int, ...]] = None  # rounded metres, sorted
