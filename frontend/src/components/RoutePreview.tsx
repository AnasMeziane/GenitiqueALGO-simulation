import { memo, useMemo } from "react";
import type { LonLat } from "../lib/types";

interface Props {
  coords: LonLat[];
  bounds: [[number, number], [number, number]];
  color?: string;
  width?: number;
  height?: number;
  stops?: LonLat[];
  roads?: LonLat[][];
  title?: string;
  highlight?: LonLat | null;
}

/** Tiny SVG map of one route (equirectangular projection within shared bounds). */
export const RoutePreview = memo(function RoutePreview({ coords, bounds, color = "#22d3ee", width = 180, height = 120, stops, roads, title, highlight }: Props) {
  const project = useMemo(() => {
    const [[w, s], [e, n]] = bounds;
    const k = Math.cos(((s + n) / 2) * (Math.PI / 180));
    const sx = (e - w) * k;
    const sy = n - s;
    const scale = Math.min((width - 12) / sx, (height - 12) / sy);
    const ox = (width - sx * scale) / 2;
    const oy = (height - sy * scale) / 2;
    return ([x, y]: LonLat) => [ox + (x - w) * k * scale, oy + (n - y) * scale] as const;
  }, [bounds, width, height]);
  const d = useMemo(() => coords.map((c, i) => `${i ? "L" : "M"}${project(c).map((v) => v.toFixed(1)).join(" ")}`).join(""), [coords, project]);
  const roadPath = useMemo(
    () => roads?.map((r) => r.map((c, i) => `${i ? "L" : "M"}${project(c).map((v) => v.toFixed(1)).join(" ")}`).join("")).join("") ?? "",
    [roads, project],
  );
  const start = coords.length ? project(coords[0]) : null;
  const end = coords.length ? project(coords[coords.length - 1]) : null;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title ?? "route preview"} className="block">
      {roadPath && <path d={roadPath} stroke="#1e2a44" strokeWidth={0.6} fill="none" />}
      <path d={d} stroke={color} strokeOpacity={0.25} strokeWidth={5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <path d={d} stroke={color} strokeWidth={1.6} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      {stops?.map((s, i) => {
        const [x, y] = project(s);
        return <circle key={i} cx={x} cy={y} r={1.8} fill="#e2f8ff" />;
      })}
      {highlight && (() => {
        const [x, y] = project(highlight);
        return <circle cx={x} cy={y} r={5} fill="none" stroke="#facc15" strokeWidth={2} />;
      })()}
      {start && <rect x={start[0] - 3.5} y={start[1] - 3.5} width={7} height={7} rx={2} fill="#facc15" />}
      {end && <rect x={end[0] - 3.5} y={end[1] - 3.5} width={7} height={7} rx={2} fill="#e2e8f0" />}
    </svg>
  );
});
