# RouteLab architecture

RouteLab has two parts: a **Python engine** that does all the optimization, and a **TypeScript client** that only visualizes what the engine recorded. They communicate through a typed HTTP/WebSocket API, and through a static JSON "story bundle" when the Story runs offline.

```mermaid
flowchart LR
  subgraph Browser["Browser (React + TypeScript)"]
    Story["Story mode<br/>13 chapters"]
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
    Opt["Optimizers<br/>Genetic Algorithm · Simulated Annealing"]
    Sim["SimulationEngine<br/>typed events · immutable snapshots"]
    Bench["BenchmarkRunner<br/>paired statistics · Held-Karp reference"]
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
2. **Both algorithms read the same precomputed matrix.** `DistanceMatrix` is built once per scenario by a `DistanceProvider` and wraps a read-only NumPy array. Optimizers never touch the road network or a routing service, so evaluating a chromosome costs a few array lookups.
3. **Matrices can be asymmetric.** One-way streets make A→B ≠ B→A, and real Marrakech matrices are about 96% asymmetric. Every component respects direction, including SA's move deltas: reversing a stretch reverses every inner leg.
4. **Three clocks stay separate.** These are the *algorithm* clock (how fast the GA or SA computes), the *history* (immutable snapshots and events), and the *playback* clock (how fast the browser animates). The bus moves at a chosen km/h whatever the algorithm's speed, and any run can be replayed without recomputing.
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

  class BaseOptimizer { <<abstract>> +optimize(matrix, seed, max_evaluations, listener, cancel, initial_solution) OptimizationResult }
  class GeneticAlgorithm { +config: GAConfig }
  class SimulatedAnnealing { +config: SAConfig }
  BaseOptimizer <|-- GeneticAlgorithm
  BaseOptimizer <|-- SimulatedAnnealing
  BaseOptimizer ..> DistanceMatrix : reads only
  class RouteObjective { +__call__(genes) +exact(genes) }
  GeneticAlgorithm ..> RouteObjective
  SimulatedAnnealing ..> RouteObjective

  class AnnealingState { current, best, temperature, level, iteration }
  class NeighborhoodOperator { <<abstract>> +propose(genes, rng) MutationRecord }
  NeighborhoodOperator <|-- SwapNeighborhood
  NeighborhoodOperator <|-- InversionNeighborhood
  NeighborhoodOperator <|-- InsertionNeighborhood
  NeighborhoodOperator <|-- MixedNeighborhood
  class CoolingSchedule { <<abstract>> +next(T) +fitted(T0, Tmin, levels) }
  CoolingSchedule <|-- GeometricCoolingSchedule
  CoolingSchedule <|-- LinearCoolingSchedule
  class AcceptanceCriterion { <<abstract>> +decide(delta, T, rng) AcceptanceDecision }
  AcceptanceCriterion <|-- MetropolisAcceptanceCriterion
  SimulatedAnnealing *-- AnnealingState
  SimulatedAnnealing *-- NeighborhoodOperator
  SimulatedAnnealing *-- CoolingSchedule
  SimulatedAnnealing *-- AcceptanceCriterion
  NeighborhoodOperator ..> MutationOperator : reuses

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
  class AnnealingSnapshot { <<frozen>> level, temperature, current, best, accepted, uphill accepted }
  class AnnealingEvent { <<frozen>> move, delta, probability, random value, reason }
  OptimizationResult o-- AnnealingSnapshot
  OptimizationResult o-- AnnealingEvent

  class BenchmarkRunner { +run(config, cancel) report }
  BenchmarkRunner ..> BaseOptimizer
  class ScenarioService { +prepare(id, provider) PreparedScenario +network_for_city() +random_points() }
  ScenarioService ..> CachedDistanceProvider
```

All events are subclasses of `SimulationEvent` (`GA_EVENT_TYPES`, `SA_EVENT_TYPES`):
- GA: `PopulationInitialized`, `FitnessEvaluated`, `ParentsSelected`, `CrossoverStarted`, `SegmentInherited`, `ChildGenerated`, `MutationApplied`, `ElitePreserved`, `GenerationCompleted`
- SA: `AnnealingStarted` (with the temperature calibration), `MoveEvaluated` (a recorded move and its decision), `TemperatureLevelCompleted` (one `AnnealingSnapshot` per level)
- both: `BestSolutionImproved`, `OptimizationCompleted`

