// Benchmark charts. Every mark is a real run or a real aggregate from a BenchmarkReport.
import { Pause, Play } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ALG_COLOR, ALG_LABEL, ALG_ORDER, km } from "../lib/format";
import type { BenchmarkReport, SensitivityStudy } from "../lib/types";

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
            <text x={x(inst.optimum_m) + 4} y={12} fill="#c3cde0" fontSize={10}>exact optimum (Held-Karp reference)</text>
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
      <div className="mt-1 text-[11px] text-ink-400">Each dot is one run (seed); the white tick is the mean; shorter is better. Both algorithms used the same seeds and evaluation budget.</div>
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

/** Best-so-far vs objective evaluations for GA and SA at identical budgets (mean, with min–max band in the tooltip). */
export function ConvergenceRace({ report, instance, height = 260, animate = true }: { report: BenchmarkReport; instance: string; height?: number; animate?: boolean }) {
  const cps = report.convergence.checkpoints;
  const curves = report.convergence.curves[instance] ?? {};
  const stochastic = ALG_ORDER.filter((a) => curves[a]);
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
    // the band starts after the first 1% of the budget: the very first random routes would flatten the chart
    const from = cps.findIndex((c) => c >= (cps[cps.length - 1] ?? 1) / 100);
    for (const a of stochastic) for (const v of curves[a].mean.slice(Math.max(0, from))) if (v != null) vals.push(v / 1000);
    if (inst?.optimum_m) vals.push(inst.optimum_m / 1000);
    if (!vals.length) return ["auto", "auto"] as [string, string];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = (hi - lo) * 0.05 || 1;
    return [Math.floor(lo - pad), Math.ceil(hi + pad)] as [number, number];
  }, [stochastic, curves, cps, inst]);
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
            {inst?.optimum_m && <ReferenceLine y={inst.optimum_m / 1000} stroke="#c3cde0" strokeDasharray="2 3" label={{ value: "optimum", fill: "#c3cde0", fontSize: 10, position: "insideBottomRight" }} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[11px] text-ink-400">x: complete route evaluations spent (log scale) — the same currency for both algorithms, SA's calibration samples included. y: best route found so far, averaged over seeds.</div>
    </div>
  );
}

/** Percentage above the best known solution (exact optimum where Held-Karp could compute it). */
export function ScalingChart({ report, height = 260 }: { report: BenchmarkReport; height?: number }) {
  const algs = ALG_ORDER.filter((a) => report.aggregates.some((g) => g.algorithm === a));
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
          ? `Up to ${exactUpTo} employees (dashed line) the reference is the exact optimum (Held-Karp dynamic programme, used only as a measuring stick); beyond it, the best route either algorithm found in this report, so gaps there are lower bounds on the true gap.`
          : "Reference: the best route either algorithm found in this report (no exact optimum was computed), so gaps are lower bounds on the true gap."}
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

const VERDICT_TEXT: Record<string, string> = {
  sa_better: "Simulated Annealing significantly better",
  ga_better: "Genetic Algorithm significantly better",
  no_significant_difference: "No significant difference",
};

