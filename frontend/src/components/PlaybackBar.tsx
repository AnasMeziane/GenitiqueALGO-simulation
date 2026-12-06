import { Crosshair, Maximize2, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import type { PlaybackClock, PlaybackState } from "../lib/playback";

export const SPEEDS = [0.5, 1, 2, 4, 8];

interface Props {
  clock: PlaybackClock;
  baseSpeed: number; // timeline units/second at "1×"
  onSeek?: () => void; // redraw after scrubbing
  follow?: boolean;
  onFollow?: (v: boolean) => void;
  onOverview?: () => void;
  formatTime?: (t: number) => string;
}

export function useClockState(clock: PlaybackClock | null): PlaybackState | null {
  const [s, setS] = useState<PlaybackState | null>(clock?.state ?? null);
  useEffect(() => {
    if (!clock) return;
    setS(clock.state);
    let last = 0;
    return clock.subscribe((st) => {
      const now = performance.now();
      // throttle UI updates: scrubber does not need 60 fps React renders
      if (!st.playing || now - last > 100 || st.finished) {
        last = now;
        setS(st);
      }
    });
  }, [clock]);
  return s;
}

/** Play / pause / restart / scrub / speed / camera controls for a vehicle animation. */
export function PlaybackBar({ clock, baseSpeed, onSeek, follow, onFollow, onOverview, formatTime }: Props) {
  const s = useClockState(clock);
  if (!s) return null;
  const mult = s.speed / baseSpeed;
  return (
    <div className="panel flex items-center gap-2 px-2 py-1.5" role="toolbar" aria-label="Playback controls">
      <button className="icon-btn" onClick={() => clock.toggle()} aria-label={s.playing ? "Pause" : "Play"} title={s.playing ? "Pause (Space)" : "Play (Space)"}>
        {s.playing ? <Pause size={17} /> : <Play size={17} />}
      </button>
      <button className="icon-btn" onClick={() => { clock.restart(true); onSeek?.(); }} aria-label="Restart" title="Restart">
        <RotateCcw size={16} />
      </button>
      <input
        type="range"
        min={0}
        max={1000}
        value={Math.round((s.duration ? s.time / s.duration : 0) * 1000)}
        onChange={(e) => {
          clock.seekFraction(Number(e.target.value) / 1000);
          onSeek?.();
        }}
        className="w-48 grow"
        aria-label="Timeline"
      />
      {formatTime && <span className="w-28 text-right text-xs tabular text-ink-300">{formatTime(s.time)}</span>}
      <select
        className="field !w-auto !py-1 text-xs"
        value={String(SPEEDS.find((x) => Math.abs(x - mult) < 1e-6) ?? 1)}
        onChange={(e) => clock.setSpeed(Number(e.target.value) * baseSpeed)}
        aria-label="Playback speed"
      >
        {SPEEDS.map((x) => (
          <option key={x} value={x}>{x}×</option>
        ))}
      </select>
      {onFollow && (
        <button className={`icon-btn ${follow ? "!bg-route/20 !text-route" : ""}`} onClick={() => onFollow(!follow)} aria-pressed={follow} aria-label="Camera follows the bus" title="Follow camera">
          <Crosshair size={16} />
        </button>
      )}
      {onOverview && (
        <button className="icon-btn" onClick={onOverview} aria-label="Overview camera" title="Overview">
          <Maximize2 size={15} />
        </button>
      )}
    </div>
  );
}
