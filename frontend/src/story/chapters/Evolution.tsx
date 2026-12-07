// Chapter 8 — Generation after generation (replay of the recorded GA history)
import { Pause, Play, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Area, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Counter, Stat } from "../../components/Counter";
import { km, pct } from "../../lib/format";
import { shapeFromDTO } from "../../lib/routeGeometry";
import type { GenerationSnapshot, StoryBundle } from "../../lib/types";
import { clearLayer, setLine } from "../../map/layers";
import { COLORS } from "../../map/style";
import type { ChapterProps } from "../context";
import { MiniHistogram } from "./Population";

export function convergenceSummary(snaps: GenerationSnapshot[]) {
  const last = snaps[snaps.length - 1];
  let lastImprovement = 0;
  for (const s of snaps) if (s.improved) lastImprovement = s.generation;
  const first = snaps[0];
  return {
    generations: last.generation,
    lastImprovement,
    stagnantFor: last.generation - lastImprovement,
    improvementPct: ((first.best_so_far_distance - last.best_so_far_distance) / first.best_so_far_distance) * 100,
    improvements: snaps.filter((s) => s.improved && s.generation > 0).length,
    diversityStart: first.diversity,
    diversityEnd: last.diversity,
  };
}

export function useGenerationGeometry(bundle: StoryBundle) {
  return useMemo(() => {
    const m = new Map<string, ReturnType<typeof shapeFromDTO>>();
    for (const [k, g] of Object.entries(bundle.ga.best_geometries)) m.set(k, shapeFromDTO(g));
    return m;
  }, [bundle]);
}

