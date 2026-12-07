// Chapter 13 — Evolution or annealing? (real benchmark results, nothing invented)
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { RoutePreview } from "../../components/RoutePreview";
import { BenchmarkCharts, ConvergenceRace, HeadToHead, SensitivityTable } from "../../lab/charts";
import { ALG_COLOR, ALG_LABEL, km, pct } from "../../lib/format";
import { shapeFromDTO } from "../../lib/routeGeometry";
import type { BenchmarkReport, SensitivityStudy } from "../../lib/types";
import type { ChapterProps } from "../context";

const DESCRIPTIONS: Record<string, string> = {
  genetic: "A population of routes evolves: tournament selection, order crossover, mutation, elitism.",
  simulated_annealing: "One route takes small steps; longer routes are sometimes accepted while the temperature is high.",
};

const fmtP = (p: number | null) => (p === null ? "—" : p < 0.001 ? "< 0.001" : p.toFixed(3));

/** The verdict sentences, generated from the measured numbers. They must never overclaim. */
export function verdictText(report: BenchmarkReport, instance: string): string[] {
  const agg = (alg: string) => report.aggregates.find((a) => a.instance === instance && a.algorithm === alg);
  const ga = agg("genetic");
  const sa = agg("simulated_annealing");
  const inst = report.instances.find((i) => i.id === instance);
  const c = report.comparison?.find((x) => x.instance === instance);
  const out: string[] = [];
  if (!ga || !sa || !inst) return out;
  const budget = report.config.evaluation_budget?.toLocaleString("en-US");
  const diff = sa.mean_m - ga.mean_m;
  const shorter = diff < 0 ? "Simulated Annealing" : "the Genetic Algorithm";
  out.push(
    `Same budget (${budget} route evaluations), same seeds${report.config.shared_initial_route ? ", same starting routes" : ""}: on ${inst.n_employees} employees SA's mean is ${km(sa.mean_m)} (σ ${(sa.std_m / 1000).toFixed(2)} km), the GA's ${km(ga.mean_m)} (σ ${(ga.std_m / 1000).toFixed(2)} km)` +
      (Math.abs(diff) < 1 ? " — identical." : ` — ${shorter} is ${pct((Math.abs(diff) / Math.max(ga.mean_m, sa.mean_m)) * 100)} shorter on average.`),
  );
  if (c) {
    out.push(`Seed by seed: SA found the shorter route ${c.sa_wins} times, the GA ${c.ga_wins} times, ${c.ties} ties.`);
    if (c.verdict === "sa_better" || c.verdict === "ga_better") {
      const who = c.verdict === "sa_better" ? "Simulated Annealing" : "the Genetic Algorithm";
      out.push(`The difference is statistically significant (Wilcoxon signed-rank p = ${fmtP(c.wilcoxon_p)} < ${c.alpha}) with a ${c.a12_magnitude} effect (A12 = ${c.a12_sa_shorter?.toFixed(2)}): on this instance, ${who} is better.`);
    } else if (c.min_attainable_p >= c.alpha) {
      out.push(`With only ${c.pairs - c.ties} non-tied seed pairs, no test could reach significance (smallest possible p = ${c.min_attainable_p.toFixed(3)}). Call it a tie until more seeds are run.`);
    } else {
      out.push(`That difference is not statistically significant (Wilcoxon p = ${fmtP(c.wilcoxon_p)} ≥ ${c.alpha}): call it a tie on this instance, not a win.`);
    }
  }
  if (inst.optimum_m && ga.mean_gap_percent !== null && sa.mean_gap_percent !== null) {
    out.push(`Against the exact optimum (${km(inst.optimum_m)}): mean gap GA ${pct(ga.mean_gap_percent, 2)}, SA ${pct(sa.mean_gap_percent, 2)}; optimum found GA ${ga.optimal_hits}/${ga.runs}, SA ${sa.optimal_hits}/${sa.runs} runs.`);
  }
  const ratio = ga.mean_runtime_s / Math.max(sa.mean_runtime_s, 1e-9);
  out.push(`Time: ${(ga.mean_runtime_s * 1000).toFixed(0)} ms per GA run vs ${(sa.mean_runtime_s * 1000).toFixed(0)} ms per SA run (${ratio >= 1 ? `SA ≈${ratio.toFixed(1)}× faster` : `GA ≈${(1 / ratio).toFixed(1)}× faster`} for the same number of evaluations, measured on ${report.environment.processor || "this machine"}).`);
  return out;
}

/** One sentence on how much SA depends on its move, from the sensitivity study. */
export function sensitivitySentence(study: SensitivityStudy | undefined): string | null {
  const rows = study?.rows.filter((r) => r.algorithm === "simulated_annealing") ?? [];
  if (!study || rows.length < 2) return null;
  const best = rows.reduce((a, b) => (b.mean_m < a.mean_m ? b : a));
  const worst = rows.reduce((a, b) => (b.mean_m > a.mean_m ? b : a));
  return `The move matters as much as the algorithm: on ${study.n_employees} employees, SA with ${best.neighborhood} moves and ${best.cooling_schedule} cooling averaged ${km(best.mean_m)}, with ${worst.neighborhood} moves and ${worst.cooling_schedule} cooling ${km(worst.mean_m)} — same budget, same seeds.`;
}

