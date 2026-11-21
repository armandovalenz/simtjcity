import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbEdgeLanes } from '../testing/scene-arbitraries.js';
import { edgeMarkings } from './markings.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 2: Markings count matches the motor lanes
  it('Property 2: Markings count matches the motor lanes (Validates: Requirements 2.1, 2.6)', () => {
    fc.assert(
      fc.property(arbEdgeLanes, ({ lanes, motorCount }) => {
        const m = edgeMarkings(lanes);
        if (motorCount === 0) {
          expect(m).toEqual([]);
          return;
        }
        expect(m).toHaveLength(motorCount + 1);
        expect(m.filter((x) => x.style === 'solid')).toHaveLength(2);
        expect(m.filter((x) => x.style === 'dashed')).toHaveLength(motorCount - 1);
      }),
    );
  });
});
