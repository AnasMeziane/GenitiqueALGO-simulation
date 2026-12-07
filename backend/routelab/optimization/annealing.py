"""Simulated Annealing, implemented from scratch so every step can be inspected.

    current = initial route;  best = copy(current);  T = T0
    repeat (one *iteration* = one proposed neighbour = one objective evaluation):
        candidate = neighbour(current)                  # swap / inversion / insertion / mixed
        delta     = D(candidate) - D(current)
        accept if delta <= 0, else with probability exp(-delta / T)   (Metropolis)
        if accepted: current = candidate
        if D(current) < D(best): best = copy(current)
        after `iterations_per_temperature` iterations: T = cool(T)   # one *temperature level*
    until budget / max iterations / T < T_min / stagnation / cancellation
    return best                                         # never the last current route

Unlike the GA, SA keeps ONE current route (no population). Uphill moves let it
escape local optima while the temperature is high; as T falls it becomes a
pure descent. The best-so-far route is tracked separately because the current
route can get worse after an accepted uphill move.

Units: the temperature is in metres, like the objective, because it is only
ever compared with a distance difference. It is not a physical temperature.

Evaluation accounting matches the GA: one evaluation = one complete route
length, including the initial route and the calibration samples, so both
algorithms can be given exactly the same budget.
"""

from __future__ import annotations

import math
import statistics
from dataclasses import asdict, dataclass, field
from typing import Optional, Sequence

import numpy as np

from ..distance.matrix import DistanceMatrix
from ..domain.problem import Route
from ..simulation.events import (
    AnnealingStarted,
    BestSolutionImproved,
    MoveEvaluated,
    OptimizationCompleted,
    TemperatureLevelCompleted,
)
from ..simulation.records import AnnealingEvent, AnnealingSnapshot, Genes, TemperatureCalibration
from .acceptance import AcceptanceCriterion, MetropolisAcceptanceCriterion
from .base import BaseOptimizer, CancelToken, ConvergenceTracker, OptimizationResult
from .cooling import SCHEDULES, CoolingSchedule, GeometricCoolingSchedule
from .neighborhood import NEIGHBORHOODS, NeighborhoodOperator, neighborhood_by_name
from .objective import RouteObjective
from .rand import BufferedRandom

DEFAULT_ALPHA = 0.95  # geometric cooling rate when nothing constrains the run length
DEFAULT_LINEAR_LEVELS = 100


@dataclass(frozen=True)
class SAConfig:
    # --- temperature
    initial_temperature: Optional[float] = None  # metres; None -> automatic calibration
    initial_acceptance: float = 0.8  # p_initial for the calibration: P(accept a typical worsening move)
    calibration_samples: int = 100  # neighbour moves sampled for the calibration
    min_temperature: Optional[float] = None  # metres; None -> initial_temperature * final_temperature_ratio
    final_temperature_ratio: float = 1e-3
    # --- cooling
    cooling_schedule: str = "geometric"  # geometric | linear
    cooling_rate: Optional[float] = None  # geometric alpha; None -> fitted to the budget (or 0.95)
    linear_step: Optional[float] = None  # linear: metres per level; None -> fitted to the budget
    iterations_per_temperature: int = 100
    # --- stopping
    max_iterations: Optional[int] = 25_000  # proposed neighbours (calibration excluded)
    stagnation_limit: Optional[int] = None  # stop after this many iterations without a new best
    # --- moves
    neighborhood: str = "swap"  # swap | inversion | insertion | mixed
    # --- recording (bounded: these never change the optimization)
    record_initial_moves: int = 40  # every move of the first iterations, in full
    record_moves_per_level: int = 2  # plus the first moves of every later level
    trace_points: int = 1500  # down-sampled (iteration, current, best, T) curve

    def __post_init__(self) -> None:
        if self.initial_temperature is not None and not (self.initial_temperature >= 0 and
                                                         math.isfinite(self.initial_temperature)):
            raise ValueError("initial_temperature must be a finite number >= 0 (metres)")
        if not 0.0 < self.initial_acceptance < 1.0:
            raise ValueError("initial_acceptance must be in (0, 1)")
        if self.calibration_samples < 1:
            raise ValueError("calibration_samples must be >= 1")
        if self.min_temperature is not None and not (self.min_temperature >= 0 and math.isfinite(self.min_temperature)):
            raise ValueError("min_temperature must be a finite number >= 0 (metres)")
        if not 0.0 < self.final_temperature_ratio < 1.0:
            raise ValueError("final_temperature_ratio must be in (0, 1)")
        if self.cooling_schedule not in SCHEDULES:
            raise ValueError(f"cooling_schedule must be one of {sorted(SCHEDULES)}")
        if self.cooling_rate is not None and not 0.0 < self.cooling_rate < 1.0:
            raise ValueError("cooling_rate (alpha) must be in (0, 1)")
        if self.linear_step is not None and not self.linear_step > 0:
            raise ValueError("linear_step must be > 0 metres")
        if self.iterations_per_temperature < 1:
            raise ValueError("iterations_per_temperature must be >= 1")
        if self.max_iterations is not None and self.max_iterations < 0:
            raise ValueError("max_iterations must be >= 0")
        if self.stagnation_limit is not None and self.stagnation_limit < 1:
            raise ValueError("stagnation_limit must be >= 1")
        if self.neighborhood not in NEIGHBORHOODS:
            raise ValueError(f"neighborhood must be one of {sorted(NEIGHBORHOODS)}")
        for name in ("record_initial_moves", "record_moves_per_level", "trace_points"):
            if getattr(self, name) < 0:
                raise ValueError(f"{name} must be >= 0")


