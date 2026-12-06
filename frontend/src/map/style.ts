// Map styles. Two base layers, both dark:
//  - "roads": the cached OSM road graph drawn as vector lines (fully offline, no tiles)
//  - "tiles": a configurable raster tile provider, inverted & desaturated in the GPU
// Tile URL / attribution come from VITE_TILE_URL / VITE_TILE_ATTRIBUTION. Respect the provider's usage policy.
import type { StyleSpecification } from "maplibre-gl";

export const TILE_URL = import.meta.env.VITE_TILE_URL ?? "";
export const TILE_ATTRIBUTION =
  import.meta.env.VITE_TILE_ATTRIBUTION ??
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors';
export const TILE_MAX_ZOOM = Number(import.meta.env.VITE_TILE_MAX_ZOOM ?? 19);
export const OSM_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors (ODbL)';

export type BaseMode = "roads" | "tiles";

export const COLORS = {
  bg: "#070b14",
  road: "#1e2a44",
  roadHi: "#2b3b5e",
  route: "#22d3ee",
  routeAlt: "#3b82f6",
  improved: "#34d399",
  parent2: "#fb923c",
  mutation: "#c084fc",
  invalid: "#f87171",
  station: "#facc15",
  company: "#e2e8f0",
};

export function baseStyle(mode: BaseMode): StyleSpecification {
  const useTiles = mode === "tiles" && !!TILE_URL;
  return {
    version: 8,
    sources: {
      ...(useTiles
        ? {
            tiles: {
              type: "raster",
              tiles: [TILE_URL],
              tileSize: 256,
              maxzoom: TILE_MAX_ZOOM,
              attribution: TILE_ATTRIBUTION,
            },
          }
        : {}),
      roads: {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        attribution: OSM_ATTRIBUTION,
      },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": COLORS.bg } },
      ...(useTiles
        ? [
            {
              id: "tiles",
              type: "raster" as const,
              source: "tiles",
              paint: {
                // brightness-min > brightness-max inverts the light OSM style into a dark one
                "raster-brightness-min": 0.92,
                "raster-brightness-max": 0.06,
                "raster-saturation": -0.85,
                "raster-contrast": 0.15,
                "raster-opacity": 0.85,
              },
            },
          ]
        : []),
      {
        id: "roads",
        type: "line",
        source: "roads",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": COLORS.roadHi,
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.4, 14, 1.1, 17, 3],
          "line-opacity": useTiles ? 0.35 : 0.95,
        },
      },
    ],
  };
}
