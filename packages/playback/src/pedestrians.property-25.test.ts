import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_AMBIENT_PEDESTRIANS } from './constants.js';
import {
  pedestrianStateAt,
  planPedestrians,
  type PedestrianPath,
  type PedestrianState,
} from './pedestrians.js';
import { arbPedestrianEdges, arbPedestrianSidewalks, arbRunId } from './testing/arbitraries.js';

/** Distance in metres from a lon/lat point to a path polyline, in the path's local plane. */
function distanceToPath(path: PedestrianPath, lon: number, lat: number): number {
  const refLat = (path.points[0] as readonly [number, number])[1];
  const mLat = 111_320;
  const mLon = mLat * Math.cos((refLat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0; i + 1 < path.points.length; i += 1) {
    const a = path.points[i] as readonly [number, number];
    const b = path.points[i + 1] as readonly [number, number];
    const ax = a[0] * mLon;
    const ay = a[1] * mLat;
    const dx = b[0] * mLon - ax;
    const dy = b[1] * mLat - ay;
    const len2 = dx * dx + dy * dy;
    const u =
      len2 === 0
        ? 0
        : Math.min(1, Math.max(0, ((lon * mLon - ax) * dx + (lat * mLat - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(lon * mLon - (ax + u * dx), lat * mLat - (ay + u * dy)));
  }
  return best;
}

const withoutRepeats = (
  coords: readonly (readonly [number, number])[],
): (readonly [number, number])[] =>
  coords.filter((c, i) => i === 0 || c[0] !== coords[i - 1]?.[0] || c[1] !== coords[i - 1]?.[1]);
describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 25: Pedestrian plans are deterministic, contained and cap-stable
  it('Property 25: Pedestrian plans are deterministic, contained and cap-stable (Validates: Requirements 18.3, 18.4, 18.6, 18.13, 18.22)', () => {
    fc.assert(
      fc.property(
        arbRunId,
        arbPedestrianEdges,
        arbPedestrianSidewalks,
        fc.integer({ min: 0, max: MAX_AMBIENT_PEDESTRIANS }),
        fc.integer({ min: 0, max: MAX_AMBIENT_PEDESTRIANS }),
        fc.integer({ min: 1, max: 60 }),
        fc.array(fc.double({ min: 0, max: 100_000, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 4,
        }),
        fc.uniqueArray(arbRunId, { minLength: 50, maxLength: 50 }),
        (runId, edges, sidewalks, capA, capB, perKilometer, times, otherRuns) => {
          const m = Math.max(capA, capB);
          const n = Math.min(capA, capB);
          const base = { runId, edges, sidewalks, perKilometer };
          const big = planPedestrians({ ...base, maxCount: m });
          // Deterministic, also for another edge order.
          expect(planPedestrians({ ...base, maxCount: m })).toEqual(big);
          expect(planPedestrians({ ...base, edges: [...edges].reverse(), maxCount: m })).toEqual(
            big,
          );
          expect(
            planPedestrians({ ...base, sidewalks: [...sidewalks].reverse(), maxCount: m }),
          ).toEqual(big);
          // Sidewalks are used when a usable one exists, and the paths then walk those lines
          // exactly (no offset). Otherwise the A-22 fallback is named in the plan.
          if (sidewalks.length === 0) expect(big.basis).toBe('CENTERLINE_FALLBACK');
          if (big.basis === 'SIDEWALKS') {
            for (const p of big.paths) {
              const line = sidewalks.find((w) => w.id === p.featureId);
              expect(line).toBeDefined();
              expect(p.source).toBe(line?.source);
              expect(p.points).toEqual(withoutRepeats(line?.coords ?? []));
            }
          } else {
            expect(big.approximate).toBe(true);
            expect(big.paths.every((p) => p.source === 'CENTERLINE_OFFSET')).toBe(true);
          }
          expect(big.count).toBeLessThanOrEqual(Math.min(m, MAX_AMBIENT_PEDESTRIANS));
          expect(big.count).toBe(big.paths.length);
          // A lower cap is a prefix of a higher cap.
          const small = planPedestrians({ ...base, maxCount: n });
          expect(small.paths).toEqual(big.paths.slice(0, small.count));
          expect(small.count).toBeLessThanOrEqual(n);

          // Positions stay on their paths; headings and cycles stay in range.
          const out: PedestrianState[] = [];
          for (const t of times) {
            const count = pedestrianStateAt(big, t, false, out);
            expect(count).toBe(big.count);
            for (let k = 0; k < count; k += 1) {
              const s = out[k] as PedestrianState;
              expect(distanceToPath(big.paths[k] as PedestrianPath, s.lon, s.lat)).toBeLessThan(
                1e-6,
              );
              expect(s.headingDeg).toBeGreaterThanOrEqual(0);
              expect(s.headingDeg).toBeLessThan(360);
              expect(s.cycle).toBeGreaterThanOrEqual(0);
              expect(s.cycle).toBeLessThan(1);
            }
          }

          // Reduced motion equals time zero.
          const reduced: PedestrianState[] = [];
          const zero: PedestrianState[] = [];
          pedestrianStateAt(big, times[0] as number, true, reduced);
          pedestrianStateAt(big, 0, false, zero);
          expect(reduced).toEqual(zero);

          // The seed matters: with figures, another run id changes the first path.
          if (big.count > 0) {
            const first = (plan: ReturnType<typeof planPedestrians>): string =>
              JSON.stringify([plan.paths[0]?.featureId, plan.paths[0]?.startMeters]);
            const differs = otherRuns.some((id) => {
              if (id === runId) return false;
              return first(planPedestrians({ ...base, runId: id, maxCount: m })) !== first(big);
            });
            // One edge with one possible start per run id can still collide; require a
            // difference unless the plan has a single deterministic outcome.
            expect(differs).toBe(true);
          }
        },
      ),
    );
  });
});
