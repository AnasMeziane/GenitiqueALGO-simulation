"""BenchmarkRunner — a fair, reproducible comparison of the Genetic Algorithm and Simulated Annealing.

Fairness rules:
  * both algorithms see the *same* DistanceMatrix object for an instance and the
    same objective function;
  * both get the *same objective-evaluation budget* (one evaluation = one complete
    route length; SA's calibration samples count too) and the same list of seeds;
  * optionally, both start from the *same* random route per seed: SA's current
    route, and one member of the GA's initial population (``shared_initial_route``);
  * runtime is measured around ``optimize`` only — road-network preprocessing is
    reported separately per instance;
  * the exact optimum (Held-Karp reference, not a competitor) is computed when the
    instance is small enough, so optimality gaps are real, never estimated;
  * results are paired by seed and compared with a Wilcoxon signed-rank test and
    the Vargha-Delaney A12 effect size.
"""

from __future__ import annotations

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
from ..optimization import CancelToken, GAConfig, GeneticAlgorithm, SAConfig, SimulatedAnnealing, random_route
from ..optimization.base import BaseOptimizer, OptimizationResult
from .reference import exact_optimum
from .statistics import compare_paired

ALGORITHMS = ["genetic", "simulated_annealing"]
INITIAL_ROUTE_SEED_OFFSET = 10_000  # shared starts use their own stream, independent of the optimizers'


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
    evaluation_budget: int = 25_000
    ga: dict = field(default_factory=dict)
    sa: dict = field(default_factory=dict)
    shared_initial_route: bool = True
    exact_max_employees: int = 13
    checkpoints: int = 40
    time_limit_s: float = 300.0

    def __post_init__(self) -> None:
        unknown = [a for a in self.algorithms if a not in ALGORITHMS]
        if unknown:
            raise ValueError(f"unknown algorithm(s) {unknown}; choose from {ALGORITHMS}")
        if not self.evaluation_budget or self.evaluation_budget < 1:
            raise ValueError("an evaluation budget is required: both algorithms must get the same one")


def _make(algorithm: str, cfg: BenchmarkConfig) -> BaseOptimizer:
    if algorithm == "genetic":
        ga = {"record_reproductions_per_generation": 0, "record_population_distances": False,
              "generations": 100_000, **cfg.ga}
        return GeneticAlgorithm(GAConfig(**ga))
    if algorithm == "simulated_annealing":
        # the evaluation budget is the binding stop; recording is switched off for speed
        sa = {"max_iterations": None, "record_initial_moves": 0, "record_moves_per_level": 0,
              "trace_points": 0, **cfg.sa}
        return SimulatedAnnealing(SAConfig(**sa))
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
            for s in cfg.seeds:  # seed-major: GA and SA of the same seed run back to back
                for alg in cfg.algorithms:
                    plan.append((inst, alg, s))
        total = max(1, len(plan))
        optimum: dict[str, Optional[float]] = {}
        status = "completed"
        for inst in instances:
            opt = None
            t0 = time.perf_counter()
            if inst.matrix.n_employees <= cfg.exact_max_employees:
                opt = exact_optimum(inst.matrix, cfg.exact_max_employees)[1]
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
            start = (random_route(inst.matrix.n_employees, INITIAL_ROUTE_SEED_OFFSET + seed)
                     if cfg.shared_initial_route else None)
            res: OptimizationResult = optimizer.optimize(inst.matrix, seed=seed, max_evaluations=cfg.evaluation_budget,
                                                         cancel=cancel, initial_solution=start)
            if res.status == "cancelled":
                status = "cancelled"
                break
            opt = optimum[inst.id]
            gap = None if opt is None else (res.best_distance - opt) / opt * 100.0
            runs.append({
                "instance": inst.id, "algorithm": alg, "seed": seed,
                "best_distance_m": round(res.best_distance, 2), "evaluations": res.evaluations,
                "runtime_s": round(res.runtime_s, 5), "status": res.status,
                "gap_percent": None if gap is None else round(gap, 4),
                "best_genes": list(res.best_genes),
                "initial_distance_m": None if start is None else round(inst.matrix.route_length(start), 2),
                "extra": {key: v for key, v in res.extra.items() if not isinstance(v, (list, dict))},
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
        budget = cfg.evaluation_budget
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

        # ---- head-to-head, paired by seed
        comparison = []
        if {"genetic", "simulated_annealing"} <= set(cfg.algorithms):
            for inst in instances:
                ga = {r["seed"]: r["best_distance_m"] for r in runs if r["instance"] == inst.id and r["algorithm"] == "genetic"}
                sa = {r["seed"]: r["best_distance_m"] for r in runs
                      if r["instance"] == inst.id and r["algorithm"] == "simulated_annealing"}
                if set(ga) & set(sa):
                    comparison.append(compare_paired(inst.id, ga, sa))

        if progress:
            progress(1.0, status)
        return {
            "format": "routelab.benchmark/2",
            "id": f"b-{uuid.uuid4().hex[:10]}",
            "status": status,
            "config": asdict(cfg),
            "environment": environment_info(),
            "instances": inst_info,
            "runs": runs,
            "aggregates": aggregates,
            "convergence": {"checkpoints": checkpoints, "curves": curves},
            "comparison": comparison,
            "total_runtime_s": round(time.perf_counter() - t_start, 3),
            "notes": [
                f"GA and SA share the same evaluation budget ({cfg.evaluation_budget:,} complete route evaluations, "
                "SA's temperature-calibration samples included) and the same seeds.",
                ("Per seed, both algorithms start from the same random route (SA's initial route; one member of "
                 "the GA's initial population)." if cfg.shared_initial_route else
                 "Each algorithm draws its own random start from its seed."),
                "Runtimes exclude road-network preprocessing, which is listed per instance.",
                "Optimum computed exactly with the Held-Karp dynamic programme (a reference, not a competitor) "
                f"when n <= {cfg.exact_max_employees}; otherwise gaps are not reported.",
                "Head-to-head: two-sided Wilcoxon signed-rank test on per-seed differences (alpha = 0.05) and the "
                "Vargha-Delaney A12 effect size (probability that an SA run beats a GA run).",
            ],
        }


def markdown_table(report: dict) -> str:
    """Scientific table for documentation."""
    names = {"genetic": "Genetic Algorithm", "simulated_annealing": "Simulated Annealing"}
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
        c = next((x for x in report.get("comparison", []) if x["instance"] == inst["id"]), None)
        if c:
            p = "—" if c["wilcoxon_p"] is None else f"{c['wilcoxon_p']:.4f}"
            verdict = {"sa_better": "SA significantly better", "ga_better": "GA significantly better",
                       "no_significant_difference": "no significant difference"}[c["verdict"]]
            lines.append(f"\nHead-to-head over {c['pairs']} paired seeds: SA shorter in {c['sa_wins']}, GA shorter in "
                         f"{c['ga_wins']}, ties {c['ties']}; mean difference SA − GA = {c['mean_difference_m']:.0f} m; "
                         f"Wilcoxon p = {p} ({c['wilcoxon_method']}); A12 = {c['a12_sa_shorter']} "
                         f"({c['a12_magnitude']}) → **{verdict}**.")
    return "\n".join(lines)
