import { describe, expect, it } from 'vitest';
import { laneOf } from '../testing/scene-arbitraries.js';
import { edgeMarkings } from './markings.js';

const shape = [
  [-117, 32.5],
  [-117, 32.501],
] as const;

describe('Marking_Builder', () => {
  it('gives 3 markings (2 solid, 1 dashed) for two motor lanes (2.1)', () => {
    const lanes = [laneOf('E1', 0, shape, 3.2), laneOf('E1', 1, shape, 3.2)];
    const m = edgeMarkings(lanes);
    expect(m.map((x) => x.style)).toEqual(['solid', 'dashed', 'solid']);
    expect(new Set(m.map((x) => x.featureId)).size).toBe(3);
  });

  it('treats a bus-only lane next to a car lane as motor (2.1)', () => {
    const lanes = [laneOf('E1', 0, shape, 3.2), laneOf('E1', 1, shape, 3.2, ['bus'])];
    expect(edgeMarkings(lanes)).toHaveLength(3);
  });

  it('ignores a pedestrian-only lane and returns nothing without motor lanes', () => {
    const lanes = [laneOf('E1', 0, shape, 2, ['pedestrian'])];
    expect(edgeMarkings(lanes)).toEqual([]);
    const mixed = [laneOf('E1', 0, shape, 3.2), laneOf('E1', 1, shape, 2, ['bicycle'])];
    expect(edgeMarkings(mixed).map((x) => x.style)).toEqual(['solid', 'solid']);
  });

  it('draws the right outer line on the right of lane 0', () => {
    const m = edgeMarkings([laneOf('E1', 0, shape, 4)]);
    // Travelling north, the right side is east (greater longitude).
    const solid = m[0]?.line[0] as readonly [number, number];
    expect(solid[0]).toBeGreaterThan(-117);
    expect((m[1]?.line[0] as readonly [number, number])[0]).toBeLessThan(-117);
  });
});
