"""Genetic operators (strategy objects). Each returns its result *and* a trace record."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Optional, Sequence

import numpy as np

from .rand import BufferedRandom, as_buffered
from ..simulation.records import ChildTrace, CrossoverTrace, FillStep, Genes, MutationRecord, TournamentRecord


# ---------------------------------------------------------------------- Selection
RandomLike = BufferedRandom | np.random.Generator  # operators accept either


def distinct_integers(rng, high: int, k: int) -> list[int]:
    """k distinct integers in [0, high) drawn from a (buffered) seeded generator."""
    return as_buffered(rng).distinct(high, k)


class SelectionOperator(ABC):
    @abstractmethod
    def select_indices(self, distances: np.ndarray, rng: RandomLike) -> tuple[np.ndarray, int]:
        """Return (participant indices, position of the winner among them)."""

    def select(self, population: Sequence[Genes], distances: np.ndarray, rng: RandomLike) -> TournamentRecord:
        idx, win = self.select_indices(distances, rng)
        return self.record(population, distances, idx, win)

    @staticmethod
    def record(population, distances, idx, win) -> TournamentRecord:
        return TournamentRecord(
            participant_indices=tuple(int(i) for i in idx),
            participants=tuple(population[i] for i in idx),
            distances=tuple(float(distances[i]) for i in idx),
            winner_position=int(win),
        )


class TournamentSelection(SelectionOperator):
    """Pick k distinct individuals uniformly; the shortest route wins.

    Strong individuals win more often, but every individual can be drawn,
    and a weak one wins whenever it only meets weaker ones — this keeps diversity.
    """

    def __init__(self, k: int = 3):
        if k < 1:
            raise ValueError("tournament size must be >= 1")
        self.k = k

    def select_indices(self, distances, rng):
        k = min(self.k, len(distances))
        idx = distinct_integers(rng, len(distances), k)
        best = min(range(k), key=lambda p: distances[idx[p]])
        return idx, best


# ---------------------------------------------------------------------- Crossover
class CrossoverOperator(ABC):
    name = "abstract"

    @abstractmethod
    def crossover(self, p1: Genes, p2: Genes, rng: RandomLike,
                  cut: Optional[tuple[int, int]] = None) -> CrossoverTrace:
        ...

    def children(self, p1: Genes, p2: Genes, rng: RandomLike) -> tuple[Genes, Genes]:
        """Hot path without trace; subclasses may override with a faster version."""
        t = self.crossover(p1, p2, rng)
        return t.child1.genes, t.child2.genes


class OrderCrossover(CrossoverOperator):
    """Order Crossover (OX1, Davis 1985).

    Child 1 keeps Parent 1's genes at positions [a..b]; the remaining positions,
    starting just after b and wrapping around, are filled with Parent 2's genes
    in the order they appear in Parent 2 starting just after b, skipping genes
    already present. Child 2 is symmetric. Both children are permutations.
    """

    name = "order"

    @staticmethod
    def random_cut(n: int, rng: RandomLike) -> tuple[int, int]:
        if n < 2:
            return 0, 0
        a, b = sorted(int(x) for x in distinct_integers(rng, n, 2))
        return a, b

    @staticmethod
    def build_child(segment_parent: Genes, fill_parent: Genes, a: int, b: int,
                    segment_parent_no: int) -> ChildTrace:
        n = len(segment_parent)
        child: list[Optional[int]] = [None] * n
        inherited = tuple(range(a, b + 1))
        for p in inherited:
            child[p] = segment_parent[p]
        present = set(segment_parent[a:b + 1])
        steps: list[FillStep] = []
        write = (b + 1) % n
        for offset in range(n):
            donor_pos = (b + 1 + offset) % n
            gene = fill_parent[donor_pos]
            if gene in present:
                steps.append(FillStep(donor_pos, gene, "skip", None))
                continue
            child[write] = gene
            present.add(gene)
            steps.append(FillStep(donor_pos, gene, "place", write))
            write = (write + 1) % n
        assert all(g is not None for g in child)
        return ChildTrace(
            genes=tuple(int(g) for g in child),  # type: ignore[arg-type]
            segment_parent=segment_parent_no,
            fill_parent=2 if segment_parent_no == 1 else 1,
            inherited_positions=inherited,
            steps=tuple(steps),
        )

    @staticmethod
    def fast_child(seg: Genes, fill: Genes, a: int, b: int) -> Genes:
        """Same result as build_child, without recording the trace (hot path)."""
        n = len(seg)
        child = [0] * n
        child[a:b + 1] = seg[a:b + 1]
        present = set(seg[a:b + 1])
        write = (b + 1) % n
        for offset in range(n):
            gene = fill[(b + 1 + offset) % n]
            if gene not in present:
                child[write] = gene
                write = (write + 1) % n
        return tuple(child)

    def children(self, p1: Genes, p2: Genes, rng: RandomLike) -> tuple[Genes, Genes]:
        a, b = self.random_cut(len(p1), rng)
        return self.fast_child(p1, p2, a, b), self.fast_child(p2, p1, a, b)

    def crossover(self, p1, p2, rng, cut=None):
        n = len(p1)
        if len(p2) != n or sorted(p1) != sorted(p2):
            raise ValueError("parents must be permutations of the same genes")
        a, b = cut if cut is not None else self.random_cut(n, rng)
        if not (0 <= a <= b < n):
            raise ValueError(f"invalid cut points {a}, {b} for length {n}")
        return CrossoverTrace(
            operator=self.name, cut_start=a, cut_end=b, parent1=tuple(p1), parent2=tuple(p2),
            child1=self.build_child(p1, p2, a, b, 1),
            child2=self.build_child(p2, p1, a, b, 2),
        )


# ---------------------------------------------------------------------- Mutation
class MutationOperator(ABC):
    name = "abstract"

    def random_positions(self, n: int, rng: RandomLike) -> tuple[int, int]:
        i, j = (int(x) for x in distinct_integers(rng, n, 2))
        return i, j

    @abstractmethod
    def _apply(self, genes: list[int], i: int, j: int) -> list[int]:
        ...

    def mutate(self, genes: Genes, rng: RandomLike,
               positions: Optional[tuple[int, int]] = None) -> MutationRecord:
        n = len(genes)
        if n < 2:
            return MutationRecord(self.name, (0, 0), tuple(genes), tuple(genes))
        i, j = positions if positions is not None else self.random_positions(n, rng)
        if not (0 <= i < n and 0 <= j < n) or i == j:
            raise ValueError(f"invalid mutation positions {i}, {j}")
        after = self._apply(list(genes), i, j)
        return MutationRecord(self.name, (i, j), tuple(genes), tuple(after))


class SwapMutation(MutationOperator):
    """Exchange the genes at two positions."""

    name = "swap"

    def _apply(self, g, i, j):
        g[i], g[j] = g[j], g[i]
        return g


class InversionMutation(MutationOperator):
    """Reverse the segment between two positions (a 2-opt move in GA clothing)."""

    name = "inversion"

    def _apply(self, g, i, j):
        a, b = min(i, j), max(i, j)
        g[a:b + 1] = g[a:b + 1][::-1]
        return g


class InsertionMutation(MutationOperator):
    """Remove the gene at position i and re-insert it at position j."""

    name = "insertion"

    def _apply(self, g, i, j):
        gene = g.pop(i)
        g.insert(j, gene)
        return g


MUTATIONS: dict[str, type[MutationOperator]] = {
    "swap": SwapMutation,
    "inversion": InversionMutation,
    "insertion": InsertionMutation,
}


def mutation_by_name(name: str) -> MutationOperator:
    try:
        return MUTATIONS[name]()
    except KeyError as exc:
        raise ValueError(f"unknown mutation operator {name!r}; choose from {sorted(MUTATIONS)}") from exc
