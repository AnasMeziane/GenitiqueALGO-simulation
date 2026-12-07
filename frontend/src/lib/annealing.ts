// Display helpers for Simulated Annealing. Nothing here optimizes: the runs, moves and
// decisions shown are the backend's records; these functions only colour and label them.
import type { AcceptanceReason, AnnealingMove, AnnealingSnapshot } from "./types";

/** exp(-Δ/T) for a worsening move (1 for Δ ≤ 0, 0 at T ≤ 0): the formula plotted in the story. */
export function acceptanceProbability(delta: number, temperature: number): number {
  if (delta <= 1e-9) return 1;
  if (!(temperature > 0) || !isFinite(temperature)) return 0;
  return Math.exp(-delta / temperature);
}

export const DECISION: Record<AcceptanceReason, { label: string; short: string; symbol: string; color: string }> = {
  improved: { label: "shorter — accepted", short: "better", symbol: "✓", color: "#34d399" },
  equal: { label: "same length — accepted", short: "equal", symbol: "=", color: "#94a3b8" },
  accepted_worse: { label: "longer — accepted anyway (uphill)", short: "uphill", symbol: "↑", color: "#a3e635" },
  rejected: { label: "longer — rejected", short: "rejected", symbol: "✗", color: "#f87171" },
};

// hot -> cold, matching --color-hot … --color-cold in index.css
const STOPS: [number, [number, number, number]][] = [
  [0, [59, 130, 246]], // cold  #3b82f6
  [0.3, [34, 211, 238]], // cool  #22d3ee
  [0.6, [250, 204, 21]], // mild  #facc15
  [0.8, [249, 115, 22]], // warm  #f97316
  [1, [239, 68, 68]], // hot   #ef4444
];

/** Position of T between T_min (0) and T0 (1) on a log scale — geometric cooling is a straight line there. */
export function heat(t: number, t0: number, tMin: number): number {
  if (!(t > 0) || !(t0 > tMin) || !(tMin > 0)) return t >= t0 ? 1 : 0;
  return Math.min(1, Math.max(0, Math.log(t / tMin) / Math.log(t0 / tMin)));
}

export function temperatureColor(fraction: number): string {
  const f = Math.min(1, Math.max(0, fraction));
  for (let k = 1; k < STOPS.length; k++) {
    const [b, cb] = STOPS[k];
    const [a, ca] = STOPS[k - 1];
    if (f <= b) {
      const u = (f - a) / (b - a);
      const c = ca.map((x, i) => Math.round(x + (cb[i] - x) * u));
      return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    }
  }
  return "rgb(239, 68, 68)";
}

export function temperatureWord(fraction: number): string {
  return fraction > 0.8 ? "hot" : fraction > 0.55 ? "warm" : fraction > 0.3 ? "mild" : fraction > 0.1 ? "cool" : "cold";
}

/** Metres, with sign, for Δ labels. */
export function signedMetres(d: number): string {
  const r = Math.round(d);
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toLocaleString("en-US")} m`;
}

export function annealingSummary(snaps: AnnealingSnapshot[]) {
  const first = snaps[0];
  const last = snaps[snaps.length - 1];
  const totals = snaps.reduce(
    (a, s) => ({ improved: a.improved + s.accepted_improving, equal: a.equal + s.accepted_equal, uphill: a.uphill + s.accepted_worse, rejected: a.rejected + s.rejected }),
    { improved: 0, equal: 0, uphill: 0, rejected: 0 },
  );
  let lastImprovementLevel = 0;
  for (const s of snaps) if (s.improved) lastImprovementLevel = s.level;
  // how often the current route was worse than the best-so-far at the end of a level
  const awayFromBest = snaps.filter((s) => s.current_distance > s.best_so_far_distance + 0.5).length;
  return { first, last, totals, lastImprovementLevel, awayFromBest, levels: snaps.length };
}

/** Recorded moves chosen to illustrate the three outcomes, preferring hot levels for the uphill example. */
export function exampleMoves(moves: AnnealingMove[]) {
  const pick = (d: AcceptanceReason) => moves.find((m) => m.decision === d) ?? null;
  return { improved: pick("improved"), uphill: pick("accepted_worse"), rejected: pick("rejected") };
}
