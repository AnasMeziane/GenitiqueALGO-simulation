// The crossover player must be a faithful reading of the backend trace:
// frames never invent genes, the final frames equal the backend children,
// and every child shown as complete is a valid permutation.
import { describe, expect, it } from "vitest";
import { buildCrossoverFrames, isCompletePermutation, type ChildCell } from "../lib/crossoverPlayer";
import type { CrossoverTrace } from "../lib/types";
import { loadBundle } from "./bundle";

// Hand-checked OX1 example: p1 = 1 2 3 4, p2 = 4 3 2 1, segment = positions 1..2 (0-based).
// Child 1 keeps [_,2,3,_] from p1, then reads p2 circularly from position 3: 1 (place @3), 4 (place @0), 3 (skip), 2 (skip).
const HAND: CrossoverTrace = {
  operator: "OX",
  cut_start: 1,
  cut_end: 2,
  parent1: [1, 2, 3, 4],
  parent2: [4, 3, 2, 1],
  child1: {
    genes: [4, 2, 3, 1],
    segment_parent: 1,
    fill_parent: 2,
    inherited_positions: [1, 2],
    steps: [
      { donor_position: 3, gene: 1, action: "place", child_position: 3 },
      { donor_position: 0, gene: 4, action: "place", child_position: 0 },
      { donor_position: 1, gene: 3, action: "skip", child_position: null },
      { donor_position: 2, gene: 2, action: "skip", child_position: null },
    ],
  },
  child2: {
    genes: [1, 3, 2, 4],
    segment_parent: 2,
    fill_parent: 1,
    inherited_positions: [1, 2],
    steps: [
      { donor_position: 3, gene: 4, action: "place", child_position: 3 },
      { donor_position: 0, gene: 1, action: "place", child_position: 0 },
      { donor_position: 1, gene: 2, action: "skip", child_position: null },
      { donor_position: 2, gene: 3, action: "skip", child_position: null },
    ],
  },
};

const genesOf = (cells: ChildCell[]) => cells.map((c) => c.gene);

function checkTrace(trace: CrossoverTrace) {
  const frames = buildCrossoverFrames(trace);
  // 2 intro frames + per child: segment, empty, one per step, done
  expect(frames).toHaveLength(2 + (3 + trace.child1.steps.length) + (3 + trace.child2.steps.length));

  for (const [no, ct] of [[1, trace.child1], [2, trace.child2]] as const) {
    const own = frames.filter((f) => f.child === no && f.phase !== "parents" && f.phase !== "cuts");
    const done = own[own.length - 1];
    expect(done.phase).toBe("done");
    expect(genesOf(done.cells)).toEqual(ct.genes);
    expect(isCompletePermutation(done.cells)).toBe(true);
    // skipped genes are exactly the ones already inherited from the segment parent
    const segParent = ct.segment_parent === 1 ? trace.parent1 : trace.parent2;
    const inherited = new Set(ct.inherited_positions.map((p) => segParent[p]));
    expect(done.skippedGenes).toHaveLength(ct.steps.filter((s) => s.action === "skip").length);
    for (const g of done.skippedGenes) expect(inherited.has(g)).toBe(true);
    // no frame ever shows the same employee twice, and origins match the trace
    for (const f of own) {
      const placed = f.cells.filter((c) => c.gene !== null).map((c) => c.gene);
      expect(new Set(placed).size).toBe(placed.length);
      f.cells.forEach((c, i) => {
        if (c.gene === null) return;
        const fromSegment = ct.inherited_positions.includes(i);
        expect(c.origin).toBe(fromSegment ? (ct.segment_parent === 1 ? "p1" : "p2") : ct.fill_parent === 1 ? "p1" : "p2");
      });
    }
    // the scan pointer walks exactly the donor positions recorded by the backend
    expect(own.filter((f) => f.phase === "scan").map((f) => f.scanPointer)).toEqual(ct.steps.map((s) => s.donor_position));
  }
  // while child 2 is built, completed child 1 stays visible
  const c2 = frames.filter((f) => f.child === 2);
  for (const f of c2) expect(f.otherChild && genesOf(f.otherChild)).toEqual(trace.child1.genes);
}

describe("buildCrossoverFrames", () => {
  it("replays a hand-checked OX1 example step by step", () => {
    const frames = buildCrossoverFrames(HAND, (g) => `E${g}`);
    const c1 = frames.filter((f) => f.child === 1 && f.phase !== "parents" && f.phase !== "cuts");
    expect(genesOf(c1[0].cells)).toEqual([null, 2, 3, null]);
    expect(genesOf(c1[2].cells)).toEqual([null, 2, 3, 1]);
    expect(genesOf(c1[3].cells)).toEqual([4, 2, 3, 1]);
    expect(c1[4].scanAction).toBe("skip");
    expect(c1[4].caption).toContain("E3");
    expect(c1[4].caption).toContain("skip");
    checkTrace(HAND);
  });

  it("is faithful to every real crossover trace recorded by the backend GA", () => {
    const bundle = loadBundle();
    const traces = [bundle.demo_reproduction.crossover, ...bundle.ga.reproductions.map((r) => r.crossover)].filter(Boolean) as CrossoverTrace[];
    expect(traces.length).toBeGreaterThan(10);
    for (const t of traces) checkTrace(t);
  });
});

describe("isCompletePermutation", () => {
  const cell = (gene: number | null): ChildCell => ({ gene, origin: null, justPlaced: false });
  it("accepts 1..n exactly once", () => expect(isCompletePermutation([3, 1, 2].map(cell))).toBe(true));
  it("rejects gaps, duplicates and out-of-range genes", () => {
    expect(isCompletePermutation([1, null, 3].map(cell))).toBe(false);
    expect(isCompletePermutation([1, 1, 3].map(cell))).toBe(false);
    expect(isCompletePermutation([1, 2, 4].map(cell))).toBe(false);
  });
});
