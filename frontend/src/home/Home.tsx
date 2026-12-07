// Home — choose a story (GA, SA, the comparison or everything), the Sandbox or the Benchmark Lab.
// Every number and sparkline on this page comes from the recorded story bundle.
import { ArrowRight, Clapperboard, Dna, FlaskConical, Map as MapIcon, Scale, Thermometer } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { km } from "../lib/format";
import type { StoryBundle } from "../lib/types";
import { TRACK_ORDER, TRACKS, trackChapters, type TrackId } from "../story/chapters";
import { useStoryBundle } from "../story/StoryMode";

const ACCENT: Record<TrackId, string> = {
  ga: "var(--color-ga)",
  sa: "var(--color-sa)",
  compare: "var(--color-route)",
  full: "var(--color-ink-200)",
};
const ICON: Record<TrackId, typeof Dna> = { ga: Dna, sa: Thermometer, compare: Scale, full: Clapperboard };

function minutes(track: TrackId, bundle?: StoryBundle): string | null {
  if (!bundle) return null;
  const ms = trackChapters(track).reduce((s, c) => s + c.beats(bundle).reduce((a, b) => a + b.duration, 0), 0);
  return `≈ ${Math.max(1, Math.round(ms / 60000))} min`;
}

/** A small line chart from real values (no axes); lower = shorter route. */
function Sparkline({ series, height = 56 }: { series: { values: number[]; color: string; dashed?: boolean; width?: number }[]; height?: number }) {
  const W = 260;
  const all = series.flatMap((s) => s.values);
  if (!all.length) return <div style={{ height }} />;
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const path = (v: number[]) =>
    v.map((y, i) => `${i ? "L" : "M"}${((i / Math.max(1, v.length - 1)) * W).toFixed(1)},${(4 + (1 - (y - lo) / Math.max(1e-9, hi - lo)) * (height - 8)).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${height}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden="true">
      {series.map((s, k) => (
        <path key={k} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2} strokeDasharray={s.dashed ? "3 3" : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

function every<T>(xs: T[], max: number): T[] {
  const step = Math.max(1, Math.ceil(xs.length / max));
  return xs.filter((_, i) => i % step === 0 || i === xs.length - 1);
}

function TrackVisual({ track, bundle }: { track: TrackId; bundle?: StoryBundle }) {
  if (!bundle) return <div className="h-14 animate-pulse rounded bg-ink-800/60" />;
  if (track === "ga") {
    const snaps = every(bundle.ga.snapshots, 120);
    return (
      <div>
        <Sparkline series={[
          { values: snaps.map((s) => s.mean_distance), color: "var(--color-ga)", width: 1, dashed: true },
          { values: snaps.map((s) => s.best_so_far_distance), color: "var(--color-ga)" },
        ]} />
        <div className="mt-1 text-[11px] text-ink-400">mean (dashed) and best route, generation by generation</div>
      </div>
    );
  }
  if (track === "sa") {
    const tr = every(bundle.sa.trace, 220);
    return (
      <div>
        <div className="mb-1 h-1.5 rounded-full" style={{ background: "linear-gradient(90deg, var(--color-hot), var(--color-warm), var(--color-mild), var(--color-cool), var(--color-cold))" }} />
        <Sparkline series={[
          { values: tr.map((p) => p[1]), color: "var(--color-sa)", width: 1 },
          { values: tr.map((p) => p[2]), color: "var(--color-good)" },
        ]} height={50} />
        <div className="mt-1 text-[11px] text-ink-400">current route (amber) and best so far (green), hot → cold</div>
      </div>
    );
  }
  if (track === "compare") {
    const rows = bundle.benchmark.instances
      .map((inst) => ({ inst, c: bundle.benchmark.comparison?.find((x) => x.instance === inst.id) }))
      .filter((r) => r.c)
      .sort((a, b) => a.inst.n_employees - b.inst.n_employees);
    return (
      <div className="space-y-1.5">
        {rows.map(({ inst, c }) => {
          const total = Math.max(1, c!.pairs);
          return (
            <div key={inst.id} className="flex items-center gap-2 text-[11px]">
              <span className="w-12 shrink-0 text-right text-ink-400 tabular">{inst.n_employees} emp.</span>
              <div className="flex h-3 grow overflow-hidden rounded bg-ink-700" title={`SA wins ${c!.sa_wins}, GA wins ${c!.ga_wins}, ties ${c!.ties}`}>
                <div style={{ width: `${(c!.ga_wins / total) * 100}%`, background: "var(--color-ga)" }} />
                <div style={{ width: `${(c!.ties / total) * 100}%`, background: "var(--color-ink-600)" }} />
                <div style={{ width: `${(c!.sa_wins / total) * 100}%`, background: "var(--color-sa)" }} />
              </div>
              <span className={`w-24 shrink-0 ${c!.verdict === "no_significant_difference" ? "text-ink-300" : c!.verdict === "sa_better" ? "text-sa" : "text-ga"}`}>
                {c!.verdict === "no_significant_difference" ? "≈ tie" : c!.verdict === "sa_better" ? "SA better" : "GA better"}
                {c!.wilcoxon_p !== null && <span className="text-ink-400"> · p {c!.wilcoxon_p.toFixed(3)}</span>}
              </span>
            </div>
          );
        })}
        <div className="text-[11px] text-ink-400">seed wins: <span className="text-ga">GA</span> · ties · <span className="text-sa">SA</span> ({bundle.benchmark.config.seeds.length} seeds each)</div>
      </div>
    );
  }
  // full story: one dot per chapter, coloured by part
  const part = (id: string) => (TRACKS.ga.chapterIds.includes(id) && !TRACKS.sa.chapterIds.includes(id) ? "var(--color-ga)" : TRACKS.sa.chapterIds.includes(id) && !TRACKS.ga.chapterIds.includes(id) ? "var(--color-sa)" : TRACKS.compare.chapterIds.includes(id) ? "var(--color-route)" : "var(--color-ink-300)");
  return (
    <div>
      <div className="flex items-center gap-1.5 py-4">
        {trackChapters("full").map((c, i) => (
          <div key={c.id} className="h-3 grow rounded-sm" style={{ background: part(c.id), opacity: 0.85 }} title={`${i + 1}. ${c.title}`} />
        ))}
      </div>
      <div className="text-[11px] text-ink-400">
        <span className="text-ink-300">problem</span> · <span className="text-ga">Genetic Algorithm</span> · <span className="text-sa">Simulated Annealing</span> · <span className="text-route">race & verdict</span>
      </div>
    </div>
  );
}

function Card({ accent, onClick, children, delay, label }: { accent: string; onClick: () => void; children: ReactNode; delay: number; label: string }) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="group panel relative flex flex-col p-5 text-left transition-colors hover:bg-ink-800 focus-visible:bg-ink-800"
      style={{ borderTop: `3px solid ${accent}` }}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay }}
    >
      {children}
    </motion.button>
  );
}

export function Home({ onStory, onMode }: { onStory: (t: TrackId) => void; onMode: (m: "sandbox" | "lab") => void }) {
  const { bundle, error } = useStoryBundle();
  const n = bundle?.scenario.employees.length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-6 py-10">
        {/* hero */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="label !text-route">RouteLab · Marrakech</div>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white md:text-4xl">
            Two ways to find the shortest bus route
          </h1>
          <p className="mt-3 max-w-3xl text-ink-300">
            One bus leaves its depot, collects {n ?? "the"} employees on real streets and drives to the company.
            A <b className="text-ga">Genetic Algorithm</b> evolves a whole population of routes; <b className="text-sa">Simulated Annealing</b> walks one route downhill — and sometimes uphill.
            Choose a story, build your own scenario, or compare them scientifically.
          </p>
          {bundle && (
            <div className="mt-5 flex flex-wrap gap-3 text-sm">
              <span className="rounded-full border border-bad/40 bg-bad/10 px-3 py-1 text-ink-200">random order <b className="text-white tabular">{km(bundle.random_route.distance_m)}</b></span>
              <span className="rounded-full border border-ga/40 bg-ga/10 px-3 py-1 text-ink-200">GA best <b className="text-white tabular">{km(bundle.ga.summary.best_distance_m)}</b></span>
              <span className="rounded-full border border-sa/40 bg-sa/10 px-3 py-1 text-ink-200">SA best <b className="text-white tabular">{km(bundle.sa.summary.best_distance_m)}</b></span>
              <span className="self-center text-xs text-ink-400">recorded runs · seed {bundle.ga.seed} · {bundle.ga.summary.evaluations.toLocaleString("en-US")} evaluations each</span>
            </div>
          )}
          {error && <div className="mt-4 text-sm text-bad">Story data could not be loaded: {error}</div>}
        </motion.div>

        {/* stories */}
        <h2 className="mt-10 mb-3 text-sm font-semibold uppercase tracking-wider text-ink-300">Stories</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {TRACK_ORDER.map((id, k) => {
            const t = TRACKS[id];
            const Icon = ICON[id];
            const time = minutes(id, bundle);
            return (
              <Card key={id} accent={ACCENT[id]} onClick={() => onStory(id)} delay={0.05 + k * 0.06} label={`Start the story: ${t.title}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${ACCENT[id]} 15%, transparent)`, color: ACCENT[id] }}>
                      <Icon size={20} />
                    </span>
                    <div>
                      <div className="text-lg font-semibold text-white">{t.title}</div>
                      <div className="text-sm" style={{ color: ACCENT[id] }}>{t.tagline}</div>
                    </div>
                  </div>
                  <span className="shrink-0 text-right text-xs text-ink-400 tabular">
                    {t.chapterIds.length} chapters{time && <><br />{time}</>}
                  </span>
                </div>
                <p className="mt-3 text-sm text-ink-300">{t.description}</p>
                <div className="mt-4 grow">
                  <TrackVisual track={id} bundle={bundle} />
                </div>
                <div className="mt-4 flex items-center gap-1 text-sm font-medium text-white opacity-80 transition-opacity group-hover:opacity-100">
                  Start <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
                </div>
              </Card>
            );
          })}
        </div>

        {/* tools */}
        <h2 className="mt-10 mb-3 text-sm font-semibold uppercase tracking-wider text-ink-300">Explore</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Card accent="var(--color-good)" onClick={() => onMode("sandbox")} delay={0.35} label="Open the Sandbox">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-good/15 text-good"><MapIcon size={20} /></span>
              <div>
                <div className="text-lg font-semibold text-white">Sandbox</div>
                <div className="text-sm text-ink-300">Place your own stops, run the GA or Simulated Annealing live, replay and export.</div>
              </div>
            </div>
          </Card>
          <Card accent="var(--color-mut)" onClick={() => onMode("lab")} delay={0.4} label="Open the Benchmark Lab">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-mut/15 text-mut"><FlaskConical size={20} /></span>
              <div>
                <div className="text-lg font-semibold text-white">Benchmark Lab</div>
                <div className="text-sm text-ink-300">GA vs SA over many seeds: convergence, quality, head to head with a statistical test, runtime, SA settings.</div>
              </div>
            </div>
          </Card>
        </div>

        <p className="mt-8 text-xs text-ink-400">Fictional people · real streets © OpenStreetMap contributors (ODbL). Every number shown is measured by the Python backend.</p>
      </div>
    </div>
  );
}
