"""Cooling schedules: how the annealing temperature decreases between levels.

The temperature is an *algorithmic* parameter in the same unit as the
objective (metres of road), not a physical temperature. A move that makes the
route ``delta`` metres longer is accepted with probability exp(-delta / T).

A level is ``iterations_per_temperature`` proposed moves at one temperature;
the schedule is applied once per level, never per move.
"""

from __future__ import annotations

import math
from abc import ABC, abstractmethod


class CoolingSchedule(ABC):
    name = "abstract"

    @abstractmethod
    def next(self, temperature: float) -> float:
        """Temperature of the next level."""

    @property
    @abstractmethod
    def parameter(self) -> float:
        """The schedule's single parameter (alpha or step), for reporting."""

    @classmethod
    @abstractmethod
    def fitted(cls, t_initial: float, t_min: float, levels: int) -> "CoolingSchedule":
        """A schedule whose last of ``levels`` levels runs exactly at ``t_min``."""


class GeometricCoolingSchedule(CoolingSchedule):
    """T_next = alpha * T  (0 < alpha < 1). The textbook default: equal *ratios* per level."""

    name = "geometric"

    def __init__(self, alpha: float = 0.95):
        if not 0.0 < alpha < 1.0:
            raise ValueError("geometric cooling rate alpha must be in (0, 1)")
        self.alpha = alpha

    def next(self, temperature: float) -> float:
        return temperature * self.alpha

    @property
    def parameter(self) -> float:
        return self.alpha

    @classmethod
    def fitted(cls, t_initial, t_min, levels):
        if levels <= 1 or t_min >= t_initial:
            return cls(min(0.999999, max(1e-6, t_min / t_initial)) if t_min < t_initial else 0.5)
        alpha = math.exp(math.log(t_min / t_initial) / (levels - 1))
        return cls(min(alpha, 1.0 - 1e-12))


class LinearCoolingSchedule(CoolingSchedule):
    """T_next = T - step (never below zero). Experimental: spends equal *time* at every temperature."""

    name = "linear"

    def __init__(self, step: float):
        if not step > 0.0 or not math.isfinite(step):
            raise ValueError("linear cooling step must be a positive number of metres")
        self.step = step

    def next(self, temperature: float) -> float:
        return max(0.0, temperature - self.step)

    @property
    def parameter(self) -> float:
        return self.step

    @classmethod
    def fitted(cls, t_initial, t_min, levels):
        span = max(t_initial - t_min, 1e-9)
        return cls(span / max(levels - 1, 1))


SCHEDULES: dict[str, type[CoolingSchedule]] = {
    "geometric": GeometricCoolingSchedule,
    "linear": LinearCoolingSchedule,
}
