// PlaybackClock is the single timeline behind every animation: its state must be predictable.
import { describe, expect, it, vi } from "vitest";
import { PlaybackClock } from "../lib/playback";

describe("PlaybackClock", () => {
  it("starts paused at zero and only advances while playing", () => {
    const c = new PlaybackClock(100, 10);
    expect(c.state).toMatchObject({ time: 0, playing: false, finished: false });
    expect(c.tick(100)).toBe(false);
    c.play();
    expect(c.tick(100)).toBe(true);
    expect(c.state.time).toBeCloseTo(1); // 0.1 s × 10 units/s
    c.pause();
    c.tick(100);
    expect(c.state.time).toBeCloseTo(1);
  });

  it("is decoupled from frame rate: the same real time gives the same position", () => {
    const a = new PlaybackClock(1000, 50);
    const b = new PlaybackClock(1000, 50);
    a.play();
    b.play();
    for (let i = 0; i < 60; i++) a.tick(1000 / 60); // 60 fps for one second
    for (let i = 0; i < 30; i++) b.tick(1000 / 30); // 30 fps for one second
    expect(a.state.time).toBeCloseTo(50, 6);
    expect(b.state.time).toBeCloseTo(50, 6);
  });

  it("clamps huge deltas so a background tab never teleports the animation", () => {
    const c = new PlaybackClock(1000, 1);
    c.play();
    c.tick(60_000);
    expect(c.state.time).toBeCloseTo(0.25);
  });

  it("stops exactly at the end and replays from zero on play", () => {
    const c = new PlaybackClock(1, 4);
    c.play();
    c.tick(200);
    c.tick(200);
    expect(c.state).toMatchObject({ time: 1, playing: false, finished: true });
    c.play();
    expect(c.state).toMatchObject({ time: 0, playing: true, finished: false });
  });

  it("loops when asked", () => {
    const c = new PlaybackClock(1, 4, true);
    c.play();
    c.tick(200);
    c.tick(200);
    expect(c.state.playing).toBe(true);
    expect(c.state.time).toBeCloseTo(0.6);
  });

  it("seeks within bounds, by time or fraction, and restarts", () => {
    const c = new PlaybackClock(200, 1);
    c.seek(-5);
    expect(c.state.time).toBe(0);
    c.seek(500);
    expect(c.state).toMatchObject({ time: 200, finished: true });
    c.seekFraction(0.25);
    expect(c.state.time).toBe(50);
    expect(c.fraction).toBe(0.25);
    c.restart(false);
    expect(c.state).toMatchObject({ time: 0, playing: false });
  });

  it("changes speed without moving the playhead and rejects invalid values", () => {
    const c = new PlaybackClock(100, 1);
    c.seek(10);
    c.setSpeed(4);
    expect(c.state).toMatchObject({ time: 10, speed: 4 });
    expect(() => c.setSpeed(0)).toThrow();
    expect(() => new PlaybackClock(-1)).toThrow();
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    const c = new PlaybackClock(10);
    const fn = vi.fn();
    const off = c.subscribe(fn);
    c.play();
    c.toggle();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[1][0].playing).toBe(false);
    off();
    c.play();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
