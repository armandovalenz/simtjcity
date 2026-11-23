import { describe, expect, it } from 'vitest';
import {
  chooseEvictions,
  chunkDistance,
  planChunks,
  type ChunkKnowledge,
  type ChunkRange,
} from './chunk-plan.js';

const r = (i: number, s: number, e: number): ChunkRange => ({
  chunkIndex: i,
  startSimTimeSeconds: s,
  endSimTimeSeconds: e,
});

describe('planChunks', () => {
  const known = new Map([
    [1, r(1, 0, 60)],
    [2, r(2, 60, 120)],
  ]);
  const k: ChunkKnowledge = {
    chunkCount: 10,
    durationSeconds: 600,
    known,
    lastFrameTime: new Map([
      [1, 59],
      [2, 119],
    ]),
  };
  it('requires the chunk under t and prefetches the next within 60 s (8.2)', () => {
    const plan = planChunks(k, 30);
    expect(plan.required).toEqual([1]);
    expect(plan.prefetch).toEqual([2]); // chunk 3 starts at 120 s, past 30 + 60
    const later = planChunks(k, 70);
    expect(later.required).toEqual([2]);
    expect(later.prefetch).toEqual([3]); // unknown range, but it starts where chunk 2 ends (120 s <= 130 s)
  });
  it('requires the next chunk too once t is past the last frame (bridge case)', () => {
    expect(planChunks(k, 59.5).required).toEqual([1, 2]);
  });
  it('plans the chunk under a seek target and probes an interpolated index for an unknown range', () => {
    const plan = planChunks(k, 30, 450);
    expect(plan.seek).toHaveLength(1);
    expect(plan.seek[0]).toBeGreaterThan(2);
  });
  it('prefetches the chunks of the wrapped window when looping near the end (18.8)', () => {
    const near: ChunkKnowledge = {
      chunkCount: 10,
      durationSeconds: 600,
      known: new Map([
        [1, r(1, 0, 60)],
        [10, r(10, 540, 600)],
      ]),
      lastFrameTime: new Map([[10, 599]]),
    };
    const off = planChunks(near, 570);
    expect(off.required).toEqual([10]);
    expect(off.prefetch).toEqual([]);
    expect(planChunks(near, 570, undefined, false)).toEqual(off);
    const on = planChunks(near, 570, undefined, true);
    expect(on.required).toEqual([10]);
    // 570 + 60 - 600 = 30 s: chunk 1 covers it, chunk 2 starts where chunk 1 ends (60 s > 30 s).
    expect(on.prefetch).toEqual([1]);
  });
  it('never plans more than 4 chunks (8.3)', () => {
    const plan = planChunks(k, 30, 450);
    expect(new Set([...plan.required, ...plan.seek, ...plan.prefetch]).size).toBeLessThanOrEqual(4);
  });
});

describe('chooseEvictions', () => {
  it('drops the farthest unpinned chunks first, then the highest index', () => {
    const cached = [r(1, 0, 10), r(2, 10, 20), r(3, 20, 30), r(4, 30, 40)];
    expect(chooseEvictions(cached, 25, 3, new Set())).toEqual([1]);
    expect(chooseEvictions(cached, 25, 2, new Set([1]))).toEqual([4, 2]);
    expect(chooseEvictions(cached, 25, 4, new Set())).toEqual([]);
  });
  it('measures distance to the nearer bound', () => {
    expect(chunkDistance(r(1, 10, 20), 15)).toBe(0);
    expect(chunkDistance(r(1, 10, 20), 5)).toBe(5);
    expect(chunkDistance(r(1, 10, 20), 20)).toBe(0);
    expect(chunkDistance(r(1, 10, 20), 27)).toBe(7);
  });
});
