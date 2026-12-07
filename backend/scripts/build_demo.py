"""Build the reproducible offline demonstration.

    python scripts/build_demo.py            # presets + prepared matrices + story bundle + benchmarks
    python scripts/build_demo.py --quick    # fewer benchmark seeds (for CI)

Everything is derived from the bundled OSM road graph and fixed seeds, so
re-running produces the same scenario, matrix, GA history and SA history
(runtimes differ). Outputs:
    data/scenarios/*.scenario.json          preset scenarios (fictional employees)
    data/matrix_cache/matrix_*.json         prepared road matrices + leg geometries
    data/benchmarks/*.json                  GA vs Simulated Annealing benchmark reports
    data/studies/sa_sensitivity.json        SA neighbourhood x cooling-schedule study
    data/demo/story_bundle.json             everything Story Mode needs, offline
    ../frontend/public/demo/story_bundle.json (copy)
    ../docs/benchmarks.md                   tables generated from the reports
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from routelab.benchmark import BenchmarkConfig, BenchmarkInstance, BenchmarkRunner, markdown_table  # noqa: E402
from routelab.config import get_settings  # noqa: E402
from routelab.distance import polyline  # noqa: E402
from routelab.domain import GeographicLocation  # noqa: E402
from routelab.benchmark import exact_optimum  # noqa: E402
from routelab.optimization import (  # noqa: E402
    GAConfig,
    GeneticAlgorithm,
    SAConfig,
    SimulatedAnnealing,
    mutation_by_name,
)
from routelab.scenarios import ScenarioGenerator, ScenarioService, save_scenario  # noqa: E402
from routelab.simulation import SimulationEngine  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEMO_GA = GAConfig(population_size=100, generations=250, tournament_size=3, crossover_rate=0.9,
                   mutation_rate=0.3, mutation_operator="inversion", elite_count=2,
                   record_reproductions_per_generation=1)
DEMO_GA_SEED = 42
RANDOM_ROUTE_SEED = 7
# The recorded SA run starts from Chapter 2's random route and gets exactly the GA run's evaluation budget.
# It anneals with inversion moves, the same move the GA uses as its mutation; swap stays the default
# teaching example (SAConfig's default) and is shown, scored on the road matrix, in the story.
DEMO_SA = SAConfig(neighborhood="inversion", cooling_schedule="geometric", initial_acceptance=0.8,
                   calibration_samples=100, iterations_per_temperature=100, max_iterations=None,
                   record_initial_moves=40, record_moves_per_level=2, trace_points=1500)
DEMO_SA_SEED = 42
BENCH_SA = {"neighborhood": "inversion", "cooling_schedule": "geometric", "initial_acceptance": 0.8,
            "iterations_per_temperature": 100}
BENCH_BUDGET = 25_000

PRESETS = [
    # id, name, n, seed, description
    ("marrakech-demo", "Marrakech · 20 employees", 20, 2026,
     "The Story Mode scenario: one bus, twenty fictional employees, one destination."),
    ("marrakech-small", "Marrakech · 8 employees", 8, 8,
     "Small enough to solve exactly — the GA can be checked against the true optimum."),
    ("marrakech-large", "Marrakech · 35 employees", 35, 35,
     "A larger morning: 35! possible pickup orders."),
]


def log(msg: str) -> None:
    print(f"[build_demo] {msg}", flush=True)


def make_presets(service: ScenarioService) -> None:
    settings = service.settings
    city = settings.cities()["marrakech"]
    net = service.network_for_city("marrakech")
    st, co = city["default_station"], city["default_company"]
    station = GeographicLocation(st["lat"], st["lon"], st["label"])
    company = GeographicLocation(co["lat"], co["lon"], co["label"])
    for sid, name, n, seed, desc in PRESETS:
        sc = ScenarioGenerator(seed).on_road_network(net, n, station=station, company=company, scenario_id=sid,
                                                     name=name, city="marrakech", description=desc,
                                                     min_separation_m=220.0)
        sc.preset = True
        save_scenario(sc, settings.scenarios_dir / f"{sid}.scenario.json")
        log(f"preset {sid}: {n} employees")


def geometry_dict(prepared, genes) -> dict:
    n = prepared.matrix.n_employees
    g = prepared.computation.geometry.route_for_genes(genes, n).to_dict()
    g["distance_m"] = round(prepared.matrix.route_length(genes), 2)
    g["leg_distances_m"] = [round(x, 1) for x in prepared.matrix.leg_lengths(genes)]
    g["genes"] = list(genes)
    return g


def build_bundle(service: ScenarioService, demo_report: dict, scaling_report: dict, sensitivity: dict) -> dict:
    prepared = service.prepare("marrakech-demo", "road")
    m = prepared.matrix
    n = m.n_employees
    geom = prepared.computation.geometry
    city = service.cities()["marrakech"]
    net = service.network_for_city("marrakech")

    # --- Chapter 2: one random (valid) pickup order
    rr = np.random.default_rng(RANDOM_ROUTE_SEED)
    random_genes = tuple(int(x) for x in rr.permutation(n) + 1)

    # --- Chapters 4-8: a real GA run, fully recorded
    engine = SimulationEngine(GeneticAlgorithm(DEMO_GA))
    run = engine.run(m, seed=DEMO_GA_SEED)
    res = run.result
    hist = res.history
    log(f"GA demo run: best {res.best_distance:.1f} m in {res.runtime_s:.2f}s, "
        f"{res.evaluations} evaluations, events {run.event_counts}")

    snapshots = [s.to_dict() for s in hist.snapshots]
    improvements = [s for s in hist.snapshots if s.improved]
    keep = {r.generation for r in hist.reproductions if r.generation < 12} | {
        s.generation for s in improvements} | set(range(0, len(hist.snapshots), 25))
    reproductions = [r.to_dict() for r in hist.reproductions if r.generation in keep]

    # crossover demo: first recorded reproduction that used crossover AND produced two different parents
    demo_rep = next(r for r in hist.reproductions if r.crossover is not None and r.parent1 != r.parent2)
    child1 = demo_rep.crossover.child1.genes
    mrng = np.random.default_rng(11)
    mutation_demos = []
    i, j = sorted(int(x) for x in mrng.choice(n, size=2, replace=False))
    for op in ("swap", "inversion", "insertion"):
        rec = mutation_by_name(op).mutate(child1, mrng, positions=(i, j))
        mutation_demos.append({**rec.to_dict(), "distance_before_m": round(m.route_length(rec.before), 2),
                               "distance_after_m": round(m.route_length(rec.after), 2)})

    # --- Simulated Annealing: a real run from the same random route, same evaluation budget as the GA
    sa_run = SimulationEngine(SimulatedAnnealing(DEMO_SA)).run(m, seed=DEMO_SA_SEED, max_evaluations=res.evaluations,
                                                              initial_solution=random_genes)
    sa_res = sa_run.result
    sa_hist = sa_res.history
    log(f"SA demo run: best {sa_res.best_distance:.1f} m in {sa_res.runtime_s:.2f}s, {sa_res.evaluations} evaluations, "
        f"{sa_res.extra['temperature_levels']} levels, T0 {sa_hist.calibration.initial_temperature:.1f} m, "
        f"stop {sa_res.extra['stop_reason']}")
    # neighbour moves on SA's starting route, scored on the road matrix (Chapter: one route, many neighbours)
    nrng = np.random.default_rng(5)
    ni, nj = sorted(int(x) for x in nrng.choice(n, size=2, replace=False))
    neighbor_demos = []
    for op in ("swap", "inversion", "insertion"):
        rec = mutation_by_name(op).mutate(random_genes, nrng, positions=(ni, nj))
        neighbor_demos.append({**rec.to_dict(), "distance_before_m": round(m.route_length(rec.before), 2),
                               "distance_after_m": round(m.route_length(rec.after), 2)})

    # geometry of every distinct best-so-far chromosome (chapter 8 replay)
    best_geoms = {}
    for s in improvements:
        key = ",".join(map(str, s.best_so_far_genes))
        if key not in best_geoms:
            best_geoms[key] = geometry_dict(prepared, s.best_so_far_genes)

    legs = {f"{a},{b}": polyline.encode(geom.leg(a, b)) for a in range(n + 2) for b in range(n + 2) if a != b}
    bundle = {
        "format": "routelab.story-bundle/2",
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "attribution": "Road data © OpenStreetMap contributors, available under the ODbL.",
        "city": {"id": "marrakech", "name": city["name"], "center": city["center"], "zoom": city["zoom"],
                 "bounds": list(net.bounds)},
        "roads": [polyline.encode(c) for c in net.render_edges()],
        "scenario": prepared.scenario.to_dict(),
        "snapped": [s.to_dict() for s in prepared.computation.snapped],
        "matrix": {**m.to_dict(), "symmetric": m.is_symmetric(), "asymmetry_ratio": round(m.asymmetry_ratio(), 3)},
        "preprocessing": {"provider": prepared.provider, "notes": prepared.computation.notes,
                          "seconds": round(_original_prep_seconds(), 3)},
        "legs": legs,
        "random_route": {"seed": RANDOM_ROUTE_SEED, **geometry_dict(prepared, random_genes)},
        "ga": {
            "config": res.config, "seed": DEMO_GA_SEED, "summary": res.summary(),
            "event_counts": run.event_counts,
            "snapshots": snapshots,
            "reproductions": reproductions,
            "best_geometries": best_geoms,
            "initial_population": [
                {"genes": list(g), "distance_m": round(m.route_length(g), 2), "fitness": round(1000.0 / m.route_length(g), 6)}
                for g in _initial_population(run)[:12]
            ],
        },
        "demo_reproduction": demo_rep.to_dict(),
        "mutation_demos": mutation_demos,
        "sa": {
            "config": sa_res.config, "seed": DEMO_SA_SEED, "summary": sa_res.summary(),
            "event_counts": sa_run.event_counts,
            "initial": {"genes": list(sa_hist.initial_genes), "distance_m": round(sa_hist.initial_distance, 2),
                        "source": "the random route of Chapter 2"},
            "calibration": sa_hist.calibration.to_dict(),
            "snapshots": [s.to_dict() for s in sa_hist.snapshots],
            "moves": [mv.to_dict() for mv in sa_hist.moves],
            "trace": [[i, round(c, 1), round(b, 1), round(t, 3)] for i, c, b, t in sa_hist.trace],
            "stop_reason": sa_hist.stop_reason,
            "neighbor_demos": neighbor_demos,
        },
        "race": {
            "speed_kmh": prepared.scenario.bus.average_speed_kmh,
            "random": geometry_dict(prepared, random_genes),
            "ga": geometry_dict(prepared, res.best_genes),
            "sa": geometry_dict(prepared, sa_res.best_genes),
        },
        "benchmark": demo_report,
        "scaling": scaling_report,
        "sa_sensitivity": sensitivity,
    }
    return bundle


_PREP_SECONDS = {"value": 0.0}


def _original_prep_seconds() -> float:
    return _PREP_SECONDS["value"]


def _initial_population(run) -> list:
    from routelab.simulation import PopulationInitialized

    for ev in run.events:
        if isinstance(ev, PopulationInitialized):
            return list(ev.population)
    return []


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="fewer seeds (CI)")
    ap.add_argument("--bundle-only", action="store_true", help="reuse saved benchmark reports; rebuild the story bundle")
    args = ap.parse_args()
    settings = get_settings()
    service = ScenarioService(settings)
    make_presets(service)
    service = ScenarioService(settings)  # reload presets

    # prepare matrices (road network preprocessing) — timed separately from optimization
    for sid, *_ in PRESETS:
        cache_files = list(settings.matrix_cache_dir.glob("matrix_*.json"))
        t0 = time.perf_counter()
        p = service.prepare(sid, "road")
        dt = time.perf_counter() - t0
        if sid == "marrakech-demo":
            _PREP_SECONDS["value"] = p.computation.computed_seconds
        log(f"prepared {sid}: {p.matrix.n_employees} employees, asym {p.matrix.asymmetry_ratio():.0%}, "
            f"{dt:.2f}s ({'cache' if len(cache_files) == len(list(settings.matrix_cache_dir.glob('matrix_*.json'))) else 'computed'})")

    seeds = list(range(5 if args.quick else 10))
    studies_dir = settings.data_dir / "studies"
    if args.bundle_only:
        demo_report = json.loads((settings.benchmarks_dir / "marrakech_scenarios.json").read_text(encoding="utf-8"))
        scaling_report = json.loads((settings.benchmarks_dir / "scaling_synthetic.json").read_text(encoding="utf-8"))
        sensitivity = json.loads((studies_dir / "sa_sensitivity.json").read_text(encoding="utf-8"))
        write_bundle(service, settings, demo_report, scaling_report, sensitivity)
        return
    ga_cfg = {k: v for k, v in DEMO_GA.__dict__.items() if k in (
        "population_size", "tournament_size", "crossover_rate", "mutation_rate", "mutation_operator", "elite_count")}

    # benchmark 1: road-network instances (identical matrices for every algorithm)
    road_instances = []
    for sid, *_ in PRESETS:
        p = service.prepare(sid, "road")
        road_instances.append(BenchmarkInstance(sid, p.matrix, "scenario", p.computation.computed_seconds,
                                                p.scenario.description))
    demo_cfg = BenchmarkConfig(seeds=seeds, evaluation_budget=BENCH_BUDGET, ga=ga_cfg, sa=BENCH_SA)
    log("benchmark: road scenarios (GA vs SA) ...")
    demo_report = BenchmarkRunner(demo_cfg).run(road_instances, progress=lambda f, m: None)
    demo_report["title"] = "Marrakech road-network scenarios"

    # benchmark 2: scaling on synthetic asymmetric instances
    scaling_instances = []
    for n in (6, 8, 10, 12, 15, 20, 30, 40):
        mat = ScenarioGenerator(1000 + n).synthetic_matrix(n, asymmetry=0.25)
        scaling_instances.append(BenchmarkInstance(f"synthetic-{n}", mat, "synthetic", 0.0,
                                                   f"{n} random points, 8 km square, 25% asymmetric noise"))
    log("benchmark: scaling ...")
    scaling_report = BenchmarkRunner(BenchmarkConfig(seeds=seeds[:5] if not args.quick else seeds[:3],
                                                     evaluation_budget=BENCH_BUDGET, ga=ga_cfg, sa=BENCH_SA)
                                     ).run(scaling_instances)
    scaling_report["title"] = "Scaling on synthetic asymmetric instances"

    settings.benchmarks_dir.mkdir(parents=True, exist_ok=True)
    (settings.benchmarks_dir / "marrakech_scenarios.json").write_text(json.dumps(demo_report), encoding="utf-8")
    (settings.benchmarks_dir / "scaling_synthetic.json").write_text(json.dumps(scaling_report), encoding="utf-8")

    # study: how much do SA's neighbourhood and cooling schedule matter? (same budget, same seeds)
    log("study: SA neighbourhood x cooling schedule ...")
    sensitivity = sa_sensitivity(service, seeds, ga_cfg)
    studies_dir.mkdir(parents=True, exist_ok=True)
    (studies_dir / "sa_sensitivity.json").write_text(json.dumps(sensitivity), encoding="utf-8")

    # exact check on the small scenario
    small = service.prepare("marrakech-small", "road").matrix
    _, hk_val = exact_optimum(small)
    log(f"marrakech-small exact optimum {hk_val:.1f} m")

    write_bundle(service, settings, demo_report, scaling_report, sensitivity)
    write_docs(demo_report, scaling_report, sensitivity, demo_cfg, seeds, ga_cfg)


def sa_sensitivity(service: ScenarioService, seeds: list[int], ga_cfg: dict) -> dict:
    """Every SA neighbourhood x cooling schedule on the Story scenario, with the GA as the reference row."""
    p = service.prepare("marrakech-demo", "road")
    inst = [BenchmarkInstance("marrakech-demo", p.matrix, "scenario", p.computation.computed_seconds)]
    rows = []
    ga_rep = BenchmarkRunner(BenchmarkConfig(algorithms=["genetic"], seeds=seeds, evaluation_budget=BENCH_BUDGET,
                                             ga=ga_cfg)).run(inst)
    g = ga_rep["aggregates"][0]
    rows.append({"algorithm": "genetic", "neighborhood": f"mutation: {ga_cfg['mutation_operator']}",
                 "cooling_schedule": None, "mean_m": g["mean_m"], "std_m": g["std_m"], "best_m": g["best_m"],
                 "worst_m": g["worst_m"], "mean_runtime_s": g["mean_runtime_s"]})
    for nb in ("swap", "inversion", "insertion", "mixed"):
        for cs in ("geometric", "linear"):
            rep = BenchmarkRunner(BenchmarkConfig(algorithms=["simulated_annealing"], seeds=seeds,
                                                  evaluation_budget=BENCH_BUDGET,
                                                  sa={**BENCH_SA, "neighborhood": nb, "cooling_schedule": cs})).run(inst)
            a = rep["aggregates"][0]
            runs = rep["runs"]
            rows.append({"algorithm": "simulated_annealing", "neighborhood": nb, "cooling_schedule": cs,
                         "mean_m": a["mean_m"], "std_m": a["std_m"], "best_m": a["best_m"], "worst_m": a["worst_m"],
                         "mean_runtime_s": a["mean_runtime_s"],
                         "mean_acceptance_rate": round(float(np.mean([r["extra"]["acceptance_rate"] for r in runs])), 4),
                         "mean_initial_temperature": round(float(np.mean([r["extra"]["initial_temperature"]
                                                                          for r in runs])), 2)})
            log(f"  SA {nb:9s} {cs:9s} mean {a['mean_m']:.0f} m")
    return {"format": "routelab.sa-sensitivity/1", "instance": "marrakech-demo", "n_employees": p.matrix.n_employees,
            "seeds": seeds, "evaluation_budget": BENCH_BUDGET, "shared_initial_route": True,
            "fixed": {k: v for k, v in BENCH_SA.items() if k not in ("neighborhood", "cooling_schedule")},
            "rows": rows, "environment": ga_rep["environment"]}


def write_bundle(service, settings, demo_report, scaling_report, sensitivity) -> None:
    bundle = build_bundle(service, demo_report, scaling_report, sensitivity)
    out = settings.data_dir / "demo" / "story_bundle.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(bundle, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    log(f"story bundle: {out} ({out.stat().st_size / 1e6:.2f} MB)")
    fe = ROOT.parent / "frontend" / "public" / "demo"
    fe.mkdir(parents=True, exist_ok=True)
    shutil.copy(out, fe / "story_bundle.json")


def write_docs(demo_report, scaling_report, sensitivity, demo_cfg, seeds, ga_cfg) -> None:
    docs = ROOT.parent / "docs" / "benchmarks.md"
    env = demo_report["environment"]
    sens = ["| Algorithm | Neighbourhood | Cooling | Mean (km) | Std (m) | Best (km) | Mean time (ms) |",
            "|---|---|---|---:|---:|---:|---:|"]
    for r in sensitivity["rows"]:
        sens.append(f"| {'GA' if r['algorithm'] == 'genetic' else 'SA'} | {r['neighborhood']} | "
                    f"{r['cooling_schedule'] or '—'} | {r['mean_m'] / 1000:.3f} | {r['std_m']:.0f} | "
                    f"{r['best_m'] / 1000:.3f} | {r['mean_runtime_s'] * 1000:.0f} |")
    docs.write_text(
        "# Benchmark results — Genetic Algorithm vs Simulated Annealing\n\n"
        "_Generated by `backend/scripts/build_demo.py` — do not edit by hand._\n\n"
        f"Environment: Python {env['python']}, NumPy {env['numpy']}, {env['platform']}, {env['processor']} "
        f"({env['timestamp_utc']}).\n\n"
        f"Both algorithms get the same budget of {demo_cfg.evaluation_budget:,} complete route evaluations "
        f"(SA's temperature-calibration samples included), the same seeds {seeds[0]}–{seeds[-1]} and, per seed, "
        f"the same random starting route. GA: {ga_cfg}. SA: {BENCH_SA}, automatic initial temperature, "
        "geometric cooling fitted so the last temperature level runs at T0/1000.\n\n"
        "## Road-network scenarios (Marrakech)\n" + markdown_table(demo_report) +
        "\n\n## Scaling on synthetic asymmetric instances\n" + markdown_table(scaling_report) +
        f"\n\n## Study: SA neighbourhood × cooling schedule ({sensitivity['instance']}, "
        f"{sensitivity['n_employees']} employees, {len(sensitivity['seeds'])} seeds)\n\n" + "\n".join(sens) +
        "\n\n## Notes\n\n" + "\n".join(f"- {x}" for x in demo_report["notes"]) + "\n",
        encoding="utf-8")
    log(f"wrote {docs}")


if __name__ == "__main__":
    main()
