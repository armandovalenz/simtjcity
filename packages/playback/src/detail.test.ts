import { describe, expect, it } from 'vitest';
import { decideVisibleCount, selectShownVehicles } from './detail.js';

/** `n` frames spaced `stepMs` apart, ending at 100,000 ms. */
const frames = (stepMs: number, n: number): number[] =>
  Array.from({ length: n }, (_v, i) => 100_000 - (n - 1 - i) * stepMs);

describe('decideVisibleCount', () => {
  it('reduces to the floor of shown × fps / 24 below 20 fps (6.5)', () => {
    // 100 ms frames = 10 fps over a full 5 s window.
    expect(decideVisibleCount({ frameTimesMs: frames(100, 51), shown: 480, total: 480 })).toBe(200);
  });
  it('never goes below min(total, 25)', () => {
    expect(decideVisibleCount({ frameTimesMs: frames(500, 11), shown: 30, total: 1000 })).toBe(25);
  });
  it('grows by 25% after a full window at 40 fps or more, capped at total', () => {
    expect(decideVisibleCount({ frameTimesMs: frames(16, 320), shown: 100, total: 400 })).toBe(125);
    expect(decideVisibleCount({ frameTimesMs: frames(16, 320), shown: 390, total: 400 })).toBe(400);
  });
  it('keeps the count with too little history or a mid-range rate', () => {
    expect(decideVisibleCount({ frameTimesMs: [], shown: 50, total: 100 })).toBe(50);
    expect(decideVisibleCount({ frameTimesMs: frames(16, 30), shown: 50, total: 100 })).toBe(50);
    expect(decideVisibleCount({ frameTimesMs: frames(33, 200), shown: 50, total: 100 })).toBe(50);
  });
});

describe('selectShownVehicles', () => {
  it('returns n ids, the same ones in any input order', () => {
    const ids = Array.from({ length: 50 }, (_v, i) => `veh${String(i)}`);
    const a = selectShownVehicles(ids, 10);
    const b = selectShownVehicles([...ids].reverse(), 10);
    expect(a.size).toBe(10);
    expect(a).toEqual(b);
  });
});
