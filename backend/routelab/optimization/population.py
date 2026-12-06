"""Chromosome and Population."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

import numpy as np

from ..simulation.records import Genes


@dataclass(frozen=True, slots=True)
class Chromosome:
    """A permutation of employee indices 1..n plus its evaluated distance (metres)."""

    genes: Genes
    distance: float

    @property
    def fitness(self) -> float:
        """Fitness = 1 / distance in km. Shorter route -> larger fitness."""
        return 1000.0 / self.distance if self.distance > 0 else float("inf")

    def is_valid(self, n: int) -> bool:
        return len(self.genes) == n and set(self.genes) == set(range(1, n + 1))


def directed_edges(genes: Sequence[int]) -> set[tuple[int, int]]:
    seq = (0, *genes, len(genes) + 1)
    return set(zip(seq[:-1], seq[1:]))


def edge_diversity(population: Sequence[Genes], max_individuals: int = 40, seed: int = 0) -> float:
    """Mean pairwise share of directed edges that two routes do NOT share.

    0 -> all clones, 1 -> no common legs. Uses a private RNG (never the GA's)
    so measuring diversity cannot change the optimization.
    """
    if len(population) < 2:
        return 0.0
    rng = np.random.default_rng(seed)
    sample = population if len(population) <= max_individuals else [
        population[i] for i in rng.choice(len(population), size=max_individuals, replace=False)
    ]
    arr = np.asarray(sample, dtype=np.int64)
    k, n = arr.shape
    size = n + 2
    full = np.empty((k, n + 2), dtype=np.int64)
    full[:, 0], full[:, -1], full[:, 1:-1] = 0, n + 1, arr
    ids = full[:, :-1] * size + full[:, 1:]  # directed edge ids
    onehot = np.zeros((k, size * size), dtype=np.float32)
    np.put_along_axis(onehot, ids, 1.0, axis=1)
    shared = onehot @ onehot.T  # shared edges for every pair
    iu = np.triu_indices(k, 1)
    return float(np.mean(1.0 - shared[iu] / (n + 1)))


class Population:
    """Ordered collection of chromosomes with vectorised statistics."""

    def __init__(self, members: Sequence[Chromosome]):
        if not members:
            raise ValueError("population cannot be empty")
        self.members: tuple[Chromosome, ...] = tuple(members)
        self.distances = np.array([c.distance for c in self.members], dtype=np.float64)

    def __len__(self) -> int:
        return len(self.members)

    @property
    def genes(self) -> list[Genes]:
        return [c.genes for c in self.members]

    def best(self) -> Chromosome:
        return self.members[int(np.argmin(self.distances))]

    def ranked(self) -> list[Chromosome]:
        return [self.members[i] for i in np.argsort(self.distances, kind="stable")]

    def elites(self, k: int) -> list[Chromosome]:
        return self.ranked()[:k]

    def unique_ratio(self) -> float:
        return len({c.genes for c in self.members}) / len(self.members)

    def stats(self) -> dict[str, float]:
        d = self.distances
        q = np.percentile(d, [10, 25, 50, 75, 90])
        return {
            "best": float(d.min()), "mean": float(d.mean()), "std": float(d.std()),
            "median": float(q[2]), "worst": float(d.max()),
            "quantiles": tuple(float(x) for x in q),
        }
