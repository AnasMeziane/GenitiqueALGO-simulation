import { ArrowRight, ChevronLeft, ChevronRight, Expand, House, List, Map as MapIcon, MonitorPlay, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import type { Map as MLMap } from "maplibre-gl";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadStoryBundle } from "../lib/api";
import type { StoryBundle } from "../lib/types";
import { MapCanvas } from "../map/MapCanvas";
import { ScenarioMarkers } from "../map/markers";
import { TILE_URL, type BaseMode } from "../map/style";
import { trackChapters, TRACKS, type TrackId } from "./chapters";
import { buildCtxData, reducedMotion, type StoryCtx } from "./context";

const SPEEDS = [0.5, 1, 1.5, 2];

export function useStoryBundle() {
  const [state, setState] = useState<{ bundle?: StoryBundle; source?: string; error?: string }>({});
  useEffect(() => {
    loadStoryBundle()
      .then((r) => setState({ bundle: r.bundle, source: r.source }))
      .catch((e) => setState({ error: String(e.message ?? e) }));
  }, []);
  return state;
}

function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.rate = 1.02;
  window.speechSynthesis.speak(u);
}

interface StoryModeProps {
  track: TrackId;
  presentation: boolean;
  onPresentation: (v: boolean) => void;
  onHome: () => void;
  onTrack: (t: TrackId) => void;
}

