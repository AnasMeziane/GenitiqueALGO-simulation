"""Baseline optimizers the Genetic Algorithm is compared against.

Evaluation accounting (so budgets are comparable):
  * Random Search / GA / Brute Force: one evaluation = one complete route length.
  * Nearest Neighbour: 1 evaluation (the constructed route).
  * 2-Opt: one evaluation per candidate move whose cost change is computed
    (an O(1) delta, cheaper than a full evaluation — reported separately as
    ``extra['move_evaluations']`` and noted in the docs).
  * Held-Karp: exact dynamic programme; reports state transitions in extra.
"""

from __future__ import annotations

import itertools
import math
from typing import Optional

import numpy as np

from ..distance.matrix import DistanceMatrix
from ..simulation.events import BestSolutionImproved, OptimizationCompleted
from .base import BaseOptimizer, CancelToken, ConvergenceTracker, OptimizationResult


def _result(opt: BaseOptimizer, tracker: ConvergenceTracker, t0: float, seed, status="completed", config=None,
            extra=None, listener=None) -> OptimizationResult:
    runtime = opt._clock() - t0
    opt._emit(listener, OptimizationCompleted(0, tracker.best_genes, tracker.best_distance,
                                              tracker.evaluations, runtime, status))
    return OptimizationResult(opt.name, tracker.best_genes, tracker.best_distance, tracker.evaluations,
                              runtime, seed, status, tracker.finish(), config or {}, None, extra or {})


# ---------------------------------------------------------------------- Random search
class RandomSearch(BaseOptimizer):
    name = "random_search"
    label = "Random Search"

    def __init__(self, evaluations: int = 25_000, batch: int = 512):
        self.evaluations = evaluations
        self.batch = batch

    def optimize(self, matrix, *, seed=None, max_evaluations=None, listener=None, cancel=None):
        budget = max_evaluations or self.evaluations
        rng = np.random.default_rng(seed)
        tracker = ConvergenceTracker(budget)
        n = matrix.n_employees
        t0 = self._clock()
        status = "completed"
        while not tracker.exhausted:
            if self._check(cancel):
                status = "cancelled"
                break
            k = min(self.batch, tracker.remaining() or self.batch)
            genes = np.argsort(rng.random((k, n)), axis=1) + 1
            d = matrix.batch_route_lengths(genes)
            for g, dist in zip(genes, d):  # sequential so the convergence curve is exact
                if tracker.observe(tuple(int(x) for x in g), float(dist)):
                    self._emit(listener, BestSolutionImproved(0, tracker.best_genes, tracker.best_distance))
        return _result(self, tracker, t0, seed, status, {"evaluations": budget}, listener=listener)


# ---------------------------------------------------------------------- Nearest neighbour
def nearest_neighbor_route(matrix: DistanceMatrix, start: int = 0) -> tuple[int, ...]:
    """Greedy: from the station, always drive to the closest not-yet-collected employee.

    Uses outgoing distances d[current, j], which is correct for asymmetric matrices.
    """
    n = matrix.n_employees
    left = set(range(1, n + 1))
    cur = start
    order = []
    v = matrix.values
    while left:
        nxt = min(left, key=lambda j: (v[cur, j], j))  # tie-break on index: deterministic
        order.append(nxt)
        left.remove(nxt)
        cur = nxt
    return tuple(order)


class NearestNeighbor(BaseOptimizer):
    name = "nearest_neighbor"
    label = "Nearest Neighbor"
    stochastic = False

    def optimize(self, matrix, *, seed=None, max_evaluations=None, listener=None, cancel=None):
        t0 = self._clock()
        tracker = ConvergenceTracker()
        genes = nearest_neighbor_route(matrix)
        tracker.observe(genes, matrix.route_length(genes))
        return _result(self, tracker, t0, seed, listener=listener)


# ---------------------------------------------------------------------- 2-opt
def two_opt_delta(seq: np.ndarray, d: np.ndarray, fwd: np.ndarray, bwd: np.ndarray, i: int, j: int) -> float:
    """Exact cost change of reversing seq[i..j] for an ASYMMETRIC matrix.

    Old:  d[a, s_i] + sum_{k=i}^{j-1} d[s_k, s_{k+1}] + d[s_j, b]
    New:  d[a, s_j] + sum_{k=i}^{j-1} d[s_{k+1}, s_k] + d[s_i, b]
    where a = seq[i-1], b = seq[j+1]. ``fwd``/``bwd`` are prefix sums of the
    forward and backward edge costs, so the internal reversal is O(1).
    The internal term is exactly what a symmetric-only 2-opt would forget.
    """
    a, b = seq[i - 1], seq[j + 1]
    si, sj = seq[i], seq[j]
    internal_old = fwd[j] - fwd[i]
    internal_new = bwd[j] - bwd[i]
    return (d[a, sj] + internal_new + d[si, b]) - (d[a, si] + internal_old + d[sj, b])


