// Chapter 4 — What if routes could evolve?
// Chapter 5 — Survival of the shorter routes
import { Trophy } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ChromosomeStrip, plainCells } from "../../components/ChromosomeStrip";
import { RoutePreview } from "../../components/RoutePreview";
import { km } from "../../lib/format";
import type { Genes, TournamentRecord } from "../../lib/types";
import { clearLayer, setLine } from "../../map/layers";
import { COLORS } from "../../map/style";
import type { ChapterProps, StoryCtx } from "../context";

function useRoute(ctx: StoryCtx, genes: Genes | null) {
  return useMemo(() => (genes ? ctx.legs.route(genes) : null), [ctx.legs, genes]);
}

export function ChapterFour({ ctx, beat }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const pop = bundle.ga.initial_population.slice(0, 8);
  const [selected, setSelected] = useState(0);
  const [hoverGene, setHoverGene] = useState<number | null>(null);
  const bestIdx = useMemo(() => pop.reduce((b, p, i) => (p.distance_m < pop[b].distance_m ? i : b), 0), [pop]);
  const sel = pop[selected];
  const shape = useRoute(ctx, sel.genes);
  const shapes = useMemo(() => pop.map((p) => ctx.legs.route(p.genes)), [pop, ctx.legs]);

  useEffect(() => {
    markers.showAll();
    markers.setCollected([]);
    ctx.fitAll({ duration: 1500, padding: { top: 80, bottom: 160, left: 520, right: 60 } });
    return () => {
      clearLayer(map, "ch4-route");
      markers.highlight(null);
      markers.setOrderLabels(null);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    if (beat === 1) setSelected(bestIdx);
  }, [beat, bestIdx]);

  useEffect(() => {
    if (!shape || beat < 1) return clearLayer(map, "ch4-route");
    setLine(map, "ch4-route", shape.coords, { "line-color": COLORS.route, "line-width": 3, "line-opacity": 0.9 }, { glow: COLORS.route });
    markers.setOrderLabels(sel.genes);
  }, [shape, beat, map, markers, sel.genes]);

  useEffect(() => markers.highlight(hoverGene !== null ? [hoverGene] : null, hoverGene !== null), [hoverGene, markers]);

  const snap0 = bundle.ga.snapshots[0];
  return (
    <div className="absolute left-6 top-20 w-[480px] space-y-3">
      <div className="grid grid-cols-4 gap-2">
        {pop.map((p, i) => (
          <motion.button
            key={i}
            onClick={() => setSelected(i)}
            className={`panel overflow-hidden p-1 text-left ${selected === i && beat >= 1 ? "!border-route" : ""}`}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: ctx.reduced ? 0 : i * 0.08 }}
            aria-pressed={selected === i}
            aria-label={`Candidate route ${i + 1}, ${km(p.distance_m)}`}
          >
            <RoutePreview coords={shapes[i].coords} bounds={ctx.bounds} width={108} height={70} color={selected === i && beat >= 1 ? COLORS.route : "#64748b"} />
            <div className="px-1 pb-0.5 text-[11px] tabular text-ink-200">{km(p.distance_m, 1)}</div>
            {beat >= 2 && <div className="px-1 pb-1 text-[10px] tabular text-good">fitness {p.fitness.toFixed(4)}</div>}
          </motion.button>
        ))}
      </div>
      {beat >= 1 && (
        <motion.div className="panel p-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="label mb-2">Chromosome of candidate {selected + 1} — hover a gene</div>
          <ChromosomeStrip cells={plainCells(sel.genes)} size="xs" onHover={setHoverGene} hovered={hoverGene} />
          <div className="mt-3 h-5 text-xs text-ink-300">
            {hoverGene !== null ? (
              <>
                Gene <b className="text-gold">{hoverGene}</b> = {ctx.names[hoverGene]}, picked up {ordinal(sel.genes.indexOf(hoverGene) + 1)}.
              </>
            ) : (
              "Position in the strip = position in the pickup order."
            )}
          </div>
        </motion.div>
      )}
      {beat >= 2 && (
        <motion.div className="panel p-4 text-sm" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="font-mono text-base text-white">fitness = 1 / distance <span className="text-ink-400">(in km)</span></div>
          <p className="mt-1 text-xs text-ink-300">
            Shorter route ⇒ higher fitness. Candidate {selected + 1}: {km(sel.distance_m, 2)} ⇒ fitness {sel.fitness.toFixed(4)}. Distances come from the precomputed road matrix
            ({bundle.matrix.labels.length}×{bundle.matrix.labels.length}, {Math.round(bundle.matrix.asymmetry_ratio * 100)}% of pairs differ by direction because of one-way streets).
          </p>
        </motion.div>
      )}
      {beat >= 3 && snap0.population_distances && (
        <motion.div className="panel p-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="label">Generation 0 — all {snap0.population_distances.length} random routes</div>
          <MiniHistogram values={snap0.population_distances} />
          <div className="mt-1 flex justify-between text-[11px] text-ink-400 tabular">
            <span>best {km(snap0.best_distance, 1)}</span>
            <span>mean {km(snap0.mean_distance, 1)}</span>
            <span>worst {km(snap0.worst_distance, 1)}</span>
          </div>
        </motion.div>
      )}
    </div>
  );
}

