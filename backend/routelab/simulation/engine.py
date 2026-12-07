"""SimulationEngine — runs an optimizer and turns its events into a replayable history.

The engine separates three clocks that must never be coupled:
  * algorithm time (how fast the optimizer computes),
  * history (what happened, stored as immutable snapshots),
  * playback time (how fast the browser animates it).
It only produces the history; playback happens later, any number of times,
without recomputing anything.
"""

from __future__ import annotations

import threading
from collections import Counter
from dataclasses import dataclass, field
from typing import Callable, Optional

from ..distance.matrix import DistanceMatrix
from ..optimization.base import BaseOptimizer, CancelToken, OptimizationResult
from .events import GenerationCompleted, SimulationEvent, TemperatureLevelCompleted


@dataclass
class SimulationRun:
    result: OptimizationResult
    event_counts: dict[str, int]
    events: list[SimulationEvent] = field(default_factory=list)  # bounded, see max_events


class SimulationEngine:
    def __init__(self, optimizer: BaseOptimizer, max_events: int = 5_000):
        self.optimizer = optimizer
        self.max_events = max_events
        self._subscribers: list[Callable[[SimulationEvent], None]] = []
        self._lock = threading.Lock()

    def subscribe(self, fn: Callable[[SimulationEvent], None]) -> None:
        with self._lock:
            self._subscribers.append(fn)

    def run(self, matrix: DistanceMatrix, *, seed: Optional[int] = None, max_evaluations: Optional[int] = None,
            cancel: Optional[CancelToken] = None, initial_solution=None) -> SimulationRun:
        counts: Counter[str] = Counter()
        kept: list[SimulationEvent] = []

        def listener(ev: SimulationEvent) -> None:
            counts[ev.type] += 1
            # keep everything except the bulky per-generation snapshots (those live in history)
            if len(kept) < self.max_events and not isinstance(ev, (GenerationCompleted, TemperatureLevelCompleted)):
                kept.append(ev)
            with self._lock:
                subs = list(self._subscribers)
            for s in subs:
                s(ev)

        result = self.optimizer.optimize(matrix, seed=seed, max_evaluations=max_evaluations,
                                         listener=listener, cancel=cancel, initial_solution=initial_solution)
        return SimulationRun(result=result, event_counts=dict(counts), events=kept)
