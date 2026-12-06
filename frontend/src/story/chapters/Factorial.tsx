// Chapter 3 — Too many possibilities
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { factorial, groupDigits, humanTime, log10Big, scientific } from "../../lib/format";
import type { ChapterProps } from "../context";

const SPEEDS = [
  { v: 1e6, label: "1 million / s (a laptop, plain Python)" },
  { v: 1e9, label: "1 billion / s (an optimistic fast machine)" },
  { v: 1e12, label: "1 trillion / s (a hypothetical supercomputer)" },
];

function BigNumber({ n }: { n: number }) {
  const f = factorial(n);
  if (f < 10n ** 16n) return <span className="tabular">{groupDigits(f)}</span>;
  const { mantissa, exponent } = scientific(f, 2);
  return (
    <span className="tabular">
      {mantissa} × 10<sup className="text-[0.55em]">{exponent}</sup>
    </span>
  );
}

/** Particle burst: one dot per possible route (capped), so small N is literally countable. */
function PossibilityCloud({ n, reduced }: { n: number; reduced: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const W = c.width;
    const H = c.height;
    const total = factorial(n);
    const count = Number(total > 6000n ? 6000n : total);
    const exact = total <= 6000n;
    // deterministic pseudo-random layout (no Math.random flicker between renders)
    let seed = 12345 + n;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const pts = Array.from({ length: count }, () => {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * (Math.min(W, H) / 2 - 8);
      return [W / 2 + Math.cos(a) * r * 1.5, H / 2 + Math.sin(a) * r * 0.9] as const;
    });
    let raf = 0;
    const t0 = performance.now();
    const draw = (now: number) => {
      const t = reduced ? 1 : Math.min(1, (now - t0) / 900);
      const e = 1 - (1 - t) ** 3;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = exact ? "rgba(34,211,238,0.85)" : "rgba(34,211,238,0.5)";
      const size = count < 50 ? 4 : count < 800 ? 2.2 : 1.3;
      for (const [x, y] of pts) {
        ctx.beginPath();
        ctx.arc(W / 2 + (x - W / 2) * e, H / 2 + (y - H / 2) * e, size, 0, Math.PI * 2);
        ctx.fill();
      }
      if (t < 1) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [n, reduced]);
  const total = factorial(n);
  return (
    <div className="relative">
      <canvas ref={ref} width={520} height={230} className="h-[230px] w-[520px]" aria-hidden="true" />
      <div className="absolute bottom-1 right-2 text-[11px] text-ink-400">
        {total <= 6000n ? `each dot is one possible route (${groupDigits(total)})` : "6,000 dots shown — the real cloud is unimaginably denser"}
      </div>
    </div>
  );
}

export function ChapterThree({ ctx, beat, playing, speed }: ChapterProps) {
  const target = ctx.bundle.scenario.employees.length;
  const [n, setN] = useState(3);
  const [userSet, setUserSet] = useState(false);
  const [perSecond, setPerSecond] = useState(1e9);

  // auto-count up during beat 1 while playing (stops as soon as the viewer takes the slider)
  useEffect(() => {
    if (beat !== 1 || !playing || userSet) return;
    if (n >= target) return;
    const id = window.setTimeout(() => setN((x) => Math.min(target, x + 1)), ctx.reduced ? 0 : 420 / speed);
    return () => clearTimeout(id);
  }, [beat, playing, n, target, userSet, speed, ctx.reduced]);
  useEffect(() => {
    if (beat >= 2 && !userSet) setN(target);
  }, [beat, userSet, target]);

  const bars = useMemo(() => Array.from({ length: 30 }, (_, i) => ({ k: i + 1, lg: log10Big(factorial(i + 1)) })), []);
  const maxLg = bars[bars.length - 1].lg;
  const f = factorial(n);

  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="w-[min(1100px,92vw)]">
        <div className="grid grid-cols-[1fr_520px] items-center gap-10">
          <div>
            <div className="label">Possible pickup orders with</div>
            <div className="mt-1 flex items-baseline gap-3">
              <span className="text-6xl font-semibold text-white tabular">{n}</span>
              <span className="text-xl text-ink-300">employees</span>
            </div>
            <input type="range" min={1} max={30} value={n} onChange={(e) => { setUserSet(true); setN(Number(e.target.value)); }} className="mt-3 w-full" aria-label="Number of employees" />
            <div className="mt-6 label">{n}! =</div>
            <motion.div key={n} initial={{ scale: 1.08, opacity: 0.6 }} animate={{ scale: 1, opacity: 1 }} className="text-4xl font-semibold text-route md:text-5xl">
              <BigNumber n={n} />
            </motion.div>
            <div className="mt-1 text-sm text-ink-400">
              {n} choices for the first stop × {Math.max(n - 1, 0)} for the second × … × 1
            </div>
            {beat >= 2 && (
              <motion.div className="mt-6 panel p-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
                <div className="label">Exhaustive search would take</div>
                <div className="mt-1 text-3xl font-semibold text-bad">{humanTime(f, perSecond)}</div>
                <label className="mt-3 block text-xs text-ink-400">
                  Assumed evaluation speed (stated assumption, not a measurement):
                  <select className="field mt-1" value={perSecond} onChange={(e) => setPerSecond(Number(e.target.value))}>
                    {SPEEDS.map((s) => (
                      <option key={s.v} value={s.v}>{s.label}</option>
                    ))}
                  </select>
                </label>
                <p className="mt-2 text-xs text-ink-400">
                  {(() => {
                    const bf = ctx.bundle.benchmark.aggregates.find((a) => a.algorithm === "brute_force");
                    const inst = bf && ctx.bundle.benchmark.instances.find((i) => i.id === bf.instance);
                    if (!bf || !inst) return null;
                    const rate = bf.mean_evaluations / bf.mean_runtime_s;
                    return `Measured for scale: our backend's brute force checked all ${bf.mean_evaluations.toLocaleString("en-US")} orders of ${inst.n_employees} employees in ${(bf.mean_runtime_s * 1000).toFixed(0)} ms (≈${(rate / 1e6).toFixed(2)} million routes/s). At that rate, ${n} employees: ${humanTime(f, rate)}.`;
                  })()}
                </p>
              </motion.div>
            )}
          </div>
          <div>
            <PossibilityCloud n={n} reduced={ctx.reduced} />
            <div className="mt-4 flex h-40 items-end gap-[3px]" aria-label="log-scale bar chart of N factorial">
              {bars.map((b) => (
                <motion.div
                  key={b.k}
                  className="flex-1 rounded-t-sm"
                  style={{ background: b.k === n ? "#22d3ee" : b.k <= n ? "rgba(34,211,238,0.45)" : "rgba(91,107,140,0.25)" }}
                  initial={false}
                  animate={{ height: `${Math.max(2, (b.lg / maxLg) * 100)}%` }}
                  title={`${b.k}! ≈ 10^${b.lg.toFixed(1)}`}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-ink-400">
              <span>1</span>
              <span>bar height = number of digits of N! (log scale)</span>
              <span>30</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
