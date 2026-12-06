// Chapter 1 — Every morning, a bus leaves
// Chapter 2 — A very inefficient morning
import { motion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { ChromosomeStrip, plainCells } from "../../components/ChromosomeStrip";
import { Counter, Stat } from "../../components/Counter";
import { PlaybackBar } from "../../components/PlaybackBar";
import { duration, km } from "../../lib/format";
import { decodePolyline } from "../../lib/polyline";
import { clearLayer, setLines } from "../../map/layers";
import { COLORS } from "../../map/style";
import { animationSpeedKmh, useAnimationLoop, useShape, useVehicle, useVehicleProgress, type ChapterProps } from "../context";

export function ChapterOne({ ctx, beat }: ChapterProps) {
  const { map, markers, bundle, reduced } = ctx;
  const n = bundle.scenario.employees.length;
  const started = useRef(false);

  useEffect(() => {
    markers.hideAll();
    markers.highlight(null);
    markers.setCollected([]);
    markers.setOrderLabels(null);
    if (!started.current) {
      started.current = true;
      map.jumpTo({ center: [-7.1, 31.9], zoom: 4.6, pitch: 0, bearing: 0 });
    }
    return () => markers.showAll();
  }, [map, markers]);

  useEffect(() => {
    const cancels: (() => void)[] = [];
    if (beat >= 0) {
      if (beat === 0) {
        const opts = { center: bundle.city.center, zoom: bundle.city.zoom + 0.2, pitch: 38, bearing: -12, duration: reduced ? 0 : 6000, essential: true };
        if (reduced) map.jumpTo(opts);
        else map.flyTo({ ...opts, curve: 1.6 });
      }
      cancels.push(markers.reveal([markers.station], 0));
    }
    if (beat >= 1) cancels.push(markers.reveal([markers.company], 0));
    if (beat >= 2) {
      cancels.push(markers.reveal(markers.employees, beat === 2 && !reduced ? 160 : 0));
      if (beat === 2) ctx.fitAll({ duration: reduced ? 0 : 2500 });
    }
    return () => cancels.forEach((c) => c());
  }, [beat, map, markers, bundle, reduced, ctx]);

  return (
    <>
      {beat >= 3 && (
        <motion.div className="pointer-events-none absolute inset-x-0 top-[22%] text-center" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9 }}>
          <div className="text-5xl font-semibold tracking-tight text-white drop-shadow-[0_2px_20px_rgba(0,0,0,0.9)] md:text-6xl">
            One bus. <span className="text-route">{n} employees.</span> One destination.
          </div>
          <div className="mt-4 text-xl text-ink-200 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">Can we find the shortest pickup route?</div>
        </motion.div>
      )}
    </>
  );
}

