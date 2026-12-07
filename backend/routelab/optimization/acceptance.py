"""Acceptance criteria for Simulated Annealing."""

from __future__ import annotations

import math
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Optional

from .rand import BufferedRandom

EQUAL_TOLERANCE_M = 1e-9  # |delta| below this counts as "equal cost" (floating-point noise)


@dataclass(frozen=True, slots=True)
class AcceptanceDecision:
    accepted: bool
    reason: str  # improved | equal | accepted_worse | rejected
    probability: float
    random_value: Optional[float]


def metropolis_probability(delta: float, temperature: float) -> float:
    """exp(-delta / T) for a worsening move, computed without overflow or division by zero.

    Non-worsening moves have probability 1. At T <= 0 (or a non-finite T) a
    worsening move is never accepted.
    """
    if delta <= EQUAL_TOLERANCE_M:
        return 1.0
    if not (temperature > 0.0) or not math.isfinite(temperature):
        return 0.0
    x = -delta / temperature
    return 0.0 if x < -745.0 else math.exp(x)  # exp underflows to 0 below ~ -745


class AcceptanceCriterion(ABC):
    @abstractmethod
    def decide(self, delta: float, temperature: float, rng: BufferedRandom) -> AcceptanceDecision:
        ...


class MetropolisAcceptanceCriterion(AcceptanceCriterion):
    """Metropolis rule (Metropolis et al. 1953; Kirkpatrick et al. 1983).

    delta <= 0           -> accept (improved, or equal cost)
    delta > 0            -> draw u ~ U[0, 1) and accept if u < exp(-delta / T)

    The random number is drawn only for worsening moves, so the random stream
    (and therefore reproducibility) depends only on the seed and the moves.
    """

    def decide(self, delta, temperature, rng):
        if delta < -EQUAL_TOLERANCE_M:
            return AcceptanceDecision(True, "improved", 1.0, None)
        if delta <= EQUAL_TOLERANCE_M:
            return AcceptanceDecision(True, "equal", 1.0, None)
        p = metropolis_probability(delta, temperature)
        if p <= 0.0:
            return AcceptanceDecision(False, "rejected", 0.0, None)
        u = rng.random()
        return AcceptanceDecision(u < p, "accepted_worse" if u < p else "rejected", p, u)
