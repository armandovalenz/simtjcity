import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbNetworkLane } from '../testing/scene-arbitraries.js';
import { laneArrow } from './arrows.js';
import { localFrame, segmentBearingDeg, toLocal, type Pos } from './local-meters.js';

/** Distance in meters from `p` to the segment `a`-`b`. */
function distanceToSegment(p: Pos, a: Pos, b: Pos): number {
  const f = localFrame(a[0], a[1]);
  const [px, py] = toLocal(f, p);
  const [bx, by] = toLocal(f, b);
  const len2 = bx * bx + by * by;
  const u = len2 === 0 ? 0 : Math.min(1, Math.max(0, (px * bx + py * by) / len2));
  return Math.hypot(px - u * bx, py - u * by);
}

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 3: Arrow bearing follows the lane
  it('Property 3: Arrow bearing follows the lane (Validates: Requirements 2.3, 2.7)', () => {
    fc.assert(
      fc.property(arbNetworkLane, (lane) => {
        const arrow = laneArrow(lane, []);
        expect(arrow.bearingDeg).toBeGreaterThanOrEqual(0);
        expect(arrow.bearingDeg).toBeLessThan(360);
        const line = lane.shape.coordinates as readonly Pos[];
        // Segments within 1 cm of the arrow position hold it; at a vertex two segments do.
        const holding: number[] = [];
        for (let i = 0; i + 1 < line.length; i += 1) {
          if (distanceToSegment(arrow.position, line[i] as Pos, line[i + 1] as Pos) < 0.01) {
            holding.push(segmentBearingDeg(line[i] as Pos, line[i + 1] as Pos));
          }
        }
        expect(holding.length).toBeGreaterThan(0);
        expect(holding.some((b) => Math.abs(b - arrow.bearingDeg) < 1e-6)).toBe(true);
      }),
    );
  });
});
