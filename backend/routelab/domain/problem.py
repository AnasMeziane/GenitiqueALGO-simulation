"""The routing problem and the Route value object.

Index convention used everywhere (matrix, chromosomes, API):

    0           -> bus station (start)
    1 .. n      -> employees, in the order of ``RoutingProblem.employees``
    n + 1       -> company (destination)

A chromosome is a permutation of ``1..n``; the full route is ``(0, *genes, n+1)``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Sequence

from .entities import Bus, Employee
from .geo import GeographicLocation

if TYPE_CHECKING:  # pragma: no cover
    from ..distance.matrix import DistanceMatrix


@dataclass(frozen=True)
class RoutingProblem:
    station: GeographicLocation
    company: GeographicLocation
    employees: tuple[Employee, ...]
    bus: Bus = field(default_factory=Bus)

    def __post_init__(self) -> None:
        if len(self.employees) < 1:
            raise ValueError("at least one employee is required")
        ids = [e.id for e in self.employees]
        if len(set(ids)) != len(ids):
            raise ValueError("employee ids must be unique")
        if len(self.employees) > self.bus.capacity:
            raise ValueError(
                f"{len(self.employees)} employees exceed bus capacity {self.bus.capacity}"
            )

    @property
    def n_employees(self) -> int:
        return len(self.employees)

    @property
    def company_index(self) -> int:
        return self.n_employees + 1

    def locations(self) -> list[GeographicLocation]:
        """Locations in matrix-index order."""
        return [self.station, *(e.pickup for e in self.employees), self.company]

    def labels(self) -> list[str]:
        return ["Station", *(e.name for e in self.employees), "Company"]


@dataclass(frozen=True)
class Route:
    """A complete, validated pickup order with its total road distance."""

    genes: tuple[int, ...]
    distance_m: float

    @staticmethod
    def validate_genes(genes: Sequence[int], n_employees: int) -> None:
        if len(genes) != n_employees or sorted(genes) != list(range(1, n_employees + 1)):
            raise ValueError(
                "a route must visit every employee exactly once "
                f"(expected a permutation of 1..{n_employees}, got {list(genes)})"
            )

    @classmethod
    def from_genes(cls, genes: Sequence[int], matrix: "DistanceMatrix") -> "Route":
        cls.validate_genes(genes, matrix.n_employees)
        return cls(tuple(int(g) for g in genes), matrix.route_length(genes))

    def full_sequence(self) -> tuple[int, ...]:
        return (0, *self.genes, len(self.genes) + 1)

    def to_dict(self) -> dict:
        return {"genes": list(self.genes), "distance_m": self.distance_m}
