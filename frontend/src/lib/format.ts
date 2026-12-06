export const km = (m: number, digits = 2) => `${(m / 1000).toFixed(digits)} km`;

export function duration(seconds: number): string {
  if (!isFinite(seconds)) return "∞";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min ${String(sec).padStart(2, "0")} s`;
  return `${sec} s`;
}

export function factorial(n: number): bigint {
  let r = 1n;
  for (let i = 2n; i <= BigInt(n); i++) r *= i;
  return r;
}

export function groupDigits(b: bigint): string {
  return b.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Scientific notation for huge bigints: mantissa × 10^exponent. */
export function scientific(b: bigint, digits = 2): { mantissa: string; exponent: number } {
  const s = b.toString();
  const exponent = s.length - 1;
  const mantissa = `${s[0]}${digits > 0 && s.length > 1 ? "." + s.slice(1, 1 + digits).padEnd(digits, "0") : ""}`;
  return { mantissa, exponent };
}

/** log10 of a bigint (for log-scale charts). */
export function log10Big(b: bigint): number {
  const s = b.toString();
  const head = Number(s.slice(0, 15));
  return Math.log10(head) + (s.length - Math.min(15, s.length));
}

const YEAR = 365.25 * 24 * 3600;
export const AGE_OF_UNIVERSE_YEARS = 1.38e10;

/** Human readable time for `count` evaluations at `perSecond` evaluations per second. */
export function humanTime(count: bigint, perSecond: number): string {
  const lg = log10Big(count) - Math.log10(perSecond); // log10(seconds)
  if (lg < -3) return "less than a millisecond";
  const seconds = 10 ** lg;
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 3600 * 48) return duration(seconds);
  const years = lg - Math.log10(YEAR);
  if (years < 0) return `${Math.round(seconds / 86400)} days`;
  if (years < 6) return `${Math.round(10 ** years).toLocaleString("en-US")} years`;
  const ages = years - Math.log10(AGE_OF_UNIVERSE_YEARS);
  if (ages < 0) return `≈ 10^${years.toFixed(1)} years`;
  return `≈ 10^${ages.toFixed(1)} × the age of the universe`;
}

export const pct = (x: number, digits = 1) => `${x.toFixed(digits)}%`;

export const ALG_LABEL: Record<string, string> = {
  random_search: "Random Search",
  nearest_neighbor: "Nearest Neighbor",
  nearest_neighbor_2opt: "NN + 2-Opt",
  genetic: "Genetic Algorithm",
  brute_force: "Brute Force",
  held_karp: "Exact (Held-Karp)",
};

// Categorical palette (validated with the dataviz validator, dark surface #0a1020:
// lightness band, chroma, CVD adjacent ΔE >= 11, normal-vision ΔE >= 21, contrast >= 3:1).
// Fixed order, assigned by entity — never by rank.
export const ALG_ORDER = ["genetic", "nearest_neighbor", "nearest_neighbor_2opt", "random_search", "brute_force"];
export const ALG_COLOR: Record<string, string> = {
  genetic: "#338ced",
  nearest_neighbor: "#e76624",
  nearest_neighbor_2opt: "#00a888",
  random_search: "#d28e05",
  brute_force: "#e24d8b",
  held_karp: "#e24d8b",
};
