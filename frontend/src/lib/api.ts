// Typed client for the RouteLab backend.
import type { AnnealingMove, AnnealingSnapshot, BenchmarkReport, Genes, GenerationSnapshot, ReproductionEvent, RouteGeometryDTO, Scenario, SnapInfo, StoryBundle, TemperatureCalibration, TracePoint } from "./types";

export const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, public kind: string, message: string, public body?: unknown) {
    super(message);
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError(0, "offline", "The RouteLab backend is not reachable. Start it with `uvicorn routelab.api.app:app`.");
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const detail = body?.detail;
    const msg = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((d: { msg: string }) => d.msg).join("; ") : res.statusText;
    throw new ApiError(res.status, body?.error ?? "http", msg, body);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown) => req<T>(path, { method: "POST", body: JSON.stringify(body) });

export interface JobInfo {
  id: string;
  kind: string;
  status: "queued" | "running" | "completed" | "cancelled" | "failed";
  progress: number;
  message: string;
  error: string | null;
}

export interface PrepareResult {
  scenario_id: string;
  provider: string;
  n_employees: number;
  symmetric: boolean;
  asymmetry_ratio: number;
  from_cache: boolean;
  preprocessing_s: number;
  load_s: number;
  snapped: SnapInfo[];
  notes: string[];
}

export interface GAConfigIn {
  population_size: number;
  generations: number;
  tournament_size: number;
  crossover_rate: number;
  mutation_rate: number;
  mutation_operator: "swap" | "inversion" | "insertion";
  elite_count: number;
  stagnation_limit?: number | null;
  record_reproductions_per_generation?: number;
}

/** Simulated Annealing settings (temperatures in metres, the objective's unit). null = automatic. */
export interface SAConfigIn {
  initial_temperature: number | null;
  initial_acceptance: number;
  calibration_samples?: number;
  min_temperature?: number | null;
  final_temperature_ratio: number;
  cooling_schedule: "geometric" | "linear";
  cooling_rate?: number | null;
  linear_step?: number | null;
  iterations_per_temperature: number;
  max_iterations: number | null;
  stagnation_limit?: number | null;
  neighborhood: "swap" | "inversion" | "insertion" | "mixed";
}

export type AlgorithmId = "genetic" | "simulated_annealing";

export type HistoryResponse =
  | { kind: "genetic"; snapshots: GenerationSnapshot[]; generations: number }
  | { kind: "annealing"; snapshots: AnnealingSnapshot[]; levels: number; calibration: TemperatureCalibration | null; trace: TracePoint[]; initial_genes: Genes; initial_distance_m: number; stop_reason: string; recorded_moves: number };

export interface OptimizationStatus extends JobInfo {
  result?: { algorithm: string; best_genes: Genes; best_distance_m: number; evaluations: number; runtime_s: number; seed: number | null; status: string; extra?: Record<string, number | string | null> };
  convergence?: [number, number][];
}

export type StreamMessage =
  | { type: "generation"; snapshot: GenerationSnapshot }
  | { type: "level"; snapshot: AnnealingSnapshot }
  | { type: "improved"; generation: number; genes: Genes; distance_m: number }
  | { type: "completed"; result: OptimizationStatus["result"] }
  | { type: "progress"; progress: number; message: string; status: string }
  | ({ type: "status" } & JobInfo)
  | { type: "error"; detail: string };

