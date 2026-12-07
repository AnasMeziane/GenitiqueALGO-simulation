// Chapters 9–11 — Simulated Annealing: one route, a temperature, and the courage to go uphill.
// Everything shown is the backend's recorded SA run (bundle.sa): its moves, decisions, levels and trace.
import { Pause, Play, Sparkles, Thermometer } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChromosomeStrip, type GeneCell } from "../../components/ChromosomeStrip";
import { Counter, Stat } from "../../components/Counter";
import { DECISION, acceptanceProbability, annealingSummary, exampleMoves, heat, signedMetres, temperatureColor, temperatureWord } from "../../lib/annealing";
import { ALG_COLOR, km, pct } from "../../lib/format";
import type { AnnealingMove, MutationDemo, StoryBundle } from "../../lib/types";
import { clearLayer, setLine } from "../../map/layers";
import { COLORS } from "../../map/style";
import type { ChapterProps } from "../context";

const SA = ALG_COLOR.simulated_annealing;
const OPS: { id: MutationDemo["operator"]; title: string; text: string }[] = [
  { id: "swap", title: "Swap", text: "Two employees exchange their places in the pickup order — the default, simplest neighbour." },
  { id: "inversion", title: "Inversion", text: "A stretch of the route is driven in reverse order (a 2-opt-style move; one-way streets make it asymmetric)." },
  { id: "insertion", title: "Insertion", text: "One employee is taken out and picked up somewhere else in the order." },
];

function moveCells(genes: number[], op: string, positions: [number, number], applied: boolean): GeneCell[] {
  const [i, j] = positions;
  const lo = Math.min(i, j);
  const hi = Math.max(i, j);
  return genes.map((g, k) => {
    const touched = op === "swap" ? k === i || k === j : op === "inversion" ? k >= lo && k <= hi : applied ? k === j : k === i;
    return { gene: g, origin: touched ? "sa" : "plain", emphasis: touched && applied };
  });
}

/** Thermometer: the temperature's place between T_min and T0 on a log scale, with colour and a word. */
export function ThermoBar({ t, t0, tMin }: { t: number; t0: number; tMin: number }) {
  const f = heat(t, t0, tMin);
  return (
    <div className="flex items-center gap-3" role="meter" aria-label="Annealing temperature" aria-valuemin={tMin} aria-valuemax={t0} aria-valuenow={t} aria-valuetext={`${t.toFixed(1)} metres (${temperatureWord(f)})`}>
      <Thermometer size={18} style={{ color: temperatureColor(f) }} aria-hidden />
      <div className="relative h-2.5 grow overflow-hidden rounded-full bg-ink-700">
        <div className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-200" style={{ width: `${Math.max(2, f * 100)}%`, background: `linear-gradient(90deg, #3b82f6, ${temperatureColor(f)})` }} />
      </div>
      <span className="w-12 text-right text-xs font-semibold uppercase tracking-wide" style={{ color: temperatureColor(f) }}>{temperatureWord(f)}</span>
    </div>
  );
}

