// Benchmark charts. Every mark is a real run or a real aggregate from a BenchmarkReport.
import { Pause, Play } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ALG_COLOR, ALG_LABEL, ALG_ORDER, km } from "../lib/format";
import type { BenchmarkReport } from "../lib/types";

const AXIS = { fontSize: 10, fill: "#8b9ab8" };
const tooltipStyle = { background: "#0e1629", border: "1px solid #22304f", fontSize: 12, borderRadius: 8 };

function algorithmsIn(report: BenchmarkReport, instance: string) {
  const present = new Set(report.aggregates.filter((a) => a.instance === instance).map((a) => a.algorithm));
  return ALG_ORDER.filter((a) => present.has(a));
}

/**
 * Width of the element in CSS pixels, so SVG charts draw in a 1:1 coordinate system and their
 * text keeps its intended size whatever the container width (divided by `textScale` to enlarge).
 */
function useSvgWidth(fallback: number, textScale = 1) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const px = el.getBoundingClientRect().width;
      if (px > 0) setW(Math.max(420, px / textScale));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [textScale]);
  return [ref, w] as const;
}

/** Dot plot: one dot per seed run, a tick at the mean, the exact optimum as a reference line. */
export function QualityDotPlot({ report, instance, height, textScale = 1 }: { report: BenchmarkReport; instance: string; height?: number; textScale?: number }) {
  const [box, W] = useSvgWidth(760, textScale);
  const algs = algorithmsIn(report, instance);
  const runs = report.runs.filter((r) => r.instance === instance);
  const inst = report.instances.find((i) => i.id === instance);
  const [hover, setHover] = useState<string | null>(null);
  const all = runs.map((r) => r.best_distance_m);
  if (inst?.optimum_m) all.push(inst.optimum_m);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = (hi - lo) * 0.06 || 100;
  const rowH = 34;
  const left = 150;
  const H = height ?? algs.length * rowH + 40;
  const labelCol = 120; // right-hand column reserved for the 'mean' labels, never overlapped by dots
  const x = (v: number) => left + ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (W - left - labelCol);
  const ticks = Array.from({ length: 6 }, (_, k) => lo - pad + ((hi - lo + 2 * pad) * k) / 5);
  return (
    <div className="relative" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Route distance per run on ${instance}`}>
        {ticks.map((t, k) => (
          <g key={k}>
            <line x1={x(t)} x2={x(t)} y1={6} y2={H - 24} stroke="#16213a" />
            <text x={x(t)} y={H - 8} fill="#8b9ab8" fontSize={10} textAnchor="middle">{(t / 1000).toFixed(1)} km</text>
          </g>
        ))}
        {inst?.optimum_m && (
          <g>
            <line x1={x(inst.optimum_m)} x2={x(inst.optimum_m)} y1={4} y2={H - 24} stroke="#c3cde0" strokeDasharray="4 3" strokeWidth={1.5} />
            <text x={x(inst.optimum_m) + 4} y={12} fill="#c3cde0" fontSize={10}>exact optimum (Held-Karp)</text>
          </g>
        )}
        {algs.map((a, k) => {
          const rs = runs.filter((r) => r.algorithm === a);
          const agg = report.aggregates.find((g) => g.instance === instance && g.algorithm === a)!;
          const y = 22 + k * rowH;
          const c = ALG_COLOR[a];
          return (
            <g key={a} onMouseEnter={() => setHover(a)} onMouseLeave={() => setHover(null)} opacity={hover && hover !== a ? 0.4 : 1}>
              <rect x={0} y={y - rowH / 2} width={W} height={rowH} fill="transparent" />
              <circle cx={10} cy={y} r={5} fill={c} />
              <text x={20} y={y + 4} fill="#c3cde0" fontSize={12}>{ALG_LABEL[a]}</text>
              <line x1={x(agg.best_m)} x2={x(agg.worst_m)} y1={y} y2={y} stroke={c} strokeOpacity={0.35} strokeWidth={2} />
              {rs.map((r, i) => (
                <circle key={i} cx={x(r.best_distance_m)} cy={y} r={5} fill={c} stroke="#0a1020" strokeWidth={2}>
                  <title>{`${ALG_LABEL[a]} · seed ${r.seed}: ${km(r.best_distance_m)}`}</title>
                </circle>
              ))}
              <line x1={x(agg.mean_m)} x2={x(agg.mean_m)} y1={y - 10} y2={y + 10} stroke="#f1f5f9" strokeWidth={2} />
              <text x={W - 4} y={y + 4} fill="#c3cde0" fontSize={11} textAnchor="end">mean {km(agg.mean_m)}</text>
            </g>
          );
        })}
      </svg>
      <div className="mt-1 text-[11px] text-ink-400">Each dot is one run (seed); the white tick is the mean; shorter is better. Deterministic algorithms repeat the same result.</div>
    </div>
  );
}

/** Mean runtime per algorithm on a log axis (dot plot: no zero baseline on a log scale). */
export function RuntimeDotPlot({ report, instance, textScale = 1 }: { report: BenchmarkReport; instance: string; textScale?: number }) {
  const [box, W] = useSvgWidth(520, textScale);
  const algs = algorithmsIn(report, instance);
  const aggs = algs.map((a) => report.aggregates.find((g) => g.instance === instance && g.algorithm === a)!);
  const ms = aggs.map((a) => Math.max(a.mean_runtime_s * 1000, 0.01));
  const lo = Math.floor(Math.log10(Math.min(...ms)));
  const hi = Math.ceil(Math.log10(Math.max(...ms)));
  const rowH = 32;
  const left = 150;
  const H = algs.length * rowH + 36;
  const x = (v: number) => left + ((Math.log10(v) - lo) / Math.max(hi - lo, 1)) * (W - left - 70);
  const inst = report.instances.find((i) => i.id === instance);
  return (
    <div ref={box}>
      <div className="label mb-1">Mean runtime per run (log scale) — optimization only</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Runtime per algorithm, log scale">
        {Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).map((e) => (
          <g key={e}>
            <line x1={x(10 ** e)} x2={x(10 ** e)} y1={4} y2={H - 22} stroke="#16213a" />
            <text x={x(10 ** e)} y={H - 6} fill="#8b9ab8" fontSize={10} textAnchor="middle">{10 ** e >= 1000 ? `${10 ** e / 1000} s` : `${10 ** e} ms`}</text>
          </g>
        ))}
        {algs.map((a, k) => {
          const y = 18 + k * rowH;
          return (
            <g key={a}>
              <text x={8} y={y + 4} fill="#c3cde0" fontSize={12}>{ALG_LABEL[a]}</text>
              <line x1={left} x2={x(ms[k])} y1={y} y2={y} stroke={ALG_COLOR[a]} strokeOpacity={0.3} strokeWidth={2} />
              <circle cx={x(ms[k])} cy={y} r={6} fill={ALG_COLOR[a]} stroke="#0a1020" strokeWidth={2}>
                <title>{`${ALG_LABEL[a]}: ${ms[k].toFixed(2)} ms (σ ${(aggs[k].std_runtime_s * 1000).toFixed(2)} ms)`}</title>
              </circle>
              <text x={x(ms[k]) + 10} y={y + 4} fill="#c3cde0" fontSize={11}>{ms[k] >= 100 ? `${(ms[k] / 1000).toFixed(2)} s` : `${ms[k].toFixed(1)} ms`}</text>
            </g>
          );
        })}
      </svg>
      {inst && (
        <div className="text-[11px] text-ink-400">
          Road-network preprocessing (done once, shared by all algorithms): {inst.preprocessing_s.toFixed(2)} s · measured on {report.environment.processor || "this machine"}.
        </div>
      )}
    </div>
  );
}

export function BenchmarkCharts({ report, instance, show = "both", textScale = 1 }: { report: BenchmarkReport; instance: string; show?: "quality" | "runtime" | "both"; textScale?: number }) {
  return (
    <div className="space-y-4">
      {show !== "runtime" && <QualityDotPlot report={report} instance={instance} textScale={textScale} />}
      {show !== "quality" && <RuntimeDotPlot report={report} instance={instance} textScale={textScale} />}
    </div>
  );
}

/** Best-so-far vs objective evaluations: stochastic algorithms at identical budgets; deterministic results as reference lines. */
export function ConvergenceRace({ report, instance, height = 260, animate = true }: { report: BenchmarkReport; instance: string; height?: number; animate?: boolean }) {
  const cps = report.convergence.checkpoints;
  const curves = report.convergence.curves[instance] ?? {};
  const stochastic = ALG_ORDER.filter((a) => (a === "genetic" || a === "random_search") && curves[a]);
  const deterministic = ALG_ORDER.filter((a) => (a === "nearest_neighbor" || a === "nearest_neighbor_2opt") && report.aggregates.some((g) => g.instance === instance && g.algorithm === a));
  const [upto, setUpto] = useState(animate ? 1 : cps.length);
  const [playing, setPlaying] = useState(animate);
  useEffect(() => {
    setUpto(animate ? 1 : cps.length);
    setPlaying(animate);
  }, [instance, animate, cps.length]);
  useEffect(() => {
    if (!playing || upto >= cps.length) return;
    const id = window.setTimeout(() => setUpto((u) => u + 1), 110);
    return () => clearTimeout(id);
  }, [playing, upto, cps.length]);
  const data = useMemo(
    () =>
      cps.slice(0, upto).map((c, k) => {
        const row: Record<string, number | null> = { evals: c };
        for (const a of stochastic) row[a] = curves[a].mean[k] != null ? (curves[a].mean[k] as number) / 1000 : null;
        return row;
      }),
    [cps, upto, curves, stochastic],
  );
  const inst = report.instances.find((i) => i.id === instance);
  const last = cps[cps.length - 1] ?? 1;
  const logTicks = useMemo(() => {
    const t: number[] = [];
    for (let v = 1; v < last; v *= 10) t.push(v);
    if (t[t.length - 1] * 2 < last) t.push(last);
    return t;
  }, [last]);
  // Fixed y-domain from the complete curves and every reference line, so the axis does not
  // rescale while the race animates and the dashed heuristic lines are always in view.
  const yDomain = useMemo(() => {
    const vals: number[] = [];
    for (const a of stochastic) for (const v of curves[a].mean) if (v != null) vals.push(v / 1000);
    for (const a of deterministic) {
      const agg = report.aggregates.find((g) => g.instance === instance && g.algorithm === a);
      if (agg) vals.push(agg.mean_m / 1000);
    }
    if (inst?.optimum_m) vals.push(inst.optimum_m / 1000);
    if (!vals.length) return ["auto", "auto"] as [string, string];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = (hi - lo) * 0.05 || 1;
    return [Math.floor(lo - pad), Math.ceil(hi + pad)] as [number, number];
  }, [stochastic, deterministic, curves, report, instance, inst]);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <div className="label">Algorithm race — best so far (mean of {report.config.seeds.length} seeds) vs evaluations</div>
        {animate && (
          <button className="icon-btn !h-7 !w-7" onClick={() => (upto >= cps.length ? (setUpto(1), setPlaying(true)) : setPlaying((p) => !p))} aria-label={playing ? "Pause race" : "Play race"}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
        )}
      </div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 16, bottom: 4, left: -8 }}>
            <CartesianGrid stroke="#16213a" vertical={false} />
            <XAxis dataKey="evals" type="number" scale="log" domain={[1, cps[cps.length - 1]]} ticks={logTicks} allowDataOverflow tick={AXIS} stroke="#22304f" tickFormatter={(v) => (v >= 1000 ? `${v / 1000}k` : String(v))} />
            <YAxis domain={yDomain} allowDataOverflow tick={AXIS} stroke="#22304f" unit=" km" width={62} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `${Number(v).toLocaleString("en-US")} evaluations`} formatter={(v, n) => [`${Number(v).toFixed(2)} km`, ALG_LABEL[String(n)] ?? n]} />
            <Legend formatter={(v) => <span style={{ color: "#c3cde0", fontSize: 11 }}>{ALG_LABEL[String(v)] ?? v}</span>} />
            {stochastic.map((a) => (
              <Line key={a} dataKey={a} stroke={ALG_COLOR[a]} strokeWidth={2} dot={false} isAnimationActive={false} type="stepAfter" connectNulls />
            ))}
            {deterministic.map((a, k) => {
              const agg = report.aggregates.find((g) => g.instance === instance && g.algorithm === a)!;
              // alternate label sides so close reference lines never print on top of each other
              return <ReferenceLine key={a} y={agg.mean_m / 1000} stroke={ALG_COLOR[a]} strokeDasharray="5 4" strokeWidth={1.5} label={{ value: `${ALG_LABEL[a]} ${km(agg.mean_m)}`, fill: "#c3cde0", fontSize: 10, position: k % 2 ? "insideBottomLeft" : "insideTopRight" }} />;
            })}
            {inst?.optimum_m && <ReferenceLine y={inst.optimum_m / 1000} stroke="#c3cde0" strokeDasharray="2 3" label={{ value: "optimum", fill: "#c3cde0", fontSize: 10, position: "insideBottomRight" }} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[11px] text-ink-400">Dashed lines: deterministic heuristics (they construct one route; 2-Opt used {(() => {
        const r = report.runs.find((x) => x.instance === instance && x.algorithm === "nearest_neighbor_2opt");
        return r ? `${r.evaluations.toLocaleString("en-US")} O(1) move evaluations` : "—";
      })()}).</div>
    </div>
  );
}

/** Percentage above the best known solution (exact optimum where Held-Karp could compute it). */
export function ScalingChart({ report, height = 260 }: { report: BenchmarkReport; height?: number }) {
  const [hideRandom, setHideRandom] = useState(false);
  const hasRandom = report.aggregates.some((g) => g.algorithm === "random_search");
  const algs = ALG_ORDER.filter((a) => report.aggregates.some((g) => g.algorithm === a) && a !== "brute_force" && !(hideRandom && a === "random_search"));
  const data = report.instances
    .slice()
    .sort((a, b) => a.n_employees - b.n_employees)
    .map((inst) => {
      const best = inst.optimum_m ?? Math.min(...report.runs.filter((r) => r.instance === inst.id).map((r) => r.best_distance_m));
      const row: Record<string, number | string | null> = { n: inst.n_employees, exact: inst.optimum_m ? "optimum" : "best known" };
      for (const a of algs) {
        const g = report.aggregates.find((x) => x.instance === inst.id && x.algorithm === a);
        row[a] = g ? ((g.mean_m - best) / best) * 100 : null;
      }
      return row;
    });
  const exactUpTo = Math.max(0, ...report.instances.filter((i) => i.optimum_m).map((i) => i.n_employees));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <div className="label">Mean % above the best known route, by problem size</div>
        {hasRandom && (
          <label className="flex items-center gap-1.5 text-[11px] text-ink-300">
            <input type="checkbox" checked={hideRandom} onChange={(e) => setHideRandom(e.target.checked)} />
            hide Random Search (rescales the axis to compare the others)
          </label>
        )}
      </div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 16, bottom: 4, left: -8 }}>
            <CartesianGrid stroke="#16213a" vertical={false} />
            <XAxis dataKey="n" type="number" domain={["dataMin", "dataMax"]} tick={AXIS} stroke="#22304f" label={{ value: "employees", fill: "#8b9ab8", fontSize: 10, position: "insideBottomRight", offset: -2 }} />
            <YAxis tick={AXIS} stroke="#22304f" unit="%" width={48} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `${v} employees`} formatter={(v, n) => [`${Number(v).toFixed(2)} %`, ALG_LABEL[String(n)] ?? n]} />
            <Legend formatter={(v) => <span style={{ color: "#c3cde0", fontSize: 11 }}>{ALG_LABEL[String(v)] ?? v}</span>} />
            {exactUpTo > 0 && <ReferenceLine x={exactUpTo} stroke="#5b6b8c" strokeDasharray="3 3" />}
            {algs.map((a) => (
              <Line key={a} dataKey={a} stroke={ALG_COLOR[a]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: "#0a1020", fill: ALG_COLOR[a] }} isAnimationActive={false} connectNulls />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 text-[11px] text-ink-400">
        {exactUpTo > 0
          ? `Up to ${exactUpTo} employees (dashed line) the reference is the exact optimum from Held-Karp; beyond it, the best route any algorithm found in this report, so gaps there are lower bounds on the true gap.`
          : "Reference: the best route any algorithm found in this report (no exact optimum was computed), so gaps are lower bounds on the true gap."}
      </div>
    </div>
  );
}

export function ResultsTable({ report }: { report: BenchmarkReport }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs tabular">
        <thead className="text-ink-400">
          <tr className="border-b border-ink-600/60">
            {["Instance", "Algorithm", "Runs", "Best", "Mean", "Std", "Worst", "Gap (mean)", "Optimal hits", "Time (mean)", "Evaluations"].map((h) => (
              <th key={h} className="px-2 py-1.5 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.aggregates.map((a) => (
            <tr key={`${a.instance}-${a.algorithm}`} className="border-b border-ink-700/60 text-ink-200 hover:bg-ink-700/30">
              <td className="px-2 py-1">{a.instance}</td>
              <td className="px-2 py-1"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: ALG_COLOR[a.algorithm] }} />{ALG_LABEL[a.algorithm]}</td>
              <td className="px-2 py-1">{a.runs}</td>
              <td className="px-2 py-1">{km(a.best_m, 3)}</td>
              <td className="px-2 py-1">{km(a.mean_m, 3)}</td>
              <td className="px-2 py-1">{a.std_m.toFixed(0)} m</td>
              <td className="px-2 py-1">{km(a.worst_m, 3)}</td>
              <td className="px-2 py-1">{a.mean_gap_percent === null ? "—" : `${a.mean_gap_percent.toFixed(2)}%`}</td>
              <td className="px-2 py-1">{a.optimal_hits === null ? "—" : `${a.optimal_hits}/${a.runs}`}</td>
              <td className="px-2 py-1">{a.mean_runtime_s >= 0.1 ? `${a.mean_runtime_s.toFixed(2)} s` : `${(a.mean_runtime_s * 1000).toFixed(1)} ms`}</td>
              <td className="px-2 py-1">{Math.round(a.mean_evaluations).toLocaleString("en-US")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
