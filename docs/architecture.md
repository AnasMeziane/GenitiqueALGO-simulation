# RouteLab architecture

RouteLab has two parts: a **Python engine** that does all the optimization, and a **TypeScript client** that only visualizes what the engine recorded. They communicate through a typed HTTP/WebSocket API, and through a static JSON "story bundle" when the Story runs offline.

```mermaid
flowchart LR
  subgraph Browser["Browser (React + TypeScript)"]
    Story["Story mode<br/>10 chapters"]
    Sandbox["Sandbox"]
    Lab["Benchmark Lab"]
    Map["MapLibre map<br/>layers · markers · VehicleAnimator"]
    Clock["PlaybackClock<br/>(requestAnimationFrame)"]
    Story & Sandbox & Lab --> Map
    Map --> Clock
  end
  subgraph API["FastAPI (routelab.api)"]
    Routes["REST endpoints"]
    WS["WebSocket stream"]
    Jobs["JobManager<br/>thread pool · CancelToken"]
  end
  subgraph Engine["Python engine (routelab)"]
    Scen["ScenarioService"]
    Dist["Distance providers<br/>RoadNetwork · Euclidean · OSRM · Cached"]
    Opt["Optimizers<br/>GA · NN · 2-Opt · Random · Brute force · Held-Karp"]
    Sim["SimulationEngine<br/>typed events · immutable snapshots"]
    Bench["BenchmarkRunner"]
  end
  Data[("data/<br/>graphs · matrix cache · scenarios · reports · story bundle")]
  OSM[("OpenStreetMap<br/>(one-off, opt-in)")]

  Sandbox -- "create / prepare / run" --> Routes
  Sandbox -- "live snapshots" --> WS
  Lab --> Routes
  Story -- "bundle (API or static file)" --> Routes
  Routes --> Jobs --> Sim --> Opt
  Jobs --> Bench --> Opt
  Routes --> Scen --> Dist
  Opt -- "reads only" --> Matrix["DistanceMatrix<br/>(immutable)"]
  Dist --> Matrix
  Dist --- Data
  Scen --- Data
  Data -. "fetch_city_graph.py" .- OSM
```

## Principles

1. **Optimization runs only in Python.** The browser never computes a route length, a crossover or a mutation. Even the interactive crossover and mutation labs call `/api/lab/*`. Offline, the Story replays traces recorded by the backend.
2. **The GA reads a precomputed matrix.** `DistanceMatrix` is built once per scenario by a `DistanceProvider` and wraps a read-only NumPy array. Optimizers never touch the road network or a routing service, so evaluating a chromosome costs a few array lookups.
3. **Matrices can be asymmetric.** One-way streets make A→B ≠ B→A, and real Marrakech matrices are about 96% asymmetric. Every component respects direction, including the 2-Opt delta (below).
4. **Three clocks stay separate.** These are the *algorithm* clock (how fast the GA computes), the *history* (immutable snapshots and events), and the *playback* clock (how fast the browser animates). The bus moves at a chosen km/h whatever the GA's speed, and any run can be replayed without recomputing.
5. **Same seed, same run.** One seed drives a single `BufferedRandom` stream. The same seed and matrix give the identical history, which is tested.
6. **No fabricated results.** Every dot, line, counter and verdict sentence is derived from a recorded run or benchmark report. Missing data is shown as missing.

## Index convention

A scenario with *n* employees uses matrix indices `0` = depot (station), `1..n` = employees, `n+1` = company. A **chromosome** is a permutation of `1..n`, the pickup order. Its route is `0 → genes… → n+1`. Fitness is `1000 / distance_km`, so shorter routes are fitter. Selection uses the distance directly, so the scaling of fitness has no effect.

## Class diagram (engine)

