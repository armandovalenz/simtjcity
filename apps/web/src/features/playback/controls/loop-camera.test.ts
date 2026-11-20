// Playback_Loop with the camera and the pedestrian fallback (tasks 30.4, 31.4; Requirements 16.18,
// 17.4, 17.9, 18.19, 18.20). The camera gets the real wall delta, never the scaled simulation delta.
import { createSimulationClock } from '@simtj/playback';
import { describe, expect, it, vi } from 'vitest';
import { startPlaybackLoop } from './playback-loop';

function rafHarness() {
  let next = 1;
  const queue = new Map<number, (t: number) => void>();
  return {
    raf: (cb: (t: number) => void) => {
      const id = next;
      next += 1;
      queue.set(id, cb);
      return id;
    },
    caf: (id: number) => queue.delete(id),
    pending: () => queue.size,
    tick: (now: number) => {
      const [id, cb] = [...queue][0] ?? [];
      if (id === undefined || cb === undefined) return false;
      queue.delete(id);
      cb(now);
      return true;
    },
  };
}

describe('camera in the loop', () => {
  it('passes the 16 ms wall delta and the speed at 16x, not the scaled 256 ms (16.18)', () => {
    const h = rafHarness();
    const clock = createSimulationClock({ durationSeconds: 7200 });
    clock.setSpeed(16);
    const onFrame = vi.fn();
    startPlaybackLoop({
      clock,
      map: { triggerRepaint: vi.fn() },
      raf: h.raf,
      caf: h.caf,
      counts: () => ({ shown: 1, total: 1 }),
      onShownLimit: vi.fn(),
      camera: { onFrame, needsFrame: () => false },
    });
    clock.play();
    h.tick(1000);
    h.tick(1016);
    expect(clock.snapshot().timeSeconds).toBeCloseTo(0.016 * 16, 6);
    const [dt, speed] = onFrame.mock.calls.at(-1) as [number, number];
    expect(dt).toBeCloseTo(0.016, 9);
    expect(speed).toBe(16);
    // A long gap is capped at the camera cap, which is below the clock's own cap.
    h.tick(3000);
    expect((onFrame.mock.calls.at(-1) as [number, number])[0]).toBe(0.1);
  });

  it('keeps running while a follow needs frames, with the clock paused, then stops', () => {
    const h = rafHarness();
    const clock = createSimulationClock({ durationSeconds: 120 });
    let needs = true;
    const onFrame = vi.fn();
    startPlaybackLoop({
      clock,
      map: { triggerRepaint: vi.fn() },
      raf: h.raf,
      caf: h.caf,
      counts: () => ({ shown: 1, total: 1 }),
      onShownLimit: vi.fn(),
      camera: { onFrame, needsFrame: () => needs },
    });
    // A seek wakes the loop even though the clock is paused (the clock notifies subscribers).
    clock.seek(10);
    expect(h.pending()).toBe(1);
    h.tick(100);
    h.tick(116);
    expect(h.pending()).toBe(1);
    expect(clock.snapshot().timeSeconds).toBe(10);
    needs = false;
    h.tick(132);
    expect(h.pending()).toBe(0);
    expect(onFrame).toHaveBeenCalledTimes(3);
  });
});

describe('pedestrian fallback in the loop (18.19, 18.20)', () => {
  function lowFps(on: { value: boolean }, counts: { shown: number; total: number }) {
    const h = rafHarness();
    const clock = createSimulationClock({ durationSeconds: 7200 });
    const onAutoOff = vi.fn(() => {
      on.value = false;
    });
    const onShownLimit = vi.fn();
    startPlaybackLoop({
      clock,
      map: { triggerRepaint: vi.fn() },
      raf: h.raf,
      caf: h.caf,
      counts: () => counts,
      onShownLimit,
      pedestrians: { isOn: () => on.value, onAutoOff },
    });
    clock.play();
    return { h, onAutoOff, onShownLimit };
  }

  it('turns the pedestrians off first and leaves the vehicle count alone on that tick', () => {
    const on = { value: true };
    const { h, onAutoOff, onShownLimit } = lowFps(on, { shown: 300, total: 300 });
    let now = 0;
    // 15 fps: the first one-second tick turns the pedestrians off and skips the vehicle decision.
    while (!onAutoOff.mock.calls.length && now < 5000) {
      h.tick(now);
      now += 1000 / 15;
    }
    expect(onAutoOff).toHaveBeenCalledTimes(1);
    expect(on.value).toBe(false);
    expect(onShownLimit).not.toHaveBeenCalled();
  });

  it('then applies the vehicle reduction when fps stays low, and never turns the layer on', () => {
    const on = { value: true };
    const { h, onAutoOff, onShownLimit } = lowFps(on, { shown: 300, total: 300 });
    let now = 0;
    for (let i = 0; i < 15 * 8; i += 1) {
      h.tick(now);
      now += 1000 / 15;
    }
    expect(onAutoOff).toHaveBeenCalledTimes(1);
    expect(onShownLimit).toHaveBeenCalled();
    expect(on.value).toBe(false);
  });

  it('does nothing about pedestrians at 60 fps or when the layer is off', () => {
    const on = { value: true };
    const fast = lowFps(on, { shown: 10, total: 10 });
    for (let i = 0; i < 200; i += 1) fast.h.tick(i * 16.7);
    expect(fast.onAutoOff).not.toHaveBeenCalled();
    const off = { value: false };
    const slow = lowFps(off, { shown: 10, total: 10 });
    for (let i = 0; i < 100; i += 1) slow.h.tick(i * 66);
    expect(slow.onAutoOff).not.toHaveBeenCalled();
  });
});
