// Turns a backend CrossoverTrace into a sequence of visual frames.
// Nothing is recomputed here: every frame is a direct reading of the trace
// (inherited positions, the circular scan, skipped duplicates, placements).
import type { ChildTrace, CrossoverTrace, Genes } from "./types";

export type CellOrigin = "p1" | "p2" | null;

export interface ChildCell {
  gene: number | null;
  origin: CellOrigin;
  justPlaced: boolean;
}

export interface CrossoverFrame {
  phase: "parents" | "cuts" | "segment" | "empty" | "scan" | "done";
  child: 1 | 2;
  caption: string;
  cells: ChildCell[]; // child being built
  otherChild: ChildCell[] | null; // completed first child while building the second
  scanPointer: number | null; // position in the donor parent being read
  scanAction: "place" | "skip" | null;
  skippedGenes: number[];
}

function originOf(parentNo: 1 | 2): CellOrigin {
  return parentNo === 1 ? "p1" : "p2";
}

function childFrames(trace: CrossoverTrace, ct: ChildTrace, childNo: 1 | 2, previous: ChildCell[] | null, name: (g: number) => string): CrossoverFrame[] {
  const n = ct.genes.length;
  const segParent: Genes = ct.segment_parent === 1 ? trace.parent1 : trace.parent2;
  const segOrigin = originOf(ct.segment_parent);
  const fillOrigin = originOf(ct.fill_parent);
  const frames: CrossoverFrame[] = [];
  const empty: ChildCell[] = Array.from({ length: n }, () => ({ gene: null, origin: null, justPlaced: false }));
  const cells = empty.map((c) => ({ ...c }));
  for (const p of ct.inherited_positions) cells[p] = { gene: segParent[p], origin: segOrigin, justPlaced: true };
  frames.push({
    phase: "segment", child: childNo, otherChild: previous, scanPointer: null, scanAction: null, skippedGenes: [],
    caption: `Child ${childNo} copies positions ${trace.cut_start + 1}–${trace.cut_end + 1} straight from Parent ${ct.segment_parent}.`,
    cells: cells.map((c) => ({ ...c })),
  });
  frames.push({
    phase: "empty", child: childNo, otherChild: previous, scanPointer: null, scanAction: null, skippedGenes: [],
    caption: `${n - ct.inherited_positions.length} positions are still empty. They will be filled in Parent ${ct.fill_parent}'s order.`,
    cells: cells.map((c) => ({ ...c, justPlaced: false })),
  });
  const skipped: number[] = [];
  for (const step of ct.steps) {
    for (const c of cells) c.justPlaced = false;
    if (step.action === "place" && step.child_position !== null) {
      cells[step.child_position] = { gene: step.gene, origin: fillOrigin, justPlaced: true };
    } else skipped.push(step.gene);
    frames.push({
      phase: "scan", child: childNo, otherChild: previous, scanPointer: step.donor_position, scanAction: step.action,
      skippedGenes: [...skipped],
      caption: step.action === "skip"
        ? `${name(step.gene)} is already in Child ${childNo} — skip it (no employee may appear twice).`
        : `${name(step.gene)} is new — place it in the next empty slot (position ${(step.child_position ?? 0) + 1}).`,
      cells: cells.map((c) => ({ ...c })),
    });
  }
  frames.push({
    phase: "done", child: childNo, otherChild: previous, scanPointer: null, scanAction: null, skippedGenes: [...skipped],
    caption: `Child ${childNo} is complete: every employee exactly once.`,
    cells: cells.map((c) => ({ ...c, justPlaced: false })),
  });
  return frames;
}

export function buildCrossoverFrames(trace: CrossoverTrace, name: (g: number) => string = (g) => `#${g}`): CrossoverFrame[] {
  const n = trace.parent1.length;
  const blank: ChildCell[] = Array.from({ length: n }, () => ({ gene: null, origin: null, justPlaced: false }));
  const intro: CrossoverFrame[] = [
    { phase: "parents", child: 1, cells: blank, otherChild: null, scanPointer: null, scanAction: null, skippedGenes: [],
      caption: "Two parents, chosen by tournaments. Each is a complete pickup order." },
    { phase: "cuts", child: 1, cells: blank, otherChild: null, scanPointer: null, scanAction: null, skippedGenes: [],
      caption: `Two crossover points are chosen: positions ${trace.cut_start + 1} to ${trace.cut_end + 1}.` },
  ];
  const c1 = childFrames(trace, trace.child1, 1, null, name);
  const done1 = c1[c1.length - 1].cells;
  const c2 = childFrames(trace, trace.child2, 2, done1, name);
  return [...intro, ...c1, ...c2];
}

/** True when the frame's child cells contain every employee exactly once (the invariant we display). */
export function isCompletePermutation(cells: ChildCell[]): boolean {
  const g = cells.map((c) => c.gene);
  if (g.some((x) => x === null)) return false;
  const s = new Set(g);
  return s.size === g.length && Math.min(...(g as number[])) === 1 && Math.max(...(g as number[])) === g.length;
}
