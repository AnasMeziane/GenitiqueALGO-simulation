// Chapter 12 — The final race: random route vs the GA's best vs Simulated Annealing's best, same bus, same speed.
import { Flag } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { PlaybackBar } from "../../components/PlaybackBar";
import { ALG_COLOR, duration, km, pct } from "../../lib/format";
import { PlaybackClock } from "../../lib/playback";
import { shapeFromDTO } from "../../lib/routeGeometry";
import type { RouteGeometryDTO } from "../../lib/types";
import { clearLayer, setLine } from "../../map/layers";
import { VehicleAnimator, type VehicleProgress } from "../../map/VehicleAnimator";
import { animationSpeedKmh, useAnimationLoop, type ChapterProps } from "../context";

interface Racer {
  id: string;
  title: string;
  color: string;
  dto: RouteGeometryDTO;
}

export function useRace(map: import("maplibre-gl").Map, racers: Racer[], speedKmh: number, realSeconds: number) {
  const shapes = useMemo(() => racers.map((r) => shapeFromDTO(r.dto)), [racers]);
  const longest = Math.max(...racers.map((r) => r.dto.distance_m / (speedKmh / 3.6)));
  const baseSpeed = longest / realSeconds; // simulated seconds per real second, identical for every bus
  const [state, setState] = useState<{ master: PlaybackClock; vehicles: VehicleAnimator[] } | null>(null);
  const [progress, setProgress] = useState<(VehicleProgress | null)[]>(racers.map(() => null));

  useEffect(() => {
    const vehicles = racers.map((r, k) => new VehicleAnimator(map, shapes[k], { id: `race-${r.id}`, color: r.color, speedKmh: animationSpeedKmh(shapes[k], r.dto.distance_m, speedKmh), label: r.title, labelPlacement: k % 2 === 0 ? "above" : "below" }));
    const master = new PlaybackClock(longest, baseSpeed);
    const unsubs = vehicles.map((v, k) => v.subscribe((p) => setProgress((old) => { const n = [...old]; n[k] = p; return n; })));
    setState({ master, vehicles });
    return () => {
      unsubs.forEach((u) => u());
      vehicles.forEach((v) => v.destroy());
      setState(null);
    };
  }, [map, racers, shapes, longest, baseSpeed]);

  const sync = (now = performance.now(), force = false) => {
    if (!state) return;
    const t = state.master.state.time;
    for (const v of state.vehicles) {
      v.clock.seek(Math.min(t, v.clock.state.duration));
      v.render(force, now);
    }
  };
  useAnimationLoop((dt, now) => {
    if (state?.master.tick(dt)) sync(now);
  }, !!state);
  return { master: state?.master ?? null, progress, baseSpeed, sync, shapes };
}

const RANDOM_COLOR = "#fb7185";

