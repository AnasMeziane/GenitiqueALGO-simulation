// Chapter 9 — The final race: random route vs the GA's best route, same bus, same speed.
import { Flag } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { PlaybackBar } from "../../components/PlaybackBar";
import { duration, km, pct } from "../../lib/format";
import { PlaybackClock } from "../../lib/playback";
import { shapeFromDTO } from "../../lib/routeGeometry";
import type { RouteGeometryDTO } from "../../lib/types";
import { clearLayer, setLine } from "../../map/layers";
import { COLORS } from "../../map/style";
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
    const vehicles = racers.map((r, k) => new VehicleAnimator(map, shapes[k], { id: `race-${r.id}`, color: r.color, speedKmh: animationSpeedKmh(shapes[k], r.dto.distance_m, speedKmh), label: r.title, labelPlacement: k === 0 ? "above" : "below" }));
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

export function ChapterNine({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const race = bundle.race;
  const racers: Racer[] = useMemo(
    () => [
      { id: "random", title: "Bus A · random order", color: "#fb7185", dto: race.random },
      { id: "ga", title: "Bus B · GA best", color: COLORS.route, dto: race.ga },
    ],
    [race],
  );
  const { master, progress, baseSpeed, sync, shapes } = useRace(map, racers, race.speed_kmh, 22);

  useEffect(() => {
    markers.showAll();
    markers.setOrderLabels(null);
    markers.setCollected([]);
    ctx.fitAll({ duration: 1500, padding: { top: 80, bottom: 200, left: 380, right: 380 } });
    return () => {
      clearLayer(map, "race-a");
      clearLayer(map, "race-b");
    };
  }, [map, markers, ctx]);

  useEffect(() => {
    setLine(map, "race-a", shapes[0].coords, { "line-color": "#fb7185", "line-width": 1.5, "line-opacity": 0.3, "line-dasharray": [2, 2] });
    setLine(map, "race-b", shapes[1].coords, { "line-color": COLORS.route, "line-width": 1.5, "line-opacity": 0.35, "line-dasharray": [2, 2] });
  }, [map, shapes]);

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

  const a = race.random.distance_m;
  const b = race.ga.distance_m;
  const nn2 = bundle.baselines.nearest_neighbor_2opt?.distance_m;
  const speedMs = race.speed_kmh / 3.6;

  return (
    <>
      {racers.map((r, k) => {
        const p = progress[k];
        const total = r.dto.distance_m;
        const scale = shapes[k].path.length > 0 ? total / shapes[k].path.length : 1;
        const travelled = (p?.distance ?? 0) * scale;
        return (
          <div key={r.id} className={`absolute top-20 w-[330px] ${k === 0 ? "left-6" : "right-6"}`}>
            <div className="panel p-4" style={{ borderColor: `${r.color}55` }}>
              <div className="flex items-center justify-between">
                <div className="font-semibold" style={{ color: r.color }}>{r.title}</div>
                {p?.arrived && <Flag size={16} style={{ color: r.color }} />}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><div className="label">Distance</div><div className="text-lg font-semibold text-white tabular">{km(travelled, 1)}</div></div>
                <div><div className="label">Collected</div><div className="text-lg font-semibold text-white tabular">{p?.collected ?? 0} / {r.dto.genes.length}</div></div>
                <div><div className="label">Sim. time</div><div className="text-lg font-semibold text-white tabular">{duration(p?.time ?? 0)}</div></div>
                <div><div className="label">Remaining</div><div className="text-lg font-semibold text-white tabular">{km(Math.max(0, total - travelled), 1)}</div></div>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-700">
                <div className="h-full rounded-full" style={{ width: `${(p?.fraction ?? 0) * 100}%`, background: r.color }} />
              </div>
              <div className="mt-2 text-xs text-ink-400">Arrival after {duration(total / speedMs)} at a constant {race.speed_kmh} km/h ({km(total, 2)})</div>
            </div>
          </div>
        );
      })}
      {beat >= 2 && (
        <motion.div className="absolute left-6 top-[372px] w-[330px]" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="panel border-good/40 p-4">
            <div className="label">Route B is shorter by</div>
            <div className="text-5xl font-semibold text-good tabular">{pct(((a - b) / a) * 100)}</div>
            <div className="mt-1 text-sm text-ink-300 tabular">
              {km(a - b, 1)} less driving · arrives {duration((a - b) / speedMs)} earlier
            </div>
            {nn2 !== undefined && (
              <div className="mt-3 border-t border-ink-600/50 pt-3 text-xs leading-relaxed text-ink-400">
                Beating a random route is easy. A fairer opponent: Nearest Neighbor + 2-Opt found {km(nn2)} — the GA's route is{" "}
                {b <= nn2 ? <b className="text-good">{pct(((nn2 - b) / nn2) * 100)} shorter</b> : <b className="text-bad">{pct(((b - nn2) / nn2) * 100)} longer</b>} in this run.
              </div>
            )}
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
