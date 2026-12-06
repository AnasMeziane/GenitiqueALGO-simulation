// Bus animation engine.
//
//   PlaybackClock (simulated seconds)  --speed-->  distance along the route polyline
//   distance  -->  PolylinePath.at(d)  -->  marker position + heading
//
// The bus follows the road geometry vertex by vertex (never straight lines
// between employees), rotates with the direction of travel, and progress is
// published to subscribers at a throttled rate so React HUDs re-render ~12x/s
// instead of 60x/s.
import { Marker, type Map as MLMap } from "maplibre-gl";
import { PlaybackClock } from "../lib/playback";
import type { RouteShape } from "../lib/routeGeometry";
import { clearLayer, setLine } from "./layers";

export interface VehicleProgress {
  time: number; // simulated seconds
  distance: number; // metres travelled
  remaining: number; // metres left
  collected: number; // employees picked up
  remainingStops: number; // employees still to collect
  arrived: boolean;
  fraction: number;
}

export interface VehicleOptions {
  id: string;
  color: string;
  speedKmh: number;
  trail?: boolean;
  label?: string;
  /** Where the name tag sits relative to the bus (use different sides when buses can meet). */
  labelPlacement?: "above" | "below";
  /** metres per real second at playback speed 1 is speedKmh/3.6 * timeScale */
  timeScale?: number;
}

const BUS_SVG = (color: string) => `
<svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
  <defs><filter id="g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter></defs>
  <circle cx="20" cy="20" r="13" fill="${color}" opacity="0.35" filter="url(#g)"/>
  <rect x="13" y="8" width="14" height="24" rx="4" fill="#0b1220" stroke="${color}" stroke-width="2.2"/>
  <rect x="15.5" y="10.5" width="9" height="5" rx="1.5" fill="${color}"/>
  <path d="M20 3 L24 8 L16 8 Z" fill="${color}"/>
</svg>`;

export function progressAt(shape: RouteShape, distance: number, time: number): VehicleProgress {
  const total = shape.path.length;
  const d = Math.min(total, Math.max(0, distance));
  // employees are stops 1..n (stop 0 is the station, the last stop is the company)
  const nEmployees = shape.sequence.length - 2;
  let collected = 0;
  for (let k = 1; k <= nEmployees; k++) if (shape.stopDistances[k] <= d + 1e-6) collected++;
  return {
    time, distance: d, remaining: total - d, collected,
    remainingStops: nEmployees - collected, arrived: d >= total - 1e-6,
    fraction: total > 0 ? d / total : 1,
  };
}

export class VehicleAnimator {
  readonly clock: PlaybackClock;
  private marker: Marker;
  private labelMarker: Marker | null = null;
  private el: HTMLDivElement;
  private listeners = new Set<(p: VehicleProgress) => void>();
  private lastEmit = 0;
  private lastProgress: VehicleProgress;
  private speedMs: number;
  private lastTrailDistance = -1;

  constructor(private map: MLMap, private shape: RouteShape, private opts: VehicleOptions) {
    this.speedMs = opts.speedKmh / 3.6;
    const duration = shape.path.length / this.speedMs; // simulated seconds
    this.clock = new PlaybackClock(duration, opts.timeScale ?? 60);
    this.el = document.createElement("div");
    this.el.className = "rl-bus";
    this.el.innerHTML = BUS_SVG(opts.color);
    this.marker = new Marker({ element: this.el, rotationAlignment: "map", pitchAlignment: "map" })
      .setLngLat(shape.coords[0])
      .addTo(map);
    if (opts.label) {
      // The label is a separate, non-rotating marker so it stays readable whatever the heading.
      const lab = document.createElement("div");
      lab.className = "rl-bus-tag";
      lab.style.color = opts.color;
      lab.textContent = opts.label;
      const below = opts.labelPlacement === "below";
      this.labelMarker = new Marker({ element: lab, anchor: below ? "top" : "bottom", offset: [0, below ? 16 : -16] }).setLngLat(shape.coords[0]).addTo(map);
    }
    this.lastProgress = progressAt(shape, 0, 0);
    this.render(true);
  }

  get trailId() {
    return `${this.opts.id}-trail`;
  }

  subscribe(fn: (p: VehicleProgress) => void): () => void {
    this.listeners.add(fn);
    fn(this.lastProgress);
    return () => this.listeners.delete(fn);
  }

  /** Called from the shared requestAnimationFrame loop. */
  frame(dtMs: number, now: number) {
    const changed = this.clock.tick(dtMs);
    if (changed) this.render(false, now);
  }

  /** Force a redraw (after seek / restart). */
  render(force = true, now = performance.now()) {
    const t = this.clock.state.time;
    const d = Math.min(this.shape.path.length, t * this.speedMs);
    const s = this.shape.path.at(d);
    this.marker.setLngLat(s.position);
    this.labelMarker?.setLngLat(s.position);
    this.marker.setRotation(s.bearing);
    if (this.opts.trail !== false && (force || Math.abs(d - this.lastTrailDistance) > 3)) {
      this.lastTrailDistance = d;
      setLine(this.map, this.trailId, this.shape.path.sliceTo(d), { "line-color": this.opts.color, "line-width": 4.5, "line-opacity": 0.95 }, { glow: this.opts.color, glowWidth: 16 });
    }
    this.lastProgress = progressAt(this.shape, d, t);
    if (force || now - this.lastEmit > 80 || this.lastProgress.arrived) {
      this.lastEmit = now;
      for (const l of this.listeners) l(this.lastProgress);
    }
  }

  get position() {
    return this.marker.getLngLat();
  }

  get progress() {
    return this.lastProgress;
  }

  seekFraction(f: number) {
    this.clock.seekFraction(f);
    this.render(true);
  }

  restart(autoplay = true) {
    this.clock.restart(autoplay);
    this.render(true);
  }

  setVisible(v: boolean) {
    this.el.style.display = v ? "" : "none";
    if (this.labelMarker) this.labelMarker.getElement().style.display = v ? "" : "none";
  }

  destroy() {
    this.marker.remove();
    this.labelMarker?.remove();
    clearLayer(this.map, this.trailId);
    this.listeners.clear();
  }
}
