import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  pulseFactor,
  ringAppearance,
  ringRadiusMeters,
  SELECTION_DISC_OPACITY,
  SELECTION_RING_MIN_RADIUS_METERS,
  SELECTION_RING_OPACITY,
} from './selection-ring.js';

const num = (min: number, max: number): fc.Arbitrary<number> =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 46: The selection ring is sized from the vehicle and does not pulse under reduced motion
  it('Property 46: The selection ring is sized from the vehicle and does not pulse under Reduced_Motion (Validates: Requirements 27.6)', () => {
    fc.assert(
      fc.property(
        num(0.5, 25),
        num(0.5, 25),
        num(0, 10_000),
        num(0, 10_000),
        fc.boolean(),
        (l1, l2, t1, t2, following) => {
          // Radius: at least the minimum, and non-decreasing in the vehicle length.
          const [short, long] = l1 <= l2 ? [l1, l2] : [l2, l1];
          expect(ringRadiusMeters(short)).toBeGreaterThanOrEqual(SELECTION_RING_MIN_RADIUS_METERS);
          expect(ringRadiusMeters(short)).toBeLessThanOrEqual(ringRadiusMeters(long));
          // Pulse in [0, 1]; the ring never gets more opaque than the documented value.
          const p = pulseFactor(t1, false);
          expect(p).toBeGreaterThanOrEqual(0);
          expect(p).toBeLessThanOrEqual(1);
          const a = ringAppearance(following, t1, false);
          expect(a.ringOpacity).toBeLessThanOrEqual(SELECTION_RING_OPACITY + 1e-12);
          expect(a.ringOpacity).toBeGreaterThan(0.4);
          // Following adds the inner disc; selected alone has none.
          expect(a.discOpacity).toBe(following ? SELECTION_DISC_OPACITY : 0);
          // Reduced_Motion: the same appearance at every time, with no scale change.
          const r1 = ringAppearance(following, t1, true);
          const r2 = ringAppearance(following, t2, true);
          expect(r1).toEqual(r2);
          expect(r1.scale).toBe(1);
          expect(r1.ringOpacity).toBe(SELECTION_RING_OPACITY);
        },
      ),
    );
  });

  it('treats a bad length as the minimum radius', () => {
    expect(ringRadiusMeters(Number.NaN)).toBe(SELECTION_RING_MIN_RADIUS_METERS);
    expect(ringRadiusMeters(-3)).toBe(SELECTION_RING_MIN_RADIUS_METERS);
  });
});