export function ChapterTen({ ctx, beat }: ChapterProps) {
  const { bundle } = ctx;
  const report = bundle.benchmark;
  const [instance, setInstance] = useState(() => report.instances.reduce((a, b) => (b.n_employees > a.n_employees ? b : a)).id);
  const routes = useMemo(() => ({ genetic: shapeFromDTO(bundle.race.ga), simulated_annealing: shapeFromDTO(bundle.race.sa) }), [bundle]);
  const runs = { genetic: bundle.ga.summary, simulated_annealing: bundle.sa.summary };
  const sens = sensitivitySentence(bundle.sa_sensitivity);

  const picker = (
    <div className="flex gap-1">
      {report.instances.map((i) => (
        <button key={i.id} className={`btn !py-1 ${instance === i.id ? "btn-active" : ""}`} onClick={() => setInstance(i.id)}>{i.n_employees} employees</button>
      ))}
    </div>
  );

  return (
    <div className="absolute inset-0 flex items-center justify-center pb-16">
      <div className="w-[min(1200px,95vw)] space-y-4">
        {beat === 0 && (
          <div className="grid grid-cols-2 gap-4">
            {(["genetic", "simulated_annealing"] as const).map((alg, k) => (
              <motion.div key={alg} className="panel p-5" style={{ borderColor: `${ALG_COLOR[alg]}66` }} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: ctx.reduced ? 0 : k * 0.2 }}>
                <div className="text-lg font-semibold" style={{ color: ALG_COLOR[alg] }}>{ALG_LABEL[alg]}</div>
                <p className="mt-1 text-sm text-ink-300">{DESCRIPTIONS[alg]}</p>
                <div className="mt-3 grid h-[170px] place-items-center rounded-lg bg-ink-950/50">
                  <RoutePreview coords={routes[alg].coords} bounds={ctx.bounds} width={420} height={164} color={ALG_COLOR[alg]} roads={ctx.roadsSample} />
                </div>
                <div className="mt-3 flex items-baseline justify-between text-sm tabular">
                  <span className="text-2xl font-semibold text-white">{km(runs[alg].best_distance_m)}</span>
                  <span className="text-ink-400">{runs[alg].evaluations.toLocaleString("en-US")} evaluations · {(runs[alg].runtime_s * 1000).toFixed(0)} ms · seed 42</span>
                </div>
              </motion.div>
            ))}
          </div>
        )}
        {beat >= 1 && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="panel p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="label">{report.title} · {report.config.seeds.length} seeds · identical road matrices and budgets</div>
              {picker}
            </div>
            {beat === 1 && <BenchmarkCharts report={report} instance={instance} show="quality" textScale={1.35} />}
            {beat === 2 && (
              <div className="grid grid-cols-[1.4fr_1fr] gap-4">
                <ConvergenceRace report={report} instance={instance} height={250} />
                <BenchmarkCharts report={report} instance={instance} show="runtime" textScale={1.1} />
              </div>
            )}
            {beat === 3 && (
              <div className="grid grid-cols-[1fr_1fr] gap-6">
                <HeadToHead report={report} instance={instance} />
                {bundle.sa_sensitivity && <SensitivityTable study={bundle.sa_sensitivity} compact />}
              </div>
            )}
            {beat >= 4 && (
              <div className="grid grid-cols-[1.25fr_1fr] gap-6">
                <ul className="space-y-2 text-sm leading-relaxed text-ink-200">
                  {verdictText(report, instance).map((t, i) => (
                    <motion.li key={`${instance}-${i}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.2 }}>{t}</motion.li>
                  ))}
                  {sens && <li className="text-ink-300">{sens}</li>}
                </ul>
                <div className="rounded-xl border border-route/30 bg-route/5 p-4 text-sm leading-relaxed text-ink-200">
                  <div className="label !text-route">Conclusion</div>
                  <p className="mt-2">
                    Neither algorithm is magic. Both turn an impossibly large search into a sequence of cheap, informed guesses on the same road matrix.
                    The <b style={{ color: ALG_COLOR.genetic }}>GA</b> spreads its budget over a population and recombines good pieces of different routes;
                    <b style={{ color: ALG_COLOR.simulated_annealing }}> Simulated Annealing</b> spends it all on one route, using temperature to trade exploration for exploitation over time.
                  </p>
                  <p className="mt-2">
                    On this problem, at this budget, the measurements above are the answer — per instance, with their uncertainty. Change the move, the schedule or the budget and the answer can change:
                    always benchmark, with several seeds and a statistical test.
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
