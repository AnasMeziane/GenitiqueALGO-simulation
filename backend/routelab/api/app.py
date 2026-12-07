"""FastAPI application — a thin adapter over the engine.

No optimization logic lives here: endpoints validate input, delegate to the
scenario service / optimizers / benchmark runner, and serialise results.
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import threading
from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from starlette.concurrency import run_in_threadpool

from .. import __version__
from ..benchmark import BenchmarkConfig, BenchmarkInstance, BenchmarkRunner
from ..config import Settings, get_settings
from ..distance import (
    CacheMissError,
    LocationTooFarFromRoadError,
    OutsideCoverageError,
    RoadNetworkUnavailableError,
    UnreachableLocationError,
)
from ..domain import Bus, Employee, GeographicLocation, Route
from ..optimization import (
    GAConfig,
    GeneticAlgorithm,
    OrderCrossover,
    SAConfig,
    SimulatedAnnealing,
    metropolis_probability,
    mutation_by_name,
)
from ..optimization.acceptance import EQUAL_TOLERANCE_M
from ..scenarios import Scenario, ScenarioGenerator, ScenarioNotFoundError, ScenarioService
from ..simulation import BestSolutionImproved, GenerationCompleted, SimulationEngine, TemperatureLevelCompleted
from .jobs import Job, JobManager
from .schemas import (
    AnnealingMoveLabIn,
    BenchmarkRunIn,
    CrossoverLabIn,
    MutationLabIn,
    OptimizationRunIn,
    PrepareIn,
    RandomPointsIn,
    RouteGeometryIn,
    ScenarioIn,
    ValidateLocationsIn,
)


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    settings = settings or get_settings()
    service = ScenarioService(settings)
    jobs = JobManager(max_workers=settings.limits.max_concurrent_jobs)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if settings.preload_graphs:
            threading.Thread(target=service.preload_offline_networks, name="graph-preload", daemon=True).start()
        yield
        jobs.shutdown()

    app = FastAPI(title="RouteLab API", version=__version__, lifespan=lifespan,
                  description="Genetic Algorithm vs Simulated Annealing on a real employee bus route (OpenStreetMap roads).")
    app.state.service = service
    app.state.jobs = jobs
    app.state.settings = settings
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=["*"],
                       allow_headers=["*"])

    # ------------------------------------------------------------------ errors
    def _err(status: int, kind: str, exc: Exception) -> JSONResponse:
        body = {"error": kind, "detail": str(exc)}
        if isinstance(exc, UnreachableLocationError):
            body["pairs"] = exc.pairs
        if isinstance(exc, LocationTooFarFromRoadError):
            body["offenders"] = [s.to_dict() for s in exc.offenders]
        return JSONResponse(status_code=status, content=body)

    @app.exception_handler(ScenarioNotFoundError)
    async def _nf(_: Request, exc):
        return _err(404, "not_found", exc)

    @app.exception_handler(UnreachableLocationError)
    async def _unreach(_: Request, exc):
        return _err(422, "unreachable", exc)

    @app.exception_handler(LocationTooFarFromRoadError)
    async def _far(_: Request, exc):
        return _err(422, "off_road", exc)

    @app.exception_handler(OutsideCoverageError)
    async def _outside(_, exc: OutsideCoverageError):
        return JSONResponse(status_code=422, content={"error": "outside_coverage", "detail": str(exc),
                                                      "outside": exc.outside, "bounds": list(exc.bounds)})

    @app.exception_handler(RoadNetworkUnavailableError)
    async def _unavail(_: Request, exc):
        return _err(503, "network_unavailable", exc)

    @app.exception_handler(CacheMissError)
    async def _miss(_: Request, exc):
        return _err(503, "cache_miss", exc)

    @app.exception_handler(ValueError)
    async def _val(_: Request, exc):
        return _err(422, "invalid", exc)

    def _job(job_id: str, kind: str) -> Job:
        job = jobs.get(job_id)
        if job is None or job.kind != kind:
            raise HTTPException(404, f"{kind} job {job_id!r} not found")
        return job

    # ------------------------------------------------------------------ meta
    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": __version__, "osm_download_enabled": settings.allow_osm_download,
                "osrm_configured": bool(settings.osrm_url)}

    @app.get("/api/config")
    def config():
        lim = settings.limits
        return {"limits": lim.__dict__, "providers": ["road", "euclidean"] + (["osrm"] if settings.osrm_url else []),
                "osm_download_enabled": settings.allow_osm_download}

    @app.get("/api/cities")
    def cities():
        out = {}
        for cid, c in service.cities().items():
            out[cid] = {**c, "offline": bool(c.get("graph"))}
        return out

    @app.get("/api/cities/{city}/roads")
    async def city_roads(city: str):
        from ..distance import polyline

        net = await run_in_threadpool(service.network_for_city, city)
        return {"city": city, "bounds": net.bounds, "roads": [polyline.encode(c) for c in net.render_edges()],
                "attribution": "© OpenStreetMap contributors (ODbL)"}

    # ------------------------------------------------------------------ scenarios
    @app.get("/api/scenarios")
    def list_scenarios():
        return [{"id": s.id, "name": s.name, "city": s.city, "description": s.description,
                 "n_employees": len(s.employees), "preset": s.preset} for s in service.list()]

    @app.post("/api/scenarios", status_code=201)
    def create_scenario(body: ScenarioIn):
        if len(body.employees) > settings.limits.max_employees:
            raise HTTPException(422, f"at most {settings.limits.max_employees} employees")
        employees = [Employee(e.id or f"e{k + 1:02d}", e.name, GeographicLocation(e.pickup.lat, e.pickup.lon, e.name))
                     for k, e in enumerate(body.employees)]
        sc = Scenario(id="", name=body.name, city=body.city, description=body.description,
                      station=GeographicLocation(body.station.lat, body.station.lon, body.station.label or "Station"),
                      company=GeographicLocation(body.company.lat, body.company.lon, body.company.label or "Company"),
                      employees=employees,
                      bus=Bus(capacity=body.bus.capacity, average_speed_kmh=body.bus.average_speed_kmh))
        return service.add(sc).to_dict()

    @app.get("/api/scenarios/{scenario_id}")
    def get_scenario(scenario_id: str):
        return service.get(scenario_id).to_dict()

    @app.post("/api/scenarios/{scenario_id}/prepare")
    async def prepare(scenario_id: str, body: PrepareIn = PrepareIn()):
        p = await run_in_threadpool(service.prepare, scenario_id, body.provider)
        m = p.matrix
        return {
            "scenario_id": scenario_id, "provider": p.provider, "n_employees": m.n_employees,
            "symmetric": m.is_symmetric(), "asymmetry_ratio": round(m.asymmetry_ratio(), 3),
            "from_cache": p.computation.from_cache,
            "preprocessing_s": round(p.computation.computed_seconds, 3),
            "load_s": round(p.computation.preprocessing_seconds, 3),
            "snapped": [s.to_dict() for s in p.computation.snapped],
            "notes": p.computation.notes,
            "matrix": m.to_dict(),
        }

    @app.post("/api/scenarios/random-points")
    async def random_points(body: RandomPointsIn):
        exclude = [GeographicLocation(e.lat, e.lon) for e in body.exclude]
        pts = await run_in_threadpool(service.random_points, body.city, body.count, body.seed, exclude)
        return {"points": [p.to_dict() for p in pts]}

    @app.post("/api/locations/validate")
    async def validate_locations(body: ValidateLocationsIn):
        locs = [GeographicLocation(l.lat, l.lon, l.label) for l in body.locations]
        return {"results": await run_in_threadpool(service.validate_locations, body.city, locs)}

    @app.post("/api/routes/geometry")
    async def route_geometry(body: RouteGeometryIn):
        p = await run_in_threadpool(service.prepare, body.scenario_id, body.provider)
        Route.validate_genes(body.genes, p.matrix.n_employees)
        return _geometry(p, body.genes)

    def _geometry(p, genes) -> dict:
        g = p.computation.geometry.route_for_genes(genes, p.matrix.n_employees).to_dict()
        g["distance_m"] = round(p.matrix.route_length(genes), 2)
        g["leg_distances_m"] = [round(x, 1) for x in p.matrix.leg_lengths(genes)]
        g["genes"] = list(genes)
        return g

    # ------------------------------------------------------------------ optimization
    def _optimizer(body: OptimizationRunIn):
        if body.algorithm == "genetic":
            return GeneticAlgorithm(GAConfig(**body.ga.model_dump()))
        return SimulatedAnnealing(SAConfig(**body.sa.model_dump()))

    @app.post("/api/optimization/run", status_code=202)
    def run_optimization(body: OptimizationRunIn):
        service.get(body.scenario_id)  # 404 early
        optimizer = _optimizer(body)  # validates config early (422)

        def work(job: Job):
            job.message = "preparing road distances"
            prepared = service.prepare(body.scenario_id, body.provider)
            job.meta["prepared"] = prepared
            if body.initial_genes is not None:
                Route.validate_genes(body.initial_genes, prepared.matrix.n_employees)
            job.message = "optimizing"
            gens = max(1, body.ga.generations) if body.algorithm == "genetic" else 1
            sa_horizon = min(x for x in (body.sa.max_iterations, body.max_evaluations, 10**12) if x is not None)
            engine = SimulationEngine(optimizer)

            def on_event(ev):
                if isinstance(ev, GenerationCompleted) and ev.snapshot is not None:
                    job.progress = min(0.999, ev.generation / gens)
                    job.push({"type": "generation", "snapshot": ev.snapshot.to_dict()})
                elif isinstance(ev, TemperatureLevelCompleted) and ev.snapshot is not None:
                    job.progress = min(0.999, ev.snapshot.iteration / sa_horizon)
                    job.push({"type": "level", "snapshot": ev.snapshot.to_dict()})
                elif isinstance(ev, BestSolutionImproved):
                    job.push({"type": "improved", "generation": ev.generation, "genes": list(ev.genes),
                              "distance_m": round(ev.distance, 2)})

            engine.subscribe(on_event)
            run = engine.run(prepared.matrix, seed=body.seed, max_evaluations=body.max_evaluations, cancel=job.cancel,
                             initial_solution=body.initial_genes)
            job.push({"type": "completed", "result": run.result.summary(), "event_counts": run.event_counts})
            return run

        job = jobs.submit("optimization", work, meta={"request": body.model_dump()})
        return job.public()

    def _run_of(job: Job):
        if job.status != "completed" and job.result is None:
            raise HTTPException(409, f"job is {job.status}; result not available yet")
        if job.result is None:
            raise HTTPException(409, f"job {job.status}: {job.error or 'no result'}")
        return job.result

    @app.get("/api/optimization")
    def list_optimizations():
        return [j.public() for j in jobs.list("optimization")]

    @app.get("/api/optimization/{job_id}")
    def get_optimization(job_id: str):
        job = _job(job_id, "optimization")
        out = job.public()
        out["request"] = job.meta.get("request")
        if job.result is not None:
            out["result"] = job.result.result.summary()
            out["event_counts"] = job.result.event_counts
            out["convergence"] = job.result.result.convergence
        return out

    @app.post("/api/optimization/{job_id}/cancel")
    def cancel_optimization(job_id: str):
        job = _job(job_id, "optimization")
        job.cancel.cancel()
        return job.public()

    @app.get("/api/optimization/{job_id}/history")
    def history(job_id: str, include_population: bool = False, every: int = Query(1, ge=1)):
        run = _run_of(_job(job_id, "optimization"))
        h = run.result.history
        if h is None:
            return {"snapshots": [], "note": "this algorithm has no recorded history"}
        snaps = []
        for s in h.snapshots[::every]:
            d = s.to_dict()
            if not include_population:
                d.pop("population_distances", None)
            snaps.append(d)
        if getattr(h, "kind", "") == "annealing":
            return {"kind": "annealing", "snapshots": snaps, "levels": len(h.snapshots),
                    "calibration": h.calibration.to_dict() if h.calibration else None,
                    "trace": [[i, round(c, 2), round(b, 2), round(t, 4)] for i, c, b, t in h.trace],
                    "initial_genes": list(h.initial_genes), "initial_distance_m": round(h.initial_distance, 2),
                    "stop_reason": h.stop_reason, "recorded_moves": len(h.moves)}
        return {"kind": "genetic", "snapshots": snaps, "generations": len(h.snapshots)}

    @app.get("/api/optimization/{job_id}/reproductions")
    def reproductions(job_id: str, generation: Optional[int] = None):
        run = _run_of(_job(job_id, "optimization"))
        h = run.result.history
        reps = [r for r in getattr(h, "reproductions", []) if generation is None or r.generation == generation]
        return {"reproductions": [r.to_dict() for r in reps[:200]]}

    @app.get("/api/optimization/{job_id}/moves")
    def annealing_moves(job_id: str, level: Optional[int] = None, limit: int = Query(500, ge=1, le=5000)):
        """Recorded Simulated Annealing moves (every move of the first iterations + the first of each level)."""
        run = _run_of(_job(job_id, "optimization"))
        moves = [m for m in getattr(run.result.history, "moves", []) if level is None or m.level == level]
        return {"moves": [m.to_dict() for m in moves[:limit]]}

    @app.get("/api/optimization/{job_id}/route")
    def optimization_route(job_id: str, generation: Optional[int] = None, which: str = "best_so_far"):
        job = _job(job_id, "optimization")
        run = _run_of(job)
        prepared = job.meta["prepared"]
        genes = run.result.best_genes
        if generation is not None:  # a GA generation, or an SA temperature level
            h = run.result.history
            if h is None or not 0 <= generation < len(h.snapshots):
                raise HTTPException(404, "generation not in history")
            s = h.snapshots[generation]
            genes = s.best_so_far_genes if which == "best_so_far" else getattr(s, "current_genes", None) or s.best_genes
        return _geometry(prepared, genes)

    @app.get("/api/optimization/{job_id}/export")
    def export(job_id: str, format: str = Query("json", pattern="^(json|csv)$")):
        job = _job(job_id, "optimization")
        run = _run_of(job)
        prepared = job.meta["prepared"]
        sc = prepared.scenario
        names = sc.labels()
        order = [0, *run.result.best_genes, len(sc.employees) + 1]
        if format == "csv":
            buf = io.StringIO()
            w = csv.writer(buf)
            w.writerow(["stop", "index", "name", "lat", "lon", "leg_distance_m", "cumulative_m"])
            locs = sc.locations()
            cum = 0.0
            legs = [0.0, *prepared.matrix.leg_lengths(run.result.best_genes)]
            for k, idx in enumerate(order):
                cum += legs[k]
                w.writerow([k, idx, names[idx], locs[idx].lat, locs[idx].lon, round(legs[k], 1), round(cum, 1)])
            return PlainTextResponse(buf.getvalue(), media_type="text/csv",
                                     headers={"Content-Disposition": f"attachment; filename=route_{job_id}.csv"})
        h = run.result.history
        return JSONResponse({
            "scenario": sc.to_dict(), "provider": prepared.provider, "result": run.result.summary(),
            "route": [{"index": i, "name": names[i]} for i in order],
            "convergence": run.result.convergence,
            "history": [s.to_dict() for s in h.snapshots] if h else [],
        }, headers={"Content-Disposition": f"attachment; filename=optimization_{job_id}.json"})

    @app.websocket("/api/optimization/{job_id}/stream")
    async def stream(ws: WebSocket, job_id: str):
        await ws.accept()
        job = jobs.get(job_id)
        if job is None or job.kind != "optimization":
            await ws.send_json({"type": "error", "detail": "job not found"})
            await ws.close(code=4404)
            return
        cursor = 0
        try:
            while True:
                items = job.read_from(cursor)
                cursor += len(items)
                for it in items:
                    await ws.send_json(it)
                if job.done and not job.read_from(cursor):
                    await ws.send_json({"type": "status", **job.public()})
                    break
                await ws.send_json({"type": "progress", "progress": job.progress, "message": job.message,
                                    "status": job.status}) if not items else None
                await asyncio.sleep(0.05 if items else 0.15)
        except WebSocketDisconnect:
            return
        await ws.close()

    # ------------------------------------------------------------------ educational laboratory
    def _matrix_for(scenario_id: Optional[str], provider: str):
        if scenario_id is None:
            return None
        return service.prepare(scenario_id, provider).matrix

    @app.post("/api/lab/crossover")
    async def lab_crossover(body: CrossoverLabIn):
        n = len(body.parent1)
        Route.validate_genes(body.parent1, n)
        Route.validate_genes(body.parent2, n)
        if body.cut_end >= n:
            raise HTTPException(422, "cut_end out of range")
        trace = OrderCrossover().crossover(tuple(body.parent1), tuple(body.parent2), np.random.default_rng(0),
                                           cut=(body.cut_start, body.cut_end))
        out = {"trace": trace.to_dict()}
        m = await run_in_threadpool(_matrix_for, body.scenario_id, body.provider)
        if m is not None:
            if m.n_employees != n:
                raise HTTPException(422, "chromosome length does not match the scenario")
            out["distances_m"] = {k: round(m.route_length(g), 2) for k, g in (
                ("parent1", trace.parent1), ("parent2", trace.parent2),
                ("child1", trace.child1.genes), ("child2", trace.child2.genes))}
        return out

    @app.post("/api/lab/mutation")
    async def lab_mutation(body: MutationLabIn):
        n = len(body.genes)
        Route.validate_genes(body.genes, n)
        rec = mutation_by_name(body.operator).mutate(tuple(body.genes), np.random.default_rng(0),
                                                     positions=tuple(body.positions))
        out = {"mutation": rec.to_dict()}
        m = await run_in_threadpool(_matrix_for, body.scenario_id, body.provider)
        if m is not None:
            out["distance_before_m"] = round(m.route_length(rec.before), 2)
            out["distance_after_m"] = round(m.route_length(rec.after), 2)
        return out

    @app.post("/api/lab/annealing/move")
    async def lab_annealing_move(body: AnnealingMoveLabIn):
        """One neighbour move scored on the road matrix, with its Metropolis acceptance probability."""
        m = await run_in_threadpool(_matrix_for, body.scenario_id, body.provider)
        n = len(body.genes)
        Route.validate_genes(body.genes, m.n_employees)
        rec = mutation_by_name(body.operator).mutate(tuple(body.genes), np.random.default_rng(0),
                                                     positions=tuple(body.positions))
        before, after = m.route_length(rec.before), m.route_length(rec.after)
        delta = after - before
        p = metropolis_probability(delta, body.temperature)
        kind = "improved" if delta < -EQUAL_TOLERANCE_M else "equal" if delta <= EQUAL_TOLERANCE_M else "worse"
        return {"move": rec.to_dict(), "n": n, "distance_before_m": round(before, 2),
                "distance_after_m": round(after, 2), "delta_m": round(delta, 2), "temperature": body.temperature,
                "acceptance_probability": round(p, 6), "kind": kind}

    @app.post("/api/lab/evaluate")
    async def lab_evaluate(body: RouteGeometryIn):
        m = await run_in_threadpool(_matrix_for, body.scenario_id, body.provider)
        Route.validate_genes(body.genes, m.n_employees)
        return {"distance_m": round(m.route_length(body.genes), 2),
                "leg_distances_m": [round(x, 1) for x in m.leg_lengths(body.genes)]}

    # ------------------------------------------------------------------ benchmarks
    @app.post("/api/benchmarks/run", status_code=202)
    def run_benchmark(body: BenchmarkRunIn):
        lim = settings.limits
        for inst in body.instances:
            if inst.scenario_id:
                service.get(inst.scenario_id)

        def work(job: Job):
            instances = []
            for inst in body.instances:
                if inst.scenario_id:
                    job.message = f"preparing {inst.scenario_id}"
                    p = service.prepare(inst.scenario_id, inst.provider)
                    instances.append(BenchmarkInstance(inst.scenario_id, p.matrix, "scenario",
                                                       p.computation.computed_seconds, p.scenario.name))
                else:
                    m = ScenarioGenerator(inst.synthetic_seed).synthetic_matrix(inst.synthetic_size,
                                                                                asymmetry=inst.asymmetry)
                    instances.append(BenchmarkInstance(f"synthetic-{inst.synthetic_size}-s{inst.synthetic_seed}", m,
                                                       "synthetic", 0.0, "random planar instance"))
            ga = body.ga.model_dump(exclude={"generations", "record_reproductions_per_generation", "stagnation_limit"})
            sa = body.sa.model_dump(exclude={"max_iterations", "stagnation_limit", "record_initial_moves",
                                             "record_moves_per_level", "trace_points"})
            cfg = BenchmarkConfig(algorithms=list(dict.fromkeys(body.algorithms)), seeds=list(body.seeds),
                                  evaluation_budget=body.evaluation_budget, ga=ga, sa=sa,
                                  shared_initial_route=body.shared_initial_route,
                                  exact_max_employees=lim.max_exact_employees,
                                  time_limit_s=lim.max_benchmark_seconds)

            def prog(f, msg):
                job.progress = f
                job.message = msg

            return BenchmarkRunner(cfg).run(instances, progress=prog, cancel=job.cancel)

        return jobs.submit("benchmark", work, meta={"request": body.model_dump()}).public()

    @app.get("/api/benchmarks")
    def list_benchmarks():
        saved = []
        d = settings.benchmarks_dir
        if d.exists():
            for f in sorted(d.glob("*.json")):
                try:
                    rep = json.loads(f.read_text(encoding="utf-8"))
                    if rep.get("format") != "routelab.benchmark/2":
                        continue  # legacy multi-algorithm reports are not part of the GA vs SA comparison
                    saved.append({"id": f"saved:{f.stem}", "title": rep.get("title", f.stem),
                                  "instances": [i["id"] for i in rep["instances"]],
                                  "timestamp": rep["environment"]["timestamp_utc"]})
                except (json.JSONDecodeError, KeyError):
                    continue
        return {"saved": saved, "jobs": [j.public() for j in jobs.list("benchmark")]}

    @app.get("/api/benchmarks/{bench_id}")
    def get_benchmark(bench_id: str):
        if bench_id.startswith("saved:"):
            name = bench_id.split(":", 1)[1]
            if not name.replace("_", "").replace("-", "").isalnum():
                raise HTTPException(400, "bad benchmark id")
            f = settings.benchmarks_dir / f"{name}.json"
            if not f.exists():
                raise HTTPException(404, "benchmark not found")
            return {"id": bench_id, "status": "completed", "progress": 1.0,
                    "report": json.loads(f.read_text(encoding="utf-8"))}
        job = _job(bench_id, "benchmark")
        out = job.public()
        if job.result is not None:
            out["report"] = job.result
        return out

    @app.post("/api/benchmarks/{bench_id}/cancel")
    def cancel_benchmark(bench_id: str):
        job = _job(bench_id, "benchmark")
        job.cancel.cancel()
        return job.public()

    # ------------------------------------------------------------------ demo bundle
    @app.get("/api/demo/bundle")
    def demo_bundle():
        f = settings.data_dir / "demo" / "story_bundle.json"
        if not f.exists():
            raise HTTPException(404, "demo bundle not built; run scripts/build_demo.py")
        return FileResponse(f, media_type="application/json")

    return app


app = create_app()