```mermaid
classDiagram
  direction LR
  class GeographicLocation { +lat +lon +label }
  class Employee { +id +name +pickup }
  class Bus { +capacity +average_speed_kmh +travel_time_s(m) }
  class RoutingProblem { +station +company +employees +n_employees +locations() }
  class Route { +genes +distance_m +full_sequence() +validate_genes() }
  RoutingProblem o-- Employee
  RoutingProblem o-- GeographicLocation
  Route ..> DistanceMatrix

  class DistanceMatrix {
    +values (read-only)
    +route_length(genes)
    +batch_route_lengths(G)
    +leg_lengths(genes)
    +asymmetry_ratio()
    +validate_reachability()
    +fingerprint()
  }
  class DistanceProvider { <<abstract>> +compute(locations) DistanceComputation }
  class RoadNetworkDistanceProvider
  class EuclideanDistanceProvider
  class OSRMDistanceProvider
  class CachedDistanceProvider { +key_for(locations, provider) }
  DistanceProvider <|-- RoadNetworkDistanceProvider
  DistanceProvider <|-- EuclideanDistanceProvider
  DistanceProvider <|-- OSRMDistanceProvider
  DistanceProvider <|-- CachedDistanceProvider
  CachedDistanceProvider o-- DistanceProvider : wraps
  RoadNetworkDistanceProvider --> RoadNetwork
  class RoadNetwork { +snap(loc) +shortest_paths_from(node) +path_polyline(path) }
  class DistanceComputation { +matrix +geometry +snapped +preprocessing_seconds }
  DistanceComputation *-- DistanceMatrix
  DistanceComputation *-- RouteGeometryProvider
  class RouteGeometryProvider { <<abstract>> +leg(i,j) +route(genes) RouteGeometry }

  class BaseOptimizer { <<abstract>> +optimize(matrix, seed, max_evaluations, listener, cancel) OptimizationResult }
  class GeneticAlgorithm { +config: GAConfig }
  class RandomSearch
  class NearestNeighbor
  class NearestNeighborTwoOpt
  class BruteForce
  class HeldKarp
  BaseOptimizer <|-- GeneticAlgorithm
  BaseOptimizer <|-- RandomSearch
  BaseOptimizer <|-- NearestNeighbor
  BaseOptimizer <|-- NearestNeighborTwoOpt
  BaseOptimizer <|-- BruteForce
  BaseOptimizer <|-- HeldKarp
  BaseOptimizer ..> DistanceMatrix : reads only

  class SelectionOperator { <<abstract>> }
  class TournamentSelection
  class CrossoverOperator { <<abstract>> }
  class OrderCrossover { +crossover(p1,p2) CrossoverTrace }
  class MutationOperator { <<abstract>> }
  SelectionOperator <|-- TournamentSelection
  CrossoverOperator <|-- OrderCrossover
  MutationOperator <|-- SwapMutation
  MutationOperator <|-- InversionMutation
  MutationOperator <|-- InsertionMutation
  GeneticAlgorithm *-- TournamentSelection
  GeneticAlgorithm *-- OrderCrossover
  GeneticAlgorithm *-- MutationOperator
  GeneticAlgorithm ..> Population
  Population o-- Chromosome
  class Chromosome { +genes +distance +fitness }

  class SimulationEngine { +subscribe(fn) +run(matrix, seed) SimulationRun }
  SimulationEngine --> BaseOptimizer
  class SimulationEvent { <<frozen>> +type +generation }
  SimulationEngine ..> SimulationEvent : emits
  class GenerationSnapshot { <<frozen>> best, mean, percentiles, diversity, population distances }
  class ReproductionEvent { <<frozen>> tournaments, CrossoverTrace, MutationRecord, children }
  SimulationEvent <|-- GenerationCompleted
  GenerationCompleted *-- GenerationSnapshot
  OptimizationResult o-- GenerationSnapshot
  OptimizationResult o-- ReproductionEvent

  class BenchmarkRunner { +run(config, cancel) report }
  BenchmarkRunner ..> BaseOptimizer
  class ScenarioService { +prepare(id, provider) PreparedScenario +network_for_city() +random_points() }
  ScenarioService ..> CachedDistanceProvider
```

The GA emits eleven typed event classes, all subclasses of `SimulationEvent`:
- `PopulationInitialized`, `FitnessEvaluated`
- `ParentsSelected`, `CrossoverStarted`, `SegmentInherited`, `ChildGenerated`, `MutationApplied`
- `ElitePreserved`, `GenerationCompleted`, `BestSolutionImproved`, `OptimizationCompleted`

Records (`GenerationSnapshot`, `ReproductionEvent`, `CrossoverTrace`, `FillStep`, `MutationRecord`, `TournamentRecord`) are frozen dataclasses built from tuples, so they cannot change after the fact.

## Sequence: a live Sandbox run