@dataclass
class AnnealingState:
    """The mutable working state of one run. ``current`` and ``best`` are separate immutable tuples."""

    current: Genes
    current_distance: float
    best: Genes
    best_distance: float
    temperature: float
    level: int = 0
    iteration: int = 0
    since_improvement: int = 0

    def accept(self, genes: Genes, distance: float) -> None:
        self.current, self.current_distance = genes, distance

    def update_best(self) -> bool:
        if self.current_distance < self.best_distance - 1e-9:
            self.best, self.best_distance = self.current, self.current_distance  # tuples: a safe copy
            self.since_improvement = 0
            return True
        self.since_improvement += 1
        return False


@dataclass
class _LevelStats:
    proposed: int = 0
    improved: int = 0
    equal: int = 0
    worse_accepted: int = 0
    rejected: int = 0
    uphill_p: list[float] = field(default_factory=list)
    uphill_delta: list[float] = field(default_factory=list)
    lo: float = math.inf
    hi: float = -math.inf
    best_improved: bool = False

    def count(self, reason: str) -> None:
        self.proposed += 1
        if reason == "improved":
            self.improved += 1
        elif reason == "equal":
            self.equal += 1
        elif reason == "accepted_worse":
            self.worse_accepted += 1
        else:
            self.rejected += 1

    def see(self, distance: float) -> None:
        self.lo = min(self.lo, distance)
        self.hi = max(self.hi, distance)


@dataclass
class AnnealingHistory:
    initial_genes: Genes = ()
    initial_distance: float = 0.0
    calibration: Optional[TemperatureCalibration] = None
    snapshots: list[AnnealingSnapshot] = field(default_factory=list)  # one per temperature level
    moves: list[AnnealingEvent] = field(default_factory=list)  # recorded subset of all moves
    trace: list[tuple[int, float, float, float]] = field(default_factory=list)  # (iteration, current, best, T)
    stop_reason: str = ""
    kind: str = "annealing"


def random_route(n: int, seed: Optional[int]) -> Genes:
    """A reproducible random pickup order (used as SA's start and to share starts with the GA)."""
    return tuple(int(x) for x in np.random.default_rng(seed).permutation(n) + 1)


