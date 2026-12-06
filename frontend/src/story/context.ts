import type { Map as MLMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { boundsOf } from "../lib/geo";
import { startAnimationLoop } from "../lib/playback";
import { decodePolyline } from "../lib/polyline";
import { LegLibrary, shapeFromDTO, type RouteShape } from "../lib/routeGeometry";
import type { LonLat, RouteGeometryDTO, StoryBundle } from "../lib/types";
import { prefersReducedMotion } from "../map/layers";
import type { ScenarioMarkers } from "../map/markers";
import { VehicleAnimator, type VehicleOptions, type VehicleProgress } from "../map/VehicleAnimator";

export interface StoryCtx {
  map: MLMap;
  bundle: StoryBundle;
  legs: LegLibrary;
  markers: ScenarioMarkers;
  /** location index (0 station, 1..n employees, n+1 company) -> displayed (snapped) position */
  points: LonLat[];
  names: string[];
  bounds: [[number, number], [number, number]];
  reduced: boolean;
  apiOnline: boolean;
  roadsSample: LonLat[][];
  fitAll: (opts?: { padding?: number | { top: number; bottom: number; left: number; right: number }; duration?: number }) => void;
}

export function buildCtxData(bundle: StoryBundle) {
  const legs = new LegLibrary(bundle.legs);
  const points: LonLat[] = bundle.snapped.map((s) => [s.snapped.lon, s.snapped.lat]);
  const names = ["Bus depot", ...bundle.scenario.employees.map((e) => e.name), "Company"];
  const bounds = boundsOf(points);
  // a light set of roads for SVG previews (every 3rd segment keeps them readable)
  const roadsSample = bundle.roads.filter((_, i) => i % 3 === 0).map((r) => decodePolyline(r));
  return { legs, points, names, bounds, roadsSample };
}

export interface ChapterProps {
  ctx: StoryCtx;
  beat: number;
  playing: boolean;
  speed: number;
}

export interface Beat {
  caption: string;
  /** base duration in ms at 1× */
  duration: number;
}

export interface ChapterDef {
  id: string;
  number: number;
  title: string;
  beats: (b: StoryBundle) => Beat[];
  Component: (p: ChapterProps) => React.ReactNode;
  /** dim the map behind a full-screen scene */
  dimMap?: boolean;
}

/** One requestAnimationFrame loop for the lifetime of a component. */
export function useAnimationLoop(fn: (dtMs: number, now: number) => void, active = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    return startAnimationLoop((dt, now) => ref.current(dt, now));
  }, [active]);
}

/** Create a bus animator on the story map, destroyed when the component unmounts. */
export function useVehicle(map: MLMap | null, shape: RouteShape | null, opts: VehicleOptions | null): VehicleAnimator | null {
  const [v, setV] = useState<VehicleAnimator | null>(null);
  const key = opts ? `${opts.id}|${opts.color}|${opts.speedKmh}` : "";
  useEffect(() => {
    if (!map || !shape || !opts) return;
    const a = new VehicleAnimator(map, shape, opts);
    setV(a);
    return () => {
      a.destroy();
      setV(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, shape, key]);
  return v;
}

export function useVehicleProgress(v: VehicleAnimator | null): VehicleProgress | null {
  const [p, setP] = useState<VehicleProgress | null>(null);
  useEffect(() => (v ? v.subscribe(setP) : undefined), [v]);
  return p;
}

export function useShape(dto: RouteGeometryDTO | null | undefined): RouteShape | null {
  const [s, setS] = useState<RouteShape | null>(null);
  useEffect(() => setS(dto ? shapeFromDTO(dto) : null), [dto]);
  return s;
}

export const reducedMotion = prefersReducedMotion;

/**
 * The drawn road polyline and the matrix distance differ by rounding (<2%).
 * Scale the animation speed so that the simulated arrival time equals
 * matrix distance / bus speed exactly — the documented travel-time model.
 */
export function animationSpeedKmh(shape: RouteShape, matrixDistanceM: number, busKmh: number): number {
  return matrixDistanceM > 0 ? busKmh * (shape.path.length / matrixDistanceM) : busKmh;
}
