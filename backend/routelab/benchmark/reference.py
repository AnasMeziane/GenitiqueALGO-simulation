"""Exact reference optimum for small instances (Held-Karp dynamic programming).

This is a *measuring instrument*, not a competing optimizer: the benchmark uses
it to report true optimality gaps for GA and Simulated Annealing when the
instance is small enough (n <= 13). It is never offered as an algorithm in the
API or the interface.
"""

from __future__ import annotations

import math

import numpy as np

from ..distance.matrix import DistanceMatrix


def exact_optimum(matrix: DistanceMatrix, max_employees: int = 13) -> tuple[tuple[int, ...], float]:
    """Exact optimum of the open path station -> all employees -> company (asymmetric OK).

    O(2^n · n^2) dynamic programme (Held & Karp 1962), vectorised over subsets with NumPy.
    """
    n = matrix.n_employees
    if n > max_employees:
        raise ValueError(f"the exact reference is limited to {max_employees} employees")
    d = matrix.values
    full = 1 << n
    dp = np.full((full, n), math.inf)
    parent = np.full((full, n), -1, dtype=np.int64)
    for k in range(n):
        dp[1 << k, k] = d[0, k + 1]
    emp = d[1:n + 1, 1:n + 1]  # emp[a, b] = d[a+1, b+1]
    masks_by_size: list[list[int]] = [[] for _ in range(n + 1)]
    for mask in range(1, full):
        masks_by_size[bin(mask).count("1")].append(mask)
    for size in range(1, n):
        for mask in masks_by_size[size]:
            row = dp[mask]
            if not np.isfinite(row).any():
                continue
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
