import { describe, expect, it, vi } from 'vitest';
import { createSimulationClock, frameDeltaTicks } from './clock.js';

describe('Simulation_Clock', () => {
  it('rejects speed 3 with PLAYBACK_INVALID_SPEED and keeps the speed (4.2)', () => {
    const c = createSimulationClock({ durationSeconds: 100 });
    expect(c.setSpeed(3)).toEqual({ ok: false, code: 'PLAYBACK_INVALID_SPEED' });
    expect(c.snapshot().speed).toBe(1);
    expect(c.setSpeed(4)).toEqual({ ok: true });
    expect(c.snapshot().speed).toBe(4);
  });

  it('advances 1 s of wall time by 4 s at speed 4 (4.3)', () => {
    const c = createSimulationClock({ durationSeconds: 100 });
    c.setSpeed(4);
    c.play();
    c.advance(1);
    expect(c.snapshot().timeSeconds).toBe(4);
  });

  it('play() at the end restarts at 0 (4.4, PB-8)', () => {
    const c = createSimulationClock({ durationSeconds: 10 });
    c.play();
    c.advance(20);
    expect(c.snapshot()).toMatchObject({ timeSeconds: 10, playIntent: false });
    c.play();
    expect(c.snapshot()).toMatchObject({ timeSeconds: 0, isPlaying: true });
  });

  it('step(-1) at 0 stays at 0 and pauses (4.5)', () => {
    const c = createSimulationClock({ durationSeconds: 10 });
    c.play();
    c.step(-1);
    expect(c.snapshot()).toMatchObject({ timeSeconds: 0, playIntent: false });
  });

  it('steps to the next and previous sample multiple (4.5)', () => {
    const c = createSimulationClock({ durationSeconds: 10, sampleIntervalSeconds: 2.5 });
    c.seek(3);
    c.step(1);
    expect(c.snapshot().timeSeconds).toBe(5);
    c.step(-1);
    expect(c.snapshot().timeSeconds).toBe(2.5);
  });

  it('ignores NaN seeks and clamps others (4.6)', () => {
    const c = createSimulationClock({ durationSeconds: 10 });
    c.seek(4);
    c.seek(Number.NaN);
    expect(c.snapshot().timeSeconds).toBe(4);
    c.seek(99);
    expect(c.snapshot().timeSeconds).toBe(10);
    c.seek(-5);
    expect(c.snapshot().timeSeconds).toBe(0);
  });

  it('does not advance while blocked, and play becomes pending (8.9)', () => {
    const c = createSimulationClock({ durationSeconds: 10 });
    c.setBlocked(true);
    c.play();
    c.advance(1);
    expect(c.snapshot()).toMatchObject({ timeSeconds: 0, isPlaying: false, playIntent: true });
    c.setBlocked(false);
    c.advance(1);
    expect(c.snapshot().timeSeconds).toBe(1);
  });

  it('ignores zero, negative and non-finite deltas', () => {
    const c = createSimulationClock({ durationSeconds: 10 });
    c.play();
    for (const d of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) c.advance(d);
    expect(c.snapshot().timeSeconds).toBe(0);
  });

  it('notifies on state changes but not on each advance (4.1)', () => {
    const c = createSimulationClock({ durationSeconds: 10 });
    const fn = vi.fn();
    c.subscribe(fn);
    c.play();
    expect(fn).toHaveBeenCalledTimes(1);
    c.advance(0.1);
    c.advance(0.1);
    expect(fn).toHaveBeenCalledTimes(1);
    c.setSpeed(2);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('frameDeltaTicks', () => {
  it('is 0 for the first frame, exact for a normal gap and capped at 250 ms (4.13)', () => {
    expect(frameDeltaTicks(null, 1000)).toBe(0);
    expect(frameDeltaTicks(1000, 1016.5)).toBe(16_500);
    expect(frameDeltaTicks(1000, 5000)).toBe(250_000);
    expect(frameDeltaTicks(2000, 1000)).toBe(0);
  });
});
