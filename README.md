# RouteLab — Genetic Algorithm vs Simulated Annealing

RouteLab is an interactive, map-based comparison of two metaheuristics. Every morning a company bus leaves its depot, collects employees at pickup points on the real street network of Marrakech, and drives to the company. RouteLab shows, step by step and with real data, how a **Genetic Algorithm** (GA, a population of routes that evolves) and **Simulated Annealing** (SA, one route that cools down) each search for a short pickup order. It then compares them fairly: same road matrix, same objective, same evaluation budget, same seeds and the same starting route, with a paired statistical test.

The app opens on a **Home** screen where you pick a story or a tool. There are three modes:

| Mode | What it is |
|---|---|
| **Story** | Four story tracks chosen from Home: the **Genetic Algorithm** (8 chapters), **Simulated Annealing** (6 chapters, its own story), **GA vs Simulated Annealing** (race and verdict), or the **full story** (13 chapters). Together they cover the problem, why exhaustive search fails, the GA (chromosomes, selection, crossover, mutation, generations), then Simulated Annealing (neighbour moves, the Metropolis rule and temperature, a level-by-level replay), a three-bus race and a GA-vs-SA verdict. It replays recorded GA and SA runs, can be presented full-screen at 16:9 and supports optional narration. |
| **Sandbox** | Place a depot, a company and employees on the map (or load a preset), choose the GA or SA, and run it on the backend. The convergence chart and route update live over a WebSocket. Replay any generation (GA) or temperature level (SA, best or current route), animate the bus and export results as JSON or CSV. |
| **Benchmark Lab** | GA vs SA only. Both get the same evaluation budget (SA's temperature calibration counts against it), the same seeds and a shared starting route per seed. Convergence race, per-seed dot plots, a head-to-head view (wins, Wilcoxon signed-rank p, Vargha–Delaney A12), runtime, problem size, an SA settings study, and new benchmarks can be launched. Gaps are measured against the exact optimum (Held-Karp, used only as a reference) where it is computable. |

**Design rules.** All optimization logic lives in Python, implemented from scratch (no optimization libraries). The frontend only *displays* what the backend recorded: crossover traces, mutations, generation snapshots, SA moves and temperature levels, and benchmark runs. Nothing shown is simulated in the browser, and no number is fabricated. People and the company are fictional; streets are real OpenStreetMap data.

---

## Quick start

### Requirements
- Python 3.11+ (tested with 3.12)
- Node.js 20+ (tested with 22)

### Backend (API and optimization engine)
```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn routelab.api.app:app --port 8000
```
API docs are served at http://localhost:8000/docs. The Marrakech road graph is bundled, so **no network access is needed**.

### Frontend
```bash
cd frontend
npm install
cp .env.example .env               # optional: tile provider settings
npm run dev                        # http://localhost:5173 (proxies /api to :8000)
```
Without the backend, Story mode still works: it falls back to the static demo bundle in `frontend/public/demo/`. Sandbox mode and new benchmarks need the API.

### Docker
```bash
docker compose up --build          # http://localhost:8080
```
nginx serves the built frontend and proxies `/api` (HTTP and WebSocket) to the backend container. Computed road matrices persist in a named volume.

---

## Tests

```bash
cd backend  && python -m pytest            # 300+ tests (add -m "not slow" to skip the real-graph tests)
cd frontend && npm test                    # vitest: crossover replay, playback clock, geometry, components, verdict wording
cd frontend && npm run typecheck && npm run build
```

What the tests cover:
- **Genetic Algorithm.** Operators are tested against an independent OX1 oracle and a textbook example; mutations preserve permutations; a shared initial route is used as individual 0.
- **Simulated Annealing.** Metropolis probabilities (including Δ ≤ 0, T = 0 and underflow), swap/inversion/insertion neighbours against worked examples, move deltas on *asymmetric* matrices, geometric and linear cooling, automatic T₀ calibration (and its fallback), budget accounting, every stop reason, the best-so-far invariant and cancellation.
- **Statistics.** The exact Wilcoxon signed-rank test against brute-force enumeration, A12, and Held-Karp against exhaustive search.
- **Reproducibility and records.** Same seed gives an identical run. Snapshots and events are immutable.
- **Data handling.** Unreachable and disconnected locations are detected. Coordinates use (lat, lon) on the backend and (lon, lat) on the map. The cache returns the same values on a miss and a hit.
- **Geometry.** Route geometry is consistent with the distance matrix. The frontend reassembles routes from per-leg polylines and matches the backend vertex for vertex.
- **API.** The full API is exercised: jobs, cancellation, streaming and error codes.

## Regenerating the demo data and benchmarks

```bash
cd backend
python scripts/build_demo.py              # full: 10 seeds, scaling and SA sensitivity studies (several minutes)
python scripts/build_demo.py --quick      # fewer seeds
python scripts/build_demo.py --bundle-only  # reuse saved benchmark reports, rebuild the story bundle
```
The script builds the preset scenarios and their road-distance matrices, records the Story's GA and SA runs (seed 42, same budget, SA starting from the Story's random route) and runs the benchmarks. It writes:
- `backend/data/benchmarks/*.json` (format `routelab.benchmark/2`; older reports with other algorithms are no longer listed)
- `backend/data/studies/sa_sensitivity.json` (SA neighbour × cooling study)
- `backend/data/demo/story_bundle.json`, also copied to `frontend/public/demo/`
- [docs/benchmarks.md](docs/benchmarks.md), with the measured results and the machine they were measured on

