"""BenchmarkRunner — fair, reproducible comparison of optimizers.

Fairness rules:
  * every algorithm sees the *same* DistanceMatrix object for an instance;
  * stochastic algorithms (GA, Random Search) get the *same objective-evaluation
    budget* and the same list of seeds;
  * runtime is measured around ``optimize`` only — road-network preprocessing
    is reported separately per instance;
  * the exact optimum (Held-Karp) is computed when the instance is small
    enough, so optimality gaps are real, never estimated.
"""

from __future__ import annotations

import math
import platform
import statistics
import sys
import time
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Callable, Optional

import numpy as np

from ..distance.matrix import DistanceMatrix
from ..optimization import (
    BruteForce,
    CancelToken,
    GAConfig,
    GeneticAlgorithm,
    NearestNeighbor,
    NearestNeighborTwoOpt,
    RandomSearch,
    held_karp,
)
from ..optimization.base import BaseOptimizer, OptimizationResult

ALGORITHMS = ["random_search", "nearest_neighbor", "nearest_neighbor_2opt", "genetic", "brute_force"]


@dataclass
class BenchmarkInstance:
    id: str
    matrix: DistanceMatrix
    kind: str = "synthetic"  # synthetic | scenario
    preprocessing_s: float = 0.0
    description: str = ""


@dataclass
class BenchmarkConfig:
    algorithms: list[str] = field(default_factory=lambda: list(ALGORITHMS))
    seeds: list[int] = field(default_factory=lambda: list(range(10)))
    evaluation_budget: Optional[int] = 20_000
    ga: dict = field(default_factory=dict)
    brute_force_max_employees: int = 9
    exact_max_employees: int = 13
    checkpoints: int = 40
    time_limit_s: float = 300.0


def _make(algorithm: str, cfg: BenchmarkConfig) -> BaseOptimizer:
    if algorithm == "genetic":
        ga = {"record_reproductions_per_generation": 0, "record_population_distances": False,
              "generations": 100_000, **cfg.ga}
        return GeneticAlgorithm(GAConfig(**ga))
    if algorithm == "random_search":
        return RandomSearch(cfg.evaluation_budget or 20_000)
    if algorithm == "nearest_neighbor":
        return NearestNeighbor()
    if algorithm == "nearest_neighbor_2opt":
        return NearestNeighborTwoOpt()
    if algorithm == "brute_force":
        return BruteForce(cfg.brute_force_max_employees)
    raise ValueError(f"unknown algorithm {algorithm!r}")


def best_so_far_at(curve: list[tuple[int, float]], checkpoints: list[int]) -> list[Optional[float]]:
    """Step-function value of a convergence curve at each checkpoint (None before the first point)."""
    out = []
    k = 0
    cur: Optional[float] = None
    for c in checkpoints:
        while k < len(curve) and curve[k][0] <= c:
            cur = curve[k][1]
            k += 1
        out.append(cur)
    return out


