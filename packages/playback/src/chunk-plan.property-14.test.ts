import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chooseEvictions, planChunks, type ChunkRange } from './chunk-plan.js';
import { CHUNK_CACHE_CAPACITY, PREFETCH_WINDOW_SECONDS } from './constants.js';
import { arbChunkLayout } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 14: Chunk plans cover the playhead and the cache stays bounded
  it('Property 14: Chunk plans cover the playhead and the cache stays bounded (Validates: Requirements 8.2, 8.3)', () => {
    fc.assert(
      fc.property(
        arbChunkLayout,
        fc.array(
          fc.tuple(
            fc.double({ min: 0, max: 1, noNaN: true }),
            fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
          ),
          { minLength: 1, maxLength: 50 },
        ),
        ({ knowledge, ranges }, steps) => {
          const duration = knowledge.durationSeconds;
          const known = new Map(knowledge.known);
          const lastFrame = new Map(knowledge.lastFrameTime);
          const cache = new Map<number, ChunkRange>();
          const containing = (t: number): ChunkRange =>
            ranges.find((x) => t >= x.startSimTimeSeconds && t < x.endSimTimeSeconds) ??
            (ranges[ranges.length - 1] as ChunkRange);

          for (const [tf, sf] of steps) {
            const t = Math.min(tf * duration, duration);
            const seekTarget = sf === undefined ? undefined : Math.min(sf * duration, duration);
            const truth = containing(t);
            let covered = false;
            // Probing converges: a cold lookup needs a bounded number of loads (8.2).
            for (let attempt = 0; attempt < 16 && !covered; attempt += 1) {
              const plan = planChunks(
                { ...knowledge, known, lastFrameTime: lastFrame },
                t,
                seekTarget,
              );
              const union = [...new Set([...plan.required, ...plan.seek, ...plan.prefetch])];
              // The plan itself never exceeds the cache capacity (8.3).
              expect(union.length).toBeLessThanOrEqual(CHUNK_CACHE_CAPACITY);
              for (const i of union) expect(i >= 1 && i <= ranges.length).toBe(true);
              // Required chunks come first in priority order.
              expect(union.slice(0, plan.required.length)).toEqual(plan.required);

              // Make room: evict farthest chunks that the plan does not need, then load.
              const incoming = union.filter((i) => !cache.has(i));
              const evictable = [...cache.values()].filter((c) => !union.includes(c.chunkIndex));
              const room = CHUNK_CACHE_CAPACITY - incoming.length - (cache.size - evictable.length);
              for (const i of chooseEvictions(evictable, t, Math.max(0, room), new Set()))
                cache.delete(i);
              for (const i of incoming) {
                const range = ranges[i - 1] as ChunkRange;
                cache.set(i, range);
                known.set(i, range);
                lastFrame.set(i, range.endSimTimeSeconds - 1);
              }
              expect(cache.size).toBeLessThanOrEqual(CHUNK_CACHE_CAPACITY);
              covered = plan.required.includes(truth.chunkIndex);
            }
            // The chunk containing the playhead is required, and loaded.
            expect(covered).toBe(true);
            expect(cache.has(truth.chunkIndex)).toBe(true);
          }
        },
      ),
    );
    // The loop clause (18.8): loop omitted or false changes nothing; loop true keeps the bound,
    // keeps the required and seek chunks, and covers the wrapped window.
    fc.assert(
      fc.property(arbChunkLayout, ({ knowledge, t, seekTarget }) => {
        const base = planChunks(knowledge, t, seekTarget);
        expect(planChunks(knowledge, t, seekTarget, false)).toEqual(base);
        expect(planChunks(knowledge, t, seekTarget, undefined)).toEqual(base);
        const looped = planChunks(knowledge, t, seekTarget, true);
        const union = new Set([...looped.required, ...looped.seek, ...looped.prefetch]);
        expect(union.size).toBeLessThanOrEqual(CHUNK_CACHE_CAPACITY);
        expect(looped.required).toEqual(base.required);
        expect(looped.seek).toEqual(base.seek);
        expect(looped.probes).toEqual(base.probes);
        // Everything the unlooped plan prefetched stays, in order, as a prefix.
        expect(looped.prefetch.slice(0, base.prefetch.length)).toEqual(base.prefetch);
        const baseUnion = new Set([...base.required, ...base.seek, ...base.prefetch]);
        if (
          t + PREFETCH_WINDOW_SECONDS > knowledge.durationSeconds &&
          baseUnion.size < CHUNK_CACHE_CAPACITY
        ) {
          expect(union.has(1)).toBe(true);
        }
      }),
    );
  });
});
