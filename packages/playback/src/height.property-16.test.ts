import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveBaseHeights } from './height.js';

const POOL = Array.from({ length: 20 }, (_v, i) => `veh${String(i)}`);

const arbFrame = fc.uniqueArray(fc.integer({ min: 0, max: 19 }), { maxLength: 20 }).chain((ids) =>
  fc
    .array(
      fc.option(fc.double({ min: -100, max: 3000, noNaN: true, noDefaultInfinity: true }), {
        nil: undefined,
      }),
      {
        minLength: ids.length,
        maxLength: ids.length,
      },
    )
    .map((heights) => ({ ids: ids.map((i) => POOL[i] as string), heights })),
);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 16: Missing elevations keep the last height
  it('Property 16: Missing elevations keep the last height (Validates: Requirements 14.12)', () => {
    fc.assert(
      fc.property(fc.array(arbFrame, { maxLength: 30 }), (frames) => {
        const last = new Map<string, number>();
        const model = new Map<string, number>();
        for (const frame of frames) {
          const out = resolveBaseHeights(frame.heights, frame.ids, last);
          frame.ids.forEach((id, i) => {
            const h = frame.heights[i];
            const expected = h ?? model.get(id) ?? 0;
            expect(out[i]).toBe(expected);
            if (h !== undefined) model.set(id, h);
          });
          // `last` holds exactly the defined heights seen so far: undefined entries never touch it.
          expect(new Map(last)).toEqual(model);
        }
      }),
    );
  });
});