```mermaid
sequenceDiagram
  autonumber
  participant UI as Sandbox (browser)
  participant API as FastAPI
  participant SS as ScenarioService
  participant DP as Cached → RoadNetwork provider
  participant JM as JobManager (thread)
  participant SE as SimulationEngine
  participant GA as GeneticAlgorithm

  UI->>API: POST /api/scenarios (station, company, employees)
  API->>SS: validate + store (fictional names kept as given)
  UI->>API: POST /api/scenarios/{id}/prepare {provider: road}
  API->>SS: prepare(id, road)
  SS->>DP: compute(locations)
  alt cache hit
    DP-->>SS: matrix + leg geometry from data/matrix_cache
  else miss
    DP->>DP: snap to strongly connected drive graph, Dijkstra from each point
    DP-->>SS: asymmetric DistanceMatrix (+ unreachable check), saved to cache
  end
  API-->>UI: matrix summary (size, asymmetry, snap distances, timings)
  UI->>API: POST /api/optimization/run {seed, GA config}
  API->>JM: submit(work) → 202 job id
  UI->>API: WS /api/optimization/{job}/stream
  JM->>SE: run(matrix, seed, cancel)
  SE->>GA: optimize(listener)
  loop every generation
    GA-->>SE: events (selection, crossover traces, mutation, elitism, GenerationCompleted)
    SE-->>JM: snapshot / BestSolutionImproved → job.stream.append
    API-->>UI: stream items read by cursor (non-blocking)
    UI->>API: POST /api/routes/geometry (on improvement only)
  end
  GA-->>SE: OptimizationCompleted
  API-->>UI: status completed
  UI->>API: GET history, GET route (any generation), export json|csv
```

Cancellation sets the job's `CancelToken`, and the GA checks it between generations. If the WebSocket cannot connect, for example behind a proxy without upgrade support, the client falls back to polling `GET /api/optimization/{id}` and loads the full history at the end.

## Key algorithms

- **Order crossover (OX1).** The child copies `parent[cut_start..cut_end]`, then reads the other parent circularly from `cut_end+1`, skipping genes it already has. `OrderCrossover.crossover` returns a full `CrossoverTrace`: inherited positions, then every `FillStep` (donor position, gene, place or skip, child position). Recording the trace costs time, so the GA uses a fast path without traces for most children. Only `record_reproductions_per_generation` reproductions per generation are traced in full.
- **Mutations.** *Swap* exchanges two positions. *Inversion* reverses a stretch, which matters on an asymmetric matrix because every reversed leg changes cost. *Insertion* moves one gene elsewhere.
- **Asymmetric 2-Opt.** Reversing `genes[i..j]` reverses the direction of every inner leg. The O(1) delta uses prefix sums of forward and backward leg costs along the current tour, so it stays exact when `d(a,b) ≠ d(b,a)`.
- **Exact references.** Held-Karp dynamic programming over subsets gives the optimum up to 13 employees. Brute force enumerates up to 9 and is used in the benchmarks to show factorial cost.
- **Benchmarks.** Stochastic methods (GA, Random Search) get the same evaluation budget and the same seeds. Deterministic heuristics are run, and their evaluation counts are reported. Runtime is measured separately from road-network preprocessing. Gaps are reported against the exact optimum when Held-Karp could compute it, and otherwise against the best route found, which is labelled as a lower bound.

## Frontend structure

- `lib/` holds framework-free, unit-tested logic:
  - `PlaybackClock`: the timeline state machine.
  - `PolylinePath`: positions by cumulative distance, plus bearings.
  - `LegLibrary`: assembles routes from per-leg road polylines, using the same joint-dropping rule as the backend.
  - `buildCrossoverFrames`: turns a backend trace into frames.
  - The typed API client.
- `map/`:
  - MapLibre setup with a bundled worker and a configurable raster tile layer, or the offline road graph.
  - Imperative line layers with glow.
  - HTML markers, whose visual effects live on an inner element so they never fight MapLibre's positioning transform.
  - `VehicleAnimator`: a rotating bus that follows the road polyline, with a trail and throttled progress events.
- `story/`: a shared `StoryCtx` (map, markers, bundle, leg library) plus chapter components driven by *beats*, which are timed captions and states. Every caption number comes from the bundle.
- `sandbox/`, `lab/`: the other two modes, loaded lazily. Charts follow one fixed colour per algorithm (GA blue, NN orange, NN + 2-Opt green, Random amber, Brute force pink), use a single axis, and use dot plots for per-seed results.

## Story bundle

`scripts/build_demo.py` writes `story_bundle.json` (about 1 MB):
- the scenario, snapped points and matrix
- per-leg encoded polylines
- the random route
- the recorded GA run (snapshots, selected reproductions with crossover traces, best route per improvement)
- mutation demos, baselines, race routes
- the benchmark and scaling reports

The Story fetches it from `/api/demo/bundle` and falls back to the copy under `frontend/public/demo/`, so the presentation works without the backend.