class SimulatedAnnealing(BaseOptimizer):
    name = "simulated_annealing"
    label = "Simulated Annealing"
    stochastic = True

    def __init__(self, config: SAConfig | None = None, neighborhood: NeighborhoodOperator | None = None,
                 acceptance: AcceptanceCriterion | None = None):
        self.config = config or SAConfig()
        self.neighborhood = neighborhood or neighborhood_by_name(self.config.neighborhood)
        self.acceptance = acceptance or MetropolisAcceptanceCriterion()

    # ------------------------------------------------------------------ main loop
    def optimize(self, matrix: DistanceMatrix, *, seed=None, max_evaluations=None, listener=None,
                 cancel: Optional[CancelToken] = None, initial_solution: Optional[Sequence[int]] = None
                 ) -> OptimizationResult:
        cfg = self.config
        matrix.validate_reachability()
        n = matrix.n_employees
        rng = BufferedRandom(np.random.default_rng(seed))
        objective = RouteObjective(matrix)
        t0 = self._clock()
        tracker = ConvergenceTracker(max_evaluations)
        history = AnnealingHistory()

        # --- initial solution (explicit, or random from the seed's own stream)
        if initial_solution is not None:
            Route.validate_genes(initial_solution, n)
            start: Genes = tuple(int(g) for g in initial_solution)
        else:
            start = tuple(int(x) for x in rng.permutation(n) + 1)
        start_d = objective(start)
        tracker.observe(start, start_d)
        history.initial_genes, history.initial_distance = start, start_d

        # --- temperature: calibration and schedule
        calibration, schedule = self._calibrate(start, start_d, objective, rng, tracker, n)
        history.calibration = calibration
        state = AnnealingState(start, start_d, tracker.best_genes, tracker.best_distance,
                               calibration.initial_temperature)
        t_min = calibration.min_temperature
        if (cfg.max_iterations is None and max_evaluations is None and cfg.stagnation_limit is None
                and t_min <= 0):
            raise ValueError("no stopping condition: set max_iterations, an evaluation budget, a stagnation "
                             "limit or a positive min_temperature")
        self._emit(listener, AnnealingStarted(0, start, start_d, calibration))
        self._emit(listener, BestSolutionImproved(0, tracker.best_genes, tracker.best_distance, None))

        horizon = self._horizon(tracker)
        trace_every = max(1, (horizon or 25_000) // max(cfg.trace_points, 1)) if cfg.trace_points else 0
        if trace_every:
            history.trace.append((0, start_d, state.best_distance, state.temperature))

        status, stop_reason = "completed", ""
        stats = _LevelStats()
        stats.see(start_d)
        ipt = cfg.iterations_per_temperature
        level_start_iteration = 0
        while True:
            # ---- stopping conditions (checked before every move)
            if self._check(cancel):
                status, stop_reason = "cancelled", "cancelled"
                break
            if tracker.exhausted:
                stop_reason = "evaluation_budget"
                break
            if cfg.max_iterations is not None and state.iteration >= cfg.max_iterations:
                stop_reason = "max_iterations"
                break
            if state.temperature < t_min * (1 - 1e-9) or (t_min > 0 and state.temperature <= 0):
                stop_reason = "min_temperature"
                break
            if cfg.stagnation_limit is not None and state.since_improvement >= cfg.stagnation_limit:
                stop_reason = "stagnation"
                break
            if n < 2:  # a single employee has no neighbour: the only route is optimal
                stop_reason = "no_neighbours"
                break

            # ---- one iteration
            move = self.neighborhood.propose(state.current, rng)
            cand = move.after
            cand_d = objective(cand)
            state.iteration += 1
            tracker.evaluations += 1
            before_d = state.current_distance
            delta = cand_d - before_d
            decision = self.acceptance.decide(delta, state.temperature, rng)
            stats.count(decision.reason)
            if decision.reason in ("accepted_worse", "rejected"):  # a worsening proposal
                stats.uphill_p.append(decision.probability)
                stats.uphill_delta.append(delta)
            if decision.accepted:
                state.accept(cand, cand_d)
            stats.see(state.current_distance)
            new_best = state.update_best()
            if new_best:
                stats.best_improved = True
                previous = tracker.best_distance
                tracker.best_distance, tracker.best_genes = state.best_distance, state.best
                tracker.curve.append((tracker.evaluations, state.best_distance))
                self._emit(listener, BestSolutionImproved(state.level, state.best, state.best_distance, previous))

            in_level = state.iteration - level_start_iteration
            if state.iteration <= cfg.record_initial_moves or in_level <= cfg.record_moves_per_level:
                ev = AnnealingEvent(
                    iteration=state.iteration, level=state.level, temperature=state.temperature,
                    operator=move.operator, positions=move.positions, before=move.before, after=cand,
                    current_distance=before_d, candidate_distance=cand_d, delta=delta,
                    probability=decision.probability, random_value=decision.random_value,
                    decision=decision.reason,  # type: ignore[arg-type]
                    best_so_far_distance=state.best_distance, new_best=new_best)
                history.moves.append(ev)
                self._emit(listener, MoveEvaluated(state.level, ev))
            if trace_every and state.iteration % trace_every == 0:
                history.trace.append((state.iteration, state.current_distance, state.best_distance,
                                      state.temperature))

            # ---- end of a temperature level: snapshot, then cool
            if in_level >= ipt:
                self._close_level(state, stats, tracker, history, listener, t0)
                stats = _LevelStats()
                stats.see(state.current_distance)
                level_start_iteration = state.iteration
                state.temperature = schedule.next(state.temperature)
                state.level += 1

        if stats.proposed:  # the last, partial level
            self._close_level(state, stats, tracker, history, listener, t0)
        if trace_every and (not history.trace or history.trace[-1][0] != state.iteration):
            history.trace.append((state.iteration, state.current_distance, state.best_distance, state.temperature))
        history.stop_reason = stop_reason

        runtime = self._clock() - t0
        best = state.best
        best_d = matrix.route_length(best)  # report with the exact same function as the GA
        tracker.best_distance = best_d
        self._emit(listener, OptimizationCompleted(state.level, best, best_d, tracker.evaluations, runtime, status))
        snaps = history.snapshots
        accepted = sum(s.accepted_improving + s.accepted_equal + s.accepted_worse for s in snaps)
        uphill = sum(s.accepted_worse for s in snaps)
        return OptimizationResult(
            algorithm=self.name, best_genes=best, best_distance=best_d, evaluations=tracker.evaluations,
            runtime_s=runtime, seed=seed, status=status, convergence=tracker.finish(), config=asdict(cfg),
            history=history,  # type: ignore[arg-type]
            extra={
                "iterations": state.iteration, "temperature_levels": len(snaps), "stop_reason": stop_reason,
                "initial_distance_m": round(start_d, 2),
                "initial_temperature": round(calibration.initial_temperature, 4),
                "final_temperature": round(state.temperature, 6),
                "min_temperature": round(t_min, 6),
                "acceptance_rate": round(accepted / state.iteration, 4) if state.iteration else None,
                "uphill_moves_accepted": uphill,
                "calibration_evaluations": calibration.samples,
                "neighborhood": self.neighborhood.name, "cooling_schedule": calibration.cooling_schedule,
                "cooling_parameter": calibration.cooling_parameter,
            },
        )

    # ------------------------------------------------------------------ temperature
    def _horizon(self, tracker: ConvergenceTracker) -> Optional[int]:
        """Iterations the run can still make: the binding limit of budget and max_iterations."""
        limits = [x for x in (tracker.remaining(), self.config.max_iterations) if x is not None]
        return min(limits) if limits else None

    def _calibrate(self, start: Genes, start_d: float, objective: RouteObjective, rng: BufferedRandom,
                   tracker: ConvergenceTracker, n: int) -> tuple[TemperatureCalibration, CoolingSchedule]:
        cfg = self.config
        samples = 0
        positive: list[float] = []
        fallback = False
        note = ""
        if cfg.initial_temperature is not None:
            t_init = float(cfg.initial_temperature)
            method = "manual"
        else:
            method = "automatic"
            want = cfg.calibration_samples if n >= 2 else 0
            remaining = tracker.remaining()
            if remaining is not None:  # never spend more than 10% of the budget on calibration
                want = min(want, max(0, remaining // 10))
            for _ in range(want):
                move = self.neighborhood.propose(start, rng)
                d = objective(move.after)
                tracker.observe(move.after, d)  # evaluated: counts towards budget and best-so-far
                samples += 1
                if d - start_d > 1e-9:
                    positive.append(d - start_d)
            if positive:
                t_init = -statistics.fmean(positive) / math.log(cfg.initial_acceptance)
            else:
                # Every sampled neighbour was at least as short (or nothing could be sampled): fall back
                # to a temperature on the scale of the route itself so that worsening moves stay possible.
                fallback = True
                t_init = max(start_d, 1.0) * 0.01 / -math.log(cfg.initial_acceptance)
                note = ("no sampled neighbour increased the distance; T0 set from 1% of the initial route length"
                        if samples else "no calibration samples could be taken; T0 set from 1% of the route length")
        if cfg.min_temperature is not None:
            t_min = float(cfg.min_temperature)
        else:
            t_min = t_init * cfg.final_temperature_ratio
        if t_min > t_init:
            raise ValueError(f"min_temperature ({t_min:.3g}) is above the initial temperature ({t_init:.3g})")

        # schedule: fitted so that the last level that fits in the budget runs at T_min
        horizon = self._horizon(tracker)
        cls = SCHEDULES[cfg.cooling_schedule]
        planned: Optional[int] = None
        fitted = False
        explicit = cfg.cooling_rate if cfg.cooling_schedule == "geometric" else cfg.linear_step
        if explicit is not None:
            schedule = cls(explicit)  # type: ignore[call-arg]
        elif horizon is not None and horizon > 0:
            planned = max(1, math.ceil(horizon / cfg.iterations_per_temperature))
            schedule = cls.fitted(t_init, t_min, planned)
            fitted = True
        elif cfg.cooling_schedule == "geometric":
            schedule = GeometricCoolingSchedule(DEFAULT_ALPHA)
        else:
            schedule = cls.fitted(t_init, t_min, DEFAULT_LINEAR_LEVELS)
        calib = TemperatureCalibration(
            method=method, samples=samples, positive_samples=len(positive),
            representative_delta=statistics.fmean(positive) if positive else None,
            median_positive_delta=statistics.median(positive) if positive else None,
            target_acceptance=cfg.initial_acceptance, initial_temperature=t_init, min_temperature=t_min,
            cooling_schedule=schedule.name, cooling_parameter=schedule.parameter, planned_levels=planned,
            fitted_to_budget=fitted, fallback=fallback, note=note,
        )
        return calib, schedule

    # ------------------------------------------------------------------ levels
    def _close_level(self, state: AnnealingState, s: _LevelStats, tracker: ConvergenceTracker,
                     history: AnnealingHistory, listener, t0: float) -> None:
        worsening = s.worse_accepted + s.rejected
        snap = AnnealingSnapshot(
            level=state.level, temperature=state.temperature, iteration=state.iteration,
            evaluations=tracker.evaluations, current_genes=state.current, current_distance=state.current_distance,
            best_so_far_genes=state.best, best_so_far_distance=state.best_distance, proposed=s.proposed,
            accepted_improving=s.improved, accepted_equal=s.equal, accepted_worse=s.worse_accepted,
            rejected=s.rejected,
            acceptance_rate=(s.improved + s.equal + s.worse_accepted) / s.proposed if s.proposed else 0.0,
            uphill_acceptance_rate=s.worse_accepted / worsening if worsening else None,
            mean_uphill_probability=statistics.fmean(s.uphill_p) if s.uphill_p else None,
            mean_positive_delta=statistics.fmean(s.uphill_delta) if s.uphill_delta else None,
            level_min_distance=s.lo, level_max_distance=s.hi, elapsed_s=self._clock() - t0,
            improved=s.best_improved,
        )
        history.snapshots.append(snap)
        self._emit(listener, TemperatureLevelCompleted(state.level, snap))
