import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbSignalGeometry, arbSignalState } from '../testing/scene-arbitraries.js';
import { appearanceOf } from './signal-color.js';
import { buildSignalHeads } from './signal-heads.js';
import { headAppearances } from './signal-timeline.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 9: A Signal_Head shows the state character at its link index
  it('Property 9: A Signal_Head shows the state character at its link index (Validates: Requirements 9.1, 9.9, 9.10)', () => {
    fc.assert(
      fc.property(
        arbSignalGeometry,
        fc
          .integer({ min: 1, max: 12 })
          .chain((n) => fc.tuple(arbSignalState(n), arbSignalState(n), arbSignalState(n))),
        (geometry, [s1, s2, s3]) => {
          const heads = buildSignalHeads(geometry);
          expect(new Set(heads.map((h) => h.headId)).size).toBe(heads.length);
          const states = new Map([
            ['J1', s1],
            ['J2', s2],
            ['J3', s3],
          ]);
          const { appearances, outOfRange } = headAppearances(heads, states);
          for (const h of heads) {
            expect(h.headId).toBe(`${h.tlsId}:${String(h.tlsLinkIndex)}`);
            const state = states.get(h.tlsId) as string;
            const expected =
              h.tlsLinkIndex < state.length
                ? appearanceOf(state.charAt(h.tlsLinkIndex))
                : 'unknown';
            expect(appearances.get(h.headId)).toBe(expected);
            if (h.tlsLinkIndex >= state.length) expect(outOfRange).toContain(h.tlsId);
          }
        },
      ),
    );
  });
});
