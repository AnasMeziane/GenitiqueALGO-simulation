// Types mirroring the backend's serialised records (routelab.simulation.records & the story bundle).

export type Genes = number[];
export type LonLat = [number, number];

export interface Location {
  lat: number;
  lon: number;
  label?: string;
}

export interface Employee {
  id: string;
  name: string;
  pickup: Location;
}

export interface Scenario {
  id: string;
  name: string;
  city: string;
  description: string;
  station: Location;
  company: Location;
  employees: Employee[];
  bus: { id: string; capacity: number; average_speed_kmh: number };
  fictional: boolean;
  preset: boolean;
}

export interface SnapInfo {
  index: number;
  original: Location;
  node: number;
  snapped: Location;
  snap_distance_m: number;
}

export interface RouteGeometryDTO {
  sequence: number[];
  polyline: string;
  stop_vertex_indices: number[];
  geometric_length_m: number;
  repeated_segments: string[];
  repeated_length_m: number;
  distance_m: number;
  leg_distances_m: number[];
  genes: Genes;
}

export interface GenerationSnapshot {
  generation: number;
  best_genes: Genes;
  best_distance: number;
  best_so_far_genes: Genes;
  best_so_far_distance: number;
  mean_distance: number;
  std_distance: number;
  median_distance: number;
  worst_distance: number;
  quantiles: [number, number, number, number, number];
  diversity: number;
  unique_ratio: number;
  evaluations: number;
  elapsed_s: number;
  improved: boolean;
  population_distances?: number[] | null;
}

export interface TournamentRecord {
  participant_indices: number[];
  participants: Genes[];
  distances: number[];
  winner_position: number;
}

export interface FillStep {
  donor_position: number;
  gene: number;
  action: "place" | "skip";
  child_position: number | null;
}

export interface ChildTrace {
  genes: Genes;
  segment_parent: 1 | 2;
  fill_parent: 1 | 2;
  inherited_positions: number[];
  steps: FillStep[];
}

export interface CrossoverTrace {
  operator: string;
  cut_start: number;
  cut_end: number;
  parent1: Genes;
  parent2: Genes;
  child1: ChildTrace;
  child2: ChildTrace;
}

export interface MutationRecord {
  operator: "swap" | "inversion" | "insertion";
  positions: [number, number];
  before: Genes;
  after: Genes;
}

export interface ReproductionEvent {
  generation: number;
  index: number;
  tournaments: [TournamentRecord, TournamentRecord];
  parent1: Genes;
  parent2: Genes;
  parent_distances: [number, number];
  crossover: CrossoverTrace | null;
  children_before_mutation: [Genes, Genes];
  distances_before_mutation: [number, number];
  mutations: [MutationRecord | null, MutationRecord | null];
  children: [Genes, Genes];
  child_distances: [number, number];
}

export interface MutationDemo extends MutationRecord {
  distance_before_m: number;
  distance_after_m: number;
}

export interface BenchmarkAggregate {
  instance: string;
  algorithm: string;
  runs: number;
  best_m: number;
  mean_m: number;
  std_m: number;
  worst_m: number;
  mean_runtime_s: number;
  std_runtime_s: number;
  mean_evaluations: number;
  mean_gap_percent: number | null;
  optimal_hits: number | null;
}

export interface BenchmarkRun {
  instance: string;
  algorithm: string;
  seed: number;
  best_distance_m: number;
  evaluations: number;
  runtime_s: number;
  status: string;
  gap_percent: number | null;
  best_genes: Genes;
  initial_distance_m: number | null;
  extra: Record<string, number | string | null>;
}

/** Paired GA vs SA comparison on one instance (same seeds, same budget). */
export interface ComparisonRow {
  instance: string;
  pairs: number;
  sa_wins: number;
  ga_wins: number;
  ties: number;
  mean_difference_m: number; // SA - GA (negative: SA shorter)
  median_difference_m: number;
  wilcoxon_p: number | null;
  wilcoxon_method: string | null;
  min_attainable_p: number;
  a12_sa_shorter: number | null;
  a12_magnitude: string | null;
  alpha: number;
  verdict: "sa_better" | "ga_better" | "no_significant_difference";
}

export interface BenchmarkInstanceInfo {
  id: string;
  kind: string;
  description: string;
  n_employees: number;
  symmetric: boolean;
  asymmetry_ratio: number;
  preprocessing_s: number;
  optimum_m: number | null;
  optimum_method: string | null;
  exact_solve_s: number | null;
  matrix_fingerprint: string;
}

