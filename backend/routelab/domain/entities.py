"""People and vehicles. All identities used in demos are fictional."""

from __future__ import annotations

from dataclasses import dataclass

from .geo import GeographicLocation


@dataclass(frozen=True, slots=True)
class Employee:
    id: str
    name: str
    pickup: GeographicLocation

    def to_dict(self) -> dict:
        return {"id": self.id, "name": self.name, "pickup": self.pickup.to_dict()}


@dataclass(frozen=True, slots=True)
class Bus:
    """A single bus. ``average_speed_kmh`` is the documented constant-speed travel-time model."""

    id: str = "bus-1"
    capacity: int = 50
    average_speed_kmh: float = 30.0

    def __post_init__(self) -> None:
        if self.capacity <= 0:
            raise ValueError("capacity must be positive")
        if self.average_speed_kmh <= 0:
            raise ValueError("average speed must be positive")

    def travel_time_s(self, distance_m: float) -> float:
        return distance_m / (self.average_speed_kmh * 1000.0 / 3600.0)
