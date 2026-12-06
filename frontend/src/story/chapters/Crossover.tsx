// Chapter 6 — Two parents, two children (Order Crossover laboratory)
import { ChevronLeft, ChevronRight, Info, Pause, Play } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ChromosomeStrip, type GeneCell } from "../../components/ChromosomeStrip";
import { RoutePreview } from "../../components/RoutePreview";
import { api, ApiError } from "../../lib/api";
import { buildCrossoverFrames, isCompletePermutation } from "../../lib/crossoverPlayer";
import { km } from "../../lib/format";
import type { CrossoverTrace } from "../../lib/types";
import type { ChapterProps } from "../context";

interface LabState {
  trace: CrossoverTrace;
  distances: { parent1: number; parent2: number; child1: number; child2: number } | null;
  source: "recorded" | "lab";
}

export function CrossoverLab({ ctx, beat, playing, speed }: ChapterProps) {
  const rep = ctx.bundle.demo_reproduction;
  const recorded: LabState = useMemo(
    () => ({
      trace: rep.crossover!,
      distances: { parent1: rep.parent_distances[0], parent2: rep.parent_distances[1], child1: rep.distances_before_mutation[0], child2: rep.distances_before_mutation[1] },
      source: "recorded",
    }),
    [rep],
  );
  const [lab, setLab] = useState<LabState>(recorded);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const frames = useMemo(() => buildCrossoverFrames(lab.trace, (g) => `${ctx.names[g]} (#${g})`), [lab.trace, ctx.names]);
  const firstChild2 = frames.findIndex((f) => f.child === 2);
  const [frame, setFrame] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const n = lab.trace.parent1.length;

  // beat -> frame range
  const range: [number, number] = beat <= 0 ? [0, 1] : beat === 1 ? [2, firstChild2 - 1] : [firstChild2, frames.length - 1];
  useEffect(() => {
    if (beat <= 0) setFrame((f) => Math.min(Math.max(f, 0), 1));
    else if (beat === 1) setFrame(2);
    else if (beat === 2) setFrame(firstChild2);
    else setFrame(frames.length - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beat, firstChild2]);
  useEffect(() => {
    if (!autoplay || !playing || beat >= 3) return;
    if (frame >= range[1]) return;
    const id = window.setTimeout(() => setFrame((f) => f + 1), (ctx.reduced ? 250 : frames[frame].phase === "scan" ? 520 : 1300) / speed);
    return () => clearTimeout(id);
  }, [autoplay, playing, frame, range, speed, beat, frames, ctx.reduced]);

  const f = frames[Math.min(frame, frames.length - 1)];
  const cut: [number, number] = [lab.trace.cut_start, lab.trace.cut_end];
  const donorIsP2 = f.child === 1;
  const scanning = f.phase === "scan" && f.scanPointer !== null;

  const parentCells = (genes: number[], origin: "p1" | "p2", isDonor: boolean): GeneCell[] =>
    genes.map((g, i) => {
      const inSeg = i >= cut[0] && i <= cut[1];
      const segOwner = (f.child === 1 && origin === "p1") || (f.child === 2 && origin === "p2");
      return {
        gene: g,
        origin,
        emphasis: scanning && isDonor && i === f.scanPointer,
        struck: scanning && isDonor && i === f.scanPointer && f.scanAction === "skip",
        muted: f.phase !== "parents" && f.phase !== "cuts" && ((segOwner && !inSeg) || (!segOwner && !isDonor)),
      };
    });

  const shapes = useMemo(() => {
    const c1 = lab.trace.child1.genes;
    const c2 = lab.trace.child2.genes;
    return {
      p1: ctx.legs.route(lab.trace.parent1),
      p2: ctx.legs.route(lab.trace.parent2),
      c1: ctx.legs.route(c1),
      c2: ctx.legs.route(c2),
    };
  }, [lab.trace, ctx.legs]);

  async function recompute(a: number, b: number) {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    setBusy(true);
    setError(null);
    try {
      const r = await api.crossover({ scenario_id: ctx.bundle.scenario.id, parent1: lab.trace.parent1, parent2: lab.trace.parent2, cut_start: lo, cut_end: hi });
      setLab({ trace: r.trace, distances: (r.distances_m as LabState["distances"]) ?? null, source: "lab" });
      setFrame(0);
      setAutoplay(true);
    } catch (e) {
      setError(e instanceof ApiError && e.kind === "offline" ? "Changing cut points runs Order Crossover on the backend, which is offline. The recorded crossover is still shown." : String((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  const done = (c: 1 | 2) => (c === 1 ? frame >= firstChild2 - 1 : frame >= frames.length - 1);
  const child1Cells: GeneCell[] = (f.child === 1 ? f.cells : f.otherChild ?? []).map((c) => ({ gene: c.gene, origin: c.origin, emphasis: c.justPlaced }));
  const child2Cells: GeneCell[] = f.child === 2 ? f.cells.map((c) => ({ gene: c.gene, origin: c.origin, emphasis: c.justPlaced })) : Array.from({ length: n }, () => ({ gene: null }));
  const d = lab.distances;

  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="panel w-[min(1180px,95vw)] p-6">
        <div className="flex items-start justify-between gap-6">
          <div>
            <div className="label">Order Crossover (OX) · {lab.source === "recorded" ? `recorded in generation ${rep.generation}` : "recomputed by the backend"}</div>
            <div className="mt-1 h-12 max-w-[760px] text-lg text-white" aria-live="polite">{f.caption}</div>
          </div>
          <div className="flex items-center gap-1">
            <button className="icon-btn" onClick={() => setFrame((x) => Math.max(0, x - 1))} aria-label="Previous step"><ChevronLeft size={18} /></button>
            <button className="icon-btn" onClick={() => setAutoplay((a) => !a)} aria-label={autoplay ? "Pause steps" : "Play steps"}>{autoplay ? <Pause size={16} /> : <Play size={16} />}</button>
            <button className="icon-btn" onClick={() => setFrame((x) => Math.min(frames.length - 1, x + 1))} aria-label="Next step"><ChevronRight size={18} /></button>
            <span className="w-16 text-right text-xs text-ink-400 tabular">{frame + 1}/{frames.length}</span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-[1fr_auto] gap-x-6 gap-y-5">
          <ChromosomeStrip label="Parent 1" sublabel={d ? km(d.parent1) : undefined} cells={parentCells(lab.trace.parent1, "p1", !donorIsP2)} cut={f.phase === "parents" ? null : cut} pointer={scanning && !donorIsP2 ? f.scanPointer : null} pointerColor="#3b82f6" size="md" />
          <RoutePreview coords={shapes.p1.coords} bounds={ctx.bounds} width={130} height={58} color="#3b82f6" title="Parent 1 route" />
          <ChromosomeStrip label="Parent 2" sublabel={d ? km(d.parent2) : undefined} cells={parentCells(lab.trace.parent2, "p2", donorIsP2)} cut={f.phase === "parents" ? null : cut} pointer={scanning && donorIsP2 ? f.scanPointer : null} pointerColor="#fb923c" size="md" />
          <RoutePreview coords={shapes.p2.coords} bounds={ctx.bounds} width={130} height={58} color="#fb923c" title="Parent 2 route" />
          <div className="col-span-2 h-px bg-ink-600/50" />
          <ChromosomeStrip label="Child 1" sublabel={done(1) && d ? km(d.child1) : undefined} cells={child1Cells.length ? child1Cells : Array.from({ length: n }, () => ({ gene: null }))} size="md" />
          <div className="w-[130px]">{done(1) && <RoutePreview coords={shapes.c1.coords} bounds={ctx.bounds} width={130} height={58} color="#22d3ee" title="Child 1 route" />}</div>
          <ChromosomeStrip label="Child 2" sublabel={done(2) && d ? km(d.child2) : undefined} cells={child2Cells} size="md" />
          <div className="w-[130px]">{done(2) && <RoutePreview coords={shapes.c2.coords} bounds={ctx.bounds} width={130} height={58} color="#22d3ee" title="Child 2 route" />}</div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-6 text-xs text-ink-300">
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm bg-route2" /> inherited from Parent 1</span>
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm bg-p2" /> inherited from Parent 2</span>
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm border border-dashed border-ink-400" /> empty position</span>
          {f.skippedGenes.length > 0 && <span>skipped duplicates: <b className="text-bad tabular">{f.skippedGenes.join(", ")}</b></span>}
          {f.phase === "done" && <span className={isCompletePermutation(f.cells) ? "text-good" : "text-bad"}>{isCompletePermutation(f.cells) ? "✓ valid: each employee exactly once" : "invalid child"}</span>}
        </div>

        {beat >= 3 && (
          <motion.div className="mt-5 grid grid-cols-[1fr_1fr] gap-6 border-t border-ink-600/50 pt-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div>
              <div className="label">Try it — choose the crossover points</div>
              <div className="mt-2 flex items-center gap-3 text-xs">
                <span className="w-14">start {cut[0] + 1}</span>
                <input type="range" min={0} max={n - 1} value={cut[0]} disabled={busy} onChange={(e) => recompute(Number(e.target.value), cut[1])} className="grow" aria-label="Crossover start position" />
              </div>
              <div className="mt-1 flex items-center gap-3 text-xs">
                <span className="w-14">end {cut[1] + 1}</span>
                <input type="range" min={0} max={n - 1} value={cut[1]} disabled={busy} onChange={(e) => recompute(cut[0], Number(e.target.value))} className="grow" aria-label="Crossover end position" />
              </div>
              {error && <div className="mt-2 text-xs text-bad">{error}</div>}
              {lab.source === "lab" && <button className="btn mt-2" onClick={() => { setLab(recorded); setFrame(frames.length - 1); }}>Back to the recorded crossover</button>}
            </div>
            <p className="flex gap-2 text-xs leading-relaxed text-ink-400">
              <Info size={16} className="mt-0.5 shrink-0" />
              Crossover is inspired by biological recombination: children mix their parents' material. It is not meiosis — there are no chromosomes pairs, no
              chiasmata. OX is designed for orderings: it keeps a block of one parent's route intact and the relative order of the other's, and never duplicates an employee.
            </p>
          </motion.div>
        )}
      </div>
    </div>
  );
}

export function ChapterSix(p: ChapterProps) {
  return <CrossoverLab {...p} />;
}
