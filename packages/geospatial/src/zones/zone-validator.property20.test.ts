// Task 4.6: Property 20 for the Zone_Validator.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pointToSegmentDistanceMeters } from '../metric.js';
import { bruteForceWithin, zoneSetScenarioArbitrary } from '../testing/index.js';
import { AREA_EPSILON_DEG2, clipToBox, polygonArea } from './polygon-ops.js';
import { validateZones } from './zone-validator.js';

describe('Zone_Validator accepted zone sets', () => {
  it('Property 20: Every zone set the Zone_Validator accepts satisfies the D-14 invariants — Validates: Requirements 26.32, 26.18', () => {
    fc.assert(
      fc.property(zoneSetScenarioArbitrary, (scenario) => {
        const { box, featureIndex } = scenario;
        const result = validateZones({
          zones: { type: 'FeatureCollection', features: scenario.features },
          studyArea: scenario.studyArea,
          networkIdIndex: scenario.networkIdIndex,
          featureIndex,
          gatewayToleranceMeters: scenario.gatewayToleranceMeters,
        });
        // The scenarios are valid by construction, so a rejection is itself a failure.
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) return;
        expect(result.zones).toHaveLength(scenario.features.length);

        const ringCorners = [
          [box.west, box.south],
          [box.east, box.south],
          [box.east, box.north],
          [box.west, box.north],
          [box.west, box.south],
        ] as const;
        const edgeById = new Map(featureIndex.edges.map((e) => [e.edgeId, e]));

        result.zones.forEach((zone, i) => {
          const input = scenario.features[i];
          expect(zone.zoneId).toBe(input?.properties.zoneId);
          if (zone.kind === 'INTERNAL') {
            for (const ring of zone.geometry.coordinates) {
              for (const [lon, lat] of ring) {
                expect(lon).toBeGreaterThanOrEqual(box.west);
                expect(lon).toBeLessThanOrEqual(box.east);
                expect(lat).toBeGreaterThanOrEqual(box.south);
                expect(lat).toBeLessThanOrEqual(box.north);
              }
            }
            const expected = featureIndex.edges
              .filter((e) => e.allowsVehicles && bruteForceWithin(e.coordinates, zone.geometry))
              .map((e) => e.edgeId)
              .sort();
            expect(zone.sourceEdgeIds).toEqual(expected);
            expect(zone.sinkEdgeIds).toEqual(expected);
            expect(zone.gatewayEdgeIds).toEqual([]);
          } else {
            const [outer = [], ...holes] = zone.geometry.coordinates;
            const clippedOuter = clipToBox(outer, box);
            const clipped = {
              type: 'Polygon' as const,
              coordinates: [
                clippedOuter,
                ...holes.map((h) => clipToBox(h, box)).filter((r) => r.length > 0),
              ],
            };
            const area = clippedOuter.length === 0 ? 0 : polygonArea(clipped);
            expect(area).toBeLessThanOrEqual(AREA_EPSILON_DEG2);

            const sortedGateways = [...(input?.properties.gatewayEdgeIds ?? [])].sort();
            expect(sortedGateways.length).toBeGreaterThan(0);
            expect(zone.gatewayEdgeIds).toEqual(sortedGateways);
            expect(zone.sourceEdgeIds).toEqual(sortedGateways);
            expect(zone.sinkEdgeIds).toEqual(sortedGateways);
            for (const edgeId of zone.gatewayEdgeIds) {
              const edge = edgeById.get(edgeId);
              expect(edge).toBeDefined();
              // Generated gateway edges never cross the ring, so the nearest approach is at an endpoint.
              let nearest = Infinity;
              for (const endpoint of [edge?.coordinates[0], edge?.coordinates.at(-1)]) {
                for (let k = 0; k < 4; k += 1) {
                  const a = ringCorners[k];
                  const b = ringCorners[k + 1];
                  if (endpoint === undefined || a === undefined || b === undefined) continue;
                  nearest = Math.min(
                    nearest,
                    pointToSegmentDistanceMeters([endpoint[0], endpoint[1]], a, b),
                  );
                }
              }
              expect(nearest).toBeLessThanOrEqual(scenario.gatewayToleranceMeters);
            }
          }
          expect(zone.sourceEdgeIds.length + zone.sinkEdgeIds.length).toBeGreaterThan(0);
        });
      }),
    );
  });
});