export function ChapterNine({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const race = bundle.race;
  const racers: Racer[] = useMemo(
    () => [
      { id: "random", title: "Bus A · random order", color: RANDOM_COLOR, dto: race.random },
      { id: "ga", title: "Bus B · Genetic Algorithm", color: ALG_COLOR.genetic, dto: race.ga },
      { id: "sa", title: "Bus C · Simulated Annealing", color: ALG_COLOR.simulated_annealing, dto: race.sa },
    ],
    [race],
  );
  const { master, progress, baseSpeed, sync, shapes } = useRace(map, racers, race.speed_kmh, 22);

  useEffect(() => {
    markers.showAll();
    markers.setOrderLabels(null);
    markers.setCollected([]);
    ctx.fitAll({ duration: 1500, padding: { top: 80, bottom: 200, left: 380, right: 380 } });
    return () => racers.forEach((r) => clearLayer(map, `race-line-${r.id}`));
  }, [map, markers, ctx, racers]);

  useEffect(() => {
    racers.forEach((r, k) => setLine(map, `race-line-${r.id}`, shapes[k].coords, { "line-color": r.color, "line-width": 1.5, "line-opacity": 0.32, "line-dasharray": [2, 2] }));
  }, [map, shapes, racers]);

  useEffect(() => {
    if (!master) return;
    master.setSpeed(baseSpeed * speed);
    if (beat === 1) {
      if (playing) master.play();
      else master.pause();
    } else if (beat === 0) {
      master.seek(0);
      master.pause();
      sync(performance.now(), true);
    } else {
      master.seek(master.state.duration);
      sync(performance.now(), true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [master, beat, playing, speed, baseSpeed]);

  const speedMs = race.speed_kmh / 3.6;
  const rnd = race.random.distance_m;
  const ga = race.ga.distance_m;
  const sa = race.sa.distance_m;
  const winner = Math.abs(ga - sa) < 1 ? null : ga < sa ? "ga" : "sa";
  const place = (k: number) => (k === 0 ? "left-6 top-20" : k === 1 ? "right-6 top-20" : "right-6 top-[300px]");

  return (
    <>
      {racers.map((r, k) => {
        const p = progress[k];
        const total = r.dto.distance_m;
        const scale = shapes[k].path.length > 0 ? total / shapes[k].path.length : 1;
        const travelled = (p?.distance ?? 0) * scale;
        return (
          <div key={r.id} className={`absolute w-[330px] ${place(k)}`}>
            <div className="panel p-3.5" style={{ borderColor: `${r.color}55` }}>
              <div className="flex items-center justify-between">
                <div className="font-semibold" style={{ color: r.color }}>{r.title}</div>
                {p?.arrived && <Flag size={16} style={{ color: r.color }} />}
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 text-sm">
                <div><div className="label">Driven</div><div className="font-semibold text-white tabular">{km(travelled, 1)}</div></div>
                <div><div className="label">Picked up</div><div className="font-semibold text-white tabular">{p?.collected ?? 0}/{r.dto.genes.length}</div></div>
                <div><div className="label">Time</div><div className="font-semibold text-white tabular">{duration(p?.time ?? 0)}</div></div>
                <div><div className="label">Left</div><div className="font-semibold text-white tabular">{km(Math.max(0, total - travelled), 1)}</div></div>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-700">
                <div className="h-full rounded-full" style={{ width: `${(p?.fraction ?? 0) * 100}%`, background: r.color }} />
              </div>
              <div className="mt-1.5 text-[11px] text-ink-400">Arrives after {duration(total / speedMs)} at {race.speed_kmh} km/h ({km(total, 2)})</div>
            </div>
          </div>
        );
      })}
      {beat >= 2 && (
        <motion.div className="absolute left-6 top-[262px] w-[330px]" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="panel border-good/40 p-4">
            <div className="label">Versus the random order</div>
            <div className="mt-1 grid grid-cols-2 gap-3">
              <div><div className="text-xs" style={{ color: ALG_COLOR.genetic }}>GA</div><div className="text-3xl font-semibold text-good tabular">−{pct(((rnd - ga) / rnd) * 100)}</div></div>
              <div><div className="text-xs" style={{ color: ALG_COLOR.simulated_annealing }}>SA</div><div className="text-3xl font-semibold text-good tabular">−{pct(((rnd - sa) / rnd) * 100)}</div></div>
            </div>
            <div className="mt-3 border-t border-ink-600/50 pt-3 text-xs leading-relaxed text-ink-300">
              {winner === null ? (
                <>In these two recorded runs both algorithms found routes of the same length ({km(ga)}).</>
              ) : (
                <>
                  In these two recorded runs (one seed each, same budget of {bundle.ga.summary.evaluations.toLocaleString("en-US")} evaluations),{" "}
                  <b style={{ color: ALG_COLOR[winner === "ga" ? "genetic" : "simulated_annealing"] }}>{winner === "ga" ? "the GA" : "Simulated Annealing"}</b>'s route is{" "}
                  {km(Math.abs(ga - sa), 2)} shorter ({pct((Math.abs(ga - sa) / Math.max(ga, sa)) * 100)}) — arriving {duration(Math.abs(ga - sa) / speedMs)} earlier.
                  One race is one sample: the verdict needs many seeds.
                </>
              )}
            </div>
          </div>
        </motion.div>
      )}
      {master && (
        <div className="absolute left-1/2 top-4 w-[560px] -translate-x-1/2">
          <PlaybackBar clock={master} baseSpeed={baseSpeed} onSeek={() => sync(performance.now(), true)} formatTime={(t) => `sim. ${duration(t)}`} />
        </div>
      )}
    </>
  );
}
