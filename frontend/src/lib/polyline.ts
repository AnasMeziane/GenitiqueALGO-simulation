// Google encoded polyline codec (precision 5). Mirrors backend routelab/distance/polyline.py.
import type { LonLat } from "./types";

export function decodePolyline(s: string, precision = 5): LonLat[] {
  const factor = 10 ** precision;
  const out: LonLat[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  while (i < s.length) {
    const vals: number[] = [];
    for (let k = 0; k < 2; k++) {
      let shift = 0;
      let result = 0;
      let b: number;
      do {
        b = s.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      vals.push(result & 1 ? ~(result >> 1) : result >> 1);
    }
    lat += vals[0];
    lon += vals[1];
    out.push([lon / factor, lat / factor]);
  }
  return out;
}

export function encodePolyline(coords: LonLat[], precision = 5): string {
  const factor = 10 ** precision;
  let out = "";
  let pLat = 0;
  let pLon = 0;
  for (const [lon, lat] of coords) {
    const iLat = Math.round(lat * factor);
    const iLon = Math.round(lon * factor);
    for (const delta of [iLat - pLat, iLon - pLon]) {
      let v = delta < 0 ? ~(delta << 1) : delta << 1;
      while (v >= 0x20) {
        out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
        v >>= 5;
      }
      out += String.fromCharCode(v + 63);
    }
    pLat = iLat;
    pLon = iLon;
  }
  return out;
}
