"""Neighbourhood operators for Simulated Annealing.

A neighbour is the current pickup order changed by one small move. The moves
are exactly the GA's mutation operators (swap, inversion, insertion), reused
through composition, so both algorithms share one tested implementation and
"inversion" stays an internal 2-opt-style segment reversal rather than a
separate optimizer. Every move keeps the permutation invariant (each employee
exactly once) and never touches the fixed endpoints (station, company), which
are not part of the genes.

Moves are scored by a full evaluation of the candidate route. On an asymmetric
road matrix, reversing a segment also reverses every edge inside it, so the
symmetric-only 2-opt delta formula would be wrong.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Optional, Sequence

from ..simulation.records import Genes, MutationRecord
from .operators import InsertionMutation, InversionMutation, MutationOperator, RandomLike, SwapMutation
from .rand import as_buffered


class NeighborhoodOperator(ABC):
    name = "abstract"

    @abstractmethod
    def propose(self, genes: Genes, rng: RandomLike) -> MutationRecord:
        """Return a neighbour of ``genes`` (``record.after``) and how it was made."""


class MutationNeighborhood(NeighborhoodOperator):
    """A neighbourhood defined by one move operator (composition over the GA's mutation operators)."""

    def __init__(self, operator: MutationOperator):
        self.operator = operator
        self.name = operator.name

    def propose(self, genes, rng, positions: Optional[tuple[int, int]] = None) -> MutationRecord:
        return self.operator.mutate(genes, rng, positions=positions)


class SwapNeighborhood(MutationNeighborhood):
    """Exchange two employees: [1,2,3,4,5,6,7] -> [1,6,3,4,5,2,7]."""

    def __init__(self) -> None:
        super().__init__(SwapMutation())


class InversionNeighborhood(MutationNeighborhood):
    """Reverse a stretch of the route: [1,2,3,4,5,6,7] -> [1,5,4,3,2,6,7]."""

    def __init__(self) -> None:
        super().__init__(InversionMutation())


class InsertionNeighborhood(MutationNeighborhood):
    """Move one employee elsewhere: [1,2,3,4,5,6,7] -> [1,3,4,5,2,6,7]."""

    def __init__(self) -> None:
        super().__init__(InsertionMutation())


class MixedNeighborhood(NeighborhoodOperator):
    """Pick one of several neighbourhoods uniformly at random for every move."""

    name = "mixed"

    def __init__(self, members: Optional[Sequence[NeighborhoodOperator]] = None):
        self.members = list(members) if members else [SwapNeighborhood(), InversionNeighborhood(),
                                                      InsertionNeighborhood()]
        if not self.members:
            raise ValueError("a mixed neighbourhood needs at least one operator")

    def propose(self, genes, rng) -> MutationRecord:
        k = as_buffered(rng).integer(len(self.members)) if len(self.members) > 1 else 0
        return self.members[k].propose(genes, rng)


NEIGHBORHOODS: dict[str, type[NeighborhoodOperator]] = {
    "swap": SwapNeighborhood,
    "inversion": InversionNeighborhood,
    "insertion": InsertionNeighborhood,
    "mixed": MixedNeighborhood,
}


def neighborhood_by_name(name: str) -> NeighborhoodOperator:
    try:
        return NEIGHBORHOODS[name]()
    except KeyError as exc:
        raise ValueError(f"unknown neighbourhood {name!r}; choose from {sorted(NEIGHBORHOODS)}") from exc
