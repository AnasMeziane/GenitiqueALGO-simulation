// Geometry for rendering and animation (no optimisation logic here).
import type { LonLat } from "./types";

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: LonLat, b: LonLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing a -> b in degrees clockwise from north. */
export function bearing(a: LonLat, b: LonLat): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export interface PathSample {
  position: LonLat;
  bearing: number;
  segment: number; // index of the segment containing the sample
  distance: number;
}

/**
 * A polyline parameterised by cumulative distance, so a vehicle can be placed
 * at "d metres along the route" (constant speed = linear in d), never by
 * jumping between employee points.
 */
export class PolylinePath {
  readonly coords: LonLat[];
  readonly cumulative: Float64Array;
  readonly length: number;
  private readonly bearings: Float64Array;

  constructor(coords: LonLat[]) {
    if (coords.length === 0) throw new Error("empty path");
    this.coords = coords.length === 1 ? [coords[0], coords[0]] : coords;
    const n = this.coords.length;
    this.cumulative = new Float64Array(n);
    this.bearings = new Float64Array(Math.max(1, n - 1));
    let lastBearing = 0;
    for (let i = 1; i < n; i++) {
      const seg = haversine(this.coords[i - 1], this.coords[i]);
      this.cumulative[i] = this.cumulative[i - 1] + seg;
      // keep the previous heading over zero-length segments (repeated vertices)
      lastBearing = seg > 0.01 ? bearing(this.coords[i - 1], this.coords[i]) : lastBearing;
      this.bearings[i - 1] = lastBearing;
    }
    this.length = this.cumulative[n - 1];
  }

  /** Index i such that cumulative[i] <= d < cumulative[i+1] (binary search). */
  segmentAt(d: number): number {
    const c = this.cumulative;
    if (d <= 0) return 0;
    if (d >= this.length) return c.length - 2;
    let lo = 0;
    let hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid] <= d) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  at(distance: number): PathSample {
    const d = Math.max(0, Math.min(this.length, distance));
    const i = this.segmentAt(d);
    const a = this.coords[i];
    const b = this.coords[i + 1];
    const segLen = this.cumulative[i + 1] - this.cumulative[i];
    const t = segLen > 0 ? (d - this.cumulative[i]) / segLen : 0;
    return {
      position: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
      bearing: this.bearings[Math.min(i, this.bearings.length - 1)],
      segment: i,
      distance: d,
    };
  }

  /** Coordinates from the start up to distance d (for progressive drawing). */
  sliceTo(distance: number): LonLat[] {
    const s = this.at(distance);
    const out = this.coords.slice(0, s.segment + 1);
    out.push(s.position);
    return out;
  }
}

export function boundsOf(coords: LonLat[]): [[number, number], [number, number]] {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [x, y] of coords) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [
    [w, s],
    [e, n],
  ];
}
