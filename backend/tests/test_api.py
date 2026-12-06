import shutil
import time

import pytest
from fastapi.testclient import TestClient

from routelab.api.app import create_app
from routelab.config import DATA_DIR, Settings


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    """App on a private copy of the data directory: tests never write into the real cache."""
    data = tmp_path_factory.mktemp("data")
    shutil.copy(DATA_DIR / "cities.json", data / "cities.json")
    for sub in ("graphs", "scenarios", "matrix_cache", "demo", "benchmarks"):
        if (DATA_DIR / sub).exists():
            shutil.copytree(DATA_DIR / sub, data / sub, ignore=shutil.ignore_patterns("downloaded"))
    with TestClient(create_app(Settings(data_dir=data))) as c:
        yield c


def wait(client, url, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = client.get(url).json()
        if j["status"] in ("completed", "failed", "cancelled"):
            return j
        time.sleep(0.1)
    raise TimeoutError(url)


def test_health_and_presets(client):
    assert client.get("/api/health").json()["status"] == "ok"
    ids = {s["id"] for s in client.get("/api/scenarios").json()}
    assert {"marrakech-demo", "marrakech-small"} <= ids


def test_unknown_scenario_404(client):
    r = client.get("/api/scenarios/nope")
    assert r.status_code == 404 and r.json()["error"] == "not_found"


def test_scenario_validation_errors(client):
    r = client.post("/api/scenarios", json={"station": {"lat": 100, "lon": 0}, "company": {"lat": 0, "lon": 0},
                                            "employees": [{"name": "A", "pickup": {"lat": 0, "lon": 0}}]})
    assert r.status_code == 422
    r = client.post("/api/scenarios", json={"station": {"lat": 31.6, "lon": -8}, "company": {"lat": 31.6, "lon": -8},
                                            "employees": []})
    assert r.status_code == 422


def test_create_prepare_run_route_consistency(client):
    pts = client.post("/api/scenarios/random-points", json={"count": 5, "seed": 3}).json()["points"]
    sc = client.post("/api/scenarios", json={
        "name": "test", "station": {"lat": 31.6349, "lon": -7.9998}, "company": {"lat": 31.6217, "lon": -8.0127},
        "employees": [{"name": f"P{k}", "pickup": p} for k, p in enumerate(pts)]}).json()
    prep = client.post(f"/api/scenarios/{sc['id']}/prepare", json={"provider": "road"}).json()
    assert prep["n_employees"] == 5 and len(prep["snapped"]) == 7
    job = client.post("/api/optimization/run", json={"scenario_id": sc["id"], "seed": 1,
                                                     "ga": {"population_size": 20, "generations": 15}}).json()
    done = wait(client, f"/api/optimization/{job['id']}")
    assert done["status"] == "completed"
    best = done["result"]
    route = client.get(f"/api/optimization/{job['id']}/route").json()
    assert route["genes"] == best["best_genes"]
    assert route["distance_m"] == pytest.approx(best["best_distance_m"], abs=0.01)
    assert route["sequence"] == [0, *best["best_genes"], 6]
    hist = client.get(f"/api/optimization/{job['id']}/history").json()
    assert hist["generations"] == 16
    assert hist["snapshots"][-1]["best_so_far_genes"] == best["best_genes"]
    g5 = client.get(f"/api/optimization/{job['id']}/route", params={"generation": 5}).json()
    assert g5["genes"] == hist["snapshots"][5]["best_so_far_genes"]
    reps = client.get(f"/api/optimization/{job['id']}/reproductions", params={"generation": 0}).json()
    assert len(reps["reproductions"]) == 1
    csv_text = client.get(f"/api/optimization/{job['id']}/export", params={"format": "csv"}).text
    assert csv_text.count("\n") == 1 + 7


def test_websocket_stream(client):
    job = client.post("/api/optimization/run", json={"scenario_id": "marrakech-small", "seed": 2,
                                                     "ga": {"population_size": 20, "generations": 10}}).json()
    types = []
    gens = []
    with client.websocket_connect(f"/api/optimization/{job['id']}/stream") as ws:
        while True:
            m = ws.receive_json()
            types.append(m["type"])
            if m["type"] == "generation":
                gens.append(m["snapshot"]["generation"])
            if m["type"] == "status":
                break
    assert gens == list(range(11))
    assert "completed" in types and "improved" in types


def test_cancel_long_run(client):
    job = client.post("/api/optimization/run", json={"scenario_id": "marrakech-demo", "seed": 2,
                                                     "ga": {"population_size": 200, "generations": 2000}}).json()
    time.sleep(0.5)
    client.post(f"/api/optimization/{job['id']}/cancel")
    done = wait(client, f"/api/optimization/{job['id']}")
    assert done["status"] == "cancelled"


def test_invalid_ga_config(client):
    r = client.post("/api/optimization/run", json={"scenario_id": "marrakech-small",
                                                   "ga": {"population_size": 10, "tournament_size": 20}})
    assert r.status_code == 422
    r = client.post("/api/optimization/run", json={"scenario_id": "marrakech-small", "ga": {"bogus": 1}})
    assert r.status_code == 422


def test_crossover_lab(client):
    r = client.post("/api/lab/crossover", json={"scenario_id": "marrakech-small", "parent1": [1, 2, 3, 4, 5, 6, 7, 8],
                                               "parent2": [8, 7, 6, 5, 4, 3, 2, 1], "cut_start": 2, "cut_end": 5}).json()
    c1 = r["trace"]["child1"]["genes"]
    assert sorted(c1) == list(range(1, 9)) and c1[2:6] == [3, 4, 5, 6]
    assert set(r["distances_m"]) == {"parent1", "parent2", "child1", "child2"}
    bad = client.post("/api/lab/crossover", json={"parent1": [1, 2, 2], "parent2": [1, 2, 3], "cut_start": 0,
                                                  "cut_end": 1})
    assert bad.status_code == 422


def test_mutation_lab(client):
    r = client.post("/api/lab/mutation", json={"scenario_id": "marrakech-small", "genes": [1, 2, 3, 4, 5, 6, 7, 8],
                                              "operator": "inversion", "positions": [1, 4]}).json()
    assert r["mutation"]["after"] == [1, 5, 4, 3, 2, 6, 7, 8]
    assert r["distance_before_m"] > 0 and r["distance_after_m"] > 0


def test_benchmark_job(client):
    job = client.post("/api/benchmarks/run", json={"instances": [{"synthetic_size": 6}], "seeds": [0, 1],
                                                  "evaluation_budget": 500,
                                                  "algorithms": ["nearest_neighbor", "genetic", "brute_force"]}).json()
    done = wait(client, f"/api/benchmarks/{job['id']}")
    assert done["status"] == "completed"
    assert {a["algorithm"] for a in done["report"]["aggregates"]} == {"nearest_neighbor", "genetic", "brute_force"}
    saved = client.get("/api/benchmarks").json()["saved"]
    if saved:
        assert client.get(f"/api/benchmarks/{saved[0]['id']}").json()["report"]["runs"]


def test_off_road_location_rejected(client):
    sc = client.post("/api/scenarios", json={
        "station": {"lat": 31.6349, "lon": -7.9998}, "company": {"lat": 31.6217, "lon": -8.0127},
        "employees": [{"name": "Far", "pickup": {"lat": 31.6349, "lon": -7.9600}}]}).json()
    r = client.post(f"/api/scenarios/{sc['id']}/prepare", json={"provider": "road"})
    assert r.status_code in (422, 503)  # off the bundled graph and downloads disabled -> clear error
    assert "error" in r.json()


def test_point_outside_offline_map_is_named(client):
    """Regression: a station placed just west of the bundled Marrakech graph gave a bare 'Failed'."""
    sc = client.post("/api/scenarios", json={
        "station": {"lat": 31.6345, "lon": -8.0426, "label": "Station"}, "company": {"lat": 31.6217, "lon": -8.0127},
        "employees": [{"name": "Sara I.", "pickup": {"lat": 31.6398, "lon": -8.0300}}]}).json()
    r = client.post(f"/api/scenarios/{sc['id']}/prepare", json={"provider": "road"})
    assert r.status_code == 422
    body = r.json()
    assert body["error"] == "outside_coverage"
    assert [o["label"] for o in body["outside"]] == ["Station"]
    assert len(body["bounds"]) == 4 and "dashed area" in body["detail"]
    # the same scenario still works with straight-line distances
    assert client.post(f"/api/scenarios/{sc['id']}/prepare", json={"provider": "euclidean"}).status_code == 200


def test_demo_bundle_served(client):
    r = client.get("/api/demo/bundle")
    if r.status_code == 404:
        pytest.skip("bundle not built")
    b = r.json()
    assert b["format"] == "routelab.story-bundle/1"
    # the race uses the GA's actual best chromosome
    assert b["race"]["ga"]["genes"] == b["ga"]["summary"]["best_genes"]
