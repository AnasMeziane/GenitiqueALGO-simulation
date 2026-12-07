import { Building2, Bus, ChevronDown, Dices, Download, Hand, Loader2, MapPin, Play, Square, Trash2, Upload, UserPlus, X } from "lucide-react";
import type { Map as MLMap, MapMouseEvent } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Stat } from "../components/Counter";
import { PlaybackBar } from "../components/PlaybackBar";
import { api, ApiError, type AlgorithmId, type GAConfigIn, type JobInfo, type PrepareResult, type SAConfigIn, type StreamMessage } from "../lib/api";
import { DECISION, heat, temperatureColor, temperatureWord } from "../lib/annealing";
import { boundsOf } from "../lib/geo";
import { ALG_COLOR, ALG_LABEL, duration, km, pct } from "../lib/format";
import { startAnimationLoop } from "../lib/playback";
import { shapeFromDTO, type RouteShape } from "../lib/routeGeometry";
import type { AnnealingSnapshot, GenerationSnapshot, LonLat, RouteGeometryDTO, TemperatureCalibration } from "../lib/types";
import { clearLayer, setLine } from "../map/layers";
import { MapCanvas } from "../map/MapCanvas";
import { createMarker, type PlaceMarker } from "../map/markers";
import { COLORS, TILE_URL, type BaseMode } from "../map/style";
import { animationSpeedKmh } from "../story/context";
import { VehicleAnimator, type VehicleProgress } from "../map/VehicleAnimator";

type Tool = "select" | "station" | "company" | "employee";
interface Emp { id: string; name: string; lat: number; lon: number }
interface Cities { [id: string]: { name: string; center: [number, number]; zoom: number; offline: boolean; default_station: { lat: number; lon: number; label: string }; default_company: { lat: number; lon: number; label: string } } }

const DEFAULT_GA: GAConfigIn = { population_size: 100, generations: 250, tournament_size: 3, crossover_rate: 0.9, mutation_rate: 0.3, mutation_operator: "inversion", elite_count: 2, stagnation_limit: null, record_reproductions_per_generation: 1 };
const DEFAULT_SA: SAConfigIn = { initial_temperature: null, initial_acceptance: 0.8, final_temperature_ratio: 0.001, cooling_schedule: "geometric", iterations_per_temperature: 100, max_iterations: 25_000, stagnation_limit: null, neighborhood: "swap" };
let empCounter = 0;
const newId = () => `u${Date.now().toString(36)}${(empCounter++).toString(36)}`;

/** Map padding that keeps framed routes clear of the left (editor) and right (results) panels. */
const SIDE_PADDING = { top: 70, bottom: 120, left: 380, right: 390 };

