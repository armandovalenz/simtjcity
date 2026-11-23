import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FOCUS_PARAMS, rankFocusTargets, type RoadEdge } from './focus-targets.js';
import { arbFocusInputs } from './testing/arbitraries.js';

const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error('expected a value');
  return v;
};
const sorted = <T>(xs: readonly T[], by: (x: T) => string): T[] =>
  [...xs].sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0));

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 27: Focus ranking is grounded, ordered and independent of input order
  it('Property 27: Focus ranking is grounded, ordered and independent of input order (Validates: Requirements 22.14, 22.15, 22.24)', () => {
    fc.assert(
      fc.property(arbFocusInputs, ({ inputs, shuffled }) => {
        const ranking = rankFocusTargets(inputs);
        // Independent of input order, and a repeated call is equal.
        expect(rankFocusTargets(shuffled)).toEqual(ranking);
        expect(rankFocusTargets(inputs)).toEqual(ranking);

        const rows = inputs.edgeMetrics ?? [];
        const roadIds = new Set(inputs.roads.map((r: RoadEdge) => r.id));
        const rowFor = (id: string) => rows.find((r) => r.edgeId === id);
        const vehicleIds = new Set(inputs.vehicles.map((v) => v.vehicleId));
        const N = DEFAULT_FOCUS_PARAMS.listSize;

        expect(ranking.busiestEdge.length).toBeLessThanOrEqual(N);
        expect(ranking.slowestEdge.length).toBeLessThanOrEqual(N);
        expect(ranking.stoppedCluster.length).toBeLessThanOrEqual(N);

        for (const [list, field, sign] of [
          [ranking.busiestEdge, 'occupancyPercent', -1],
          [ranking.slowestEdge, 'meanSpeedMps', 1],
        ] as const) {
          for (let i = 0; i < list.length; i += 1) {
            const t = must(list[i]);
            const row = rowFor(t.id);
            // Grounded: value and edge id come from the inputs.
            expect(row).toBeDefined();
            expect(roadIds.has(t.id)).toBe(true);
            expect(t.value).toBe(must(row)[field]);
            expect(t.edgeId).toBe(t.id);
            if (i > 0) {
              const prev = must(list[i - 1]);
              const delta = sign * (prev.value - t.value);
              expect(delta < 0 || (delta === 0 && prev.id < t.id)).toBe(true);
            }
          }
        }

        const clusters = ranking.stoppedCluster;
        for (let i = 0; i < clusters.length; i += 1) {
          const c = must(clusters[i]);
          expect(c.vehicleIds.length).toBeGreaterThanOrEqual(
            DEFAULT_FOCUS_PARAMS.clusterMinVehicles,
          );
          expect(c.value).toBe(c.vehicleIds.length);
          expect(c.id).toBe(`cluster:${String(c.vehicleIds[0])}`);
          expect([...c.vehicleIds]).toEqual(sorted(c.vehicleIds, (x) => x));
          for (const id of c.vehicleIds) {
            expect(vehicleIds.has(id)).toBe(true);
            expect(must(inputs.speeds.get(id))).toBeLessThan(DEFAULT_FOCUS_PARAMS.stoppedSpeedMps);
            const v = must(inputs.vehicles.find((x) => x.vehicleId === id));
            expect(v.lon).toBeGreaterThanOrEqual(c.extent[0]);
            expect(v.lon).toBeLessThanOrEqual(c.extent[2]);
            expect(v.lat).toBeGreaterThanOrEqual(c.extent[1]);
            expect(v.lat).toBeLessThanOrEqual(c.extent[3]);
          }
          if (c.edgeId !== null) expect(roadIds.has(c.edgeId)).toBe(true);
          if (i > 0) {
            const prev = must(clusters[i - 1]);
            expect(prev.value > c.value || (prev.value === c.value && prev.id < c.id)).toBe(true);
          }
        }
      }),
    );
  });
});
