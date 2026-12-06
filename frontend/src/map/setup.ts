// MapLibre v6 locates its web worker next to its own module URL, which breaks when a
// bundler relocates the module. Point it explicitly at the (self-contained) worker bundle.
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

setWorkerUrl(workerUrl);