export function ChapterEight({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const snaps = bundle.ga.snapshots;
  const G = snaps.length - 1;
  const [g, setG] = useState(0);
  const [auto, setAuto] = useState(true);
  const [flash, setFlash] = useState(false);
  const geoms = useGenerationGeometry(bundle);
  const s = snaps[g];
  const key = s.best_so_far_genes.join(",");
  const prevKey = useRef(key);
  const summary = useMemo(() => convergenceSummary(snaps), [snaps]);
  const chartData = useMemo(
    () => snaps.map((x) => ({ g: x.generation, best: x.best_so_far_distance / 1000, mean: x.mean_distance / 1000, band: [x.quantiles[0] / 1000, x.quantiles[4] / 1000] as [number, number] })),
    [snaps],
  );
  const histRange: [number, number] = useMemo(() => [snaps[G].best_so_far_distance, snaps[0].quantiles[4]], [snaps, G]);

  useEffect(() => {
    markers.showAll();
    markers.setCollected([]);
    ctx.fitAll({ duration: 1200, padding: { top: 80, bottom: 150, left: 60, right: 480 } });
    return () => {
      clearLayer(map, "ch8-best");
      clearLayer(map, "ch8-prev");
      markers.setOrderLabels(null);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    if (beat === 0) setG(0);
    if (beat >= 2) setG(G);
  }, [beat, G]);

  // replay ~ 20 s at 1× for the whole history
  useEffect(() => {
    if (beat !== 1 || !playing || !auto || g >= G) return;
    const step = Math.max(1, Math.round(G / 220));
    const id = window.setTimeout(() => setG((x) => Math.min(G, x + step)), (ctx.reduced ? 40 : 90) / speed);
    return () => clearTimeout(id);
  }, [beat, playing, auto, g, G, speed, ctx.reduced]);

  useEffect(() => {
    const shape = geoms.get(key);
    if (!shape) return;
    const changed = prevKey.current !== key;
    const prevShape = geoms.get(prevKey.current);
    if (changed && prevShape) setLine(map, "ch8-prev", prevShape.coords, { "line-color": "#64748b", "line-width": 1.5, "line-opacity": 0.4 });
    setLine(map, "ch8-best", shape.coords, { "line-color": changed ? COLORS.improved : COLORS.route, "line-width": 3.5, "line-opacity": 0.95 }, { glow: changed ? COLORS.improved : COLORS.route });
    markers.setOrderLabels(s.best_so_far_genes);
    if (changed && g > 0) {
      setFlash(true);
      const id = window.setTimeout(() => {
        setFlash(false);
        setLine(map, "ch8-best", shape.coords, { "line-color": COLORS.route, "line-width": 3.5, "line-opacity": 0.95 });
      }, 700);
      prevKey.current = key;
      return () => clearTimeout(id);
    }
    prevKey.current = key;
  }, [key, geoms, map, markers, s.best_so_far_genes, g]);

  const improvement = ((snaps[0].best_so_far_distance - s.best_so_far_distance) / snaps[0].best_so_far_distance) * 100;

  return (
    <>
      <div className="absolute right-5 top-16 bottom-[150px] w-[450px] space-y-3 overflow-y-auto">
        <div className="panel p-4">
          <div className="flex items-baseline justify-between">
            <div>
              <div className="label">Generation</div>
              <div className="text-4xl font-semibold text-white tabular">{g}<span className="text-lg text-ink-400"> / {G}</span></div>
            </div>
            <AnimatePresence>
              {flash && (
                <motion.div className="flex items-center gap-1 rounded-full bg-good/15 px-3 py-1 text-sm font-semibold text-good" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                  <Sparkles size={14} /> new best
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Stat label="Best so far" tone="route"><Counter value={s.best_so_far_distance} format={(v) => km(v)} duration={0.25} /></Stat>
            <Stat label="Population mean"><Counter value={s.mean_distance} format={(v) => km(v, 1)} duration={0.25} /></Stat>
            <Stat label="Improvement vs gen 0" tone="good">{pct(improvement)}</Stat>
            <Stat label="Diversity">{s.diversity.toFixed(2)} <span className="text-xs text-ink-400">({Math.round(s.unique_ratio * 100)}% unique)</span></Stat>
          </div>
        </div>
        <div className="panel p-3">
          <div className="label mb-1 px-1">Convergence (km)</div>
          <div className="h-36">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData.slice(0, g + 1)} margin={{ top: 5, right: 8, bottom: 0, left: -18 }}>
                <XAxis dataKey="g" type="number" domain={[0, G]} tick={{ fontSize: 10, fill: "#8b9ab8" }} stroke="#22304f" />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#8b9ab8" }} stroke="#22304f" />
                <Tooltip contentStyle={{ background: "#0e1629", border: "1px solid #22304f", fontSize: 12 }} formatter={(v) => (Array.isArray(v) ? v.map((x) => Number(x).toFixed(2)).join(" – ") : Number(v).toFixed(2))} />
                <Area dataKey="band" stroke="none" fill="#3b82f6" fillOpacity={0.15} isAnimationActive={false} name="p10–p90" />
                <Line dataKey="mean" stroke="#94a3b8" dot={false} strokeWidth={1.2} isAnimationActive={false} name="mean" />
                <Line dataKey="best" stroke="#22d3ee" dot={false} strokeWidth={2} isAnimationActive={false} type="stepAfter" name="best so far" />
                <ReferenceLine x={g} stroke="#facc15" strokeDasharray="3 3" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="panel p-3">
          <div className="label px-1">Fitness distribution — distances of all {s.population_distances?.length ?? 0} routes</div>
          {s.population_distances && <MiniHistogram values={s.population_distances.filter((v) => v <= histRange[1])} range={histRange} bins={30} />}
          <div className="mt-1 flex justify-between px-1 text-[10px] text-ink-400 tabular">
            <span>{km(histRange[0], 1)} (shorter)</span>
            <span>{km(histRange[1], 1)}</span>
          </div>
        </div>
      </div>
      {beat >= 3 && (
        <motion.div className="absolute bottom-[150px] left-6 w-[400px] panel p-4 text-xs leading-relaxed text-ink-300" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          {summary.improvements} genuine improvements; the best route got {pct(summary.improvementPct)} shorter than the best random route of generation 0.
          {summary.stagnantFor > 20 ? (
            <>
              {" "}The last improvement happened in generation {summary.lastImprovement}; the {summary.stagnantFor} generations after it found nothing better. Diversity dropped from{" "}
              {summary.diversityStart.toFixed(2)} to {summary.diversityEnd.toFixed(2)}: the population has <b className="text-white">converged</b>. That may be the optimum — or a{" "}
              <b className="text-white">local optimum</b>. With {bundle.scenario.employees.length} employees we cannot check exhaustively; the GA vs Simulated Annealing comparison tests it over many seeds.
            </>
          ) : (
            <> It was still improving when the generation limit stopped it.</>
          )}
        </motion.div>
      )}
      <div className="absolute left-[calc(50%-235px)] top-4 flex w-[min(480px,40vw)] -translate-x-1/2 items-center gap-3 panel px-3 py-2">
        <button className="icon-btn" onClick={() => setAuto((a) => !a)} aria-label={auto ? "Pause replay" : "Play replay"}>{auto ? <Pause size={16} /> : <Play size={16} />}</button>
        <input type="range" min={0} max={G} value={g} onChange={(e) => { setAuto(false); setG(Number(e.target.value)); }} className="grow" aria-label="Generation" />
        <span className="w-44 shrink-0 text-right text-xs tabular text-ink-300">gen {g} · {s.evaluations.toLocaleString("en-US")} evals</span>
      </div>
    </>
  );
}
