"""Build the reproducible offline demonstration.

    python scripts/build_demo.py            # presets + prepared matrices + story bundle + benchmarks
    python scripts/build_demo.py --quick    # fewer benchmark seeds (for CI)

Everything is derived from the bundled OSM road graph and fixed seeds, so
re-running produces the same scenario, matrix and GA history (runtimes differ).
Outputs:
    data/scenarios/*.scenario.json          preset scenarios (fictional employees)
    data/matrix_cache/matrix_*.json         prepared road matrices + leg geometries
    data/benchmarks/*.json                  benchmark reports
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
from routelab.optimization import (  # noqa: E402
    GAConfig,
    GeneticAlgorithm,
    NearestNeighbor,
    NearestNeighborTwoOpt,
    held_karp,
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


def build_bundle(service: ScenarioService, demo_report: dict, scaling_report: dict) -> dict:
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

    # geometry of every distinct best-so-far chromosome (chapter 8 replay)
    best_geoms = {}
    for s in improvements:
        key = ",".join(map(str, s.best_so_far_genes))
        if key not in best_geoms:
            best_geoms[key] = geometry_dict(prepared, s.best_so_far_genes)

    nn = NearestNeighbor().optimize(m)
    nn2 = NearestNeighborTwoOpt().optimize(m)

    legs = {f"{a},{b}": polyline.encode(geom.leg(a, b)) for a in range(n + 2) for b in range(n + 2) if a != b}
    bundle = {
        "format": "routelab.story-bundle/1",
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
        "baselines": {
            "nearest_neighbor": geometry_dict(prepared, nn.best_genes),
            "nearest_neighbor_2opt": geometry_dict(prepared, nn2.best_genes),
        },
        "race": {
            "speed_kmh": prepared.scenario.bus.average_speed_kmh,
            "random": geometry_dict(prepared, random_genes),
            "ga": geometry_dict(prepared, res.best_genes),
        },
        "benchmark": demo_report,
        "scaling": scaling_report,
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
    if args.bundle_only:
        demo_report = json.loads((settings.benchmarks_dir / "marrakech_scenarios.json").read_text(encoding="utf-8"))
        scaling_report = json.loads((settings.benchmarks_dir / "scaling_synthetic.json").read_text(encoding="utf-8"))
        write_bundle(service, settings, demo_report, scaling_report)
        return
    ga_cfg = {k: v for k, v in DEMO_GA.__dict__.items() if k in (
        "population_size", "tournament_size", "crossover_rate", "mutation_rate", "mutation_operator", "elite_count")}

    # benchmark 1: road-network instances (identical matrices for every algorithm)
    road_instances = []
    for sid, *_ in PRESETS:
        p = service.prepare(sid, "road")
        road_instances.append(BenchmarkInstance(sid, p.matrix, "scenario", p.computation.computed_seconds,
                                                p.scenario.description))
    demo_cfg = BenchmarkConfig(seeds=seeds, evaluation_budget=25_000, ga=ga_cfg)
    log("benchmark: road scenarios ...")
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
                                                     evaluation_budget=25_000, ga=ga_cfg)).run(scaling_instances)
    scaling_report["title"] = "Scaling on synthetic asymmetric instances"

    settings.benchmarks_dir.mkdir(parents=True, exist_ok=True)
    (settings.benchmarks_dir / "marrakech_scenarios.json").write_text(json.dumps(demo_report), encoding="utf-8")
    (settings.benchmarks_dir / "scaling_synthetic.json").write_text(json.dumps(scaling_report), encoding="utf-8")

    # exact check on the small scenario
    small = service.prepare("marrakech-small", "road").matrix
    hk_genes, hk_val = held_karp(small)
    log(f"marrakech-small exact optimum {hk_val:.1f} m")

    write_bundle(service, settings, demo_report, scaling_report)
    write_docs(demo_report, scaling_report, demo_cfg, seeds, ga_cfg)


def write_bundle(service, settings, demo_report, scaling_report) -> None:
    bundle = build_bundle(service, demo_report, scaling_report)
    out = settings.data_dir / "demo" / "story_bundle.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(bundle, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    log(f"story bundle: {out} ({out.stat().st_size / 1e6:.2f} MB)")
    fe = ROOT.parent / "frontend" / "public" / "demo"
    fe.mkdir(parents=True, exist_ok=True)
    shutil.copy(out, fe / "story_bundle.json")


def write_docs(demo_report, scaling_report, demo_cfg, seeds, ga_cfg) -> None:
    docs = ROOT.parent / "docs" / "benchmarks.md"
    env = demo_report["environment"]
    docs.write_text(
        "# Benchmark results\n\n"
        "_Generated by `backend/scripts/build_demo.py` — do not edit by hand._\n\n"
        f"Environment: Python {env['python']}, NumPy {env['numpy']}, {env['platform']}, {env['processor']} "
        f"({env['timestamp_utc']}).\n\n"
        f"Evaluation budget for stochastic algorithms: {demo_cfg.evaluation_budget:,} route evaluations; "
        f"seeds {seeds[0]}–{seeds[-1]}. GA: {ga_cfg}.\n\n"
        "Deterministic algorithms are run 3 times (identical quality) to average runtime.\n\n"
        "## Road-network scenarios (Marrakech)\n" + markdown_table(demo_report) +
        "\n\n## Scaling on synthetic asymmetric instances\n" + markdown_table(scaling_report) +
        "\n\n## Notes\n\n" + "\n".join(f"- {x}" for x in demo_report["notes"]) + "\n",
        encoding="utf-8")
    log(f"wrote {docs}")


if __name__ == "__main__":
    main()
