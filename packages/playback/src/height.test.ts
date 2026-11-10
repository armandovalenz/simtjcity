import { describe, expect, it, vi } from 'vitest';
import { placeHeights, resolveBaseHeights } from './height.js';

describe('Height_Placement', () => {
  it('returns 0 for every position without calling the sampler when terrain is off (14.11)', () => {
    const sampler = vi.fn(() => 100);
    expect(
      placeHeights(sampler, 1, false, [
        [-117, 32.5],
        [-116.9, 32.4],
      ]),
    ).toEqual([0, 0]);
    expect(sampler).not.toHaveBeenCalled();
  });
  it('scales each sample by the exaggeration once and keeps undefined (14.20)', () => {
    const values = [10, undefined, 30];
    let call = 0;
    const out = placeHeights(() => values[call++], 2, true, [
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(out).toEqual([20, undefined, 60]);
  });
  it('fills a missing height from the last known one, else 0 (14.12)', () => {
    const last = new Map<string, number>([['a', 7]]);
    const out = resolveBaseHeights([undefined, undefined, 5], ['a', 'b', 'c'], last);
    expect(Array.from(out)).toEqual([7, 0, 5]);
    expect(last.get('c')).toBe(5);
    expect(last.has('b')).toBe(false);
  });
});