export interface BenchmarkReport {
  format: string;
  id: string;
  title?: string;
  status: string;
  config: {
    algorithms: string[];
    seeds: number[];
    evaluation_budget: number | null;
    ga: Record<string, unknown>;
    sa?: Record<string, unknown>;
    shared_initial_route?: boolean;
  };
  environment: Record<string, string>;
  instances: BenchmarkInstanceInfo[];
  runs: BenchmarkRun[];
  aggregates: BenchmarkAggregate[];
  convergence: {
    checkpoints: number[];
    curves: Record<string, Record<string, { mean: (number | null)[]; min: (number | null)[]; max: (number | null)[] }>>;
  };
  comparison?: ComparisonRow[];
  total_runtime_s: number;
  notes: string[];
}

// ---------------------------------------------------------------- Simulated Annealing records
export type AcceptanceReason = "improved" | "equal" | "accepted_worse" | "rejected";

export interface TemperatureCalibration {
  method: "automatic" | "manual";
  samples: number;
  positive_samples: number;
  representative_delta: number | null;
  median_positive_delta: number | null;
  target_acceptance: number;
  initial_temperature: number;
  min_temperature: number;
  cooling_schedule: string;
  cooling_parameter: number;
  planned_levels: number | null;
  fitted_to_budget: boolean;
  fallback: boolean;
  note: string;
}

export interface AnnealingMove {
  iteration: number;
  level: number;
  temperature: number;
  operator: "swap" | "inversion" | "insertion";
  positions: [number, number];
  before: Genes;
  after: Genes;
  current_distance: number;
  candidate_distance: number;
  delta: number;
  probability: number;
  random_value: number | null;
  decision: AcceptanceReason;
  best_so_far_distance: number;
  new_best: boolean;
}

export interface AnnealingSnapshot {
  level: number;
  temperature: number;
  iteration: number;
  evaluations: number;
  current_genes: Genes;
  current_distance: number;
  best_so_far_genes: Genes;
  best_so_far_distance: number;
  proposed: number;
  accepted_improving: number;
  accepted_equal: number;
  accepted_worse: number;
  rejected: number;
  acceptance_rate: number;
  uphill_acceptance_rate: number | null;
  mean_uphill_probability: number | null;
  mean_positive_delta: number | null;
  level_min_distance: number;
  level_max_distance: number;
  elapsed_s: number;
  improved: boolean;
}

/** (iteration, current distance, best-so-far distance, temperature) */
export type TracePoint = [number, number, number, number];

export interface SensitivityRow {
  algorithm: string;
  neighborhood: string;
  cooling_schedule: string | null;
  mean_m: number;
  std_m: number;
  best_m: number;
  worst_m: number;
  mean_runtime_s: number;
  mean_acceptance_rate?: number;
  mean_initial_temperature?: number;
}

export interface SensitivityStudy {
  format: string;
  instance: string;
  n_employees: number;
  seeds: number[];
  evaluation_budget: number;
  shared_initial_route: boolean;
  fixed: Record<string, unknown>;
  rows: SensitivityRow[];
  environment: Record<string, string>;
}

export interface StoryBundle {
  format: string;
  generated_at: string;
  attribution: string;
  city: { id: string; name: string; center: LonLat; zoom: number; bounds: [number, number, number, number] };
  roads: string[];
  scenario: Scenario;
  snapped: SnapInfo[];
  matrix: { labels: string[]; values: (number | null)[][]; symmetric: boolean; asymmetry_ratio: number };
  preprocessing: { provider: string; notes: string[]; seconds: number };
  legs: Record<string, string>;
  random_route: RouteGeometryDTO & { seed: number };
  ga: {
    config: Record<string, number | string | null | boolean>;
    seed: number;
    summary: { best_genes: Genes; best_distance_m: number; evaluations: number; runtime_s: number };
    event_counts: Record<string, number>;
    snapshots: GenerationSnapshot[];
    reproductions: ReproductionEvent[];
    best_geometries: Record<string, RouteGeometryDTO>;
    initial_population: { genes: Genes; distance_m: number; fitness: number }[];
  };
  demo_reproduction: ReproductionEvent;
  mutation_demos: MutationDemo[];
  sa: {
    config: Record<string, number | string | null | boolean>;
    seed: number;
    summary: { best_genes: Genes; best_distance_m: number; evaluations: number; runtime_s: number; extra: Record<string, number | string | null> };
    event_counts: Record<string, number>;
    initial: { genes: Genes; distance_m: number; source: string };
    calibration: TemperatureCalibration;
    snapshots: AnnealingSnapshot[];
    moves: AnnealingMove[];
    trace: TracePoint[];
    stop_reason: string;
    neighbor_demos: MutationDemo[];
  };
  race: { speed_kmh: number; random: RouteGeometryDTO; ga: RouteGeometryDTO; sa: RouteGeometryDTO };
  benchmark: BenchmarkReport;
  scaling: BenchmarkReport;
  sa_sensitivity: SensitivityStudy;
}
