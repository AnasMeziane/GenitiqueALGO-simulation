"""DistanceMatrix — the only thing an optimizer ever sees of the world.

The matrix is square, (n+2)x(n+2), in metres, and may be asymmetric (one-way
streets). ``d[i, j]`` is the distance travelling *from* i *to* j. Unreachable
pairs are ``inf``; ``validate_reachability`` turns them into a clear error.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from typing import Sequence

import numpy as np


class UnreachableLocationError(ValueError):
    """Raised when some required origin/destination pair has no path."""

    def __init__(self, pairs: list[tuple[int, int]], labels: Sequence[str] | None = None):
        self.pairs = pairs
        named = [
            f"{labels[i] if labels else i} -> {labels[j] if labels else j}" for i, j in pairs[:8]
        ]
        more = f" (+{len(pairs) - 8} more)" if len(pairs) > 8 else ""
        super().__init__("unreachable location pairs: " + ", ".join(named) + more)


@dataclass(frozen=True, eq=False)
class DistanceMatrix:
    values: np.ndarray
    labels: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        arr = np.array(self.values, dtype=np.float64, copy=True)
        if arr.ndim != 2 or arr.shape[0] != arr.shape[1]:
            raise ValueError("distance matrix must be square")
        if arr.shape[0] < 3:
            raise ValueError("matrix needs station, at least one employee and company")
        if np.any(np.isnan(arr)):
            raise ValueError("distance matrix contains NaN")
        if np.any(arr < 0):
            raise ValueError("distances must be non-negative")
        if np.any(np.diag(arr) != 0):
            raise ValueError("diagonal must be zero")
        arr.setflags(write=False)  # immutable: shared safely between threads and snapshots
        object.__setattr__(self, "values", arr)
        if self.labels and len(self.labels) != arr.shape[0]:
            raise ValueError("labels length must match matrix size")
        object.__setattr__(self, "labels", tuple(self.labels))

    # ------------------------------------------------------------------ properties
    @property
    def size(self) -> int:
        return int(self.values.shape[0])

    @property
    def n_employees(self) -> int:
        return self.size - 2

    @property
    def company_index(self) -> int:
        return self.size - 1

    def is_symmetric(self, tol: float = 1e-6) -> bool:
        v = self.values
        finite = np.isfinite(v) & np.isfinite(v.T)
        return bool(np.all(np.abs(v[finite] - v.T[finite]) <= tol) and np.all(finite == np.isfinite(v)))

    def asymmetry_ratio(self) -> float:
        """Share of ordered pairs whose forward and backward distance differ by >1 m."""
        v = self.values
        mask = ~np.eye(self.size, dtype=bool) & np.isfinite(v) & np.isfinite(v.T)
        if not mask.any():
            return 0.0
        return float(np.mean(np.abs(v - v.T)[mask] > 1.0))

    def fingerprint(self) -> str:
        return hashlib.sha256(np.round(self.values, 2).tobytes()).hexdigest()[:16]

    # ------------------------------------------------------------------ validation
    def unreachable_pairs(self) -> list[tuple[int, int]]:
        """Pairs that a route might actually use and that have no path.

        Never needed: anything -> station, company -> anything.
        """
        bad = []
        c = self.company_index
        for i in range(self.size):
            if i == c:
                continue
            for j in range(1, self.size):
                if i != j and not math.isfinite(self.values[i, j]):
                    if i == 0 and j == c and self.n_employees > 0:
                        continue  # station->company directly is never used by a route
                    bad.append((i, j))
        return bad

    def validate_reachability(self) -> None:
        bad = self.unreachable_pairs()
        if bad:
            raise UnreachableLocationError(bad, self.labels or None)

    # ------------------------------------------------------------------ evaluation
    def route_length(self, genes: Sequence[int]) -> float:
        """Total distance station -> genes... -> company. Direction matters."""
        seq = np.fromiter((0, *genes, self.company_index), dtype=np.int64)
        return float(self.values[seq[:-1], seq[1:]].sum())

    def batch_route_lengths(self, genes: np.ndarray) -> np.ndarray:
        """Vectorised lengths for a (k, n) integer array of chromosomes."""
        k = genes.shape[0]
        full = np.empty((k, genes.shape[1] + 2), dtype=np.int64)
        full[:, 0] = 0
        full[:, -1] = self.company_index
        full[:, 1:-1] = genes
        return self.values[full[:, :-1], full[:, 1:]].sum(axis=1)

    def leg_lengths(self, genes: Sequence[int]) -> list[float]:
        seq = (0, *genes, self.company_index)
        return [float(self.values[a, b]) for a, b in zip(seq[:-1], seq[1:])]

    # ------------------------------------------------------------------ serialisation
    def to_dict(self) -> dict:
        return {
            "labels": list(self.labels),
            "values": [[(None if not math.isfinite(x) else round(float(x), 2)) for x in row] for row in self.values],
        }

    @classmethod
    def from_dict(cls, data: dict) -> "DistanceMatrix":
        vals = np.array(
            [[(math.inf if x is None else float(x)) for x in row] for row in data["values"]],
            dtype=np.float64,
        )
        return cls(vals, tuple(data.get("labels") or ()))
