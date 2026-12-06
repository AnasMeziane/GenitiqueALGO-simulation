// Geometry used by the bus animation and the route drawing.
import { describe, expect, it } from "vitest";
import { bearing, boundsOf, haversine, PolylinePath } from "../lib/geo";
import { decodePolyline, encodePolyline } from "../lib/polyline";
import { LegLibrary, polylineLength, shapeFromDTO } from "../lib/routeGeometry";
import type { LonLat } from "../lib/types";
import { loadBundle } from "./bundle";

describe("polyline codec", () => {
  it("decodes the reference example of the encoded polyline format (lon, lat order)", () => {
    const pts = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(pts).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ]);
  });

  it("round-trips Marrakech coordinates at 1e-5 degrees", () => {
    const pts: LonLat[] = [[-7.9998, 31.6349], [-8.01271, 31.62171], [-7.98002, 31.65]];
    const back = decodePolyline(encodePolyline(pts));
    back.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(pts[i][0], 5);
      expect(p[1]).toBeCloseTo(pts[i][1], 5);
    });
  });
});

describe("haversine and bearing", () => {
  it("measures one degree of latitude as ~111.2 km and gives compass bearings", () => {
    expect(haversine([0, 0], [0, 1])).toBeCloseTo(111195, -1);
    expect(bearing([0, 0], [0, 1])).toBeCloseTo(0);
    expect(bearing([0, 0], [1, 0])).toBeCloseTo(90);
    expect(bearing([0, 1], [0, 0])).toBeCloseTo(180);
  });
});

describe("PolylinePath", () => {
  // an L-shaped path: north, then east
  const path = new PolylinePath([[0, 0], [0, 0.001], [0.001, 0.001]]);

  it("interpolates by cumulative distance, not by vertex index", () => {
    const leg = path.cumulative[1];
    const mid = path.at(leg / 2);
    expect(mid.position[0]).toBeCloseTo(0, 9);
    expect(mid.position[1]).toBeCloseTo(0.0005, 9);
    expect(mid.segment).toBe(0);
    expect(mid.bearing).toBeCloseTo(0);
    const later = path.at(leg + (path.length - leg) / 2);
    expect(later.segment).toBe(1);
    expect(later.bearing).toBeCloseTo(90, 0);
  });

  it("clamps outside [0, length] and keeps heading across repeated vertices", () => {
    expect(path.at(-10).position).toEqual([0, 0]);
    expect(path.at(1e9).position).toEqual([0.001, 0.001]);
    const dup = new PolylinePath([[0, 0], [0, 0.001], [0, 0.001], [0, 0.002]]);
    expect(dup.at(dup.cumulative[1] + 0.001).bearing).toBeCloseTo(0);
  });

  it("slices the drawn trail up to the vehicle position", () => {
    const s = path.sliceTo(path.cumulative[1] / 2);
    expect(s).toHaveLength(2);
    expect(polylineLength(s)).toBeCloseTo(path.cumulative[1] / 2, 3);
  });

  it("handles a single-point path", () => {
    const p = new PolylinePath([[1, 2]]);
    expect(p.length).toBe(0);
    expect(p.at(5).position).toEqual([1, 2]);
  });

  it("computes bounds", () => {
    expect(boundsOf([[1, 5], [-2, 3], [4, -1]])).toEqual([[-2, -1], [4, 5]]);
  });
});

describe("LegLibrary matches the backend's route geometry", () => {
  const bundle = loadBundle();
  const legs = new LegLibrary(bundle.legs);

  for (const name of ["random", "ga"] as const) {
    it(`rebuilds the ${name} race route vertex-for-vertex from per-leg geometries`, () => {
      const dto = bundle.race[name];
      const fromLegs = legs.route(dto.genes);
      const fromBackend = shapeFromDTO(dto);
      expect(fromLegs.sequence).toEqual(dto.sequence);
      expect(fromLegs.stopVertexIndices).toEqual(dto.stop_vertex_indices);
      expect(fromLegs.coords.length).toBe(fromBackend.coords.length);
      fromLegs.coords.forEach((c, i) => {
        expect(c[0]).toBeCloseTo(fromBackend.coords[i][0], 5);
        expect(c[1]).toBeCloseTo(fromBackend.coords[i][1], 5);
      });
      // stop distances increase along the route and the drawn line is close to the backend's geometric length
      for (let k = 1; k < fromLegs.stopDistances.length; k++) expect(fromLegs.stopDistances[k]).toBeGreaterThanOrEqual(fromLegs.stopDistances[k - 1]);
      expect(Math.abs(fromLegs.path.length - dto.geometric_length_m) / dto.geometric_length_m).toBeLessThan(0.01);
    });
  }

  it("refuses a leg it has no geometry for", () => {
    expect(() => new LegLibrary({}).route([1])).toThrow(/no geometry/);
  });
});