// ---------------------------------------------------------------------- Chapter 9: one route, many neighbours
export function ChapterAnnealIdea({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const sa = bundle.sa;
  const demos = useMemo(() => Object.fromEntries(sa.neighbor_demos.map((d) => [d.operator, d])) as Record<string, MutationDemo>, [sa]);
  const [op, setOp] = useState<MutationDemo["operator"]>("swap");
  const demo = demos[op];
  const showMove = beat >= 2;
  const genes = showMove ? demo.after : sa.initial.genes;
  const start = useMemo(() => ctx.legs.route(sa.initial.genes), [ctx.legs, sa]);
  const after = useMemo(() => ctx.legs.route(demo.after), [ctx.legs, demo]);

  useEffect(() => {
    if (beat <= 2) setOp("swap");
    if (beat !== 3 || !playing) return;
    setOp("inversion");
    const id = window.setTimeout(() => setOp("insertion"), 4000 / speed);
    return () => clearTimeout(id);
  }, [beat, playing, speed]);

  useEffect(() => {
    markers.showAll();
    markers.setCollected([]);
    ctx.fitAll({ duration: 1400, padding: { top: 80, bottom: 380, left: 60, right: 60 } });
    return () => {
      clearLayer(map, "ch9-start");
      clearLayer(map, "ch9-move");
      markers.highlight(null);
      markers.setOrderLabels(null);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    setLine(map, "ch9-start", start.coords, { "line-color": showMove ? "#94a3b8" : SA, "line-width": showMove ? 2 : 3.5, "line-opacity": showMove ? 0.35 : 0.9, "line-dasharray": showMove ? [2, 2] : [1, 0] }, { glow: showMove ? undefined : SA });
    if (showMove) setLine(map, "ch9-move", after.coords, { "line-color": SA, "line-width": 3.5, "line-opacity": 0.95 }, { glow: SA });
    else clearLayer(map, "ch9-move");
    const [i, j] = demo.positions;
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    const touched = showMove ? (op === "inversion" ? demo.before.slice(lo, hi + 1) : op === "swap" ? [demo.before[i], demo.before[j]] : [demo.before[i]]) : null;
    markers.highlight(touched, false);
    markers.setOrderLabels(genes);
  }, [map, markers, start, after, showMove, demo, op, genes]);

  const delta = demo.distance_after_m - demo.distance_before_m;
  return (
    <>
      {beat === 0 && (
        <motion.div className="pointer-events-none absolute inset-x-0 top-[18%] text-center" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8 }}>
          <div className="label !text-[13px]" style={{ color: SA }}>A second idea</div>
          <div className="mt-2 text-5xl font-semibold tracking-tight text-white drop-shadow-[0_2px_20px_rgba(0,0,0,0.9)]">Simulated Annealing</div>
          <div className="mx-auto mt-4 max-w-2xl text-lg text-ink-200 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
            Metal cooled slowly settles into a calm, low-energy structure. Here the “energy” is the route length.
          </div>
        </motion.div>
      )}
      <div className="absolute inset-x-0 bottom-[150px] flex justify-center">
        <div className="panel w-[min(1000px,94vw)] p-5" style={{ borderColor: `${SA}55` }}>
          <div className="flex items-center justify-between">
            {beat >= 2 ? (
              <div className="flex gap-1" role="tablist" aria-label="Neighbour move">
                {OPS.map((o) => (
                  <button key={o.id} role="tab" aria-selected={op === o.id} className={`btn ${op === o.id ? "btn-active" : ""}`} onClick={() => setOp(o.id)}>{o.title}</button>
                ))}
              </div>
            ) : (
              <div className="label" style={{ color: SA }}>The current route — one route, not a population</div>
            )}
            <div className="text-xs text-ink-400">Start: {sa.initial.source} · {km(sa.initial.distance_m)}</div>
          </div>
          {beat >= 2 && <p className="mt-3 text-sm text-ink-200">{OPS.find((o) => o.id === op)!.text}</p>}
          <div className="mt-4 flex items-center justify-between gap-4">
            <ChromosomeStrip cells={moveCells(genes, op, demo.positions, showMove)} size="md" keyByGene label={showMove ? "Neighbour" : "Current"} />
            <div className="flex w-[160px] shrink-0 flex-col gap-2">
              <div>
                <div className="label">Current</div>
                <div className="text-lg font-semibold tabular text-white">{km(demo.distance_before_m)}</div>
              </div>
              {showMove && (
                <motion.div key={op} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
                  <div className="label">Neighbour</div>
                  <div className={`text-lg font-semibold tabular ${delta < 0 ? "text-good" : delta > 0 ? "text-bad" : "text-white"}`}>
                    {km(demo.distance_after_m)} <span className="block text-xs">Δ = {signedMetres(delta)} {delta < 0 ? "✓ shorter" : delta > 0 ? "longer" : ""}</span>
                  </div>
                </motion.div>
              )}
            </div>
          </div>
          {beat >= 3 && (
            <motion.p className="mt-4 border-t border-ink-600/50 pt-3 text-xs leading-relaxed text-ink-300" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              All three moves keep every employee exactly once, and the depot and company stay fixed. Each neighbour is scored with exactly the GA's objective:
              the road distance read from the same precomputed one-way-street matrix. The recorded run below uses <b className="text-white">{String(sa.config.neighborhood)}</b> moves —
              the same move the GA uses as its mutation — so both algorithms search with the same building block.
            </motion.p>
          )}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------- Chapter 10: Metropolis acceptance
function MoveCard({ move, t0, tMin }: { move: AnnealingMove; t0: number; tMin: number }) {
  const d = DECISION[move.decision];
  const worse = move.delta > 1e-9;
  return (
    <motion.div key={move.iteration} className="panel p-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <div className="flex items-center justify-between">
        <div className="label">Recorded move #{move.iteration.toLocaleString("en-US")} · {move.operator}</div>
        <div className="text-xs tabular text-ink-300">T = {move.temperature.toFixed(0)} m</div>
      </div>
      <div className="mt-2"><ThermoBar t={move.temperature} t0={t0} tMin={tMin} /></div>
      <div className="mt-3 grid grid-cols-3 gap-3">
        <Stat label="Current">{km(move.current_distance)}</Stat>
        <Stat label="Neighbour">{km(move.candidate_distance)}</Stat>
        <Stat label="Δ" tone={worse ? "bad" : "good"}>{signedMetres(move.delta)}</Stat>
      </div>
      <div className="mt-3 rounded-lg bg-ink-950/60 p-3 font-mono text-sm text-ink-200">
        {worse ? (
          <>
            <div>p = e<sup>−Δ/T</sup> = e<sup>−{move.delta.toFixed(0)}/{move.temperature.toFixed(0)}</sup> = <b className="text-white">{move.probability.toFixed(3)}</b></div>
            <div className="mt-1">random u = <b className="text-white">{move.random_value === null ? "—" : move.random_value.toFixed(3)}</b> {move.random_value !== null && (move.random_value < move.probability ? "< p" : "≥ p")}</div>
          </>
        ) : (
          <div>Δ ≤ 0 → always accepted (no random draw)</div>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2 text-base font-semibold" style={{ color: d.color }}>
        <span className="grid h-7 w-7 place-items-center rounded-full text-lg" style={{ background: `${d.color}22`, border: `1.5px solid ${d.color}` }} aria-hidden>{d.symbol}</span>
        {d.label}
      </div>
    </motion.div>
  );
}

/** Real worsening moves (Δ vs level) and the Δ that passes with 50% / 10% probability at each level's temperature. */
function UphillScatter({ bundle, width = 560, height = 250 }: { bundle: StoryBundle; width?: number; height?: number }) {
  const sa = bundle.sa;
  const worse = sa.moves.filter((m) => m.delta > 1e-9);
  const L = Math.max(1, sa.snapshots.length - 1);
  const maxD = Math.max(1, ...worse.map((m) => m.delta)) * 1.05;
  const left = 54;
  const bottom = 28;
  const x = (lv: number) => left + (lv / L) * (width - left - 12);
  const y = (d: number) => 8 + (1 - Math.min(d, maxD) / maxD) * (height - bottom - 8);
  const line = (q: number) => sa.snapshots.map((s, k) => `${k ? "L" : "M"}${x(s.level).toFixed(1)},${y(s.temperature * Math.log(1 / q)).toFixed(1)}`).join(" ");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * maxD);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Worsening moves of the recorded run: size of the increase against temperature level, accepted or rejected">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={width - 12} y1={y(t)} y2={y(t)} stroke="#16213a" />
          <text x={left - 6} y={y(t) + 3} fill="#8b9ab8" fontSize={10} textAnchor="end">{t >= 1000 ? `${(t / 1000).toFixed(1)} km` : `${Math.round(t)} m`}</text>
        </g>
      ))}
      <path d={line(0.5)} fill="none" stroke="#facc15" strokeWidth={1.5} strokeDasharray="5 3" />
      <path d={line(0.1)} fill="none" stroke="#f97316" strokeWidth={1.2} strokeDasharray="2 3" />
      {worse.map((m) => {
        const acc = m.decision === "accepted_worse";
        const cx = x(m.level);
        const cy = y(m.delta);
        return acc ? (
          <circle key={m.iteration} cx={cx} cy={cy} r={3.6} fill={DECISION.accepted_worse.color} stroke="#0a1020" strokeWidth={1}><title>{`move ${m.iteration}: +${m.delta.toFixed(0)} m at T=${m.temperature.toFixed(0)} m — accepted (p=${m.probability.toFixed(2)})`}</title></circle>
        ) : (
          <g key={m.iteration} stroke={DECISION.rejected.color} strokeOpacity={0.75} strokeWidth={1.4}>
            <line x1={cx - 3} x2={cx + 3} y1={cy - 3} y2={cy + 3} /><line x1={cx - 3} x2={cx + 3} y1={cy + 3} y2={cy - 3} />
            <title>{`move ${m.iteration}: +${m.delta.toFixed(0)} m at T=${m.temperature.toFixed(0)} m — rejected (p=${m.probability.toFixed(2)})`}</title>
          </g>
        );
      })}
      <text x={x(0)} y={height - 8} fill="#8b9ab8" fontSize={10}>hot · level 0</text>
      <text x={x(L)} y={height - 8} fill="#8b9ab8" fontSize={10} textAnchor="end">cold · level {L}</text>
      <text x={x(L * 0.5)} y={height - 8} fill="#8b9ab8" fontSize={10} textAnchor="middle">temperature level →</text>
    </svg>
  );
}