def environment_info() -> dict:
    return {
        "python": sys.version.split()[0],
        "numpy": np.__version__,
        "platform": platform.platform(),
        "processor": platform.processor() or platform.machine(),
        "timestamp_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


class BenchmarkRunner:
    def __init__(self, config: BenchmarkConfig):
        self.config = config

    def run(self, instances: list[BenchmarkInstance], *, progress: Optional[Callable[[float, str], None]] = None,
            cancel: Optional[CancelToken] = None) -> dict:
        cfg = self.config
        t_start = time.perf_counter()
        runs: list[dict] = []
        curves: dict[str, dict[str, list]] = {}
        inst_info = []
        plan = []
        for inst in instances:
            for alg in cfg.algorithms:
                if alg == "brute_force" and inst.matrix.n_employees > cfg.brute_force_max_employees:
                    continue
                seeds = cfg.seeds if alg in ("genetic", "random_search") else cfg.seeds[: max(1, min(3, len(cfg.seeds)))]
                for s in seeds:
                    plan.append((inst, alg, s))
        total = max(1, len(plan))
        optimum: dict[str, Optional[float]] = {}
        status = "completed"
        for inst in instances:
            opt = None
            t0 = time.perf_counter()
            if inst.matrix.n_employees <= cfg.exact_max_employees:
                opt = held_karp(inst.matrix, cfg.exact_max_employees)[1]
            optimum[inst.id] = opt
            inst_info.append({
                "id": inst.id, "kind": inst.kind, "description": inst.description,
                "n_employees": inst.matrix.n_employees, "symmetric": inst.matrix.is_symmetric(),
                "asymmetry_ratio": round(inst.matrix.asymmetry_ratio(), 3),
                "preprocessing_s": round(inst.preprocessing_s, 4),
                "optimum_m": None if opt is None else round(opt, 2),
                "optimum_method": "held_karp" if opt is not None else None,
                "exact_solve_s": round(time.perf_counter() - t0, 4) if opt is not None else None,
                "matrix_fingerprint": inst.matrix.fingerprint(),
            })

        raw_curves: dict[tuple[str, str], list[list[tuple[int, float]]]] = {}
        for k, (inst, alg, seed) in enumerate(plan):
            if cancel is not None and cancel.cancelled:
                status = "cancelled"
                break
            if time.perf_counter() - t_start > cfg.time_limit_s:
                status = "time_limit"
                break
            if progress:
                progress(k / total, f"{inst.id} · {alg} · seed {seed}")
            optimizer = _make(alg, cfg)
            budget = cfg.evaluation_budget if optimizer.stochastic else None
            res: OptimizationResult = optimizer.optimize(inst.matrix, seed=seed, max_evaluations=budget, cancel=cancel)
            opt = optimum[inst.id]
            gap = None if opt is None else (res.best_distance - opt) / opt * 100.0
            runs.append({
                "instance": inst.id, "algorithm": alg, "seed": seed,
                "best_distance_m": round(res.best_distance, 2), "evaluations": res.evaluations,
                "runtime_s": round(res.runtime_s, 5), "status": res.status,
                "gap_percent": None if gap is None else round(gap, 4),
                "best_genes": list(res.best_genes),
                "move_evaluations": res.extra.get("move_evaluations"),
            })
            raw_curves.setdefault((inst.id, alg), []).append(res.convergence)

        # ---- aggregates
        aggregates = []
        for inst in instances:
            for alg in cfg.algorithms:
                rs = [r for r in runs if r["instance"] == inst.id and r["algorithm"] == alg]
                if not rs:
                    continue
                d = [r["best_distance_m"] for r in rs]
                t = [r["runtime_s"] for r in rs]
                gaps = [r["gap_percent"] for r in rs if r["gap_percent"] is not None]
                aggregates.append({
                    "instance": inst.id, "algorithm": alg, "runs": len(rs),
                    "best_m": min(d), "mean_m": round(statistics.fmean(d), 2),
                    "std_m": round(statistics.pstdev(d), 2) if len(d) > 1 else 0.0, "worst_m": max(d),
                    "mean_runtime_s": round(statistics.fmean(t), 5),
                    "std_runtime_s": round(statistics.pstdev(t), 5) if len(t) > 1 else 0.0,
                    "mean_evaluations": round(statistics.fmean(r["evaluations"] for r in rs), 1),
                    "mean_gap_percent": round(statistics.fmean(gaps), 4) if gaps else None,
                    "optimal_hits": sum(1 for g in gaps if g <= 1e-6) if gaps else None,
                })

        # ---- convergence at equal evaluation budgets (stochastic algorithms)
        budget = cfg.evaluation_budget or max((r["evaluations"] for r in runs), default=1)
        checkpoints = sorted({int(round(x)) for x in np.geomspace(1, budget, cfg.checkpoints)} | {budget})
        for (iid, alg), cl in raw_curves.items():
            sampled = [best_so_far_at(c, checkpoints) for c in cl]
            mean, lo, hi = [], [], []
            for col in zip(*sampled):
                vals = [v for v in col if v is not None]
                mean.append(round(statistics.fmean(vals), 2) if vals else None)
                lo.append(round(min(vals), 2) if vals else None)
                hi.append(round(max(vals), 2) if vals else None)
            curves.setdefault(iid, {})[alg] = {"mean": mean, "min": lo, "max": hi}

        if progress:
            progress(1.0, status)
        return {
            "format": "routelab.benchmark/1",
            "id": f"b-{uuid.uuid4().hex[:10]}",
            "status": status,
            "config": asdict(cfg),
            "environment": environment_info(),
            "instances": inst_info,
            "runs": runs,
            "aggregates": aggregates,
            "convergence": {"checkpoints": checkpoints, "curves": curves},
            "total_runtime_s": round(time.perf_counter() - t_start, 3),
            "notes": [
                "Stochastic algorithms share the same evaluation budget and seeds.",
                "2-Opt counts one evaluation per O(1) move-delta computation (cheaper than a full route evaluation).",
                "Runtimes exclude road-network preprocessing, which is listed per instance.",
                "Optimum computed exactly with Held-Karp dynamic programming when n <= "
                f"{cfg.exact_max_employees}; otherwise gaps are not reported.",
            ],
        }


def markdown_table(report: dict) -> str:
    """Scientific table for documentation."""
    names = {"random_search": "Random Search", "nearest_neighbor": "Nearest Neighbor",
             "nearest_neighbor_2opt": "NN + 2-Opt", "genetic": "Genetic Algorithm", "brute_force": "Brute Force"}
    lines = []
    for inst in report["instances"]:
        opt = inst["optimum_m"]
        lines.append(f"\n### {inst['id']} — {inst['n_employees']} employees"
                     f"{' (asymmetric)' if not inst['symmetric'] else ''}"
                     f"{f', optimum {opt / 1000:.3f} km' if opt else ''}\n")
        lines.append("| Algorithm | Runs | Best (km) | Mean (km) | Std (m) | Mean gap | Mean time (ms) | Evaluations |")
        lines.append("|---|---:|---:|---:|---:|---:|---:|---:|")
        for a in report["aggregates"]:
            if a["instance"] != inst["id"]:
                continue
            gap = "—" if a["mean_gap_percent"] is None else f"{a['mean_gap_percent']:.2f}%"
            lines.append(f"| {names.get(a['algorithm'], a['algorithm'])} | {a['runs']} | {a['best_m'] / 1000:.3f} | "
                         f"{a['mean_m'] / 1000:.3f} | {a['std_m']:.0f} | {gap} | {a['mean_runtime_s'] * 1000:.1f} | "
                         f"{a['mean_evaluations']:,.0f} |")
    return "\n".join(lines)
