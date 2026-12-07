// The Simulated Annealing records in the bundle are genuine backend output; these tests check that
// what the story displays is consistent with the Metropolis rule and the cooling schedule.
import { describe, expect, it } from "vitest";
import { DECISION, acceptanceProbability, annealingSummary, exampleMoves, heat, temperatureColor } from "../lib/annealing";
import { loadBundle } from "./bundle";

const sa = loadBundle().sa;

describe("acceptanceProbability", () => {
  it("is 1 for shorter routes, exp(-Δ/T) for longer ones and 0 at zero temperature", () => {
    expect(acceptanceProbability(-10, 100)).toBe(1);
    expect(acceptanceProbability(100, 100)).toBeCloseTo(Math.exp(-1));
    expect(acceptanceProbability(100, 0)).toBe(0);
  });
});

describe("recorded SA run", () => {
  it("every recorded decision obeys the Metropolis rule", () => {
    expect(sa.moves.length).toBeGreaterThan(50);
    for (const m of sa.moves) {
      expect(DECISION[m.decision]).toBeDefined();
      expect(m.delta).toBeCloseTo(m.candidate_distance - m.current_distance, 0);
      if (m.decision === "accepted_worse") {
        expect(m.delta).toBeGreaterThan(0);
        expect(m.random_value!).toBeLessThan(m.probability);
        expect(m.probability).toBeCloseTo(acceptanceProbability(m.delta, m.temperature), 2);
      }
      if (m.decision === "rejected") expect(m.random_value === null || m.random_value >= m.probability).toBe(true);
      if (m.decision === "improved") expect(m.delta).toBeLessThan(0);
    }
  });

  it("cools geometrically from the calibrated start temperature and never loses its best route", () => {
    const s = sa.snapshots;
    expect(s[0].temperature).toBeCloseTo(sa.calibration.initial_temperature, 3);
    for (let k = 1; k < s.length; k++) {
      expect(s[k].temperature).toBeLessThan(s[k - 1].temperature);
      expect(s[k].best_so_far_distance).toBeLessThanOrEqual(s[k - 1].best_so_far_distance + 1e-6);
      expect(s[k].best_so_far_distance).toBeLessThanOrEqual(s[k].current_distance + 1e-6);
    }
    expect(s[s.length - 1].best_so_far_distance).toBeCloseTo(sa.summary.best_distance_m, 0);
  });

  it("starts from the Chapter 2 random route and has the GA's evaluation budget", () => {
    const b = loadBundle();
    expect(sa.initial.genes).toEqual(b.random_route.genes);
    expect(sa.summary.evaluations).toBe(b.ga.summary.evaluations);
    expect(b.race.sa.genes).toEqual(sa.summary.best_genes);
  });

  it("provides one example of each outcome for the acceptance chapter", () => {
    const ex = exampleMoves(sa.moves);
    expect(ex.improved?.decision).toBe("improved");
    expect(ex.uphill?.decision).toBe("accepted_worse");
    expect(ex.rejected?.decision).toBe("rejected");
  });

  it("summary counts add up", () => {
    const sum = annealingSummary(sa.snapshots);
    const t = sum.totals;
    expect(t.improved + t.equal + t.uphill + t.rejected).toBe(sum.last.iteration);
    expect(t.uphill).toBeGreaterThan(0);
  });
});

describe("temperature colour scale", () => {
  it("maps T0 to hot and T_min to cold", () => {
    expect(heat(1000, 1000, 1)).toBe(1);
    expect(heat(1, 1000, 1)).toBe(0);
    expect(heat(Math.sqrt(1000), 1000, 1)).toBeCloseTo(0.5);
    expect(temperatureColor(1)).toBe("rgb(239, 68, 68)");
    expect(temperatureColor(0)).toBe("rgb(59, 130, 246)");
  });
});
