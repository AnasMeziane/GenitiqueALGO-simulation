// Chapter 10 — Did evolution really win? (real benchmark results, nothing invented)
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { RoutePreview } from "../../components/RoutePreview";
import { BenchmarkCharts, ConvergenceRace } from "../../lab/charts";
import { ALG_COLOR, ALG_LABEL, km, pct } from "../../lib/format";
import { shapeFromDTO } from "../../lib/routeGeometry";
import type { BenchmarkReport } from "../../lib/types";
import type { ChapterProps } from "../context";

const DESCRIPTIONS: Record<string, string> = {
  random_search: "Draw random routes, keep the best. No learning at all.",
  nearest_neighbor: "Greedy: always drive to the closest employee not yet collected.",
  nearest_neighbor_2opt: "Greedy start, then reverse route segments while that shortens it (local search).",
  genetic: "A population evolves through selection, crossover and mutation.",
};

export function verdictText(report: BenchmarkReport, instance: string): string[] {
  const agg = (alg: string) => report.aggregates.find((a) => a.instance === instance && a.algorithm === alg);
  const ga = agg("genetic");
  const ls = agg("nearest_neighbor_2opt");
  const rs = agg("random_search");
  const inst = report.instances.find((i) => i.id === instance);
  const out: string[] = [];
  if (!ga || !ls || !inst) return out;
  const budget = report.config.evaluation_budget?.toLocaleString("en-US");
  if (rs) out.push(`With the same budget of ${budget} route evaluations, the GA's mean (${km(ga.mean_m)}) beats Random Search's (${km(rs.mean_m)}) by ${pct(((rs.mean_m - ga.mean_m) / rs.mean_m) * 100)}: selection and recombination are much better than blind sampling.`);
  const gap = ls.mean_m - ga.mean_m;
  if (gap > 0 && gap >= ga.std_m)
    out.push(`On ${inst.n_employees} employees the GA's mean (${km(ga.mean_m)}) is better than Nearest Neighbor + 2-Opt (${km(ls.mean_m)}), by more than its seed-to-seed spread.`);
  else if (gap > 0)
    out.push(`On ${inst.n_employees} employees the GA's mean (${km(ga.mean_m)}) is slightly below Nearest Neighbor + 2-Opt (${km(ls.mean_m)}) — a ${pct((gap / ls.mean_m) * 100)} difference, smaller than the GA's seed-to-seed spread (σ = ${(ga.std_m / 1000).toFixed(2)} km). Call it a tie, not a win.`);
  else if (ga.best_m < ls.best_m) out.push(`Honest result: on average the GA (${km(ga.mean_m)} ± ${(ga.std_m / 1000).toFixed(2)} km over ${ga.runs} seeds) did not beat Nearest Neighbor + 2-Opt (${km(ls.mean_m)}); only its best seed did (${km(ga.best_m)}).`);
  else out.push(`Honest result: Nearest Neighbor + 2-Opt (${km(ls.mean_m)}) beat every GA run (best ${km(ga.best_m)}).`);
  const ratio = ga.mean_runtime_s / Math.max(ls.mean_runtime_s, 1e-6);
  out.push(`Cost: the GA needed ${(ga.mean_runtime_s * 1000).toFixed(0)} ms per run vs ${(ls.mean_runtime_s * 1000).toFixed(1)} ms for 2-Opt (≈${Math.round(ratio)}× slower), and its result varies from seed to seed (σ = ${ga.std_m.toFixed(0)} m), while the deterministic heuristics always return the same route.`);
  return out;
}