/** p = exp(-Δ/T) as a function of Δ, at a chosen temperature (pure formula illustration). */
function AcceptanceCurve({ t, t0, tMin, maxDelta, width = 420, height = 190 }: { t: number; t0: number; tMin: number; maxDelta: number; width?: number; height?: number }) {
  const left = 34;
  const bottom = 24;
  const x = (d: number) => left + (d / maxDelta) * (width - left - 10);
  const y = (p: number) => 6 + (1 - p) * (height - bottom - 6);
  const path = (temp: number) => Array.from({ length: 81 }, (_, k) => (k / 80) * maxDelta).map((d, k) => `${k ? "L" : "M"}${x(d).toFixed(1)},${y(acceptanceProbability(d, temp)).toFixed(1)}`).join(" ");
  const c = temperatureColor(heat(t, t0, tMin));
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={`Acceptance probability of a longer route at T = ${t.toFixed(0)} m`}>
      {[0, 0.5, 1].map((p) => (
        <g key={p}>
          <line x1={left} x2={width - 10} y1={y(p)} y2={y(p)} stroke="#16213a" />
          <text x={left - 5} y={y(p) + 3} fill="#8b9ab8" fontSize={10} textAnchor="end">{p}</text>
        </g>
      ))}
      <path d={path(t0)} fill="none" stroke={temperatureColor(1)} strokeOpacity={0.35} strokeWidth={1.2} strokeDasharray="3 3" />
      <path d={path(Math.max(tMin, t0 / 30))} fill="none" stroke={temperatureColor(0.35)} strokeOpacity={0.35} strokeWidth={1.2} strokeDasharray="3 3" />
      <path d={path(t)} fill="none" stroke={c} strokeWidth={2.5} />
      <text x={x(maxDelta)} y={height - 6} fill="#8b9ab8" fontSize={10} textAnchor="end">Δ: how much longer the neighbour is → {Math.round(maxDelta)} m</text>
      <text x={left + 4} y={y(1) + 12} fill="#8b9ab8" fontSize={10}>P(accept)</text>
    </svg>
  );
}

