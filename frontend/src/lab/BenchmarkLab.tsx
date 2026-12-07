import { FlaskConical, Loader2, Play, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { RoutePreview } from "../components/RoutePreview";
import { api, loadStoryBundle, type JobInfo } from "../lib/api";
import { ALG_COLOR, ALG_LABEL, ALG_ORDER, km } from "../lib/format";
import { boundsOf } from "../lib/geo";
import { LegLibrary, shapeFromDTO } from "../lib/routeGeometry";
import type { BenchmarkReport, LonLat, StoryBundle } from "../lib/types";
import { BenchmarkCharts, ConvergenceRace, HeadToHead, ResultsTable, ScalingChart, SensitivityTable } from "./charts";

type Tab = "race" | "quality" | "h2h" | "runtime" | "scaling" | "settings" | "table";
const TABS: [Tab, string][] = [["race", "Convergence race"], ["quality", "Solution quality"], ["h2h", "Head to head"], ["runtime", "Runtime"], ["scaling", "Problem size"], ["settings", "SA settings"], ["table", "Scientific tables"]];

const HOW: Record<string, string> = {
  genetic: "Evolves a population: tournament selection → order crossover → mutation, keeping elites. Spreads the budget over many routes at once.",
  simulated_annealing: "Improves one route by small moves; a longer neighbour is accepted with probability e^(−Δ/T) while the temperature cools. Spends the whole budget on one trajectory.",
};

export function BenchmarkLab() {
  const [saved, setSaved] = useState<{ id: string; title: string }[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [bundle, setBundle] = useState<StoryBundle | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("race");
  const [instance, setInstance] = useState("");
  const [job, setJob] = useState<JobInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [presets, setPresets] = useState<{ id: string; name: string; n_employees: number }[]>([]);
  // new benchmark form
  const [form, setForm] = useState({ scenarios: ["marrakech-small"] as string[], sizes: "6, 10, 15", seeds: 10, budget: 10000, neighborhood: "inversion", cooling: "geometric", shared: true });

  useEffect(() => {
    loadStoryBundle().then((r) => setBundle(r.bundle)).catch(() => undefined);
    api.benchmarks()
      .then((b) => { setOnline(true); setSaved(b.saved); if (b.saved[0]) setSelected(b.saved[0].id); })
      .catch(() => setOnline(false));
    api.scenarios().then(setPresets).catch(() => undefined);
  }, []);

  // offline fallback: the reports embedded in the story bundle
  useEffect(() => {
    if (online === false && bundle) {
      setSaved([{ id: "bundle:benchmark", title: bundle.benchmark.title ?? "Marrakech scenarios" }, { id: "bundle:scaling", title: bundle.scaling.title ?? "Scaling" }]);
      setSelected("bundle:benchmark");
    }
  }, [online, bundle]);

  useEffect(() => {
    if (!selected) return;
    if (selected.startsWith("bundle:") && bundle) {
      setReport(selected === "bundle:scaling" ? bundle.scaling : bundle.benchmark);
      return;
    }
    api.benchmark(selected).then((r) => r.report && setReport(r.report)).catch((e) => setError(e.message));
  }, [selected, bundle]);

  useEffect(() => {
    if (report) setInstance((i) => (report.instances.some((x) => x.id === i) ? i : report.instances[0]?.id ?? ""));
  }, [report]);

  // poll a running benchmark job
  useEffect(() => {
    if (!job || ["completed", "failed", "cancelled"].includes(job.status)) return;
    const id = window.setInterval(async () => {
      const j = await api.benchmark(job.id).catch(() => null);
      if (!j) return;
      setJob(j);
      if (j.report) {
        setReport(j.report);
        setSaved((s) => (s.some((x) => x.id === j.id) ? s : [{ id: j.id, title: `Run ${new Date().toLocaleTimeString()}` }, ...s]));
        setSelected(j.id);
      }
      if (j.status === "failed") setError(j.error ?? "benchmark failed");
    }, 500);
    return () => clearInterval(id);
  }, [job]);

  async function start() {
    setError(null);
    const sizes = form.sizes.split(/[,\s]+/).map(Number).filter((n) => n >= 2 && n <= 60);
    const instances = [...form.scenarios.map((s) => ({ scenario_id: s })), ...sizes.map((n) => ({ synthetic_size: n, synthetic_seed: n }))];
    if (!instances.length) return setError("Choose at least one instance.");
    try {
      const j = await api.runBenchmark({
        instances, algorithms: ["genetic", "simulated_annealing"], seeds: Array.from({ length: form.seeds }, (_, i) => i), evaluation_budget: form.budget,
        sa: { neighborhood: form.neighborhood, cooling_schedule: form.cooling }, shared_initial_route: form.shared,
      });
      setJob(j);
    } catch (e) { setError((e as Error).message); }
  }

  const running = job && !["completed", "failed", "cancelled"].includes(job.status);

  return (
    <div className="grid h-full grid-cols-[300px_1fr] gap-4 overflow-hidden p-4">
      <aside className="flex flex-col gap-3 overflow-y-auto">
        <div className="panel p-4">
          <div className="label">Results</div>
          <select className="field mt-2" value={selected} onChange={(e) => setSelected(e.target.value)} aria-label="Benchmark report">
            {saved.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
          {online === false && <p className="mt-2 text-[11px] text-ink-400">Backend offline — showing the benchmark reports bundled with the demo. Running new benchmarks needs the backend.</p>}
          {report && (
            <div className="mt-3 space-y-1 text-[11px] text-ink-400">
              <div>{report.config.seeds.length} seeds · budget {(report.config.evaluation_budget ?? 0).toLocaleString("en-US")} evaluations{report.config.shared_initial_route ? " · shared starting routes" : ""}</div>
              {report.config.sa && <div>SA: {String(report.config.sa.neighborhood ?? "swap")} moves, {String(report.config.sa.cooling_schedule ?? "geometric")} cooling, automatic T₀</div>}
              <div>{report.environment.platform}</div>
              <div>Python {report.environment.python} · NumPy {report.environment.numpy} · {report.environment.timestamp_utc}</div>
            </div>
          )}
        </div>
        <div className="panel p-4">
          <div className="label flex items-center gap-2"><FlaskConical size={13} /> New benchmark</div>
          <div className="mt-2 text-xs text-ink-300">Road scenarios</div>
          <div className="mt-1 space-y-1">
            {presets.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={form.scenarios.includes(p.id)} onChange={(e) => setForm({ ...form, scenarios: e.target.checked ? [...form.scenarios, p.id] : form.scenarios.filter((x) => x !== p.id) })} />
                {p.name}
              </label>
            ))}
          </div>
          <label className="mt-2 block text-xs text-ink-300">Synthetic sizes<input className="field mt-0.5" value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} /></label>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-ink-300">
            <label>Seeds<input type="number" min={1} max={30} className="field mt-0.5" value={form.seeds} onChange={(e) => setForm({ ...form, seeds: Number(e.target.value) })} /></label>
            <label>Eval. budget<input type="number" min={100} step={1000} className="field mt-0.5" value={form.budget} onChange={(e) => setForm({ ...form, budget: Number(e.target.value) })} /></label>
          </div>
          <div className="mt-2 text-xs text-ink-300">Simulated Annealing</div>
          <div className="mt-1 grid grid-cols-2 gap-2 text-xs text-ink-300">
            <label>Move<select className="field mt-0.5" value={form.neighborhood} onChange={(e) => setForm({ ...form, neighborhood: e.target.value })}>{["inversion", "swap", "insertion", "mixed"].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
            <label>Cooling<select className="field mt-0.5" value={form.cooling} onChange={(e) => setForm({ ...form, cooling: e.target.value })}><option value="geometric">geometric</option><option value="linear">linear</option></select></label>
          </div>
          <label className="mt-2 flex items-center gap-2 text-xs text-ink-300">
            <input type="checkbox" checked={form.shared} onChange={(e) => setForm({ ...form, shared: e.target.checked })} /> same starting route per seed
          </label>
          <div className="mt-2 space-y-1 text-xs text-ink-300">
            {ALG_ORDER.map((a) => (
              <div key={a} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: ALG_COLOR[a] }} /> {ALG_LABEL[a]}</div>
            ))}
            <div className="text-[11px] text-ink-400">Both always run, with identical seeds and evaluation budget.</div>
          </div>
          {!running ? (
            <button className="btn btn-primary mt-3 w-full justify-center" onClick={start} disabled={!online}><Play size={14} /> Run benchmark</button>
          ) : (
            <button className="btn mt-3 w-full justify-center" onClick={() => api.cancelBenchmark(job!.id)}><Square size={13} /> Cancel</button>
          )}
          {running && (
            <div className="mt-2 text-[11px] text-ink-400">
              <div className="flex items-center gap-2"><Loader2 size={12} className="animate-spin" /> {job!.message || "starting…"}</div>
              <div className="mt-1 h-1 overflow-hidden rounded bg-ink-700"><div className="h-full bg-route" style={{ width: `${job!.progress * 100}%` }} /></div>
            </div>
          )}
          {error && <div className="mt-2 text-xs text-bad" role="alert">{error}</div>}
        </div>
      </aside>

      <main className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex gap-1" role="tablist">
            {TABS.map(([t, l]) => <button key={t} role="tab" aria-selected={tab === t} className={`btn ${tab === t ? "btn-active" : ""}`} onClick={() => setTab(t)}>{l}</button>)}
          </div>
          {report && tab !== "scaling" && tab !== "table" && tab !== "settings" && (
            <select className="field !w-auto" value={instance} onChange={(e) => setInstance(e.target.value)} aria-label="Problem instance">
              {report.instances.map((i) => <option key={i.id} value={i.id}>{i.id} · {i.n_employees} employees{i.optimum_m ? " · optimum known" : ""}</option>)}
            </select>
          )}
        </div>
        {!report && tab !== "settings" && <div className="panel grid h-64 place-items-center text-ink-400">{online === null ? "Loading…" : "No benchmark report yet."}</div>}
        {report && tab === "race" && (
          <>
            <div className="panel p-4"><ConvergenceRace report={report} instance={instance} height={320} /></div>
            <AlgorithmRoutes report={report} instance={instance} bundle={bundle} online={!!online} />
          </>
        )}
        {report && tab === "quality" && <div className="panel p-4"><BenchmarkCharts report={report} instance={instance} show="quality" /></div>}
        {report && tab === "h2h" && <div className="panel max-w-3xl p-4"><HeadToHead report={report} instance={instance} /></div>}
        {report && tab === "runtime" && <div className="panel max-w-3xl p-4"><BenchmarkCharts report={report} instance={instance} show="runtime" /></div>}
        {tab === "settings" && (
          <div className="panel max-w-4xl p-4">
            {bundle?.sa_sensitivity ? <SensitivityTable study={bundle.sa_sensitivity} /> : <div className="text-sm text-ink-400">The SA settings study ships with the demo bundle (python backend/scripts/build_demo.py).</div>}
          </div>
        )}
        {report && tab === "scaling" && (
          <div className="panel p-4">
            {report.instances.length > 1 ? <ScalingChart report={report} height={360} /> : <div className="text-sm text-ink-400">This report has a single instance. Choose the scaling report or run several sizes.</div>}
          </div>
        )}
        {report && tab === "table" && (
          <div className="panel space-y-4 p-4">
            <ResultsTable report={report} />
            <details className="text-xs text-ink-300">
              <summary className="cursor-pointer text-ink-200">All {report.runs.length} individual runs</summary>
              <div className="mt-2 max-h-96 overflow-y-auto font-mono text-[11px]">
                {report.runs.map((r, i) => (
                  <div key={i}>{r.instance} · {ALG_LABEL[r.algorithm] ?? r.algorithm} · seed {r.seed} · {km(r.best_distance_m, 3)} · {(r.runtime_s * 1000).toFixed(1)} ms · {r.evaluations} evals{r.gap_percent !== null ? ` · gap ${r.gap_percent.toFixed(2)}%` : ""}{r.extra?.initial_temperature != null ? ` · T₀ ${Number(r.extra.initial_temperature).toFixed(0)} m · accept ${(Number(r.extra.acceptance_rate) * 100).toFixed(0)}%` : ""}</div>
                ))}
              </div>
            </details>
            <ul className="list-disc pl-5 text-xs text-ink-400">{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
      </main>
    </div>
  );
}

/** The best route each algorithm produced (first seed), drawn from real road geometry. */
function AlgorithmRoutes({ report, instance, bundle, online }: { report: BenchmarkReport; instance: string; bundle: StoryBundle | null; online: boolean }) {
  const inst = report.instances.find((i) => i.id === instance);
  const [shapes, setShapes] = useState<Record<string, LonLat[]>>({});
  const algs = ALG_ORDER.filter((a) => report.runs.some((r) => r.instance === instance && r.algorithm === a));
  const bestRuns = useMemo(() => Object.fromEntries(algs.map((a) => {
    const rs = report.runs.filter((r) => r.instance === instance && r.algorithm === a);
    return [a, rs.reduce((b, r) => (r.best_distance_m < b.best_distance_m ? r : b))];
  })), [report, instance, algs.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setShapes({});
    if (inst?.kind !== "scenario") return;
    if (bundle && instance === bundle.scenario.id) {
      const lib = new LegLibrary(bundle.legs);
      setShapes(Object.fromEntries(Object.entries(bestRuns).map(([a, r]) => [a, lib.route(r.best_genes).coords])));
      return;
    }
    if (!online) return;
    Promise.all(Object.entries(bestRuns).map(([a, r]) => api.routeGeometry(instance, "road", r.best_genes).then((g) => [a, shapeFromDTO(g).coords] as const)))
      .then((pairs) => setShapes(Object.fromEntries(pairs)))
      .catch(() => undefined);
  }, [bestRuns, inst?.kind, instance, bundle, online]);

  const all = Object.values(shapes).flat();
  const bounds = all.length ? boundsOf(all) : null;
  return (
    <div className="grid grid-cols-2 gap-3">
      {algs.map((a) => (
        <div key={a} className="panel p-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white"><span className="h-2.5 w-2.5 rounded-full" style={{ background: ALG_COLOR[a] }} />{ALG_LABEL[a]}</div>
          <p className="mt-1 text-[11px] leading-snug text-ink-400">{HOW[a]}</p>
          <div className="mt-2 grid h-[110px] place-items-center rounded-lg bg-ink-950/60">
            {bounds && shapes[a] ? <RoutePreview coords={shapes[a]} bounds={bounds} width={420} height={106} color={ALG_COLOR[a]} /> : <span className="text-[10px] text-ink-400">{inst?.kind === "scenario" ? "route preview needs the backend" : "synthetic instance (no map)"}</span>}
          </div>
          <div className="mt-2 text-xs tabular text-ink-200">best of {report.runs.filter((r) => r.instance === instance && r.algorithm === a).length} runs: {km(bestRuns[a].best_distance_m)} (seed {bestRuns[a].seed})</div>
        </div>
      ))}
    </div>
  );
}
