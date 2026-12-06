"""Google encoded-polyline codec (precision 5, ~1 m) used to keep cached geometries small."""

from __future__ import annotations

from typing import Iterable, Sequence


def encode(coords: Iterable[Sequence[float]], precision: int = 5) -> str:
    """Encode an iterable of (lon, lat) pairs. Output order inside the string is lat,lon."""
    factor = 10**precision
    out: list[str] = []
    prev_lat = prev_lon = 0
    for lon, lat in coords:
        ilat, ilon = round(lat * factor), round(lon * factor)
        for delta in (ilat - prev_lat, ilon - prev_lon):
            v = ~(delta << 1) if delta < 0 else (delta << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev_lat, prev_lon = ilat, ilon
    return "".join(out)


def decode(s: str, precision: int = 5) -> list[tuple[float, float]]:
    """Decode to a list of (lon, lat)."""
    factor = 10**precision
    coords: list[tuple[float, float]] = []
    i = lat = lon = 0
    while i < len(s):
        vals = []
        for _ in range(2):
            shift = result = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            vals.append(~(result >> 1) if result & 1 else result >> 1)
        lat += vals[0]
        lon += vals[1]
        coords.append((lon / factor, lat / factor))
    return coords
