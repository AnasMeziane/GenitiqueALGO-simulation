"""RouteObjective — the single objective function both optimizers minimise.

    D(route) = d(station, g1) + sum_k d(g_k, g_k+1) + d(g_n, company)

It reads only the precomputed (possibly asymmetric) ``DistanceMatrix``; no
routing request is ever made during optimization. The GA evaluates whole
populations at once with ``DistanceMatrix.batch_route_lengths``; Simulated
Annealing evaluates one candidate at a time, where a plain-Python walk over
the matrix rows is several times faster than a NumPy call per route. Both
paths compute the same sum (tested to agree within 1e-6 m), and final results
are always re-scored with ``DistanceMatrix.route_length``.
"""

from __future__ import annotations

from typing import Sequence

from ..distance.matrix import DistanceMatrix


class RouteObjective:
    def __init__(self, matrix: DistanceMatrix):
        self.matrix = matrix
        self._rows: list[list[float]] = matrix.values.tolist()
        self._company = matrix.company_index

    def __call__(self, genes: Sequence[int]) -> float:
        """Total road distance station -> genes... -> company. Direction matters (one-way streets)."""
        rows = self._rows
        prev = 0
        total = 0.0
        for g in genes:
            total += rows[prev][g]
            prev = g
        return total + rows[prev][self._company]

    def exact(self, genes: Sequence[int]) -> float:
        """The reference implementation used for reporting (identical to the GA's)."""
        return self.matrix.route_length(genes)
