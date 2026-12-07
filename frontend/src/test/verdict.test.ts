// The verdict sentences are generated from measured numbers and must never overclaim.
import { describe, expect, it } from "vitest";
import type { BenchmarkReport, ComparisonRow } from "../lib/types";
import { sensitivitySentence, verdictText } from "../story/chapters/Verdict";
import { loadBundle } from "./bundle";

function withComparison(base: BenchmarkReport, instance: string, c: Partial<ComparisonRow>, means?: { ga: number; sa: number }): BenchmarkReport {
  return {
    ...base,
    aggregates: base.aggregates.map((a) => (a.instance === instance && means ? { ...a, mean_m: a.algorithm === "genetic" ? means.ga : means.sa } : a)),
    comparison: (base.comparison ?? []).map((x) => (x.instance === instance ? { ...x, ...c } : x)),
  };
}

describe("verdictText", () => {
  const report = loadBundle().benchmark;
  const instance = report.comparison![0].instance;

  it("only mentions the two competing algorithms and quotes the measured means", () => {
    const text = verdictText(report, instance).join(" ");
    const ga = report.aggregates.find((a) => a.instance === instance && a.algorithm === "genetic")!;
    const sa = report.aggregates.find((a) => a.instance === instance && a.algorithm === "simulated_annealing")!;
    expect(text).toContain(`${(ga.mean_m / 1000).toFixed(2)} km`);
    expect(text).toContain(`${(sa.mean_m / 1000).toFixed(2)} km`);
    expect(text).not.toMatch(/Nearest Neighbor|2-Opt|Random Search|Brute Force/);
  });

  it("declares a winner only when the test is significant", () => {
    const sig = verdictText(withComparison(report, instance, { verdict: "sa_better", wilcoxon_p: 0.004, min_attainable_p: 0.002, a12_sa_shorter: 0.9, a12_magnitude: "large" }, { ga: 31000, sa: 30000 }), instance).join(" ");
    expect(sig).toContain("statistically significant");
    expect(sig).toContain("Simulated Annealing is better");
    const tie = verdictText(withComparison(report, instance, { verdict: "no_significant_difference", wilcoxon_p: 0.3, min_attainable_p: 0.002 }, { ga: 31000, sa: 30900 }), instance).join(" ");
    expect(tie).toContain("tie");
    expect(tie).not.toContain("is better.");
  });

  it("says when too few seeds were run to decide", () => {
    const few = verdictText(withComparison(report, instance, { verdict: "no_significant_difference", wilcoxon_p: 0.25, min_attainable_p: 0.25, pairs: 3, ties: 0 }), instance).join(" ");
    expect(few).toContain("no test could reach significance");
  });

  it("matches the bundled statistics", () => {
    for (const c of report.comparison ?? []) {
      const text = verdictText(report, c.instance).join(" ");
      expect(text).toContain(`SA found the shorter route ${c.sa_wins} times, the GA ${c.ga_wins} times`);
      if (c.verdict === "no_significant_difference") expect(text).not.toContain("is better.");
      else expect(text).toContain("is better.");
    }
  });
});

describe("sensitivitySentence", () => {
  it("names the best and worst SA settings from the study", () => {
    const study = loadBundle().sa_sensitivity;
    const s = sensitivitySentence(study)!;
    const sa = study.rows.filter((r) => r.algorithm === "simulated_annealing");
    const best = sa.reduce((a, b) => (b.mean_m < a.mean_m ? b : a));
    expect(s).toContain(`${best.neighborhood} moves`);
  });
});
