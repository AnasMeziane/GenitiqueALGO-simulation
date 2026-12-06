// Chapter 7 — A little randomness (mutation laboratory)
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ChromosomeStrip, type GeneCell } from "../../components/ChromosomeStrip";
import { api, ApiError } from "../../lib/api";
import { km } from "../../lib/format";
import type { MutationDemo } from "../../lib/types";
import { clearLayer, setLine } from "../../map/layers";
import { COLORS } from "../../map/style";
import type { ChapterProps } from "../context";

const OPS: { id: MutationDemo["operator"]; title: string; text: string }[] = [
  { id: "swap", title: "Swap", text: "Two employees exchange their places in the pickup order." },
  { id: "inversion", title: "Inversion", text: "The stretch between two positions is driven in reverse order." },
  { id: "insertion", title: "Insertion", text: "One employee is taken out and re-inserted elsewhere." },
];

export function ChapterSeven({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const demos = useMemo(() => Object.fromEntries(bundle.mutation_demos.map((d) => [d.operator, d])) as Record<string, MutationDemo>, [bundle]);
  const [op, setOp] = useState<MutationDemo["operator"]>("swap");
  const [custom, setCustom] = useState<MutationDemo | null>(null);
  const [positions, setPositions] = useState<[number, number]>(demos.swap.positions);
  const [error, setError] = useState<string | null>(null);
  const demo = custom && custom.operator === op ? custom : demos[op];
  const applied = beat >= 1;
  const genes = applied ? demo.after : demo.before;
  const before = useMemo(() => ctx.legs.route(demo.before), [demo, ctx.legs]);
  const after = useMemo(() => ctx.legs.route(demo.after), [demo, ctx.legs]);
  const [i, j] = demo.positions;

  // beat 2: cycle through inversion and insertion automatically
  useEffect(() => {
    if (beat === 1) setOp("swap");
    if (beat !== 2 || !playing) return;
    setOp("inversion");
    const id = window.setTimeout(() => setOp("insertion"), 3500 / speed);
    return () => clearTimeout(id);
  }, [beat, playing, speed]);

  useEffect(() => {
    markers.showAll();
    ctx.fitAll({ duration: 1200, padding: { top: 70, bottom: 400, left: 60, right: 60 } });
    return () => {
      clearLayer(map, "ch7-before");
      clearLayer(map, "ch7-after");
      markers.highlight(null);
      markers.setOrderLabels(null);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    setLine(map, "ch7-before", before.coords, { "line-color": "#94a3b8", "line-width": 2, "line-opacity": applied ? 0.35 : 0.9, "line-dasharray": applied ? [2, 2] : [1, 0] });
    if (applied) setLine(map, "ch7-after", after.coords, { "line-color": COLORS.mutation, "line-width": 3.5, "line-opacity": 0.95 }, { glow: COLORS.mutation });
    else clearLayer(map, "ch7-after");
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    const touched = op === "inversion" ? demo.before.slice(lo, hi + 1) : op === "swap" ? [demo.before[i], demo.before[j]] : [demo.before[i]];
    markers.highlight(touched, false);
    markers.setOrderLabels(genes);
  }, [before, after, applied, map, markers, demo, op, i, j, genes]);

  const cells: GeneCell[] = genes.map((g, k) => {
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    const touchedPos = op === "swap" ? k === i || k === j : op === "inversion" ? k >= lo && k <= hi : applied ? k === j : k === i;
    return { gene: g, origin: touchedPos ? "mut" : "plain", emphasis: touchedPos && applied };
  });
  const delta = demo.distance_after_m - demo.distance_before_m;

  async function tryPositions(p: [number, number]) {
    setPositions(p);
    if (p[0] === p[1]) return;
    setError(null);
    try {
      const r = await api.mutation({ scenario_id: bundle.scenario.id, genes: demos[op].before, operator: op, positions: p });
      setCustom({ ...r.mutation, distance_before_m: r.distance_before_m ?? 0, distance_after_m: r.distance_after_m ?? 0 });
    } catch (e) {
      setError(e instanceof ApiError && e.kind === "offline" ? "Custom positions run on the backend, which is offline — showing the recorded example." : (e as Error).message);
    }
  }

  return (
    <div className="absolute inset-x-0 bottom-[150px] flex justify-center">
      <div className="panel w-[min(1000px,94vw)] p-5">
        <div className="flex items-center justify-between">
          <div className="flex gap-1" role="tablist" aria-label="Mutation operator">
            {OPS.map((o) => (
              <button key={o.id} role="tab" aria-selected={op === o.id} className={`btn ${op === o.id ? "btn-active" : ""}`} onClick={() => { setOp(o.id); setCustom(null); setPositions(demos[o.id].positions); }}>
                {o.title}
              </button>
            ))}
          </div>
          <div className="text-xs text-ink-400">Applied to Child 1 from the crossover · positions {i + 1} and {j + 1}</div>
        </div>
        <p className="mt-3 text-sm text-ink-200">{OPS.find((o) => o.id === op)!.text}</p>
        <div className="mt-4 flex items-center justify-between gap-4">
          <ChromosomeStrip cells={cells} size="md" keyByGene label={applied ? "After" : "Before"} />
          <div className="flex w-[150px] shrink-0 flex-col gap-2">
            <div>
              <div className="label">Before</div>
              <div className="text-lg font-semibold tabular text-white">{km(demo.distance_before_m)}</div>
            </div>
            {applied && (
              <motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
                <div className="label">After</div>
                <div className={`text-lg font-semibold tabular ${delta < 0 ? "text-good" : delta > 0 ? "text-bad" : "text-white"}`}>
                  {km(demo.distance_after_m)} <span className="block text-xs">({delta > 0 ? "+" : ""}{(delta / 1000).toFixed(2)} km)</span>
                </div>
              </motion.div>
            )}
          </div>
        </div>
        {beat >= 3 && (
          <motion.div className="mt-4 grid grid-cols-[1fr_1fr] gap-6 border-t border-ink-600/50 pt-3" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <p className="text-xs leading-relaxed text-ink-300">
              Mutation is blind: it can make a route better or worse (here: <b className={delta < 0 ? "text-good" : "text-bad"}>{delta < 0 ? "better" : delta > 0 ? "worse" : "unchanged"}</b>). Its job
              is exploration — producing orders that crossover alone could never create from the current population. Selection then decides what survives.
              In the recorded run, {bundle.ga.event_counts.MutationApplied ?? 0} of the recorded children were mutated (rate {String(bundle.ga.config.mutation_rate)}).
            </p>
            <div className="text-xs">
              <div className="label">Try other positions</div>
              <div className="mt-2 flex items-center gap-2">
                {[0, 1].map((k) => (
                  <select key={k} className="field !w-20" value={positions[k]} onChange={(e) => tryPositions(k === 0 ? [Number(e.target.value), positions[1]] : [positions[0], Number(e.target.value)])} aria-label={`Mutation position ${k + 1}`}>
                    {demo.before.map((_, p) => (
                      <option key={p} value={p}>pos {p + 1}</option>
                    ))}
                  </select>
                ))}
              </div>
              {error && <div className="mt-2 text-bad">{error}</div>}
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
