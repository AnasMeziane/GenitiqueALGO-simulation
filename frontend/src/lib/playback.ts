// PlaybackClock — a pure, testable timeline state machine.
// Animation time is completely decoupled from algorithm execution time:
// it only advances when tick() is called by a requestAnimationFrame loop.

export interface PlaybackState {
  time: number; // timeline position, in timeline units (e.g. simulated seconds)
  duration: number;
  playing: boolean;
  speed: number; // timeline units per real second
  finished: boolean;
}

type Listener = (s: PlaybackState) => void;

export class PlaybackClock {
  private s: PlaybackState;
  private listeners = new Set<Listener>();
  private loop = false;

  constructor(duration: number, speed = 1, loop = false) {
    if (!(duration >= 0)) throw new Error("duration must be >= 0");
    this.s = { time: 0, duration, playing: false, speed, finished: duration === 0 };
    this.loop = loop;
  }

  get state(): PlaybackState {
    return this.s;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<PlaybackState>) {
    this.s = { ...this.s, ...patch };
    this.s.finished = this.s.time >= this.s.duration;
    for (const l of this.listeners) l(this.s);
  }

  play() {
    if (this.s.finished) this.set({ time: 0, playing: true });
    else this.set({ playing: true });
  }

  pause() {
    this.set({ playing: false });
  }

  toggle() {
    if (this.s.playing) this.pause();
    else this.play();
  }

  restart(autoplay = true) {
    this.set({ time: 0, playing: autoplay });
  }

  seek(time: number) {
    this.set({ time: Math.max(0, Math.min(this.s.duration, time)) });
  }

  seekFraction(f: number) {
    this.seek(f * this.s.duration);
  }

  setSpeed(speed: number) {
    if (!(speed > 0)) throw new Error("speed must be > 0");
    this.set({ speed });
  }

  setDuration(duration: number) {
    this.set({ duration, time: Math.min(this.s.time, duration) });
  }

  /** Advance by a real-time delta in milliseconds. Returns true if time changed. */
  tick(dtMs: number): boolean {
    if (!this.s.playing || dtMs <= 0) return false;
    // clamp huge deltas (tab in background) so the animation never teleports
    const dt = Math.min(dtMs, 250) / 1000;
    let t = this.s.time + dt * this.s.speed;
    if (t >= this.s.duration) {
      if (this.loop) t = t % Math.max(this.s.duration, 1e-9);
      else {
        this.set({ time: this.s.duration, playing: false });
        return true;
      }
    }
    this.set({ time: t });
    return true;
  }

  get fraction(): number {
    return this.s.duration > 0 ? this.s.time / this.s.duration : 1;
  }
}

/** Drives clocks with requestAnimationFrame; one loop for any number of clocks. */
export function startAnimationLoop(onFrame: (dtMs: number, now: number) => void): () => void {
  let last = performance.now();
  let id = 0;
  let alive = true;
  const frame = (now: number) => {
    if (!alive) return;
    const dt = now - last;
    last = now;
    onFrame(dt, now);
    id = requestAnimationFrame(frame);
  };
  id = requestAnimationFrame(frame);
  return () => {
    alive = false;
    cancelAnimationFrame(id);
  };
}