Records (`GenerationSnapshot`, `ReproductionEvent`, `CrossoverTrace`, `FillStep`, `MutationRecord`, `TournamentRecord`, `TemperatureCalibration`, `AnnealingSnapshot`, `AnnealingEvent`) are frozen dataclasses built from tuples, so they cannot change after the fact. SA records only a sample of its moves (the first ones, then a few per level), but every level's counters are exact.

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
  participant GA as GeneticAlgorithm / SimulatedAnnealing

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
  UI->>API: POST /api/optimization/run {algorithm, seed, GA or SA config}
  API->>JM: submit(work) → 202 job id
  UI->>API: WS /api/optimization/{job}/stream
  JM->>SE: run(matrix, seed, cancel)
  SE->>GA: optimize(listener)
  loop every generation (GA) or temperature level (SA)
    GA-->>SE: events (GA: selection, crossover, mutation, GenerationCompleted · SA: MoveEvaluated, TemperatureLevelCompleted)
    SE-->>JM: snapshot / BestSolutionImproved → job.stream.append
    API-->>UI: stream items read by cursor (non-blocking)
    UI->>API: POST /api/routes/geometry (on improvement only)
  end
  GA-->>SE: OptimizationCompleted
  API-->>UI: status completed
  UI->>API: GET history, GET route (any generation), export json|csv
```

Cancellation sets the job's `CancelToken`; the GA checks it between generations, SA between moves. If the WebSocket cannot connect, for example behind a proxy without upgrade support, the client falls back to polling `GET /api/optimization/{id}` and loads the full history at the end.

## Key algorithms

- **Order crossover (OX1).** The child copies `parent[cut_start..cut_end]`, then reads the other parent circularly from `cut_end+1`, skipping genes it already has. `OrderCrossover.crossover` returns a full `CrossoverTrace`: inherited positions, then every `FillStep` (donor position, gene, place or skip, child position). Recording the trace costs time, so the GA uses a fast path without traces for most children. Only `record_reproductions_per_generation` reproductions per generation are traced in full.
- **Mutations.** *Swap* exchanges two positions. *Inversion* reverses a stretch, which matters on an asymmetric matrix because every reversed leg changes cost. *Insertion* moves one gene elsewhere.
- **Simulated Annealing.** One current route and a separate best-so-far (always the returned route). Each step proposes a neighbour (swap, inversion, insertion or a uniform mix, reusing the GA's mutation operators), computes Δ = D(neighbour) − D(current) on the asymmetric matrix, and applies the Metropolis rule: accept if Δ ≤ 0, otherwise with probability e^(−Δ/T); at T = 0 only non-worsening moves pass. Every decision is recorded with its reason (improved, equal, accepted worse, rejected).
- **Temperature.** T is in metres, like Δ. By default T₀ is calibrated from random neighbour moves of the start route: T₀ = −Δ̄ / ln p₀ with p₀ = 0.8, where Δ̄ is the mean positive Δ; if no sample worsens the route, T₀ falls back to 1% of its length. Calibration samples count against the evaluation budget. T_min = T₀ × 10⁻³ by default, and the geometric rate α = (T_min/T₀)^(1/(L−1)) is fitted so the L levels of the budget reach T_min. Linear cooling is the alternative. Runs stop on budget, max iterations, T_min, stagnation or cancellation.
- **Exact reference.** Held-Karp dynamic programming over subsets gives the optimum up to 13 employees. It is not a competitor: it is used only to compute optimality gaps.
- **Benchmarks.** GA and SA get the same evaluation budget, the same seeds and, per seed, the same starting route (SA's start and one member of the GA's initial population). Runtime is measured separately from road-network preprocessing. Results are paired by seed: wins/ties, a two-sided Wilcoxon signed-rank test (exact without tied magnitudes and n ≤ 25) and the Vargha–Delaney A12 effect size, all implemented without SciPy. A difference is called significant only when p < 0.05.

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
- `sandbox/`, `lab/`: the other two modes, loaded lazily. Charts use one fixed colour per algorithm (GA blue, SA amber), a temperature scale (hot red/orange → yellow → cyan/blue) and decision colours (accepted green, rejected muted red), always together with a label or symbol. They use a single axis and dot plots for per-seed results.

## Story bundle

`scripts/build_demo.py` writes `story_bundle.json` (about 1.4 MB):
- the scenario, snapped points and matrix
- per-leg encoded polylines
- the random route
- the recorded GA run (snapshots, selected reproductions with crossover traces, best route per improvement)
- the recorded SA run (calibration, one snapshot per temperature level, sampled moves, a current/best trace, neighbour demos)
- mutation demos, race routes
- the benchmark, scaling and SA sensitivity reports

The Story fetches it from `/api/demo/bundle` and falls back to the copy under `frontend/public/demo/`, so the presentation works without the backend.
