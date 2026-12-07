"""BaseOptimizer, OptimizationResult and shared helpers.

Optimizers depend only on ``DistanceMatrix`` (dependency injection): the same
GeneticAlgorithm instance works on a real Marrakech road matrix or on a
synthetic matrix built in a unit test.
"""

from __future__ import annotations

import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Optional

from ..distance.matrix import DistanceMatrix
from ..simulation.events import EventListener, SimulationEvent
from ..simulation.records import GenerationSnapshot, Genes, ReproductionEvent


class CancelToken:
    """Cooperative cancellation shared between a job and the optimizer thread."""

    def __init__(self) -> None:
        self._event = threading.Event()

    def cancel(self) -> None:
        self._event.set()

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()


class OptimizationCancelled(Exception):
    pass


@dataclass
class OptimizationHistory:
    snapshots: list[GenerationSnapshot] = field(default_factory=list)
    reproductions: list[ReproductionEvent] = field(default_factory=list)


@dataclass
class OptimizationResult:
    algorithm: str
    best_genes: Genes
    best_distance: float
    evaluations: int
    runtime_s: float
    seed: Optional[int]
    status: str = "completed"  # completed | cancelled
    convergence: list[tuple[int, float]] = field(default_factory=list)  # (evaluations, best-so-far)
    config: dict[str, Any] = field(default_factory=dict)
    history: Optional[Any] = None  # OptimizationHistory (GA) or AnnealingHistory (SA)
    extra: dict[str, Any] = field(default_factory=dict)

    def summary(self) -> dict:
        return {
            "algorithm": self.algorithm,
            "best_genes": list(self.best_genes),
            "best_distance_m": round(self.best_distance, 2),
            "evaluations": self.evaluations,
            "runtime_s": round(self.runtime_s, 4),
            "seed": self.seed,
            "status": self.status,
            "config": self.config,
            "extra": self.extra,
        }


class ConvergenceTracker:
    """Tracks the best-so-far solution against an objective-evaluation counter."""

    def __init__(self, budget: Optional[int] = None):
        self.budget = budget
        self.evaluations = 0
        self.best_genes: Genes = ()
        self.best_distance = float("inf")
        self.curve: list[tuple[int, float]] = []

    @property
    def exhausted(self) -> bool:
        return self.budget is not None and self.evaluations >= self.budget

    def remaining(self) -> Optional[int]:
        return None if self.budget is None else max(0, self.budget - self.evaluations)

    def observe(self, genes: Genes, distance: float, count: int = 1) -> bool:
        self.evaluations += count
        if distance < self.best_distance - 1e-9:
            self.best_distance = distance
            self.best_genes = tuple(genes)
            self.curve.append((self.evaluations, distance))
            return True
        return False

    def finish(self) -> list[tuple[int, float]]:
        if self.curve and self.curve[-1][0] != self.evaluations:
            self.curve.append((self.evaluations, self.best_distance))
        return self.curve


class BaseOptimizer(ABC):
    name: str = "abstract"
    label: str = "Abstract optimizer"
    stochastic: bool = True

    @abstractmethod
    def optimize(
        self,
        matrix: DistanceMatrix,
        *,
        seed: Optional[int] = None,
        max_evaluations: Optional[int] = None,
        listener: Optional[EventListener] = None,
        cancel: Optional[CancelToken] = None,
        initial_solution: Optional[Genes] = None,
    ) -> OptimizationResult:
        """Minimise the route length on ``matrix``.

        ``initial_solution`` (optional) is a valid pickup order the search starts from:
        Simulated Annealing's current route, or one member of the GA's initial population.
        """

    @staticmethod
    def _emit(listener: Optional[EventListener], event: SimulationEvent) -> None:
        if listener is not None:
            listener(event)

    @staticmethod
    def _check(cancel: Optional[CancelToken]) -> bool:
        return cancel is not None and cancel.cancelled

    @staticmethod
    def _clock() -> float:
        return time.perf_counter()
