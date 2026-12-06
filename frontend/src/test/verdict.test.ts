// The verdict sentences are generated from measured numbers and must never overclaim.
import { describe, expect, it } from "vitest";
import type { BenchmarkReport } from "../lib/types";
import { verdictText } from "../story/chapters/Verdict";
import { loadBundle } from "./bundle";

function withAggregates(base: BenchmarkReport, instance: string, ga: Partial<{ mean_m: number; best_m: number; std_m: number }>, ls: { mean_m: number; best_m: number }): BenchmarkReport {
  return {
    ...base,
    aggregates: base.aggregates.map((a) => {
      if (a.instance !== instance) return a;
      if (a.algorithm === "genetic") return { ...a, ...ga };
      if (a.algorithm === "nearest_neighbor_2opt") return { ...a, ...ls };
      return a;
    }),
  };
}

describe("verdictText", () => {
  const report = loadBundle().benchmark;
  const instance = report.instances.find((i) => report.aggregates.some((a) => a.instance === i.id && a.algorithm === "genetic"))!.id;

  it("quotes the measured means", () => {
    const text = verdictText(report, instance).join(" ");
    const ga = report.aggregates.find((a) => a.instance === instance && a.algorithm === "genetic")!;
    expect(text).toContain(`${(ga.mean_m / 1000).toFixed(2)} km`);
  });

  it("calls a win only when the gap exceeds the GA's seed-to-seed spread", () => {
    const win = verdictText(withAggregates(report, instance, { mean_m: 30000, best_m: 29000, std_m: 200 }, { mean_m: 31000, best_m: 31000 }), instance).join(" ");
    expect(win).toContain("is better than");
    const tie = verdictText(withAggregates(report, instance, { mean_m: 30900, best_m: 30000, std_m: 800 }, { mean_m: 31000, best_m: 31000 }), instance).join(" ");
    expect(tie).toContain("tie");
    expect(tie).not.toContain("is better than");
  });

  it("reports a loss honestly", () => {
    const loss = verdictText(withAggregates(report, instance, { mean_m: 32000, best_m: 31500, std_m: 300 }, { mean_m: 31000, best_m: 31000 }), instance).join(" ");
    expect(loss).toContain("Honest result");
    expect(loss).toContain("beat every GA run");
  });
});