Run it on an otherwise idle machine, because runtimes are reported as measured.

---

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ROUTELAB_DATA_DIR` | `backend/data` | Graphs, scenarios, matrix cache and benchmark reports |
| `ROUTELAB_ALLOW_OSM_DOWNLOAD` | `0` | Allow **one cached** Overpass request for a city that has no bundled graph |
| `ROUTELAB_PRELOAD_GRAPHS` | `1` | Parse bundled graphs in the background at startup |
| `ROUTELAB_OSRM_URL` | *(empty)* | Optional OSRM server for the `osrm` distance provider |
| `ROUTELAB_CORS_ORIGINS` | `http://localhost:5173,…` | Allowed browser origins |
| `ROUTELAB_MAX_SNAP_M` | `400` | Maximum distance from a pickup point to the nearest drivable road |
| `VITE_API_URL` | *(empty = same origin)* | Backend URL for the frontend build |
| `VITE_TILE_URL` | OSM standard tiles | Raster tile template; empty means road-graph rendering only, fully offline |
| `VITE_TILE_ATTRIBUTION`, `VITE_TILE_MAX_ZOOM` | OSM | Attribution text and max zoom for the tile provider |

To add a city, add an entry to `backend/data/cities.json` and run `python scripts/fetch_city_graph.py <city> --yes` once. The script makes a single Overpass request and bundles the result.

## Distances: what "distance" means here

- **Road network (default).** Pickup points are snapped to the largest strongly connected component of the OSM drive graph. Distances are Dijkstra shortest *lengths* along drivable streets that respect one-way restrictions, so the matrix is **asymmetric**: A→B ≠ B→A. Unreachable pairs are reported instead of being silently replaced.
- **Euclidean.** Straight-line distance, for teaching only.
- **OSRM.** Distances along OSRM's *fastest* route, which is not necessarily the shortest. Use your own OSRM server. The public demo server is not meant for bulk requests.
- **Cached.** Any provider's result is stored, keyed by the locations and the provider, and reused.

Both algorithms only ever read the same precomputed matrix. No routing request is made per chromosome evaluation.

## Data, maps and licensing
- Road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License (ODbL). The attribution is shown on every map.
- Map tiles are optional. The default points at the OSM Foundation tile servers, whose [usage policy](https://operations.osmfoundation.org/policies/tiles/) applies (light, interactive use with a valid referer, no bulk prefetching). Use your own tile provider for heavy use, or leave `VITE_TILE_URL` empty.
- All employee names, the company and pickup points are fictional. Pickup points are random positions on drivable streets.

## Documentation
- [docs/architecture.md](docs/architecture.md): architecture, UML class, sequence and component diagrams, and design decisions
- [docs/walkthrough.md](docs/walkthrough.md): a presentation script for the Story, Sandbox and Lab
- [docs/benchmarks.md](docs/benchmarks.md): measured benchmark results (generated)

## Project layout
```
backend/
  routelab/domain/        GeographicLocation, Employee, Bus, RoutingProblem, Route
  routelab/distance/      DistanceMatrix, providers (road / euclidean / OSRM / cached), RoadNetwork, route geometry
  routelab/optimization/  GeneticAlgorithm (operators, population), SimulatedAnnealing (neighbourhoods, cooling, acceptance), RouteObjective
  routelab/simulation/    SimulationEngine, typed events, immutable snapshots and reproduction records
  routelab/benchmark/     BenchmarkRunner (equal budgets, paired seeds), statistics (Wilcoxon, A12), Held-Karp reference
  routelab/scenarios/     scenarios, fictional generator, ScenarioService
  routelab/api/           FastAPI app, background job manager, schemas
  scripts/                build_demo.py, fetch_city_graph.py
  tests/
frontend/src/
  story/                  Story mode and its 13 chapters
  sandbox/  lab/          Sandbox and Benchmark Lab
  map/                    MapLibre setup, layers, markers, VehicleAnimator
  lib/                    API client, PlaybackClock, PolylinePath, crossover replay, annealing helpers, formatting
  components/             ChromosomeStrip, PlaybackBar, charts helpers
```