export function ChapterAcceptance({ ctx, beat }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const sa = bundle.sa;
  const cal = sa.calibration;
  const t0 = cal.initial_temperature;
  const tMin = cal.min_temperature;
  const ex = useMemo(() => exampleMoves(sa.moves), [sa]);
  const [logT, setLogT] = useState(Math.log(t0));
  const t = Math.exp(logT);
  const move = beat === 0 ? ex.improved : beat === 1 ? ex.uphill : ex.rejected;
  const maxDelta = Math.max(cal.representative_delta ?? 1000, 1) * 4;

  useEffect(() => {
    markers.showAll();
    ctx.fitAll({ duration: 1200, padding: { top: 80, bottom: 160, left: 520, right: 60 } });
    return () => {
      clearLayer(map, "ch10-cur");
      clearLayer(map, "ch10-cand");
      markers.setOrderLabels(null);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    if (beat >= 3 || !move) {
      clearLayer(map, "ch10-cur");
      clearLayer(map, "ch10-cand");
      return;
    }
    const cur = ctx.legs.route(move.before);
    const cand = ctx.legs.route(move.after);
    const color = DECISION[move.decision].color;
    setLine(map, "ch10-cur", cur.coords, { "line-color": "#94a3b8", "line-width": 2, "line-opacity": 0.45, "line-dasharray": [2, 2] });
    setLine(map, "ch10-cand", cand.coords, { "line-color": color, "line-width": 3.2, "line-opacity": 0.9 }, { glow: color });
    markers.setOrderLabels(move.after);
  }, [beat, move, map, ctx.legs, markers]);

  useEffect(() => {
    if (beat === 3) setLogT(Math.log(t0));
  }, [beat, t0]);

  return (
    <div className="absolute left-6 top-20 bottom-[150px] w-[480px] space-y-3 overflow-y-auto pr-1">
      <div className="panel p-4">
        <div className="label" style={{ color: SA }}>The Metropolis rule</div>
        <div className="mt-2 font-mono text-sm leading-relaxed text-ink-200">
          <div>Δ = D(neighbour) − D(current)</div>
          <div>Δ ≤ 0 → <span style={{ color: DECISION.improved.color }}>accept ✓</span></div>
          <div>Δ &gt; 0 → accept with probability <b className="text-white">p = e<sup>−Δ/T</sup></b></div>
        </div>
      </div>
      {beat <= 2 && move && <MoveCard move={move} t0={t0} tMin={tMin} />}
      {beat <= 2 && !move && <div className="panel p-4 text-sm text-ink-400">The recorded run has no example of this outcome.</div>}
      {beat === 3 && (
        <motion.div className="panel p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <div className="flex items-center justify-between">
            <div className="label">Temperature T = {t.toFixed(0)} m</div>
            <span className="text-xs" style={{ color: temperatureColor(heat(t, t0, tMin)) }}>{temperatureWord(heat(t, t0, tMin))}</span>
          </div>
          <input type="range" className="mt-2 w-full" min={Math.log(tMin)} max={Math.log(t0)} step={0.01} value={logT} onChange={(e) => setLogT(Number(e.target.value))} aria-label="Temperature (log scale)" />
          <AcceptanceCurve t={t} t0={t0} tMin={tMin} maxDelta={maxDelta} />
          <p className="mt-2 text-xs leading-relaxed text-ink-300">
            A neighbour {Math.round(cal.representative_delta ?? 0)} m longer (a typical worsening move here) passes with probability{" "}
            <b className="text-white">{pct(acceptanceProbability(cal.representative_delta ?? 0, t) * 100)}</b> at this temperature. T is not degrees: it is measured in metres, like the routes, because it is only ever compared with Δ.
          </p>
        </motion.div>
      )}
      {beat === 4 && (
        <motion.div className="panel p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <div className="label">Every worsening move recorded in the run</div>
          <UphillScatter bundle={bundle} />
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-300">
            <span><span style={{ color: DECISION.accepted_worse.color }}>● ↑</span> accepted uphill</span>
            <span><span style={{ color: DECISION.rejected.color }}>✗</span> rejected</span>
            <span><span className="text-gold">- - -</span> Δ accepted half the time (T·ln 2)</span>
            <span><span style={{ color: "#f97316" }}>···</span> 10% of the time (T·ln 10)</span>
          </div>
        </motion.div>
      )}
      {beat >= 5 && (
        <motion.div className="panel p-4 text-sm leading-relaxed text-ink-200" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <div className="label">Where the temperature starts — automatic calibration</div>
          {cal.method === "automatic" && cal.representative_delta !== null ? (
            <>
              <p className="mt-2">
                Before searching, the backend tried <b className="text-white">{cal.samples}</b> random {String(sa.config.neighborhood)} moves from the start route; {cal.positive_samples} made it longer, by{" "}
                <b className="text-white">{Math.round(cal.representative_delta)} m</b> on average.
              </p>
              <div className="mt-2 rounded-lg bg-ink-950/60 p-3 font-mono text-sm">
                T₀ = −{Math.round(cal.representative_delta)} / ln {cal.target_acceptance} = <b className="text-white">{Math.round(t0)} m</b>
              </div>
              <p className="mt-2 text-xs text-ink-300">
                So at the start a typical worsening move is accepted {Math.round(cal.target_acceptance * 100)}% of the time. The {cal.cooling_schedule} schedule then multiplies T by {cal.cooling_parameter.toFixed(4)} after every {String(sa.config.iterations_per_temperature)} moves,
                {cal.fitted_to_budget ? ` fitted so that the last of ${cal.planned_levels} levels runs at T_min = ${tMin.toFixed(1)} m — the end of the evaluation budget.` : ` down to T_min = ${tMin.toFixed(1)} m.`} Those {cal.samples} calibration routes count towards the same budget as the GA's.
              </p>
            </>
          ) : (
            <p className="mt-2">T₀ = {Math.round(t0)} m was set {cal.method === "manual" ? "by hand" : "by the fallback rule"}. {cal.note}</p>
          )}
        </motion.div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------- Chapter 11: the recorded run
export function ChapterAnnealing({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const sa = bundle.sa;
  const snaps = sa.snapshots;
  const L = snaps.length - 1;
  const cal = sa.calibration;
  const [lv, setLv] = useState(0);
  const [auto, setAuto] = useState(true);
  const [flash, setFlash] = useState(false);
  const s = snaps[lv];
  const summary = useMemo(() => annealingSummary(snaps), [snaps]);
  const chart = useMemo(() => sa.trace.map(([it, cur, best, t]) => ({ it, cur: cur / 1000, best: best / 1000, t })), [sa]);
  const movesByLevel = useMemo(() => {
    const m = new Map<number, AnnealingMove[]>();
    for (const mv of sa.moves) m.set(mv.level, [...(m.get(mv.level) ?? []), mv]);
    return m;
  }, [sa]);
  const prevBest = useRef(s.best_so_far_distance);
  const f = heat(s.temperature, cal.initial_temperature, cal.min_temperature);
  const tColor = temperatureColor(f);

  useEffect(() => {
    markers.showAll();
    markers.setCollected([]);
    ctx.fitAll({ duration: 1200, padding: { top: 80, bottom: 150, left: 60, right: 480 } });
    return () => {
      clearLayer(map, "ch11-cur");
      clearLayer(map, "ch11-best");
      markers.setOrderLabels(null);
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    if (beat === 0) setLv(0);
    if (beat >= 2) setLv(L);
  }, [beat, L]);

  // replay ≈ 22 s at 1× for the whole cooling schedule
  useEffect(() => {
    if (beat !== 1 || !playing || !auto || lv >= L) return;
    const step = Math.max(1, Math.round(L / 220));
    const id = window.setTimeout(() => setLv((x) => Math.min(L, x + step)), (ctx.reduced ? 40 : 95) / speed);
    return () => clearTimeout(id);
  }, [beat, playing, auto, lv, L, speed, ctx.reduced]);

  useEffect(() => {
    const cur = ctx.legs.route(s.current_genes);
    const best = ctx.legs.route(s.best_so_far_genes);
    setLine(map, "ch11-best", best.coords, { "line-color": COLORS.improved, "line-width": 4, "line-opacity": 0.9 }, { glow: COLORS.improved });
    setLine(map, "ch11-cur", cur.coords, { "line-color": tColor, "line-width": 2.2, "line-opacity": 0.85, "line-dasharray": [2, 1.5] });
    markers.setOrderLabels(s.best_so_far_genes);
    if (s.best_so_far_distance < prevBest.current - 0.5 && lv > 0) {
      setFlash(true);
      const id = window.setTimeout(() => setFlash(false), 700);
      prevBest.current = s.best_so_far_distance;
      return () => clearTimeout(id);
    }
    prevBest.current = s.best_so_far_distance;
  }, [s, lv, map, markers, ctx.legs, tColor]);

  const improvement = ((sa.initial.distance_m - s.best_so_far_distance) / sa.initial.distance_m) * 100;
  const levelMoves = movesByLevel.get(lv) ?? [];
  const accepted = s.accepted_improving + s.accepted_equal + s.accepted_worse;

  return (
    <>
      <div className="absolute right-5 top-16 bottom-[150px] w-[450px] space-y-3 overflow-y-auto">
        <div className="panel p-4" style={{ borderColor: `${SA}55` }}>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="label">Temperature level</div>
              <div className="text-4xl font-semibold text-white tabular">{lv}<span className="text-lg text-ink-400"> / {L}</span></div>
            </div>
            <div className="text-right">
              <div className="label">T</div>
              <div className="text-2xl font-semibold tabular" style={{ color: tColor }}>{s.temperature >= 10 ? s.temperature.toFixed(0) : s.temperature.toFixed(2)} m</div>
            </div>
          </div>
          <div className="mt-2"><ThermoBar t={s.temperature} t0={cal.initial_temperature} tMin={cal.min_temperature} /></div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Stat label="Current route"><span style={{ color: tColor }}><Counter value={s.current_distance} format={(v) => km(v)} duration={0.2} /></span></Stat>
            <Stat label="Best so far ★" tone="good"><Counter value={s.best_so_far_distance} format={(v) => km(v)} duration={0.2} /></Stat>
            <Stat label="Accepted this level">{accepted}/{s.proposed} <span className="text-xs text-ink-400">({Math.round(s.acceptance_rate * 100)}%)</span></Stat>
            <Stat label="Uphill accepted ↑">{s.accepted_worse} <span className="text-xs text-ink-400">of {s.accepted_worse + s.rejected} longer</span></Stat>
          </div>
          <AnimatePresence>
            {flash && (
              <motion.div className="mt-2 inline-flex items-center gap-1 rounded-full bg-good/15 px-3 py-1 text-sm font-semibold text-good" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                <Sparkles size={14} /> ★ new best route
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="panel p-3">
          <div className="label mb-1 px-1">Route length (km) while cooling — iteration by iteration</div>
          <div className="h-40">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chart} margin={{ top: 5, right: 8, bottom: 0, left: -18 }}>
                <XAxis dataKey="it" type="number" domain={[0, "dataMax"]} tick={{ fontSize: 10, fill: "#8b9ab8" }} stroke="#22304f" tickFormatter={(v) => (v >= 1000 ? `${v / 1000}k` : String(v))} />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#8b9ab8" }} stroke="#22304f" />
                <Tooltip contentStyle={{ background: "#0e1629", border: "1px solid #22304f", fontSize: 12 }} labelFormatter={(v) => `iteration ${Number(v).toLocaleString("en-US")}`} formatter={(v, n) => [n === "t" ? `${Number(v).toFixed(1)} m` : `${Number(v).toFixed(2)} km`, n === "cur" ? "current" : n === "best" ? "best so far" : "temperature"]} />
                <Line dataKey="cur" stroke={SA} dot={false} strokeWidth={1} isAnimationActive={false} name="cur" />
                <Line dataKey="best" stroke={COLORS.improved} dot={false} strokeWidth={2} isAnimationActive={false} type="stepAfter" name="best" />
                <ReferenceLine x={s.iteration} stroke={tColor} strokeDasharray="3 3" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 flex gap-4 px-1 text-[11px] text-ink-300">
            <span><span style={{ color: SA }}>━</span> current route (goes up and down)</span>
            <span><span className="text-good">━</span> best so far (never gets worse)</span>
          </div>
        </div>
        <div className="panel p-3">
          <div className="label px-1">Recorded moves in this level</div>
          <ul className="mt-1 space-y-1 px-1 text-xs tabular">
            {levelMoves.length === 0 && <li className="text-ink-400">— (the first moves of every level are recorded)</li>}
            {levelMoves.slice(0, 4).map((m) => {
              const d = DECISION[m.decision];
              return (
                <li key={m.iteration} className="flex items-center gap-2">
                  <span className="w-4 text-center font-bold" style={{ color: d.color }} aria-hidden>{d.symbol}</span>
                  <span className="w-20 text-ink-400">#{m.iteration.toLocaleString("en-US")}</span>
                  <span className="w-20 text-ink-200">{signedMetres(m.delta)}</span>
                  <span className="text-ink-300">{m.delta > 1e-9 ? `p=${m.probability.toFixed(2)} · ` : ""}{d.short}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {beat >= 3 && (
        <motion.div className="absolute bottom-[150px] left-6 w-[420px] panel p-4 text-xs leading-relaxed text-ink-300" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          Over {summary.levels} temperature levels and {summary.last.iteration.toLocaleString("en-US")} moves the annealer accepted {summary.totals.improved.toLocaleString("en-US")} shorter neighbours
          and <b className="text-white">{summary.totals.uphill.toLocaleString("en-US")} longer ones on purpose</b>, rejecting {summary.totals.rejected.toLocaleString("en-US")}. At the end of {summary.awayFromBest} levels
          the current route was <i>worse</i> than the best one already found — which is why Simulated Annealing always returns the best-so-far route, never simply the last one.
          Final result: <b className="text-good">{km(summary.last.best_so_far_distance)}</b>, {pct(improvement)} shorter than its random start; the last improvement came at level {summary.lastImprovementLevel}.
        </motion.div>
      )}
      <div className="absolute left-[calc(50%-235px)] top-4 flex w-[min(480px,40vw)] -translate-x-1/2 items-center gap-3 panel px-3 py-2">
        <button className="icon-btn" onClick={() => setAuto((a) => !a)} aria-label={auto ? "Pause replay" : "Play replay"}>{auto ? <Pause size={16} /> : <Play size={16} />}</button>
        <input type="range" min={0} max={L} value={lv} onChange={(e) => { setAuto(false); setLv(Number(e.target.value)); }} className="grow" aria-label="Temperature level" />
        <span className="w-44 shrink-0 text-right text-xs tabular text-ink-300">level {lv} · {s.evaluations.toLocaleString("en-US")} evals</span>
      </div>
      {beat <= 2 && (
        <div className="absolute bottom-[150px] left-6 flex gap-4 panel px-3 py-2 text-[11px] text-ink-300">
          <span><span style={{ color: tColor }}>┅</span> current route (colour = temperature)</span>
          <span><span className="text-good">━</span> ★ best so far</span>
          <span className="tabular">improvement {pct(improvement)}</span>
        </div>
      )}
    </>
  );
}