function ordinal(k: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = k % 100;
  return k + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function MiniHistogram({ values, bins = 24, color = "#22d3ee", range }: { values: number[]; bins?: number; color?: string; range?: [number, number] }) {
  const [lo, hi] = range ?? [Math.min(...values), Math.max(...values)];
  const counts = new Array(bins).fill(0);
  for (const v of values) counts[Math.min(bins - 1, Math.max(0, Math.floor(((v - lo) / (hi - lo || 1)) * bins)))]++;
  const max = Math.max(...counts, 1);
  return (
    <div className="mt-2 flex h-16 items-end gap-[2px]" role="img" aria-label="Histogram of route distances in the population">
      {counts.map((c, i) => (
        <motion.div key={i} className="flex-1 rounded-t-[2px]" style={{ background: color }} initial={false} animate={{ height: `${(c / max) * 100}%`, opacity: c ? 0.85 : 0.15 }} transition={{ duration: 0.25 }} />
      ))}
    </div>
  );
}

function TournamentCard({ ctx, t, revealWinner, title }: { ctx: StoryCtx; t: TournamentRecord; revealWinner: boolean; title: string }) {
  const shapes = useMemo(() => t.participants.map((genes) => ctx.legs.route(genes)), [t, ctx.legs]);
  return (
    <div className="panel p-4">
      <div className="label mb-3">{title}</div>
      <div className="flex gap-2">
        {t.participants.map((_, i) => {
          const win = i === t.winner_position;
          return (
            <motion.div
              key={i}
              className="relative rounded-xl border p-2"
              style={{ borderColor: revealWinner && win ? COLORS.improved : "rgba(91,107,140,0.25)" }}
              animate={{ opacity: revealWinner && !win ? 0.35 : 1, scale: revealWinner && win ? 1.06 : 1 }}
              transition={{ duration: 0.5 }}
            >
              <RoutePreview coords={shapes[i].coords} bounds={ctx.bounds} width={112} height={78} color={revealWinner && win ? COLORS.improved : "#94a3b8"} />
              <div className="mt-1 text-sm font-semibold tabular text-white">{km(t.distances[i])}</div>
              <div className="text-[10px] text-ink-400">individual #{t.participant_indices[i]}</div>
              <AnimatePresence>
                {revealWinner && win && (
                  <motion.div className="absolute -right-2 -top-2 rounded-full bg-good p-1.5 text-ink-950" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>
                    <Trophy size={14} />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

export function ChapterFive({ ctx, beat }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const rep = bundle.demo_reproduction;
  const [t1, t2] = rep.tournaments;
  const active = beat >= 2 ? t2 : t1;
  const shapes = useMemo(() => active.participants.map((g) => ctx.legs.route(g)), [active, ctx.legs]);
  const showWinner = beat === 1 || beat >= 2;

  useEffect(() => {
    markers.showAll();
    markers.setOrderLabels(null);
    ctx.fitAll({ duration: 1200, padding: { top: 80, bottom: 160, left: 60, right: 520 } });
    return () => {
      for (let i = 0; i < 3; i++) clearLayer(map, `ch5-r${i}`);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    shapes.forEach((s, i) => {
      const win = i === active.winner_position;
      setLine(map, `ch5-r${i}`, s.coords, {
        "line-color": showWinner && win ? COLORS.improved : "#94a3b8",
        "line-width": showWinner && win ? 3.5 : 1.5,
        "line-opacity": showWinner && !win ? 0.15 : 0.6,
      });
    });
  }, [shapes, active, showWinner, map]);

  return (
    <div className="absolute right-6 top-20 w-[480px] space-y-3">
      <TournamentCard ctx={ctx} t={t1} revealWinner={beat >= 1} title={`Tournament 1 — ${t1.participants.length} random individuals, shortest wins`} />
      {beat >= 2 && (
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
          <TournamentCard ctx={ctx} t={t2} revealWinner={beat >= 2} title="Tournament 2 — chooses the second parent" />
        </motion.div>
      )}
      {beat >= 3 && (
        <motion.div className="panel p-4 text-xs leading-relaxed text-ink-300" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          Parents: <b className="text-route2">{km(rep.parent_distances[0])}</b> and <b className="text-p2">{km(rep.parent_distances[1])}</b>. Short routes win more
          tournaments, so they reproduce more often. But the contestants are drawn at random: a mediocre route can still win against weaker ones. That keeps the
          population diverse — without diversity, evolution stalls.
          <div className="mt-2 text-[11px] text-ink-400">Real tournament from generation {rep.generation} of the recorded run (seed {bundle.ga.seed}).</div>
        </motion.div>
      )}
    </div>
  );
}
