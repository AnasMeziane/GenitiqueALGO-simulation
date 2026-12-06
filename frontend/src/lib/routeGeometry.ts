// Assemble a drawable route from cached per-leg road geometries.
// This is pure rendering: the chromosome order comes from the backend's records,
// and every leg polyline was computed by the backend's road-network provider.
import { haversine, PolylinePath } from "./geo";
import { decodePolyline } from "./polyline";
import type { Genes, LonLat, RouteGeometryDTO } from "./types";

export interface RouteShape {
  sequence: number[];
  coords: LonLat[];
  stopVertexIndices: number[];
  /** distance along the polyline at which each stop is reached */
  stopDistances: number[];
  path: PolylinePath;
}

export function fullSequence(genes: Genes): number[] {
  return [0, ...genes, genes.length + 1];
}

export class LegLibrary {
  private cache = new Map<string, LonLat[]>();
  constructor(private readonly legs: Record<string, string>) {}

  leg(i: number, j: number): LonLat[] {
    const key = `${i},${j}`;
    let c = this.cache.get(key);
    if (!c) {
      const enc = this.legs[key];
      if (enc === undefined) throw new Error(`no geometry for leg ${key}`);
      c = decodePolyline(enc);
      this.cache.set(key, c);
    }
    return c;
  }

  /** Same concatenation rule as backend RouteGeometryProvider.route: drop duplicated joint vertices. */
  route(genes: Genes): RouteShape {
    const sequence = fullSequence(genes);
    const coords: LonLat[] = [];
    const stops: number[] = [0];
    for (let k = 0; k < sequence.length - 1; k++) {
      const leg = sequence[k] === sequence[k + 1] ? [] : this.leg(sequence[k], sequence[k + 1]);
      if (coords.length === 0) coords.push(...leg);
      else {
        const last = coords[coords.length - 1];
        const dup = leg.length > 0 && last[0] === leg[0][0] && last[1] === leg[0][1];
        coords.push(...(dup ? leg.slice(1) : leg));
      }
      stops.push(coords.length - 1);
    }
    return shapeFrom(sequence, coords, stops);
  }
}

export function shapeFrom(sequence: number[], coords: LonLat[], stops: number[]): RouteShape {
  const path = new PolylinePath(coords);
  return {
    sequence,
    coords: path.coords,
    stopVertexIndices: stops,
    stopDistances: stops.map((i) => path.cumulative[Math.min(i, path.cumulative.length - 1)]),
    path,
  };
}

export function shapeFromDTO(g: RouteGeometryDTO): RouteShape {
  return shapeFrom(g.sequence, decodePolyline(g.polyline), g.stop_vertex_indices);
}

/** Polyline length check used by tests: geometric length of a coordinate list. */
export function polylineLength(coords: LonLat[]): number {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += haversine(coords[i - 1], coords[i]);
  return s;
}