export function ChapterTen({ ctx, beat }: ChapterProps) {
  const { bundle } = ctx;
  const report = bundle.benchmark;
  const [instance, setInstance] = useState(bundle.scenario.id);
  const routes = useMemo(
    () => ({
      nearest_neighbor: bundle.baselines.nearest_neighbor ? shapeFromDTO(bundle.baselines.nearest_neighbor) : null,
      nearest_neighbor_2opt: bundle.baselines.nearest_neighbor_2opt ? shapeFromDTO(bundle.baselines.nearest_neighbor_2opt) : null,
      genetic: shapeFromDTO(bundle.race.ga),
    }),
    [bundle],
  );
  const distances: Record<string, number | undefined> = {
    nearest_neighbor: bundle.baselines.nearest_neighbor?.distance_m,
    nearest_neighbor_2opt: bundle.baselines.nearest_neighbor_2opt?.distance_m,
    genetic: bundle.race.ga.distance_m,
  };
  const small = report.instances.find((i) => i.optimum_m !== null);
  const smallGa = small && report.aggregates.find((a) => a.instance === small.id && a.algorithm === "genetic");
  const smallLs = small && report.aggregates.find((a) => a.instance === small.id && a.algorithm === "nearest_neighbor_2opt");
  const large = report.instances.reduce((a, b) => (b.n_employees > a.n_employees ? b : a));
  const largeGa = report.aggregates.find((a) => a.instance === large.id && a.algorithm === "genetic");
  const largeLs = report.aggregates.find((a) => a.instance === large.id && a.algorithm === "nearest_neighbor_2opt");

  return (
    <div className="absolute inset-0 flex items-center justify-center pb-16">
      <div className="w-[min(1200px,95vw)] space-y-4">
        {beat === 0 && (
          <div className="grid grid-cols-4 gap-3">
            {(["random_search", "nearest_neighbor", "nearest_neighbor_2opt", "genetic"] as const).map((alg, k) => {
              const shape = alg === "random_search" ? null : routes[alg];
              return (
                <motion.div key={alg} className="panel p-4" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: ctx.reduced ? 0 : k * 0.15 }}>
                  <div className="font-semibold" style={{ color: ALG_COLOR[alg] }}>{ALG_LABEL[alg]}</div>
                  <p className="mt-1 h-12 text-xs text-ink-300">{DESCRIPTIONS[alg]}</p>
                  <div className="mt-2 grid h-[120px] place-items-center rounded-lg bg-ink-950/50">
                    {shape ? <RoutePreview coords={shape.coords} bounds={ctx.bounds} width={240} height={116} color={ALG_COLOR[alg]} roads={ctx.roadsSample} /> : <span className="text-xs text-ink-400">{(report.config.evaluation_budget ?? 0).toLocaleString("en-US")} random routes per run</span>}
                  </div>
                  {distances[alg] !== undefined && <div className="mt-2 text-sm tabular text-white">{km(distances[alg]!)}</div>}
                </motion.div>
              );
            })}
          </div>
        )}
        {beat >= 1 && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="panel p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="label">{report.title} · {report.config.seeds.length} seeds · identical road matrices</div>
              <div className="flex gap-1">
                {report.instances.map((i) => (
                  <button key={i.id} className={`btn !py-1 ${instance === i.id ? "btn-active" : ""}`} onClick={() => setInstance(i.id)}>
                    {i.n_employees} employees
                  </button>
                ))}
              </div>
            </div>
            {beat === 1 && <BenchmarkCharts report={report} instance={instance} show="quality" textScale={1.35} />}
            {beat === 2 && (
              <div className="grid grid-cols-2 gap-4">
                <BenchmarkCharts report={report} instance={instance} show="runtime" textScale={1.1} />
                <ConvergenceRace report={report} instance={instance} height={230} />
              </div>
            )}
            {beat >= 3 && (
              <div className="grid grid-cols-[1.2fr_1fr] gap-6">
                <ul className="space-y-2 text-sm leading-relaxed text-ink-200">
                  {verdictText(report, instance).map((t, i) => (
                    <motion.li key={i} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.25 }}>
                      {t}
                    </motion.li>
                  ))}
                  {small && smallGa && smallLs && (
                    <li className="text-ink-300">
                      Where the true optimum is known ({small.n_employees} employees, Held-Karp {km(small.optimum_m!)}), the GA found it in {smallGa.optimal_hits}/{smallGa.runs} runs; 2-Opt's gap was{" "}
                      {pct(smallLs.mean_gap_percent ?? 0, 2)}.
                    </li>
                  )}
                  {largeGa && largeLs && (
                    <li className="text-ink-300">
                      On {large.n_employees} employees: GA best {km(largeGa.best_m)} / mean {km(largeGa.mean_m)} vs 2-Opt {km(largeLs.mean_m)}.
                    </li>
                  )}
                </ul>
                <div className="rounded-xl border border-route/30 bg-route/5 p-4 text-sm leading-relaxed text-ink-200">
                  <div className="label !text-route">Conclusion</div>
                  <p className="mt-2">
                    A genetic algorithm is not magic. It is a disciplined way to <b className="text-white">search</b> an impossibly large space: selection exploits what works,
                    crossover recombines good building blocks, mutation keeps exploring.
                  </p>
                  <p className="mt-2">
                    It reliably crushes blind search, but a well-chosen problem-specific heuristic can match or beat it — much faster. GAs shine when the objective gets
                    messy (time windows, several buses, capacities) and no tailored heuristic exists. Always benchmark against strong baselines.
                  </p>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </div>
    </div>
  );
}
