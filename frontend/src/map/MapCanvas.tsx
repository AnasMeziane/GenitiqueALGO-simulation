import { AttributionControl, Map as MLMap, NavigationControl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./setup";
import { useEffect, useRef, useState } from "react";
import { decodePolyline } from "../lib/polyline";
import type { LonLat } from "../lib/types";
import { baseStyle, type BaseMode } from "./style";

export interface MapCanvasProps {
  center: LonLat;
  zoom: number;
  roads?: string[] | null; // encoded polylines of the road graph (offline base layer)
  mode: BaseMode;
  interactive?: boolean;
  showNavigation?: boolean;
  onReady: (map: MLMap) => void;
  onTileError?: () => void;
  className?: string;
}

/**
 * Imperative MapLibre host. React renders this once; everything that moves on
 * the map is driven imperatively by layer helpers / animators via the map ref,
 * so animation frames never re-render the React tree.
 */
export function MapCanvas({ center, zoom, roads, mode, interactive = true, showNavigation = true, onReady, onTileError, className }: MapCanvasProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    if (!el.current) return;
    const map = new MLMap({
      container: el.current,
      style: baseStyle(mode),
      center,
      zoom,
      interactive,
      attributionControl: false,
      maxPitch: 60,
      fadeDuration: 0,
    });
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    if (showNavigation && interactive) map.addControl(new NavigationControl({ showCompass: true }), "bottom-right");
    let tileErrors = 0;
    map.on("error", (e) => {
      const src = (e as unknown as { sourceId?: string }).sourceId;
      if (src === "tiles" && ++tileErrors === 3) onTileError?.();
    });
    map.on("load", () => {
      setLoaded(true);
      onReadyRef.current(map);
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // the map is created once; mode changes are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // base mode switch: swap style while keeping overlay sources/layers added by scenes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const hasTiles = !!map.getLayer("tiles");
    if ((mode === "tiles") === hasTiles) return;
    const style = baseStyle(mode);
    if (mode === "tiles" && style.sources.tiles) {
      map.addSource("tiles", style.sources.tiles);
      const layer = style.layers.find((l) => l.id === "tiles");
      if (layer) map.addLayer(layer, "roads");
      map.setPaintProperty("roads", "line-opacity", 0.35);
    } else if (hasTiles) {
      map.removeLayer("tiles");
      map.removeSource("tiles");
      map.setPaintProperty("roads", "line-opacity", 0.95);
    }
  }, [mode, loaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded || !roads) return;
    const src = map.getSource("roads") as import("maplibre-gl").GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: roads.map((r) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: decodePolyline(r) } })),
    });
  }, [roads, loaded]);

  // maplibre sets `position: relative` on its container, so position a wrapper instead
  return (
    <div className={className ?? "absolute inset-0"}>
      <div ref={el} className="h-full w-full" aria-label="Map of the routing scenario" role="region" />
    </div>
  );
}
