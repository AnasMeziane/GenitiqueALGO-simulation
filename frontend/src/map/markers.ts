// HTML markers for the station, the company and employees.
// Markers are plain DOM elements animated with CSS classes (cheap, no React re-render).
import { Marker, type Map as MLMap } from "maplibre-gl";
import type { LonLat } from "../lib/types";

export type MarkerKind = "station" | "company" | "employee";

const ICONS = {
  station: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="3" width="16" height="14" rx="3"/><path d="M4 11h16M8 21l2-4M16 21l-2-4"/><circle cx="8" cy="14" r="0.5"/><circle cx="16" cy="14" r="0.5"/></svg>`,
  company: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1"/></svg>`,
};

export interface PlaceMarker {
  marker: Marker;
  el: HTMLDivElement;
  index: number;
  kind: MarkerKind;
}

export function createMarker(map: MLMap, kind: MarkerKind, lonlat: LonLat, opts: { label?: string; index?: number; draggable?: boolean; title?: string } = {}): PlaceMarker {
  // MapLibre positions markers with a CSS transform on the element it is given, so all
  // visual effects (scale, pop, fade) live on an inner element to never fight that transform.
  const wrapper = document.createElement("div");
  const el = document.createElement("div");
  el.className = `rl-marker rl-${kind}`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", opts.title ?? opts.label ?? kind);
  if (opts.title) el.title = opts.title;
  if (kind === "employee") el.innerHTML = `<span>${opts.label ?? ""}</span>`;
  else el.innerHTML = ICONS[kind] + (opts.label ? `<b class="rl-tag">${opts.label}</b>` : "");
  wrapper.appendChild(el);
  const marker = new Marker({ element: wrapper, draggable: !!opts.draggable }).setLngLat(lonlat).addTo(map);
  return { marker, el, index: opts.index ?? -1, kind };
}

/** A set of markers for one scenario, with reveal / highlight / collected states. */
export class ScenarioMarkers {
  readonly station: PlaceMarker;
  readonly company: PlaceMarker;
  readonly employees: PlaceMarker[];

  constructor(map: MLMap, station: LonLat, company: LonLat, employees: { lonlat: LonLat; name: string }[], hidden = false) {
    this.station = createMarker(map, "station", station, { title: "Bus station (start)", label: "Start" });
    this.company = createMarker(map, "company", company, { title: "Company (destination)", label: "Company" });
    this.employees = employees.map((e, k) => createMarker(map, "employee", e.lonlat, { label: String(k + 1), index: k + 1, title: e.name }));
    if (hidden) this.all().forEach((m) => m.el.classList.add("rl-hidden"));
  }

  all(): PlaceMarker[] {
    return [this.station, this.company, ...this.employees];
  }

  /** Reveal markers one by one (ms between each). Returns a cancel function. */
  reveal(order: PlaceMarker[], stepMs: number): () => void {
    const timers = order.map((m, k) => window.setTimeout(() => m.el.classList.remove("rl-hidden"), k * stepMs));
    return () => timers.forEach(clearTimeout);
  }

  showAll() {
    this.all().forEach((m) => m.el.classList.remove("rl-hidden"));
  }

  hideAll() {
    this.all().forEach((m) => m.el.classList.add("rl-hidden"));
  }

  /** employee index (1..n) -> highlighted; others dimmed when `dimOthers`. */
  highlight(indices: number[] | null, dimOthers = false) {
    const set = new Set(indices ?? []);
    for (const m of this.employees) {
      m.el.classList.toggle("rl-highlight", set.has(m.index));
      m.el.classList.toggle("rl-dim", dimOthers && indices !== null && !set.has(m.index));
    }
  }

  setCollected(indices: Iterable<number>) {
    const set = new Set(indices);
    for (const m of this.employees) {
      const was = m.el.classList.contains("rl-collected");
      const now = set.has(m.index);
      if (now && !was) {
        m.el.classList.add("rl-collected", "rl-pop");
        window.setTimeout(() => m.el.classList.remove("rl-pop"), 600);
      } else if (!now && was) m.el.classList.remove("rl-collected");
    }
  }

  /** Show the visiting order number instead of the employee number. */
  setOrderLabels(genes: number[] | null) {
    const pos = new Map<number, number>();
    genes?.forEach((g, k) => pos.set(g, k + 1));
    for (const m of this.employees) {
      const span = m.el.querySelector("span");
      if (span) span.textContent = genes ? String(pos.get(m.index) ?? "") : String(m.index);
    }
  }

  remove() {
    this.all().forEach((m) => m.marker.remove());
  }
}
