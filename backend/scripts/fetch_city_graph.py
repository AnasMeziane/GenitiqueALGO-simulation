"""Download one city's drivable road graph from OpenStreetMap and bundle it for offline use.

This is the only script that contacts the Overpass API. It makes a single request for the
bounding box listed in data/cities.json (OSMnx caches the HTTP response), saves the graph as
GraphML under data/graphs/ and records it in cities.json. Run it once per city, never in a loop.

    python scripts/fetch_city_graph.py casablanca --yes

The data is © OpenStreetMap contributors, available under the ODbL; keep the attribution.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from routelab.config import get_settings  # noqa: E402
from routelab.distance import RoadNetwork  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("city", help="a key of data/cities.json, e.g. marrakech")
    ap.add_argument("--yes", action="store_true", help="confirm the one-off Overpass download")
    args = ap.parse_args()

    settings = get_settings()
    cities_file = settings.data_dir / "cities.json"
    cities = json.loads(cities_file.read_text(encoding="utf8"))
    if args.city not in cities:
        sys.exit(f"unknown city {args.city!r}; known: {', '.join(cities)}")
    cfg = cities[args.city]
    if not args.yes:
        sys.exit(f"this downloads the road network of {cfg['name']} (bbox {cfg['bbox']}) from OpenStreetMap once; re-run with --yes")

    download_dir = settings.graphs_dir / "downloaded"
    net = RoadNetwork.from_bbox(tuple(cfg["bbox"]), cache_dir=download_dir, allow_download=True, name=args.city)
    target = settings.graphs_dir / f"{args.city}.graphml"
    west, south, east, north = cfg["bbox"]
    key = f"{west:.4f}_{south:.4f}_{east:.4f}_{north:.4f}".replace("-", "m")  # same naming as RoadNetwork.from_bbox
    cached = download_dir / f"bbox_{key}.graphml"
    shutil.copyfile(cached, target)
    cfg["graph"] = target.relative_to(settings.data_dir).as_posix()
    cities_file.write_text(json.dumps(cities, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
    print(f"saved {target} ({net.graph.number_of_nodes()} nodes, {net.graph.number_of_edges()} edges); cities.json updated")


if __name__ == "__main__":
    main()
