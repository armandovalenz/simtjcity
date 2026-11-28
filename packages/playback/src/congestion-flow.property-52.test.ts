import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildRibbon,
  FLOW_MAX_RATE_MPS,
  FLOW_MIN_RATE_MPS,
  flowOffsetMeters,
  flowRateForSpeed,
  flowStyleFor,
} from './congestion-flow.js';
import { localFrame, toLocal } from './scene/local-meters.js';

const speed = fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true });
const seconds = fc.double({ min: 0, max: 7200, noNaN: true, noDefaultInfinity: true });

describe('Feature: 3d-playback, congestion flow', () => {
  // Feature: 3d-playback, Property 52: The flow rate is clamped and non-decreasing in the mean speed
  it('Property 52: The flow rate is clamped and non-decreasing in the mean speed (Validates: congestion flow request, no requirement id yet)', () => {
    fc.assert(
      fc.property(speed, speed, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const rateLo = flowRateForSpeed(lo);
        const rateHi = flowRateForSpeed(hi);
        expect(rateLo).toBeLessThanOrEqual(rateHi);
        expect(rateLo).toBeGreaterThanOrEqual(FLOW_MIN_RATE_MPS);
        expect(rateHi).toBeLessThanOrEqual(FLOW_MAX_RATE_MPS);
      }),
    );
  });
  // Feature: 3d-playback, Property 53: The flow offset is a function of the clock value only and is zero under reduced motion
  it('Property 53: The flow offset depends only on the clock value, never moves when reduced, never goes backwards (Validates: congestion flow request, no requirement id yet)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }),
        speed,
        seconds,
        seconds,
        (level, mean, t1, t2) => {
          const style = flowStyleFor(level, 4, mean);
          expect(flowOffsetMeters(style, t1, false)).toBe(flowOffsetMeters(style, t1, false));
          expect(flowOffsetMeters(style, t1, true)).toBe(0);
          const [early, late] = t1 <= t2 ? [t1, t2] : [t2, t1];
          expect(flowOffsetMeters(style, early, false)).toBeLessThanOrEqual(
            flowOffsetMeters(style, late, false),
          );
        },
      ),
    );
  });
  // Feature: 3d-playback, Property 54: A ribbon stays within its width, its line's extent, and travels with u
  it('Property 54: A ribbon keeps v in [-1, 1], stays inside the line extent and has u non-decreasing along the line (Validates: congestion flow request, no requirement id yet)', () => {
    const lengthM = fc.double({ min: 8, max: 400, noNaN: true, noDefaultInfinity: true });
    const width = fc.double({ min: 0.5, max: 12, noNaN: true, noDefaultInfinity: true });
    const offset = fc.double({ min: -9, max: 9, noNaN: true, noDefaultInfinity: true });
    fc.assert(
      fc.property(lengthM, width, offset, (length, w, off) => {
        const origin: [number, number] = [-117, 32.53];
        const f = localFrame(origin[0], origin[1]);
        const end: [number, number] = [origin[0] + length / f.metersPerDegLon, origin[1]];
        const mesh = buildRibbon([origin, end], w, off);
        if (mesh === null) return;
        const pts = mesh.positions.map((p) => toLocal(f, p));
        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i] as readonly [number, number];
          expect(Math.abs(mesh.v[i] as number)).toBeLessThanOrEqual(1 + 1e-9);
          // Inside the line extent, and inside the strip [offset - w/2, offset + w/2].
          expect(p[0]).toBeGreaterThanOrEqual(-1e-3);
          expect(p[0]).toBeLessThanOrEqual(length + 1e-3);
          expect(p[1]).toBeGreaterThanOrEqual(off - w / 2 - 1e-3);
          expect(p[1]).toBeLessThanOrEqual(off + w / 2 + 1e-3);
          // u is the distance along the line: it equals x on a due-east line.
          expect(mesh.u[i] as number).toBeCloseTo(p[0], 2);
        }
      }),
    );
  });
});
