"""Scenario: a named, serialisable routing situation (all identities fictional)."""

from __future__ import annotations

from dataclasses import dataclass, field

from ..domain import Bus, Employee, GeographicLocation, RoutingProblem


@dataclass
class Scenario:
    id: str
    name: str
    city: str
    station: GeographicLocation
    company: GeographicLocation
    employees: list[Employee]
    description: str = ""
    bus: Bus = field(default_factory=Bus)
    fictional: bool = True
    preset: bool = False

    def problem(self) -> RoutingProblem:
        return RoutingProblem(self.station, self.company, tuple(self.employees), self.bus)

    def locations(self) -> list[GeographicLocation]:
        return self.problem().locations()

    def labels(self) -> list[str]:
        return self.problem().labels()

    def to_dict(self) -> dict:
        return {
            "id": self.id, "name": self.name, "city": self.city, "description": self.description,
            "station": self.station.to_dict(), "company": self.company.to_dict(),
            "employees": [e.to_dict() for e in self.employees],
            "bus": {"id": self.bus.id, "capacity": self.bus.capacity, "average_speed_kmh": self.bus.average_speed_kmh},
            "fictional": self.fictional, "preset": self.preset,
        }

    @classmethod
    def from_dict(cls, d: dict) -> "Scenario":
        def loc(x: dict) -> GeographicLocation:
            return GeographicLocation(float(x["lat"]), float(x["lon"]), x.get("label", ""))

        bus = d.get("bus") or {}
        return cls(
            id=d["id"], name=d["name"], city=d.get("city", "custom"), description=d.get("description", ""),
            station=loc(d["station"]), company=loc(d["company"]),
            employees=[Employee(e["id"], e["name"], loc(e["pickup"])) for e in d["employees"]],
            bus=Bus(bus.get("id", "bus-1"), int(bus.get("capacity", 50)), float(bus.get("average_speed_kmh", 30.0))),
            fictional=d.get("fictional", True), preset=d.get("preset", False),
        )
