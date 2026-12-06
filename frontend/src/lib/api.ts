// Typed client for the RouteLab backend.
import type { BenchmarkReport, Genes, GenerationSnapshot, ReproductionEvent, RouteGeometryDTO, Scenario, SnapInfo, StoryBundle } from "./types";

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

export interface OptimizationStatus extends JobInfo {
  result?: { algorithm: string; best_genes: Genes; best_distance_m: number; evaluations: number; runtime_s: number; seed: number | null; status: string };
  convergence?: [number, number][];
}

export type StreamMessage =
  | { type: "generation"; snapshot: GenerationSnapshot }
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
  runOptimization: (body: { scenario_id: string; provider: string; algorithm: string; seed: number | null; ga: GAConfigIn }) =>
    post<JobInfo>("/api/optimization/run", body),
  optimization: (id: string) => req<OptimizationStatus>(`/api/optimization/${id}`),
  cancelOptimization: (id: string) => post<JobInfo>(`/api/optimization/${id}/cancel`, {}),
  history: (id: string) => req<{ snapshots: GenerationSnapshot[] }>(`/api/optimization/${id}/history?include_population=true`),
  reproductions: (id: string, generation?: number) =>
    req<{ reproductions: ReproductionEvent[] }>(`/api/optimization/${id}/reproductions${generation !== undefined ? `?generation=${generation}` : ""}`),
  optimizationRoute: (id: string, generation?: number) =>
    req<RouteGeometryDTO>(`/api/optimization/${id}/route${generation !== undefined ? `?generation=${generation}` : ""}`),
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
export async function loadStoryBundle(): Promise<{ bundle: StoryBundle; source: "api" | "static" }> {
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
