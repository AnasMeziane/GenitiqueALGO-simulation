import { Clapperboard, FlaskConical, Map as MapIcon } from "lucide-react";
import { MotionConfig } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { StoryMode } from "./story/StoryMode";

// Sandbox and Lab load on demand so the Story starts with a smaller bundle.
const SandboxMode = lazy(() => import("./sandbox/SandboxMode").then((m) => ({ default: m.SandboxMode })));
const BenchmarkLab = lazy(() => import("./lab/BenchmarkLab").then((m) => ({ default: m.BenchmarkLab })));

type Mode = "story" | "sandbox" | "lab";
const MODES: { id: Mode; label: string; Icon: typeof MapIcon; hint: string }[] = [
  { id: "story", label: "Story", Icon: Clapperboard, hint: "A guided explanation in 10 chapters" },
  { id: "sandbox", label: "Sandbox", Icon: MapIcon, hint: "Build your own scenario and evolve a route" },
  { id: "lab", label: "Benchmark Lab", Icon: FlaskConical, hint: "Compare algorithms scientifically" },
];

function initialMode(): Mode {
  const h = window.location.hash.replace("#", "");
  return (["story", "sandbox", "lab"] as const).includes(h as Mode) ? (h as Mode) : "story";
}

export default function App() {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [presentation, setPresentation] = useState(false);
  useEffect(() => {
    window.location.hash = mode;
  }, [mode]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full flex-col">
        {!presentation && (
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-ink-700/70 bg-ink-950 px-4">
            <div className="flex items-center gap-2">
              <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 24 C 11 6, 21 26, 27 8" stroke="#22d3ee" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="5" cy="24" r="3" fill="#facc15" /><circle cx="27" cy="8" r="3" fill="#e2e8f0" /></svg>
              <span className="font-semibold tracking-tight text-white">RouteLab</span>
              <span className="hidden text-xs text-ink-400 md:inline">Evolving the perfect bus route</span>
            </div>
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
          {mode === "story" && <StoryMode presentation={presentation} onPresentation={setPresentation} />}
          <Suspense fallback={<div className="grid h-full place-items-center text-sm text-ink-400">Loading…</div>}>
            {mode === "sandbox" && <SandboxMode />}
            {mode === "lab" && <BenchmarkLab />}
          </Suspense>
        </main>
      </div>
    </MotionConfig>
  );
}
