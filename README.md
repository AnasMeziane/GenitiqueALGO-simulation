# RouteLab — Evolving the Perfect Bus Route

RouteLab is an interactive, map-based explanation of genetic algorithms. Every morning a company bus leaves its depot, collects employees at pickup points on the real street network of Marrakech, and drives to the company. RouteLab shows, step by step and with real data, how a genetic algorithm (GA) searches for a short pickup order. It then checks honestly whether the GA actually beats simpler methods.

The app has three modes:

| Mode | What it is |
|---|---|
| **Story** | A guided, cinematic explanation in 10 chapters: the problem, why exhaustive search fails, chromosomes, selection, crossover, mutation, generations, a bus race and a benchmark verdict. It runs on a recorded GA run, can be presented full-screen at 16:9 and supports optional narration. |
| **Sandbox** | Place a depot, a company and employees on the map (or load a preset), then run the GA on the backend. The convergence chart and route update live over a WebSocket. Replay any generation, animate the bus and export results as JSON or CSV. |
| **Benchmark Lab** | GA vs Random Search, Nearest Neighbor, Nearest Neighbor + 2-Opt and Brute Force / Held-Karp. All methods get the same evaluation budget and seeds, results are shown as dot plots, runtime is reported separately, and new benchmarks can be launched. |

**Design rules.** All optimization logic lives in Python. The frontend only *displays* what the backend recorded: crossover traces, mutations, generation snapshots and benchmark runs. Nothing shown is simulated in the browser, and no number is fabricated. People and the company are fictional; streets are real OpenStreetMap data.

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
- **Optimizer.** Operators are tested against an independent OX1 oracle and a textbook example. Mutations preserve permutations, 2-Opt deltas are correct on *asymmetric* matrices, and Held-Karp and brute force agree.
- **Reproducibility and records.** Same seed gives an identical run. Snapshots and events are immutable.
- **Data handling.** Unreachable and disconnected locations are detected. Coordinates use (lat, lon) on the backend and (lon, lat) on the map. The cache returns the same values on a miss and a hit.
- **Geometry.** Route geometry is consistent with the distance matrix. The frontend reassembles routes from per-leg polylines and matches the backend vertex for vertex.
- **API.** The full API is exercised: jobs, cancellation, streaming and error codes.

## Regenerating the demo data and benchmarks

```bash
cd backend
python scripts/build_demo.py              # full: 10 seeds, then the scaling study (several minutes)
python scripts/build_demo.py --quick      # fewer seeds
python scripts/build_demo.py --bundle-only  # reuse saved benchmark reports, rebuild the story bundle
```
The script builds the preset scenarios and their road-distance matrices, records the Story's GA run (seed 42) and runs the benchmarks. It writes:
- `backend/data/benchmarks/*.json`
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

The GA only ever reads the precomputed matrix. No routing request is made per chromosome evaluation.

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
  routelab/optimization/  GeneticAlgorithm, operators, population, baselines (NN, 2-Opt, random, brute force, Held-Karp)
  routelab/simulation/    SimulationEngine, typed events, immutable snapshots and reproduction records
  routelab/benchmark/     BenchmarkRunner (equal budgets, seeds, exact optima where feasible)
  routelab/scenarios/     scenarios, fictional generator, ScenarioService
  routelab/api/           FastAPI app, background job manager, schemas
  scripts/                build_demo.py, fetch_city_graph.py
  tests/
frontend/src/
  story/                  Story mode and its 10 chapters
  sandbox/  lab/          Sandbox and Benchmark Lab
  map/                    MapLibre setup, layers, markers, VehicleAnimator
  lib/                    API client, PlaybackClock, PolylinePath, crossover replay, formatting
  components/             ChromosomeStrip, PlaybackBar, charts helpers
```
