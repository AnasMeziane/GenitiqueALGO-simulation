import { animate } from "motion";
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "../map/layers";

interface Props {
  value: number;
  format?: (v: number) => string;
  duration?: number;
  className?: string;
}

/** A number that tweens to its new value by writing textContent directly (no React re-render per frame). */
export function Counter({ value, format = (v) => v.toFixed(0), duration = 0.6, className }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(value);
  const fmt = useRef(format);
  fmt.current = format;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReducedMotion() || duration === 0) {
      el.textContent = fmt.current(value);
      prev.current = value;
      return;
    }
    const controls = animate(prev.current, value, {
      duration,
      ease: [0.2, 0.8, 0.2, 1],
      onUpdate: (v) => {
        el.textContent = fmt.current(v);
      },
    });
    prev.current = value;
    return () => controls.stop();
  }, [value, duration]);
  return (
    <span ref={ref} className={`tabular ${className ?? ""}`}>
      {format(value)}
    </span>
  );
}

export function Stat({ label, children, tone }: { label: string; children: React.ReactNode; tone?: "good" | "bad" | "route" | "mut" }) {
  const color = tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : tone === "route" ? "text-route" : tone === "mut" ? "text-mut" : "text-white";
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className={`mt-0.5 text-xl font-semibold tabular ${color}`}>{children}</div>
    </div>
  );
}
