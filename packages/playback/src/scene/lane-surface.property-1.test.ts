import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbLaneShape, arbLaneWidth, laneOf } from '../testing/scene-arbitraries.js';
import { laneSurface } from './lane-surface.js';
import { localFrame, polylineLengthMeters, toLocal, type Pos } from './local-meters.js';

function areaMeters2(ring: readonly Pos[]): number {
  const first = ring[0] as Pos;
  const f = localFrame(first[0], first[1]);
  const pts = ring.map((p) => toLocal(f, p));
  let sum = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i] as readonly [number, number];
    const b = pts[i + 1] as readonly [number, number];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

/** Even-odd test in local meters. The centerline vertices are at least half a lane width inside. */
function inside(ring: readonly Pos[], p: Pos, frame: ReturnType<typeof localFrame>): boolean {
  const pts = ring.map((q) => toLocal(frame, q));
  const [px, py] = toLocal(frame, p);
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const a = pts[i] as readonly [number, number];
    const b = pts[j] as readonly [number, number];
    if (a[1] > py !== b[1] > py && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0]) {
      hit = !hit;
    }
  }
  return hit;
}

function boundaryDistance(
  ring: readonly Pos[],
  p: Pos,
  frame: ReturnType<typeof localFrame>,
): number {
  const pts = ring.map((q) => toLocal(frame, q));
  const [px, py] = toLocal(frame, p);
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i] as readonly [number, number];
    const b = pts[i + 1] as readonly [number, number];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const u =
      len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
    best = Math.min(best, Math.hypot(px - a[0] - u * dx, py - a[1] - u * dy));
  }
  return best;
}

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 1: Lane polygons are closed, have the lane width and contain the centerline
  it('Property 1: Lane polygons are closed, have the lane width and contain the centerline (Validates: Requirements 1.2, 1.7, 1.8)', () => {
    fc.assert(
      fc.property(arbLaneShape(100), arbLaneWidth, (shape, width) => {
        const surface = laneSurface(laneOf('E0', 0, shape, width));
        const ring = surface.ring;
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        const length = polylineLengthMeters(shape);
        expect(Math.abs(areaMeters2(ring) - length * width)).toBeLessThanOrEqual(
          0.05 * length * width,
        );
        const frame = localFrame((shape[0] as Pos)[0], (shape[0] as Pos)[1]);
        // The two end vertices lie on the end edges of the polygon: inside or within 1 cm of it.
        for (const v of shape) {
          expect(inside(ring, v, frame) || boundaryDistance(ring, v, frame) <= 0.01).toBe(true);
        }
      }),
    );
  });
});
