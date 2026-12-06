// Small imperative helpers for GeoJSON overlay layers.
import type { GeoJSONSource, LineLayerSpecification, Map as MLMap } from "maplibre-gl";
import type { LonLat } from "../lib/types";

type LinePaint = NonNullable<LineLayerSpecification["paint"]>;

const empty = { type: "FeatureCollection" as const, features: [] };

function lineFeatures(lines: LonLat[][]) {
  return {
    type: "FeatureCollection" as const,
    features: lines
      .filter((l) => l.length >= 2)
      .map((coordinates) => ({ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates } })),
  };
}

/** Create-or-update a line overlay. `glow` adds a soft wide halo under the core line. */
export function setLines(map: MLMap, id: string, lines: LonLat[][], paint: LinePaint, opts: { glow?: string; glowWidth?: number; before?: string } = {}) {
  const data = lineFeatures(lines);
  const src = map.getSource(id) as GeoJSONSource | undefined;
  if (src) {
    src.setData(data);
    for (const [k, v] of Object.entries(paint)) map.setPaintProperty(id, k as keyof LinePaint, v as never);
    return;
  }
  map.addSource(id, { type: "geojson", data });
  if (opts.glow) {
    map.addLayer(
      {
        id: `${id}-glow`,
        type: "line",
        source: id,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": opts.glow, "line-width": opts.glowWidth ?? 14, "line-blur": 8, "line-opacity": 0.35 },
      },
      opts.before,
    );
  }
  map.addLayer({ id, type: "line", source: id, layout: { "line-cap": "round", "line-join": "round" }, paint }, opts.before);
}

export function setLine(map: MLMap, id: string, coords: LonLat[], paint: LinePaint, opts: { glow?: string; glowWidth?: number; before?: string } = {}) {
  setLines(map, id, [coords], paint, opts);
}

export function clearLayer(map: MLMap, id: string) {
  for (const l of [id, `${id}-glow`]) if (map.getLayer(l)) map.removeLayer(l);
  if (map.getSource(id)) map.removeSource(id);
}

export function hideLayer(map: MLMap, id: string) {
  const src = map.getSource(id) as GeoJSONSource | undefined;
  src?.setData(empty);
}

export function setOpacity(map: MLMap, id: string, opacity: number) {
  if (map.getLayer(id)) map.setPaintProperty(id, "line-opacity", opacity);
  if (map.getLayer(`${id}-glow`)) map.setPaintProperty(`${id}-glow`, "line-opacity", opacity * 0.35);
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
