"""Geographic value objects and coordinate helpers."""

from __future__ import annotations

import math
from dataclasses import dataclass

EARTH_RADIUS_M = 6_371_008.8


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in metres."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


@dataclass(frozen=True, slots=True)
class GeographicLocation:
    """A WGS84 point. Latitude first, as people say it; ``to_lonlat`` for GeoJSON order."""

    lat: float
    lon: float
    label: str = ""

    def __post_init__(self) -> None:
        if not (isinstance(self.lat, (int, float)) and isinstance(self.lon, (int, float))):
            raise TypeError("lat/lon must be numbers")
        if math.isnan(self.lat) or math.isnan(self.lon):
            raise ValueError("lat/lon must not be NaN")
        if not -90.0 <= self.lat <= 90.0:
            raise ValueError(f"latitude {self.lat} outside [-90, 90]")
        if not -180.0 <= self.lon <= 180.0:
            raise ValueError(f"longitude {self.lon} outside [-180, 180]")

    def distance_to(self, other: "GeographicLocation") -> float:
        return haversine_m(self.lat, self.lon, other.lat, other.lon)

    def to_lonlat(self) -> tuple[float, float]:
        return (self.lon, self.lat)

    @classmethod
    def from_lonlat(cls, lon: float, lat: float, label: str = "") -> "GeographicLocation":
        return cls(lat=lat, lon=lon, label=label)

    def to_dict(self) -> dict:
        return {"lat": self.lat, "lon": self.lon, "label": self.label}