export function SandboxMode() {
  const [map, setMap] = useState<MLMap | null>(null);
  const [base, setBase] = useState<BaseMode>(TILE_URL ? "tiles" : "roads");
  const [cities, setCities] = useState<Cities | null>(null);
  const [city, setCity] = useState("marrakech");
  const [roads, setRoads] = useState<string[] | null>(null);
  /** [west, south, east, north] of the offline road graph: road distances exist only inside it. */
  const [coverage, setCoverage] = useState<[number, number, number, number] | null>(null);
  const [presets, setPresets] = useState<{ id: string; name: string; city: string }[]>([]);
  const [station, setStation] = useState<LonLat | null>(null);
  const [company, setCompany] = useState<LonLat | null>(null);
  const [emps, setEmps] = useState<Emp[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [ga, setGa] = useState<GAConfigIn>(DEFAULT_GA);
  const [algorithm, setAlgorithm] = useState<AlgorithmId>("genetic");
  const [sa, setSa] = useState<SAConfigIn>(DEFAULT_SA);
  const [seed, setSeed] = useState<number | null>(42);
  const [provider, setProvider] = useState<"road" | "euclidean">("road");
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  // run state
  const [phase, setPhase] = useState<"idle" | "preparing" | "running" | "done" | "cancelled" | "failed">("idle");
  const [prep, setPrep] = useState<PrepareResult | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const [snaps, setSnaps] = useState<GenerationSnapshot[]>([]);
  const [levels, setLevels] = useState<AnnealingSnapshot[]>([]);
  const [calibration, setCalibration] = useState<TemperatureCalibration | null>(null);
  const [runAlg, setRunAlg] = useState<AlgorithmId>("genetic");
  const [replayWhich, setReplayWhich] = useState<"best_so_far" | "current">("best_so_far");
  const [route, setRoute] = useState<RouteGeometryDTO | null>(null);
  const [replayGen, setReplayGen] = useState<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const routeReq = useRef<{ inflight: boolean; pending: number[] | null }>({ inflight: false, pending: null });

  // ------------------------------------------------------------------ bootstrap
  // Health is re-checked every few seconds while the backend is unreachable, so starting the
  // API after the page (or restarting it) does not leave the sandbox stuck offline.
  useEffect(() => {
    if (online) return;
    let stop = false;
    const check = () =>
      api.health().then(() => { if (!stop) setOnline(true); }).catch(() => { if (!stop) setOnline(false); });
    void check();
    const id = window.setInterval(check, 3000);
    return () => { stop = true; clearInterval(id); };
  }, [online]);
  useEffect(() => {
    if (!online) return;
    api.cities().then(setCities).catch(() => undefined);
    api.scenarios().then((s) => setPresets(s.filter((x) => x.n_employees > 0))).catch(() => undefined);
  }, [online]);
  useEffect(() => {
    setRoads(null);
    setCoverage(null);
    if (!online) return;
    api.cityRoads(city)
      .then((r) => { setRoads(r.roads); setCoverage(r.bounds.length === 4 ? (r.bounds as [number, number, number, number]) : null); })
      .catch(() => setRoads(null));
  }, [city, online]);
  useEffect(() => {
    if (!map || !cities?.[city]) return;
    map.flyTo({ center: cities[city].center, zoom: cities[city].zoom, duration: 1200 });
  }, [map, city, cities]);

  const resetRun = useCallback(() => {
    wsRef.current?.close();
    setPhase("idle");
    setJob(null);
    setSnaps([]);
    setLevels([]);
    setCalibration(null);
    setRoute(null);
    setReplayGen(null);
    setPrep(null);
    if (map) clearLayer(map, "sb-route");
  }, [map]);

  // ------------------------------------------------------------------ offline coverage
  const inside = useCallback((p: LonLat) => {
    if (!coverage) return true; // unknown coverage: let the backend decide
    const [w, s, e, n] = coverage;
    return p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n;
  }, [coverage]);
  const outsideMsg = "This point is outside the offline road map (dashed area): road distances cannot be computed there. Place it inside the dashed rectangle.";
  useEffect(() => {
    if (!map) return;
    if (!coverage) { clearLayer(map, "sb-coverage"); return; }
    const [w, s, e, n] = coverage;
    setLine(map, "sb-coverage", [[w, s], [e, s], [e, n], [w, n], [w, s]], { "line-color": "#facc15", "line-width": 1.5, "line-opacity": 0.7, "line-dasharray": [3, 3] });
  }, [map, coverage]);

  // ------------------------------------------------------------------ markers (rebuilt from state; cheap for <= 60 points)
  const markersRef = useRef<PlaceMarker[]>([]);
  useEffect(() => {
    if (!map) return;
    markersRef.current.forEach((m) => m.marker.remove());
    const ms: PlaceMarker[] = [];
    const editable = tool === "select";
    if (station) {
      const m = createMarker(map, "station", station, { draggable: editable, label: "Start", title: "Bus station" });
      m.marker.on("dragend", () => {
        const p = m.marker.getLngLat();
        if (!inside([p.lng, p.lat])) { m.marker.setLngLat(station); setError(outsideMsg); return; }
        setError(null); setStation([p.lng, p.lat]); resetRun();
      });
      ms.push(m);
    }
    if (company) {
      const m = createMarker(map, "company", company, { draggable: editable, label: "Company", title: "Company" });
      m.marker.on("dragend", () => {
        const p = m.marker.getLngLat();
        if (!inside([p.lng, p.lat])) { m.marker.setLngLat(company); setError(outsideMsg); return; }
        setError(null); setCompany([p.lng, p.lat]); resetRun();
      });
      ms.push(m);
    }
    emps.forEach((e, k) => {
      const m = createMarker(map, "employee", [e.lon, e.lat], { draggable: editable, label: String(k + 1), index: k + 1, title: `${e.name} — drag to move, right-click to delete` });
      m.el.classList.toggle("rl-editable", editable);
      m.marker.on("dragend", () => {
        const p = m.marker.getLngLat();
        if (!inside([p.lng, p.lat])) { m.marker.setLngLat([e.lon, e.lat]); setError(outsideMsg); return; }
        setError(null);
        setEmps((list) => list.map((x) => (x.id === e.id ? { ...x, lat: p.lat, lon: p.lng } : x)));
        resetRun();
      });
      m.el.addEventListener("contextmenu", (ev) => { ev.preventDefault(); setEmps((list) => list.filter((x) => x.id !== e.id)); resetRun(); });
      ms.push(m);
    });
    markersRef.current = ms;
  }, [map, station, company, emps, tool, resetRun, inside]);
  useEffect(() => () => markersRef.current.forEach((m) => m.marker.remove()), []);

  // ------------------------------------------------------------------ map clicks
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapMouseEvent) => {
      const p: LonLat = [e.lngLat.lng, e.lngLat.lat];
      if (tool !== "select" && !inside(p)) { setError(outsideMsg); return; }
      if (tool !== "select") setError(null);
      if (tool === "station") { setStation(p); setTool("select"); }
      else if (tool === "company") { setCompany(p); setTool("select"); }
      else if (tool === "employee") setEmps((l) => [...l, { id: newId(), name: `Employee ${l.length + 1}`, lat: p[1], lon: p[0] }]);
      else return;
      resetRun();
    };
    map.on("click", onClick);
    map.getCanvas().style.cursor = tool === "select" ? "" : "crosshair";
    return () => { map.off("click", onClick); };
  }, [map, tool, resetRun, inside]);

  // ------------------------------------------------------------------ scenario actions
  async function loadPreset(id: string) {
    try {
      const s = await api.scenario(id);
      resetRun();
      setCity(s.city);
      setStation([s.station.lon, s.station.lat]);
      setCompany([s.company.lon, s.company.lat]);
      setEmps(s.employees.map((e) => ({ id: e.id, name: e.name, lat: e.pickup.lat, lon: e.pickup.lon })));
      map?.fitBounds(boundsOf([[s.station.lon, s.station.lat], [s.company.lon, s.company.lat], ...s.employees.map((e) => [e.pickup.lon, e.pickup.lat] as LonLat)]), { padding: SIDE_PADDING, duration: 1000 });
    } catch (e) { setError((e as Error).message); }
  }

  async function randomEmployees(n: number) {
    setError(null);
    try {
      const exclude = [station, company].filter(Boolean).map((p) => ({ lon: p![0], lat: p![1] }));
      const r = await api.randomPoints(city, n, null, exclude);
      const c = cities?.[city];
      if (!station && c) setStation([c.default_station.lon, c.default_station.lat]);
      if (!company && c) setCompany([c.default_company.lon, c.default_company.lat]);
      setEmps((l) => [...l, ...r.points.map((p, k) => ({ id: newId(), name: `Employee ${l.length + k + 1}`, lat: p.lat, lon: p.lon }))]);
      resetRun();
    } catch (e) { setError((e as Error).message); }
  }

  function importCoords() {
    const added: Emp[] = [];
    const bad: number[] = [];
    importText.split(/\r?\n/).forEach((line, i) => {
      const t = line.trim();
      if (!t || t.startsWith("#")) return;
      const [a, b, ...rest] = t.split(/[,;\t]/).map((x) => x.trim());
      const lat = Number(a);
      const lon = Number(b);
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return bad.push(i + 1);
      added.push({ id: newId(), name: rest.join(" ") || `Employee ${emps.length + added.length + 1}`, lat, lon });
    });
    if (bad.length) setError(`Could not parse line(s) ${bad.join(", ")} — expected "lat, lon[, name]".`);
    else setError(null);
    if (added.length) { setEmps((l) => [...l, ...added]); setShowImport(false); setImportText(""); resetRun(); }
  }

  // ------------------------------------------------------------------ run
  const requestRoute = useCallback((sid: string, genes: number[]) => {
    const q = routeReq.current;
    if (q.inflight) { q.pending = genes; return; }
    q.inflight = true;
    api.routeGeometry(sid, provider, genes).then(setRoute).catch(() => undefined).finally(() => {
      q.inflight = false;
      if (q.pending) { const g = q.pending; q.pending = null; requestRoute(sid, g); }
    });
  }, [provider]);

  async function run() {
    if (!station || !company || emps.length < 1) { setError("Place a station, a company and at least one employee."); return; }
    if (provider === "road") {
      const off = [
        ...(inside(station) ? [] : ["the station"]),
        ...(inside(company) ? [] : ["the company"]),
        ...emps.flatMap((e, k) => (inside([e.lon, e.lat]) ? [] : [`#${k + 1} ${e.name}`])),
      ];
      if (off.length) {
        setError(`Outside the offline road map (dashed area): ${off.join(", ")}. Drag ${off.length > 1 ? "them" : "it"} inside the dashed rectangle, or switch Advanced → Distances to "straight line".`);
        return;
      }
    }
    resetRun();
    setError(null);
    setPhase("preparing");
    try {
      const sc = await api.createScenario({
        name: "Sandbox scenario", city,
        station: { lat: station[1], lon: station[0], label: "Station" },
        company: { lat: company[1], lon: company[0], label: "Company" },
        employees: emps.map((e) => ({ name: e.name, pickup: { lat: e.lat, lon: e.lon } })),
      });
      setScenarioId(sc.id);
      const p = await api.prepare(sc.id, provider);
      setPrep(p);
      setPhase("running");
      const j = await api.runOptimization({ scenario_id: sc.id, provider, algorithm, seed, ga, sa });
      setRunAlg(algorithm);
      setJob(j);
      const ws = new WebSocket(api.streamUrl(j.id));
      wsRef.current = ws;
      const buffer: GenerationSnapshot[] = [];
      const levelBuffer: AnnealingSnapshot[] = [];
      let flush = 0;
      let finished = false;
      const finish = (m: JobInfo) => {
        if (finished) return;
        finished = true;
        setJob(m);
        setPhase(m.status === "completed" ? "done" : m.status === "cancelled" ? "cancelled" : "failed");
        if (m.status === "failed") setError(m.error ?? "optimization failed");
        if (m.status === "completed") api.optimizationRoute(m.id).then(setRoute).catch(() => undefined);
        api.history(m.id).then((h) => {
          if (h.kind === "annealing") { setLevels(h.snapshots); setCalibration(h.calibration); }
          else setSnaps(h.snapshots);
        }).catch(() => undefined);
      };
      // Fallback when the live stream is unavailable (e.g. a proxy without WebSocket upgrade):
      // poll the job status and load the full history once it ends. The run itself is unaffected.
      const poll = async () => {
        while (!finished && wsRef.current === ws) {
          try {
            const st = await api.optimization(j.id);
            if (st.status === "completed" || st.status === "cancelled" || st.status === "failed") { finish(st); return; }
            setJob((jj) => (jj ? { ...jj, progress: st.progress, message: st.message } : jj));
          } catch {
            /* transient: keep polling */
          }
          await new Promise((r) => window.setTimeout(r, 700));
        }
      };
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data) as StreamMessage;
        if (m.type === "generation") {
          buffer.push(m.snapshot);
          if (!flush) flush = window.setTimeout(() => { flush = 0; setSnaps((s) => [...s, ...buffer.splice(0)]); }, 120);
        } else if (m.type === "level") {
          levelBuffer.push(m.snapshot);
          if (!flush) flush = window.setTimeout(() => { flush = 0; setLevels((s) => [...s, ...levelBuffer.splice(0)]); }, 120);
        } else if (m.type === "improved") requestRoute(sc.id, m.genes);
        else if (m.type === "status") finish(m);
        else if (m.type === "progress") setJob((jj) => (jj ? { ...jj, progress: m.progress, message: m.message } : jj));
      };
      ws.onerror = () => {
        if (finished) return;
        setError("Live stream unavailable — following the run by polling instead (no live chart until it ends).");
        void poll();
      };
    } catch (e) {
      setPhase("failed");
      const err = e as ApiError;
      const off = (err.body as { offenders?: { index: number; snap_distance_m: number }[] })?.offenders;
      setError(off ? `${err.message}. Move those points closer to a road.` : err.message);
    }
  }

  async function cancel() {
    if (job) await api.cancelOptimization(job.id).catch(() => undefined);
  }

  // replay a past generation's best-so-far route (backend returns the actual chromosome geometry)
  useEffect(() => {
    if (replayGen === null || !job || phase !== "done") return;
    const id = window.setTimeout(() => api.optimizationRoute(job.id, replayGen, replayWhich).then(setRoute).catch(() => undefined), 60);
    return () => clearTimeout(id);
  }, [replayGen, job, phase, replayWhich]);

  // draw route
  const shape: RouteShape | null = useMemo(() => (route ? shapeFromDTO(route) : null), [route]);
  useEffect(() => {
    if (!map) return;
    if (!shape) return clearLayer(map, "sb-route");
    const color = phase === "done" ? (replayWhich === "current" && runAlg === "simulated_annealing" ? ALG_COLOR.simulated_annealing : COLORS.improved) : runAlg === "simulated_annealing" ? ALG_COLOR.simulated_annealing : COLORS.route;
    setLine(map, "sb-route", shape.coords, { "line-color": color, "line-width": 3.5, "line-opacity": 0.9 }, { glow: color });
    const order = new Map(route!.genes.map((g, k) => [g, k + 1]));
    markersRef.current.forEach((m) => {
      if (m.kind === "employee") { const s = m.el.querySelector("span"); if (s) s.textContent = String(order.get(m.index) ?? m.index); }
    });
  }, [map, shape, phase, route, replayWhich, runAlg]);

  const isSA = runAlg === "simulated_annealing";
  const last = snaps[snaps.length - 1];
  const lastLevel = levels[levels.length - 1];
  const chart = useMemo(
    () => (isSA ? levels.map((s) => ({ g: s.level, best: s.best_so_far_distance / 1000, mean: s.current_distance / 1000 })) : snaps.map((s) => ({ g: s.generation, best: s.best_so_far_distance / 1000, mean: s.mean_distance / 1000 }))),
    [snaps, levels, isSA],
  );
  const steps = isSA ? levels.length : snaps.length;
  const t0 = calibration?.initial_temperature ?? levels[0]?.temperature ?? 1;
  const tMin = calibration?.min_temperature ?? (levels.length ? levels[levels.length - 1].temperature : 0.001);
  const busy = phase === "preparing" || phase === "running";

  return (
    <div className="relative h-full w-full">
      <MapCanvas center={[-8.005, 31.632]} zoom={13.3} roads={roads} mode={base} onReady={setMap} onTileError={() => setBase("roads")} />

      {/* left panel */}
      <div className="absolute bottom-4 left-4 top-4 flex w-[340px] flex-col gap-3 overflow-y-auto pr-1">
        <div className="panel p-4">
          <div className="flex items-center justify-between">
            <div className="label">Scenario</div>
            {online === false && <span className="text-[11px] text-bad">backend offline</span>}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select className="field" value={city} onChange={(e) => { setCity(e.target.value); resetRun(); }} aria-label="City">
              {cities ? Object.entries(cities).map(([id, c]) => <option key={id} value={id}>{c.name}{c.offline ? "" : " (needs download)"}</option>) : <option value="marrakech">Marrakech, Morocco</option>}
            </select>
            <select className="field" value="" onChange={(e) => e.target.value && loadPreset(e.target.value)} aria-label="Load preset scenario">
              <option value="">Load preset…</option>
              {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="mt-3 grid grid-cols-4 gap-1" role="toolbar" aria-label="Map tools">
            {([["select", Hand, "Move"], ["station", Bus, "Station"], ["company", Building2, "Company"], ["employee", UserPlus, "Employee"]] as const).map(([t, Icon, l]) => (
              <button key={t} className={`btn flex-col !gap-1 !px-1 !py-2 !text-[11px] ${tool === t ? "btn-active" : ""}`} onClick={() => setTool(t)} aria-pressed={tool === t}>
                <Icon size={16} /> {l}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-ink-400">
            {tool === "select" ? "Drag markers to move them; right-click an employee to delete it." : tool === "employee" ? "Click the map to add pickup points." : `Click the map to place the ${tool}.`}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            <button className="btn" onClick={() => randomEmployees(10)} disabled={!online}><Dices size={14} /> +10 on roads</button>
            <button className="btn" onClick={() => setShowImport((v) => !v)}><Upload size={14} /> Import</button>
            <button className="btn" onClick={() => { setEmps([]); resetRun(); }} disabled={!emps.length}><Trash2 size={14} /> Clear</button>
          </div>
          {showImport && (
            <div className="mt-2">
              <textarea className="field h-24 font-mono text-[11px]" placeholder={"31.6295, -8.0080, Amina B.\n31.6402, -7.9921"} value={importText} onChange={(e) => setImportText(e.target.value)} aria-label="Coordinates to import" />
              <button className="btn btn-primary mt-1" onClick={importCoords}>Add points</button>
            </div>
          )}
          <div className="mt-3 max-h-40 space-y-0.5 overflow-y-auto text-xs">
            {emps.map((e, k) => (
              <div key={e.id} className="group flex items-center gap-2 rounded px-1 py-0.5 hover:bg-ink-700/50">
                <span className="w-5 text-right text-ink-400 tabular">{k + 1}</span>
                <input className="min-w-0 grow bg-transparent text-ink-200 outline-none" value={e.name} onChange={(ev) => setEmps((l) => l.map((x) => (x.id === e.id ? { ...x, name: ev.target.value } : x)))} aria-label={`Name of employee ${k + 1}`} />
                <span className="text-[10px] text-ink-400 tabular">{e.lat.toFixed(4)}, {e.lon.toFixed(4)}</span>
                <button className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => { setEmps((l) => l.filter((x) => x.id !== e.id)); resetRun(); }} aria-label={`Delete ${e.name}`}><X size={13} /></button>
              </div>
            ))}
            {!emps.length && <div className="text-ink-400">No employees yet. Use fictional names for public demos.</div>}
          </div>
          <div className="mt-2 text-[11px] text-ink-400">{station ? "✓ station" : "✗ station"} · {company ? "✓ company" : "✗ company"} · {emps.length} employees</div>
        </div>

        <div className="panel p-4">
          <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Optimization algorithm">
            {(["genetic", "simulated_annealing"] as const).map((a) => (
              <button key={a} role="radio" aria-checked={algorithm === a} className={`btn justify-center !text-[11px] ${algorithm === a ? "btn-active" : ""}`} style={algorithm === a ? { borderColor: ALG_COLOR[a] } : undefined} onClick={() => setAlgorithm(a)}>
                <span className="h-2 w-2 rounded-full" style={{ background: ALG_COLOR[a] }} /> {ALG_LABEL[a]}
              </button>
            ))}
          </div>
          {algorithm === "simulated_annealing" && (
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <label>Iterations<input type="number" className="field mt-0.5" min={1} max={2000000} step={1000} value={sa.max_iterations ?? ""} onChange={(e) => setSa({ ...sa, max_iterations: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <label>Moves per temperature<input type="number" className="field mt-0.5" min={1} max={100000} value={sa.iterations_per_temperature} onChange={(e) => setSa({ ...sa, iterations_per_temperature: Number(e.target.value) })} /></label>
              <label>Neighbour move<select className="field mt-0.5" value={sa.neighborhood} onChange={(e) => setSa({ ...sa, neighborhood: e.target.value as SAConfigIn["neighborhood"] })}><option value="swap">swap</option><option value="inversion">inversion</option><option value="insertion">insertion</option><option value="mixed">mixed</option></select></label>
              <label>Seed<input type="number" className="field mt-0.5" value={seed ?? ""} placeholder="random" onChange={(e) => setSeed(e.target.value === "" ? null : Number(e.target.value))} /></label>
            </div>
          )}
          {algorithm === "simulated_annealing" && advanced && (
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <label>Cooling<select className="field mt-0.5" value={sa.cooling_schedule} onChange={(e) => setSa({ ...sa, cooling_schedule: e.target.value as SAConfigIn["cooling_schedule"] })}><option value="geometric">geometric (T×α)</option><option value="linear">linear (T−step)</option></select></label>
              <label>Start temperature (m)<input type="number" className="field mt-0.5" min={0} value={sa.initial_temperature ?? ""} placeholder="automatic" onChange={(e) => setSa({ ...sa, initial_temperature: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <label title="Probability that a typical worsening move is accepted at the start (automatic calibration)">Start acceptance<input type="number" step={0.05} className="field mt-0.5" min={0.05} max={0.99} value={sa.initial_acceptance} onChange={(e) => setSa({ ...sa, initial_acceptance: Number(e.target.value) })} /></label>
              <label title="Final temperature = start temperature × this ratio">T_min / T₀<input type="number" step={0.0005} className="field mt-0.5" min={0.00001} max={0.5} value={sa.final_temperature_ratio} onChange={(e) => setSa({ ...sa, final_temperature_ratio: Number(e.target.value) })} /></label>
              <label>Stop if stuck (moves)<input type="number" className="field mt-0.5" min={1} value={sa.stagnation_limit ?? ""} placeholder="off" onChange={(e) => setSa({ ...sa, stagnation_limit: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <label>Distances<select className="field mt-0.5" value={provider} onChange={(e) => setProvider(e.target.value as "road" | "euclidean")}><option value="road">road network</option><option value="euclidean">straight line (teaching)</option></select></label>
              <p className="col-span-2 text-[11px] leading-snug text-ink-400">Temperatures are in metres, like the route. Leave the start temperature empty to calibrate it from sampled moves; the cooling rate is then fitted so the last level runs at T_min.</p>
            </div>
          )}
          {algorithm === "genetic" && (<>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <label>Generations<input type="number" className="field mt-0.5" min={1} max={2000} value={ga.generations} onChange={(e) => setGa({ ...ga, generations: Number(e.target.value) })} /></label>
            <label>Population<input type="number" className="field mt-0.5" min={4} max={400} value={ga.population_size} onChange={(e) => setGa({ ...ga, population_size: Number(e.target.value) })} /></label>
            <label>Mutation<select className="field mt-0.5" value={ga.mutation_operator} onChange={(e) => setGa({ ...ga, mutation_operator: e.target.value as GAConfigIn["mutation_operator"] })}><option value="inversion">inversion</option><option value="swap">swap</option><option value="insertion">insertion</option></select></label>
            <label>Seed<input type="number" className="field mt-0.5" value={seed ?? ""} placeholder="random" onChange={(e) => setSeed(e.target.value === "" ? null : Number(e.target.value))} /></label>
          </div>
          <button className="mt-2 flex items-center gap-1 text-[11px] text-ink-400 hover:text-ink-200" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced}>
            <ChevronDown size={12} className={advanced ? "rotate-180" : ""} /> Advanced
          </button>
          {advanced && (
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <label>Tournament size<input type="number" className="field mt-0.5" min={1} max={20} value={ga.tournament_size} onChange={(e) => setGa({ ...ga, tournament_size: Number(e.target.value) })} /></label>
              <label>Elites<input type="number" className="field mt-0.5" min={0} max={50} value={ga.elite_count} onChange={(e) => setGa({ ...ga, elite_count: Number(e.target.value) })} /></label>
              <label>Crossover rate<input type="number" step={0.05} className="field mt-0.5" min={0} max={1} value={ga.crossover_rate} onChange={(e) => setGa({ ...ga, crossover_rate: Number(e.target.value) })} /></label>
              <label>Mutation rate<input type="number" step={0.05} className="field mt-0.5" min={0} max={1} value={ga.mutation_rate} onChange={(e) => setGa({ ...ga, mutation_rate: Number(e.target.value) })} /></label>
              <label>Stop if stuck (gens)<input type="number" className="field mt-0.5" min={1} value={ga.stagnation_limit ?? ""} placeholder="off" onChange={(e) => setGa({ ...ga, stagnation_limit: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <label>Distances<select className="field mt-0.5" value={provider} onChange={(e) => setProvider(e.target.value as "road" | "euclidean")}><option value="road">road network</option><option value="euclidean">straight line (teaching)</option></select></label>
            </div>
          )}
          </>)}
          {algorithm === "simulated_annealing" && (
            <button className="mt-2 flex items-center gap-1 text-[11px] text-ink-400 hover:text-ink-200" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced}>
              <ChevronDown size={12} className={advanced ? "rotate-180" : ""} /> Advanced
            </button>
          )}
          {error && <div className="mt-3 rounded-lg border border-bad/40 bg-bad/10 p-2 text-xs text-bad" role="alert">{error}</div>}
          <div className="mt-3 flex gap-2">
            {!busy ? (
              <button className="btn btn-primary grow justify-center" onClick={run} disabled={!online}><Play size={15} /> Optimize</button>
            ) : (
              <button className="btn grow justify-center" onClick={cancel} disabled={phase === "preparing"}><Square size={14} /> Cancel</button>
            )}
          </div>
        </div>
      </div>

      {/* right panel: progress & results */}
      {phase !== "idle" && (
        <div className="absolute right-4 top-4 w-[360px] space-y-3">
          <div className="panel p-4">
            <div className="flex items-center gap-2 text-sm">
              {busy && <Loader2 size={15} className="animate-spin text-route" />}
              <span className="font-semibold text-white">
                {phase === "preparing" ? "Preparing road distances…" : phase === "running" ? job?.message || "Optimizing…" : phase === "done" ? "Optimization complete" : phase === "cancelled" ? "Cancelled" : "Failed"}
              </span>
            </div>
            {phase === "failed" && error && <div className="mt-2 text-xs leading-relaxed text-bad" role="alert">{error}</div>}
            {job && busy && <div className="mt-2 h-1 overflow-hidden rounded bg-ink-700"><div className="h-full bg-route transition-all" style={{ width: `${(job.progress ?? 0) * 100}%` }} /></div>}
            {prep && (
              <div className="mt-2 text-[11px] leading-relaxed text-ink-400">
                {prep.provider === "road" ? "Road network" : "Straight-line"} matrix {prep.n_employees + 2}×{prep.n_employees + 2} · {prep.from_cache ? "from cache" : `computed in ${prep.preprocessing_s.toFixed(2)} s`} ·{" "}
                {Math.round(prep.asymmetry_ratio * 100)}% asymmetric · max snap {Math.max(...prep.snapped.map((s) => s.snap_distance_m)).toFixed(0)} m
              </div>
            )}
            {!isSA && last && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Stat label="Generation">{last.generation}</Stat>
                <Stat label="Best so far" tone="route">{km(last.best_so_far_distance)}</Stat>
                <Stat label="Improvement" tone="good">{pct(((snaps[0].best_so_far_distance - last.best_so_far_distance) / snaps[0].best_so_far_distance) * 100)}</Stat>
                <Stat label="Diversity">{last.diversity.toFixed(2)}</Stat>
              </div>
            )}
            {isSA && lastLevel && (() => {
              const shown = replayGen !== null && levels[replayGen] ? levels[replayGen] : lastLevel;
              const f = heat(shown.temperature, t0, tMin);
              return (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <Stat label="Level · iteration">{shown.level} <span className="text-xs text-ink-400">· {shown.iteration.toLocaleString("en-US")}</span></Stat>
                  <Stat label="Temperature"><span style={{ color: temperatureColor(f) }}>{shown.temperature >= 10 ? shown.temperature.toFixed(0) : shown.temperature.toFixed(2)} m</span> <span className="text-xs" style={{ color: temperatureColor(f) }}>{temperatureWord(f)}</span></Stat>
                  <Stat label="Current route">{km(shown.current_distance)}</Stat>
                  <Stat label="Best so far ★" tone="good">{km(shown.best_so_far_distance)}</Stat>
                  <Stat label="Accepted (level)">{Math.round(shown.acceptance_rate * 100)}%</Stat>
                  <Stat label="Uphill accepted ↑"><span style={{ color: DECISION.accepted_worse.color }}>{shown.accepted_worse}</span> <span className="text-xs text-ink-400">/ {shown.accepted_worse + shown.rejected}</span></Stat>
                </div>
              );
            })()}
            {isSA && calibration && (
              <div className="mt-2 text-[11px] leading-relaxed text-ink-400">
                T₀ = {calibration.initial_temperature.toFixed(0)} m ({calibration.method === "automatic" ? `calibrated from ${calibration.samples} moves, mean worsening ${Math.round(calibration.representative_delta ?? 0)} m, p₀ = ${calibration.target_acceptance}` : "set by hand"}) · {calibration.cooling_schedule} cooling, parameter {calibration.cooling_parameter.toPrecision(4)} · T_min = {calibration.min_temperature.toFixed(2)} m
              </div>
            )}
            {chart.length > 1 && (
              <div className="mt-3 h-32">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chart} margin={{ top: 4, right: 4, bottom: 0, left: -22 }}>
                    <XAxis dataKey="g" type="number" domain={[0, "dataMax"]} tickCount={6} minTickGap={24} tick={{ fontSize: 10, fill: "#8b9ab8" }} stroke="#22304f" />
                    <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#8b9ab8" }} stroke="#22304f" />
                    <Tooltip contentStyle={{ background: "#0e1629", border: "1px solid #22304f", fontSize: 12 }} formatter={(v) => `${Number(v).toFixed(2)} km`} />
                    <Line dataKey="mean" stroke={isSA ? ALG_COLOR.simulated_annealing : "#94a3b8"} dot={false} strokeWidth={1.2} isAnimationActive={false} name={isSA ? "current route" : "mean"} />
                    <Line dataKey="best" stroke={isSA ? COLORS.improved : "#22d3ee"} dot={false} strokeWidth={2} type="stepAfter" isAnimationActive={false} name="best so far" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
            {phase === "done" && steps > 1 && (
              <div className="mt-3">
                <div className="flex items-center justify-between">
                  <div className="label">Replay {isSA ? "temperature level" : "generation"} {replayGen ?? steps - 1}</div>
                  {isSA && (
                    <div className="flex gap-1" role="radiogroup" aria-label="Route to show">
                      {(["best_so_far", "current"] as const).map((w) => (
                        <button key={w} role="radio" aria-checked={replayWhich === w} className={`btn !px-2 !py-0.5 !text-[11px] ${replayWhich === w ? "btn-active" : ""}`} onClick={() => { setReplayWhich(w); setReplayGen((g) => g ?? steps - 1); }}>{w === "current" ? "current" : "★ best"}</button>
                      ))}
                    </div>
                  )}
                </div>
                <input type="range" min={0} max={steps - 1} value={replayGen ?? steps - 1} onChange={(e) => setReplayGen(Number(e.target.value))} className="w-full" aria-label={isSA ? "Replay temperature level" : "Replay generation"} />
              </div>
            )}
            {phase === "done" && job && (
              <div className="mt-3 flex gap-2">
                <a className="btn" href={api.exportUrl(job.id, "json")} download><Download size={14} /> JSON</a>
                <a className="btn" href={api.exportUrl(job.id, "csv")} download><Download size={14} /> CSV</a>
              </div>
            )}
          </div>
        </div>
      )}
      {phase === "done" && map && shape && route && <BusPlayback map={map} shape={shape} route={route} scenarioId={scenarioId} />}
      <div className="absolute bottom-9 right-14 flex gap-1">
        {TILE_URL && <button className={`btn ${base === "tiles" ? "btn-active" : ""}`} onClick={() => setBase((b) => (b === "tiles" ? "roads" : "tiles"))}><MapPin size={13} /> {base === "tiles" ? "Tiles" : "Road graph"}</button>}
      </div>
    </div>
  );
}

function BusPlayback({ map, shape, route }: { map: MLMap; shape: RouteShape; route: RouteGeometryDTO; scenarioId: string | null }) {
  const [vehicle, setVehicle] = useState<VehicleAnimator | null>(null);
  const [p, setP] = useState<VehicleProgress | null>(null);
  const [follow, setFollow] = useState(false);
  const followRef = useRef(follow);
  followRef.current = follow;
  const speedKmh = 30;
  const base = route.distance_m / (speedKmh / 3.6) / 30; // whole route in ~30 s at 1×
  useEffect(() => {
    const v = new VehicleAnimator(map, shape, { id: "sb-bus", color: COLORS.station, speedKmh: animationSpeedKmh(shape, route.distance_m, speedKmh), timeScale: base });
    const un = v.subscribe(setP);
    setVehicle(v);
    const stop = startAnimationLoop((dt, now) => {
      v.frame(dt, now);
      if (followRef.current && v.clock.state.playing) map.easeTo({ center: v.position, duration: 0 });
    });
    return () => { stop(); un(); v.destroy(); };
  }, [map, shape, route.distance_m, base]);
  if (!vehicle) return null;
  const scale = shape.path.length ? route.distance_m / shape.path.length : 1;
  return (
    <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
      <div className="panel flex gap-5 px-4 py-2 text-xs tabular">
        <span>{km((p?.distance ?? 0) * scale, 1)} / {km(route.distance_m, 1)}</span>
        <span>{p?.collected ?? 0}/{route.genes.length} collected</span>
        <span>sim. {duration(p?.time ?? 0)} at {speedKmh} km/h</span>
      </div>
      <div className="w-[560px]">
        <PlaybackBar clock={vehicle.clock} baseSpeed={base} onSeek={() => vehicle.render(true)} follow={follow} onFollow={setFollow}
          onOverview={() => { setFollow(false); map.fitBounds(boundsOf(shape.coords), { padding: SIDE_PADDING, duration: 800 }); }} formatTime={(t) => duration(t)} />
      </div>
    </div>
  );
}