def _prefix(seq: np.ndarray, d: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    f = d[seq[:-1], seq[1:]]
    b = d[seq[1:], seq[:-1]]
    fwd = np.concatenate(([0.0], np.cumsum(f)))
    bwd = np.concatenate(([0.0], np.cumsum(b)))
    return fwd, bwd


def two_opt(matrix: DistanceMatrix, genes, tracker: Optional[ConvergenceTracker] = None,
            cancel: Optional[CancelToken] = None, max_passes: int = 1000) -> tuple[tuple[int, ...], int, bool]:
    """Best-improvement 2-opt on the open path station -> ... -> company.

    Returns (genes, move_evaluations, cancelled).
    """
    d = matrix.values
    seq = np.array((0, *genes, matrix.company_index), dtype=np.int64)
    m = len(seq)
    moves = 0
    current = float(d[seq[:-1], seq[1:]].sum())
    for _ in range(max_passes):
        if cancel is not None and cancel.cancelled:
            return tuple(int(x) for x in seq[1:-1]), moves, True
        fwd, bwd = _prefix(seq, d)
        best_delta, best_ij = -1e-9, None
        for i in range(1, m - 2):
            for j in range(i + 1, m - 1):
                delta = two_opt_delta(seq, d, fwd, bwd, i, j)
                moves += 1
                if delta < best_delta:
                    best_delta, best_ij = delta, (i, j)
        if tracker is not None:
            tracker.evaluations += (m - 3) * (m - 2) // 2
        if best_ij is None:
            break
        i, j = best_ij
        seq[i:j + 1] = seq[i:j + 1][::-1]
        current += best_delta
        if tracker is not None:
            tracker.observe(tuple(int(x) for x in seq[1:-1]), current, count=0)
    return tuple(int(x) for x in seq[1:-1]), moves, False


class NearestNeighborTwoOpt(BaseOptimizer):
    name = "nearest_neighbor_2opt"
    label = "Nearest Neighbor + 2-Opt"
    stochastic = False

    def optimize(self, matrix, *, seed=None, max_evaluations=None, listener=None, cancel=None):
        t0 = self._clock()
        tracker = ConvergenceTracker()
        start = nearest_neighbor_route(matrix)
        tracker.observe(start, matrix.route_length(start))
        genes, moves, cancelled = two_opt(matrix, start, tracker, cancel)
        # re-evaluate from scratch: guards against floating drift in the delta updates
        exact = matrix.route_length(genes)
        tracker.best_genes, tracker.best_distance = genes, exact  # 2-opt never worsens its start
        return _result(self, tracker, t0, seed, "cancelled" if cancelled else "completed",
                       extra={"move_evaluations": moves, "start_distance_m": matrix.route_length(start)},
                       listener=listener)


# ---------------------------------------------------------------------- exact methods
class BruteForce(BaseOptimizer):
    """Enumerates all n! orders. Only for tiny instances (default n <= 9)."""

    name = "brute_force"
    label = "Brute Force"
    stochastic = False

    def __init__(self, max_employees: int = 9, chunk: int = 20_000):
        self.max_employees = max_employees
        self.chunk = chunk

    def optimize(self, matrix, *, seed=None, max_evaluations=None, listener=None, cancel=None):
        n = matrix.n_employees
        if n > self.max_employees:
            raise ValueError(f"brute force limited to {self.max_employees} employees ({n}! = {math.factorial(n):,} routes)")
        t0 = self._clock()
        tracker = ConvergenceTracker()
        status = "completed"
        it = itertools.permutations(range(1, n + 1))
        while True:
            if self._check(cancel):
                status = "cancelled"
                break
            block = list(itertools.islice(it, self.chunk))
            if not block:
                break
            arr = np.array(block, dtype=np.int64)
            dist = matrix.batch_route_lengths(arr)
            k = int(np.argmin(dist))
            # count every evaluated route, but only "observe" the block best (equivalent best-so-far)
            tracker.evaluations += len(block) - 1
            tracker.observe(tuple(int(x) for x in arr[k]), float(dist[k]))
        return _result(self, tracker, t0, seed, status, extra={"exact": status == "completed"}, listener=listener)


def held_karp(matrix: DistanceMatrix, max_employees: int = 13) -> tuple[tuple[int, ...], float]:
    """Exact optimum of the open path 0 -> all employees -> company (asymmetric OK).

    O(2^n · n^2) dynamic programme, vectorised over subsets with NumPy.
    """
    n = matrix.n_employees
    if n > max_employees:
        raise ValueError(f"Held-Karp limited to {max_employees} employees")
    d = matrix.values
    full = 1 << n
    INF = math.inf
    dp = np.full((full, n), INF)
    parent = np.full((full, n), -1, dtype=np.int64)
    for k in range(n):
        dp[1 << k, k] = d[0, k + 1]
    emp = d[1:n + 1, 1:n + 1]  # emp[a, b] = d[a+1, b+1]
    masks_by_size = [[] for _ in range(n + 1)]
    for mask in range(1, full):
        masks_by_size[bin(mask).count("1")].append(mask)
    for size in range(1, n):
        for mask in masks_by_size[size]:
            row = dp[mask]
            if not np.isfinite(row).any():
                continue
            # candidates: extend to each employee not in mask
            for nxt in range(n):
                bit = 1 << nxt
                if mask & bit:
                    continue
                cand = row + emp[:, nxt]
                j = int(np.argmin(cand))
                v = cand[j]
                nm = mask | bit
                if v < dp[nm, nxt]:
                    dp[nm, nxt] = v
                    parent[nm, nxt] = j
    last = dp[full - 1] + d[1:n + 1, n + 1]
    k = int(np.argmin(last))
    best = float(last[k])
    order = []
    mask = full - 1
    while k != -1:
        order.append(k + 1)
        pk = int(parent[mask, k])
        mask ^= 1 << k
        k = pk
    return tuple(reversed(order)), best


class HeldKarp(BaseOptimizer):
    name = "held_karp"
    label = "Exact (Held-Karp DP)"
    stochastic = False

    def __init__(self, max_employees: int = 13):
        self.max_employees = max_employees

    def optimize(self, matrix, *, seed=None, max_evaluations=None, listener=None, cancel=None):
        t0 = self._clock()
        tracker = ConvergenceTracker()
        genes, dist = held_karp(matrix, self.max_employees)
        tracker.observe(genes, matrix.route_length(genes))
        return _result(self, tracker, t0, seed, extra={"exact": True, "dp_value_m": dist}, listener=listener)
