import { Clapperboard, FlaskConical, House, Map as MapIcon } from "lucide-react";
import { MotionConfig } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Home } from "./home/Home";
import { isTrackId, TRACKS, type TrackId } from "./story/chapters";
import { StoryMode } from "./story/StoryMode";

// Sandbox and Lab load on demand so the Story starts with a smaller bundle.
const SandboxMode = lazy(() => import("./sandbox/SandboxMode").then((m) => ({ default: m.SandboxMode })));
const BenchmarkLab = lazy(() => import("./lab/BenchmarkLab").then((m) => ({ default: m.BenchmarkLab })));

type Mode = "home" | "story" | "sandbox" | "lab";
const MODES: { id: Mode; label: string; Icon: typeof MapIcon; hint: string }[] = [
  { id: "home", label: "Home", Icon: House, hint: "Choose a story, the Sandbox or the Benchmark Lab" },
  { id: "story", label: "Story", Icon: Clapperboard, hint: "Guided explanations: GA, Simulated Annealing, the comparison" },
  { id: "sandbox", label: "Sandbox", Icon: MapIcon, hint: "Build your own scenario; run the GA or Simulated Annealing" },
  { id: "lab", label: "Benchmark Lab", Icon: FlaskConical, hint: "Genetic Algorithm vs Simulated Annealing, scientifically" },
];

/** URL hash: #home, #sandbox, #lab, #story (full) or #story/ga, #story/sa, #story/compare. */
function parseHash(): { mode: Mode; track: TrackId } {
  const [m, t] = window.location.hash.replace("#", "").split("/");
  const mode = (["home", "story", "sandbox", "lab"] as const).includes(m as Mode) ? (m as Mode) : "home";
  return { mode, track: t && isTrackId(t) ? t : "full" };
}

export default function App() {
  const [mode, setMode] = useState<Mode>(() => parseHash().mode);
  const [track, setTrack] = useState<TrackId>(() => parseHash().track);
  const [presentation, setPresentation] = useState(false);
  useEffect(() => {
    const h = mode === "story" && track !== "full" ? `story/${track}` : mode;
    if (window.location.hash.replace("#", "") !== h) window.location.hash = h;
  }, [mode, track]);
  useEffect(() => {
    const onHash = () => {
      const s = parseHash();
      setMode(s.mode);
      setTrack(s.track);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const openStory = (t: TrackId) => {
    setTrack(t);
    setMode("story");
  };
  const goHome = () => {
    setPresentation(false);
    setMode("home");
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full flex-col">
        {!presentation && (
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-ink-700/70 bg-ink-950 px-4">
            <button type="button" className="flex items-center gap-2" onClick={goHome} aria-label="RouteLab home">
              <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 24 C 11 6, 21 26, 27 8" stroke="#22d3ee" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="5" cy="24" r="3" fill="#facc15" /><circle cx="27" cy="8" r="3" fill="#e2e8f0" /></svg>
              <span className="font-semibold tracking-tight text-white">RouteLab</span>
              <span className="hidden text-xs text-ink-400 md:inline">
                {mode === "story" ? TRACKS[track].title : <>Genetic Algorithm <span className="text-ink-600">vs</span> Simulated Annealing</>}
              </span>
            </button>
            <nav className="flex gap-1" aria-label="Modes">
              {MODES.map(({ id, label, Icon, hint }) => (
                <button key={id} className={`btn !border-transparent ${mode === id ? "btn-active" : "!bg-transparent"}`} onClick={() => setMode(id)} title={hint} aria-current={mode === id ? "page" : undefined}>
                  <Icon size={15} /> {label}
                </button>
              ))}
            </nav>
            <div className="w-40 text-right text-[11px] text-ink-400">Fictional people · real streets</div>
          </header>
        )}
        <main className="relative min-h-0 grow">
          {mode === "home" && <Home onStory={openStory} onMode={setMode} />}
          {mode === "story" && <StoryMode key={track} track={track} presentation={presentation} onPresentation={setPresentation} onHome={goHome} onTrack={openStory} />}
          <Suspense fallback={<div className="grid h-full place-items-center text-sm text-ink-400">Loading…</div>}>
            {mode === "sandbox" && <SandboxMode />}
            {mode === "lab" && <BenchmarkLab />}
          </Suspense>
        </main>
      </div>
    </MotionConfig>
  );
}