/** Paired, per-seed comparison: wins, Wilcoxon signed-rank test and Vargha-Delaney A12. */
export function HeadToHead({ report, instance }: { report: BenchmarkReport; instance?: string }) {
  const rows = (report.comparison ?? []).filter((c) => !instance || c.instance === instance);
  if (!rows.length) return <div className="text-sm text-ink-400">No paired GA vs SA results in this report (run both algorithms with the same seeds).</div>;
  return (
    <div className="space-y-4">
      {rows.map((c) => {
        const ga = report.runs.filter((r) => r.instance === c.instance && r.algorithm === "genetic");
        const sa = new Map(report.runs.filter((r) => r.instance === c.instance && r.algorithm === "simulated_annealing").map((r) => [r.seed, r]));
        const pairs = ga.filter((g) => sa.has(g.seed)).map((g) => ({ seed: g.seed, d: sa.get(g.seed)!.best_distance_m - g.best_distance_m }));
        const maxAbs = Math.max(1, ...pairs.map((p) => Math.abs(p.d)));
        const verdictColor = c.verdict === "sa_better" ? ALG_COLOR.simulated_annealing : c.verdict === "ga_better" ? ALG_COLOR.genetic : "#c3cde0";
        return (
          <div key={c.instance}>
            <div className="flex items-baseline justify-between">
              <div className="label">{c.instance} · {c.pairs} paired seeds</div>
              <div className="text-sm font-semibold" style={{ color: verdictColor }}>{VERDICT_TEXT[c.verdict]}</div>
            </div>
            <div className="mt-2 flex h-6 overflow-hidden rounded-md text-[11px] font-semibold tabular" role="img" aria-label={`SA shorter in ${c.sa_wins}, ties ${c.ties}, GA shorter in ${c.ga_wins}`}>
              {c.sa_wins > 0 && <div className="grid place-items-center text-ink-950" style={{ flex: c.sa_wins, background: ALG_COLOR.simulated_annealing }}>SA {c.sa_wins}</div>}
              {c.ties > 0 && <div className="grid place-items-center bg-ink-600 text-ink-200" style={{ flex: c.ties }}>= {c.ties}</div>}
              {c.ga_wins > 0 && <div className="grid place-items-center text-white" style={{ flex: c.ga_wins, background: ALG_COLOR.genetic }}>GA {c.ga_wins}</div>}
            </div>
            <div className="mt-3 space-y-1" aria-label="Per-seed difference SA minus GA">
              {pairs.map((p) => (
                <div key={p.seed} className="grid grid-cols-[52px_1fr_80px] items-center gap-2 text-[11px] tabular text-ink-300">
                  <span>seed {p.seed}</span>
                  <div className="relative h-3">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-ink-600" />
                    {Math.abs(p.d) > 0.01 && (
                      <div className="absolute inset-y-0.5 rounded-sm" style={p.d < 0
                        ? { right: "50%", width: `${(Math.abs(p.d) / maxAbs) * 50}%`, background: ALG_COLOR.simulated_annealing }
                        : { left: "50%", width: `${(p.d / maxAbs) * 50}%`, background: ALG_COLOR.genetic }} />
                    )}
                  </div>
                  <span className="text-right">{Math.abs(p.d) <= 0.01 ? "tie" : `${p.d < 0 ? "SA" : "GA"} −${Math.abs(Math.round(p.d)).toLocaleString("en-US")} m`}</span>
                </div>
              ))}
              <div className="flex justify-between text-[10px] text-ink-400"><span>← SA shorter</span><span>GA shorter →</span></div>
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div><dt className="label">Mean SA − GA</dt><dd className="mt-0.5 text-sm font-semibold tabular text-white">{c.mean_difference_m > 0 ? "+" : ""}{Math.round(c.mean_difference_m).toLocaleString("en-US")} m</dd></div>
              <div><dt className="label">Wilcoxon p</dt><dd className="mt-0.5 text-sm font-semibold tabular text-white" title={c.wilcoxon_method ?? ""}>{c.wilcoxon_p === null ? "—" : c.wilcoxon_p < 0.001 ? "< 0.001" : c.wilcoxon_p.toFixed(3)}</dd></div>
              <div><dt className="label">A12 (SA shorter)</dt><dd className="mt-0.5 text-sm font-semibold tabular text-white">{c.a12_sa_shorter?.toFixed(2) ?? "—"} <span className="text-[11px] font-normal text-ink-400">{c.a12_magnitude}</span></dd></div>
            </dl>
            {c.min_attainable_p >= c.alpha && c.pairs - c.ties > 0 && (
              <p className="mt-1 text-[11px] text-ink-400">With {c.pairs - c.ties} non-tied pairs the smallest possible p is {c.min_attainable_p.toFixed(3)}: more seeds are needed to show a significant difference.</p>
            )}
          </div>
        );
      })}
      <p className="text-[11px] leading-relaxed text-ink-400">
        Two-sided Wilcoxon signed-rank test on the per-seed differences (α = {rows[0].alpha}; exact without tied magnitudes, otherwise normal approximation). A12 = probability that a random SA run is shorter than a random GA run (0.5 = no difference).
      </p>
    </div>
  );
}

/** SA neighbourhood x cooling schedule study, with the GA as the reference row. */
export function SensitivityTable({ study, compact = false }: { study: SensitivityStudy; compact?: boolean }) {
  const best = Math.min(...study.rows.map((r) => r.mean_m));
  const worst = Math.max(...study.rows.map((r) => r.mean_m));
  return (
    <div>
      <div className="label mb-2">Does the move matter? SA settings on {study.instance} ({study.n_employees} employees, {study.seeds.length} seeds, {study.evaluation_budget.toLocaleString("en-US")} evaluations)</div>
      <table className="w-full text-left text-xs tabular">
        <thead className="text-ink-400">
          <tr className="border-b border-ink-600/60">
            {["Algorithm", "Move", "Cooling", "Mean", ...(compact ? [] : ["Std", "Best", "Accept. rate", "T₀"]), ""].map((h, i) => <th key={i} className="px-2 py-1 font-semibold">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {study.rows.map((r, i) => {
            const w = worst > best ? (r.mean_m - best) / (worst - best) : 0;
            return (
              <tr key={i} className={`border-b border-ink-700/60 ${r.algorithm === "genetic" ? "bg-ink-700/20" : ""}`}>
                <td className="px-2 py-1"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: ALG_COLOR[r.algorithm] }} />{r.algorithm === "genetic" ? "GA" : "SA"}</td>
                <td className="px-2 py-1 text-ink-200">{r.neighborhood}</td>
                <td className="px-2 py-1 text-ink-300">{r.cooling_schedule ?? "—"}</td>
                <td className="px-2 py-1 font-semibold text-white">{km(r.mean_m, 2)}</td>
                {!compact && <td className="px-2 py-1">{r.std_m.toFixed(0)} m</td>}
                {!compact && <td className="px-2 py-1">{km(r.best_m, 2)}</td>}
                {!compact && <td className="px-2 py-1">{r.mean_acceptance_rate === undefined ? "—" : `${Math.round(r.mean_acceptance_rate * 100)}%`}</td>}
                {!compact && <td className="px-2 py-1">{r.mean_initial_temperature === undefined ? "—" : `${Math.round(r.mean_initial_temperature)} m`}</td>}
                <td className="w-24 px-2 py-1"><div className="h-1.5 rounded-full bg-ink-700"><div className="h-full rounded-full" style={{ width: `${8 + w * 92}%`, background: w < 0.25 ? "#34d399" : w < 0.6 ? "#facc15" : "#f87171" }} /></div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-ink-400">Bar: mean route length from best (short, green) to worst (long, red) in this table. Same budget, seeds and starting routes for every row.</p>
    </div>
  );
}