export function StoryMode({ track, presentation, onPresentation, onHome, onTrack }: StoryModeProps) {
  const { bundle, source, error } = useStoryBundle();
  const CHAPTERS = useMemo(() => trackChapters(track), [track]);
  const info = TRACKS[track];
  const [finished, setFinished] = useState(false);
  const [map, setMap] = useState<MLMap | null>(null);
  const [markers, setMarkers] = useState<ScenarioMarkers | null>(null);
  const [chapter, setChapter] = useState(0);
  const [beat, setBeat] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [narration, setNarration] = useState(false);
  const [menu, setMenu] = useState(false);
  const [frame169, setFrame169] = useState(false);
  const [base, setBase] = useState<BaseMode>("roads");
  const [apiOnline, setApiOnline] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const reduced = useMemo(() => reducedMotion(), []);

  useEffect(() => setApiOnline(source === "api"), [source]);

  const data = useMemo(() => (bundle ? buildCtxData(bundle) : null), [bundle]);
  useEffect(() => {
    if (!map || !bundle || !data) return;
    const m = new ScenarioMarkers(map, data.points[0], data.points[data.points.length - 1], data.points.slice(1, -1).map((p, k) => ({ lonlat: p, name: data.names[k + 1] })), true);
    setMarkers(m);
    return () => m.remove();
  }, [map, bundle, data]);

  const ctx: StoryCtx | null = useMemo(() => {
    if (!map || !bundle || !data || !markers) return null;
    return {
      map, bundle, markers, reduced, apiOnline, ...data,
      fitAll: (opts = {}) => {
        map.fitBounds(data.bounds, { padding: opts.padding ?? { top: 90, bottom: 170, left: 80, right: 80 }, duration: reduced ? 0 : opts.duration ?? 1500, pitch: 0, bearing: 0, maxZoom: 15 });
      },
    };
  }, [map, bundle, data, markers, reduced, apiOnline]);

  // the parent remounts StoryMode per track (key), so chapter always indexes this track
  const def = CHAPTERS[Math.min(chapter, CHAPTERS.length - 1)];
  const beats = useMemo(() => (bundle ? def.beats(bundle) : []), [def, bundle]);
  const caption = beats[beat]?.caption ?? "";

  const go = useCallback((c: number, b = 0) => {
    const cc = Math.max(0, Math.min(CHAPTERS.length - 1, c));
    setChapter(cc);
    setBeat(b);
    setFinished(false);
  }, [CHAPTERS]);
  const next = useCallback(() => {
    if (beat < beats.length - 1) setBeat(beat + 1);
    else if (chapter < CHAPTERS.length - 1) go(chapter + 1);
    else {
      setPlaying(false);
      setFinished(true);
    }
  }, [beat, beats.length, chapter, go, CHAPTERS]);
  const prev = useCallback(() => {
    setFinished(false);
    if (beat > 0) setBeat(beat - 1);
    else if (chapter > 0 && bundle) go(chapter - 1, CHAPTERS[chapter - 1].beats(bundle).length - 1);
  }, [beat, chapter, go, bundle, CHAPTERS]);

  // automatic playback: each beat lasts its duration / speed
  useEffect(() => {
    if (!playing || !beats[beat] || !ctx) return;
    const id = window.setTimeout(next, beats[beat].duration / speed);
    return () => clearTimeout(id);
  }, [playing, beat, beats, speed, next, ctx]);

  useEffect(() => {
    if (narration && caption) speak(caption);
  }, [caption, narration]);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stageRef.current?.requestFullscreen?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName)) return;
      if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === "ArrowRight") { if (e.shiftKey) go(chapter + 1); else next(); }
      else if (e.key === "ArrowLeft") { if (e.shiftKey) go(chapter - 1); else prev(); }
      else if (e.key === "Home") go(0);
      else if (e.key === "Escape") onHome();
      else if (e.key.toLowerCase() === "f") fullscreen();
      else if (e.key.toLowerCase() === "n") setNarration((v) => !v);
      else if (e.key.toLowerCase() === "p") onPresentation(!presentation);
      else if (/^[0-9]$/.test(e.key)) go(e.key === "0" ? 9 : Number(e.key) - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, go, chapter, presentation, onPresentation, onHome]);

  if (error) return <div className="grid h-full place-items-center text-bad">{error}</div>;

  const Chapter = def.Component;
  const totalBeats = bundle ? CHAPTERS.reduce((s, c) => s + c.beats(bundle).length, 0) : 1;
  const doneBeats = bundle ? CHAPTERS.slice(0, chapter).reduce((s, c) => s + c.beats(bundle).length, 0) + beat : 0;

  return (
    <div className={`relative h-full w-full ${frame169 ? "grid place-items-center bg-black" : ""}`}>
      <div ref={stageRef} className={`relative overflow-hidden bg-ink-900 ${frame169 ? "aspect-video max-h-full w-full max-w-[calc(100vh*16/9)]" : "h-full w-full"}`}>
        {bundle && (
          <MapCanvas center={[-7.1, 31.9]} zoom={4.6} roads={bundle.roads} mode={base} onReady={setMap} onTileError={() => setBase("roads")} showNavigation={!presentation} />
        )}
        <motion.div className="pointer-events-none absolute inset-0 bg-ink-950" animate={{ opacity: def.dimMap ? 0.9 : 0 }} transition={{ duration: 0.8 }} />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-ink-950/80 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-ink-950/90 to-transparent" />

        {!ctx && <div className="absolute inset-0 grid place-items-center text-ink-300">Loading the Marrakech scenario…</div>}

        <AnimatePresence mode="wait">
          {ctx && (
            <motion.div key={def.id} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.5 }}>
              <Chapter ctx={ctx} beat={beat} playing={playing} speed={speed} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* chapter title */}
        <div className="pointer-events-none absolute left-6 top-4">
          <AnimatePresence mode="wait">
            <motion.div key={def.id} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <div className="label !text-route">{info.title} · Chapter {chapter + 1} of {CHAPTERS.length}</div>
              <h1 className="text-2xl font-semibold text-white">{def.title}</h1>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* caption */}
        <div className="pointer-events-none absolute inset-x-0 bottom-20 flex justify-center px-8" aria-live="polite">
          <AnimatePresence mode="wait">
            <motion.p
              key={`${chapter}-${beat}`}
              className="max-w-4xl text-center text-xl leading-snug text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)] md:text-2xl"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: reduced ? 0 : 0.45 }}
            >
              {caption}
            </motion.p>
          </AnimatePresence>
        </div>

        {/* progress */}
        <div className="absolute inset-x-0 bottom-0 h-1 bg-ink-800">
          <motion.div className="h-full bg-route" animate={{ width: `${(doneBeats / totalBeats) * 100}%` }} />
        </div>

        {/* controls */}
        <div className={`absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 panel px-2 py-1 transition-opacity ${presentation ? "opacity-0 hover:opacity-100 focus-within:opacity-100" : ""}`} role="toolbar" aria-label="Story controls">
          <button className="icon-btn" onClick={onHome} aria-label="Back to home" title="Back to home (Esc)"><House size={16} /></button>
          <button className="icon-btn" onClick={() => go(0)} aria-label="Restart story" title="Restart (Home)"><RotateCcw size={16} /></button>
          <button className="icon-btn" onClick={prev} aria-label="Previous" title="Previous (←)"><ChevronLeft size={18} /></button>
          <button className="icon-btn !bg-route/15 !text-route" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"} title="Play/Pause (Space)">
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button className="icon-btn" onClick={next} aria-label="Next" title="Next (→)"><ChevronRight size={18} /></button>
          <div className="mx-1 h-5 w-px bg-ink-600" />
          <div className="relative">
            <button className="icon-btn" onClick={() => setMenu((m) => !m)} aria-label="Chapters" aria-expanded={menu} title="Chapters (1–9 keys)"><List size={17} /></button>
            {menu && (
              <div className="absolute bottom-11 left-1/2 w-72 -translate-x-1/2 panel p-1">
                {CHAPTERS.map((c, i) => (
                  <button key={c.id} className={`flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-ink-700 ${i === chapter ? "text-route" : "text-ink-200"}`} onClick={() => { go(i); setMenu(false); }}>
                    <span className="w-5 text-right text-xs text-ink-400 tabular">{i + 1}</span>
                    {c.title}
                  </button>
                ))}
              </div>
            )}
          </div>
          <select className="field !w-auto !border-0 !bg-transparent !py-1 text-xs" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>{s}×</option>
            ))}
          </select>
          <button className="icon-btn" onClick={() => setNarration((v) => !v)} aria-pressed={narration} aria-label={narration ? "Mute narration" : "Enable narration"} title="Narration (N) — optional, captions always shown">
            {narration ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
          {TILE_URL && (
            <button className={`icon-btn ${base === "tiles" ? "!text-route" : ""}`} onClick={() => setBase((b) => (b === "roads" ? "tiles" : "roads"))} aria-pressed={base === "tiles"} aria-label="Toggle map tiles" title={base === "tiles" ? "Map tiles (online)" : "Offline road graph"}>
              <MapIcon size={16} />
            </button>
          )}
          <button className={`icon-btn ${frame169 ? "!text-route" : ""}`} onClick={() => setFrame169((v) => !v)} aria-pressed={frame169} aria-label="16:9 frame" title="16:9 frame for projection / recording">
            <span className="text-[10px] font-bold">16:9</span>
          </button>
          <button className={`icon-btn ${presentation ? "!text-route" : ""}`} onClick={() => onPresentation(!presentation)} aria-pressed={presentation} aria-label="Presentation mode" title="Presentation mode (P)"><MonitorPlay size={16} /></button>
          <button className="icon-btn" onClick={fullscreen} aria-label="Fullscreen" title="Fullscreen (F)"><Expand size={16} /></button>
        </div>
        {/* end of the track */}
        <AnimatePresence>
          {finished && (
            <motion.div className="absolute bottom-40 left-1/2 w-96 -translate-x-1/2 panel p-4 shadow-2xl" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="dialog" aria-label="End of the story">
              <div className="label !text-route">End of “{info.title}”</div>
              <p className="mt-1 text-sm text-ink-300">{info.next ? `Continue with ${TRACKS[info.next].title}, or choose another story.` : "Choose another story, or explore the Sandbox and the Benchmark Lab."}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {info.next && (
                  <button className="btn btn-active" onClick={() => onTrack(info.next!)}>
                    {TRACKS[info.next].title} <ArrowRight size={14} />
                  </button>
                )}
                <button className="btn" onClick={onHome}><House size={14} /> Home</button>
                <button className="btn" onClick={() => go(0)}><RotateCcw size={14} /> Replay</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {source === "static" && !presentation && (
          <div className="absolute right-4 top-4 rounded-full bg-ink-800/80 px-3 py-1 text-[11px] text-ink-300">offline bundle · backend not connected</div>
        )}
      </div>
    </div>
  );
}