export function ChapterTwo({ ctx, beat, playing, speed }: ChapterProps) {
  const { map, markers, bundle } = ctx;
  const route = bundle.random_route;
  const shape = useShape(route);
  const busSpeed = bundle.race.speed_kmh;
  // the whole drive lasts ~16 s of animation at 1×
  const timeScale = route.distance_m / (busSpeed / 3.6) / 16; // simulated seconds per real second
  const animKmh = shape ? animationSpeedKmh(shape, route.distance_m, busSpeed) : busSpeed;
  const vehicle = useVehicle(beat >= 1 ? map : null, shape, { id: "ch2-bus", color: COLORS.invalid, speedKmh: animKmh, timeScale: timeScale * speed, label: "" });
  const progress = useVehicleProgress(vehicle);
  const repeated = useMemo(() => route.repeated_segments.map((s) => decodePolyline(s)), [route]);

  useEffect(() => {
    markers.showAll();
    markers.setCollected([]);
    markers.setOrderLabels(route.genes);
    ctx.fitAll({ duration: 1800 });
    return () => {
      markers.setOrderLabels(null);
      markers.setCollected([]);
      clearLayer(map, "ch2-ghost");
      clearLayer(map, "ch2-repeat");
    };
  }, [map, markers, route, ctx]);

  // faint full route preview at beat 0
  useEffect(() => {
    if (!shape) return;
    if (beat === 0) setLines(map, "ch2-ghost", [shape.coords], { "line-color": COLORS.invalid, "line-width": 1.5, "line-opacity": 0.35, "line-dasharray": [2, 2] });
    else clearLayer(map, "ch2-ghost");
  }, [beat, shape, map]);

  useEffect(() => {
    if (!vehicle) return;
    vehicle.clock.setSpeed(timeScale * speed);
    if (beat === 1) {
      if (playing) vehicle.clock.play();
      else vehicle.clock.pause();
    } else if (beat >= 2) vehicle.seekFraction(1);
  }, [vehicle, beat, playing, speed, timeScale]);

  useEffect(() => {
    if (beat >= 2) setLines(map, "ch2-repeat", repeated, { "line-color": "#fde047", "line-width": 6, "line-opacity": 0.9 }, { glow: "#fde047", glowWidth: 22 });
    else clearLayer(map, "ch2-repeat");
  }, [beat, map, repeated]);

  useAnimationLoop((dt, now) => vehicle?.frame(dt, now), !!vehicle);

  useEffect(() => {
    if (!progress) return;
    const collected = route.genes.slice(0, progress.collected);
    markers.setCollected(collected);
  }, [progress, route.genes, markers]);

  const n = route.genes.length;
  const dist = progress?.distance ?? 0;
  // scale the polyline distance to the matrix distance so counters show exactly the evaluated route length
  const scale = shape && shape.path.length > 0 ? route.distance_m / shape.path.length : 1;
  return (
    <>
      <div className="absolute left-6 top-24 w-[340px] space-y-4">
        <div className="panel p-4">
          <div className="label mb-2">A random — but valid — chromosome</div>
          <ChromosomeStrip cells={plainCells(route.genes, "plain").map((c) => ({ ...c, origin: undefined }))} size="xs" />
          <p className="mt-3 text-xs leading-relaxed text-ink-300">
            Each number is an employee. Reading left to right gives the pickup order. Every employee appears exactly once, so this route is valid — just not good.
          </p>
        </div>
        {beat >= 1 && (
          <motion.div className="panel grid grid-cols-2 gap-4 p-4" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }}>
            <Stat label="Distance travelled" tone="bad"><Counter value={dist * scale} format={(v) => km(v, 1)} duration={0} /></Stat>
            <Stat label="Employees collected">{progress?.collected ?? 0} / {n}</Stat>
            <Stat label={`Sim. time at ${busSpeed} km/h`}>{duration(progress?.time ?? 0)}</Stat>
            <Stat label="Remaining stops">{progress ? progress.remainingStops + (progress.arrived ? 0 : 1) : n + 1}</Stat>
          </motion.div>
        )}
        {beat >= 2 && (
          <motion.div className="panel border-yellow-300/30 p-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            <div className="label !text-yellow-300">Backtracking</div>
            <div className="mt-1 text-2xl font-semibold text-yellow-200 tabular">{km(route.repeated_length_m, 1)}</div>
            <p className="mt-1 text-xs text-ink-300">
              of driving on streets already used earlier in this route (yellow). Total: <b className="text-bad">{km(route.distance_m, 1)}</b>.
              {beat >= 3 && " Driving a street twice is not visiting an employee twice — each employee is still picked up exactly once."}
            </p>
          </motion.div>
        )}
      </div>
      {vehicle && beat >= 1 && (
        <div className="absolute left-1/2 top-4 w-[560px] -translate-x-1/2">
          <PlaybackBar clock={vehicle.clock} baseSpeed={timeScale} onSeek={() => vehicle.render(true)} formatTime={(t) => `sim. ${duration(t)}`} />
        </div>
      )}
    </>
  );
}