export const api = {
  health: () => req<{ status: string; osm_download_enabled: boolean }>("/api/health"),
  cities: () => req<Record<string, { name: string; center: [number, number]; zoom: number; bbox: number[]; offline: boolean; default_station: { lat: number; lon: number; label: string }; default_company: { lat: number; lon: number; label: string } }>>("/api/cities"),
  cityRoads: (city: string) => req<{ roads: string[]; bounds: number[] }>(`/api/cities/${city}/roads`),
  scenarios: () => req<{ id: string; name: string; city: string; description: string; n_employees: number; preset: boolean }[]>("/api/scenarios"),
  scenario: (id: string) => req<Scenario>(`/api/scenarios/${id}`),
  createScenario: (body: unknown) => post<Scenario>("/api/scenarios", body),
  prepare: (id: string, provider: string) => post<PrepareResult>(`/api/scenarios/${id}/prepare`, { provider }),
  randomPoints: (city: string, count: number, seed: number | null, exclude: { lat: number; lon: number }[]) =>
    post<{ points: { lat: number; lon: number }[] }>("/api/scenarios/random-points", { city, count, seed, exclude }),
  validate: (city: string, locations: { lat: number; lon: number }[]) =>
    post<{ results: (SnapInfo & { valid: boolean })[] }>("/api/locations/validate", { city, locations }),
  runOptimization: (body: { scenario_id: string; provider: string; algorithm: AlgorithmId; seed: number | null; ga: GAConfigIn; sa: SAConfigIn }) =>
    post<JobInfo>("/api/optimization/run", body),
  optimization: (id: string) => req<OptimizationStatus>(`/api/optimization/${id}`),
  cancelOptimization: (id: string) => post<JobInfo>(`/api/optimization/${id}/cancel`, {}),
  history: (id: string) => req<HistoryResponse>(`/api/optimization/${id}/history?include_population=true`),
  moves: (id: string, level?: number) => req<{ moves: AnnealingMove[] }>(`/api/optimization/${id}/moves${level !== undefined ? `?level=${level}` : ""}`),
  reproductions: (id: string, generation?: number) =>
    req<{ reproductions: ReproductionEvent[] }>(`/api/optimization/${id}/reproductions${generation !== undefined ? `?generation=${generation}` : ""}`),
  optimizationRoute: (id: string, generation?: number, which: "best_so_far" | "current" = "best_so_far") =>
    req<RouteGeometryDTO>(`/api/optimization/${id}/route${generation !== undefined ? `?generation=${generation}&which=${which}` : ""}`),
  routeGeometry: (scenario_id: string, provider: string, genes: Genes) => post<RouteGeometryDTO>("/api/routes/geometry", { scenario_id, provider, genes }),
  crossover: (body: { scenario_id?: string; parent1: Genes; parent2: Genes; cut_start: number; cut_end: number }) =>
    post<{ trace: import("./types").CrossoverTrace; distances_m?: Record<string, number> }>("/api/lab/crossover", body),
  mutation: (body: { scenario_id?: string; genes: Genes; operator: string; positions: [number, number] }) =>
    post<{ mutation: import("./types").MutationRecord; distance_before_m?: number; distance_after_m?: number }>("/api/lab/mutation", body),
  runBenchmark: (body: unknown) => post<JobInfo>("/api/benchmarks/run", body),
  benchmarks: () => req<{ saved: { id: string; title: string; instances: string[]; timestamp: string }[]; jobs: JobInfo[] }>("/api/benchmarks"),
  benchmark: (id: string) => req<JobInfo & { report?: BenchmarkReport }>(`/api/benchmarks/${encodeURIComponent(id)}`),
  cancelBenchmark: (id: string) => post<JobInfo>(`/api/benchmarks/${id}/cancel`, {}),
  exportUrl: (id: string, format: "json" | "csv") => `${API_BASE}/api/optimization/${id}/export?format=${format}`,
  streamUrl: (id: string) => {
    const base = API_BASE || window.location.origin;
    return `${base.replace(/^http/, "ws")}/api/optimization/${id}/stream`;
  },
};

/** Story bundle: from the API when it is running, otherwise the static offline copy. */
let bundlePromise: Promise<{ bundle: StoryBundle; source: "api" | "static" }> | null = null;

/** The story bundle, downloaded once per page and shared by Home and every story track. */
export function loadStoryBundle(): Promise<{ bundle: StoryBundle; source: "api" | "static" }> {
  bundlePromise ??= fetchStoryBundle().catch((e) => {
    bundlePromise = null; // allow a retry
    throw e;
  });
  return bundlePromise;
}

async function fetchStoryBundle(): Promise<{ bundle: StoryBundle; source: "api" | "static" }> {
  try {
    const r = await fetch(`${API_BASE}/api/demo/bundle`);
    if (r.ok && (r.headers.get("content-type") ?? "").includes("json")) return { bundle: await r.json(), source: "api" };
  } catch {
    /* fall through to the static copy */
  }
  const r = await fetch("/demo/story_bundle.json");
  if (!r.ok) throw new Error("Story bundle not found. Run `python backend/scripts/build_demo.py`.");
  return { bundle: await r.json(), source: "static" };
}
