// Property tests of the pure demand logic (2d-editor Correctness Properties 45, 47, 49).
import {
  CreateDemandBuildRequestSchema,
  VEHICLE_CLASSES,
  type TrafficInput,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { initialDemandDraft, pruneDraft, toCreateDemandBuildRequest } from './demand-draft';
import { DEFAULT_TIME_PROFILE, cellTripTotal, equalShares } from './time-profile';
import { setTrafficInputFlags, trafficInputState } from './traffic-inputs';
import { validateDemandDraft, type ZoneFacts } from './validate-demand-draft';

const edge = fc.constantFrom('e1', 'e2', 'e3');
const flags = fc.record({ source: fc.boolean(), sink: fc.boolean() });

describe('Feature: 2d-editor, demand logic', () => {
  it('Property 45: Traffic_Input flags set exactly one state per edge. Validates: Requirements 21.4', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(edge, flags), { maxLength: 20 }), (steps) => {
        let inputs: readonly TrafficInput[] = [];
        for (const [e, f] of steps) inputs = setTrafficInputFlags(inputs, e, 'zone-a', f);
        // one input per edge, and the state is the last flags set for that edge
        expect(new Set(inputs.map((i) => i.edgeId)).size).toBe(inputs.length);
        for (const e of ['e1', 'e2', 'e3']) {
          const last = [...steps].reverse().find(([x]) => x === e)?.[1];
          const want =
            last === undefined || (!last.source && !last.sink)
              ? 'NONE'
              : last.source && last.sink
                ? 'BOTH'
                : last.source
                  ? 'SOURCE'
                  : 'SINK';
          expect(trafficInputState(inputs, e)).toBe(want);
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it('Property 49: The build request holds exactly the five input fields. Validates: Requirements 22.21', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2_147_483_647 }), (seed) => {
        const request = toCreateDemandBuildRequest(
          initialDemandDraft({ odInputs: null, seed }),
          'zones-a1',
        );
        expect(Object.keys(request).sort()).toEqual([
          'odMatrix',
          'seed',
          'timeProfile',
          'trafficInputs',
          'zoneSetRevisionId',
        ]);
        return CreateDemandBuildRequestSchema.safeParse(request).success;
      }),
      { numRuns: 100 },
    );
  });

  it('Property 47: Valid demand drafts have no errors, whatever the cell order. Validates: Requirements 22.32', () => {
    const zones: ZoneFacts[] = [
      {
        zoneId: 'in',
        kind: 'INTERNAL',
        gatewayEdgeIds: [],
        sourceEdgeIds: ['s'],
        sinkEdgeIds: ['k'],
      },
      { zoneId: 'out', kind: 'SURROUNDING', gatewayEdgeIds: ['g1', 'g2'] },
    ];
    const inputs: TrafficInput[] = [
      { edgeId: 'g1', zoneId: 'out', direction: 'SOURCE' },
      { edgeId: 'g2', zoneId: 'out', direction: 'SINK' },
    ];
    const cells = VEHICLE_CLASSES.filter((c) => c !== 'bicycle').flatMap((vehicleClass) => [
      { originZoneId: 'in', destinationZoneId: 'out', vehicleClass, vehiclesPerHour: 10 },
      { originZoneId: 'out', destinationZoneId: 'in', vehicleClass, vehiclesPerHour: 10 },
    ]);
    fc.assert(
      fc.property(fc.shuffledSubarray(cells, { minLength: 1 }), (odMatrix) => {
        const draft = {
          zoneSetRevisionId: 'zones-a1',
          trafficInputs: inputs,
          odMatrix,
          timeProfile: DEFAULT_TIME_PROFILE,
          seed: 1,
        };
        return validateDemandDraft(draft, zones).length === 0;
      }),
      { numRuns: 100 },
    );
  });

  it('pruning keeps only marks and trips that still have a place and a road', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (hasZone, linked) => {
        const zones: ZoneFacts[] = hasZone
          ? [{ zoneId: 'out', kind: 'SURROUNDING', gatewayEdgeIds: linked ? ['g1'] : [] }]
          : [];
        const draft = {
          trafficInputs: [{ edgeId: 'g1', zoneId: 'out', direction: 'BOTH' as const }],
          odMatrix: [
            {
              originZoneId: 'out',
              destinationZoneId: 'out',
              vehicleClass: 'passenger' as const,
              vehiclesPerHour: 1,
            },
          ],
          timeProfile: DEFAULT_TIME_PROFILE,
          seed: 0,
        };
        const pruned = pruneDraft(draft, zones);
        expect(pruned.trafficInputs.length).toBe(hasZone && linked ? 1 : 0);
        expect(pruned.odMatrix.length).toBe(hasZone ? 1 : 0);
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it('time profile helpers: equal shares add up to 1 and trip totals need whole hours', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 96 }), (n) => {
        const shares = equalShares(n);
        expect(shares).toHaveLength(n);
        expect(Math.abs(shares.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-9);
        return true;
      }),
      { numRuns: 100 },
    );
    expect(cellTripTotal(100, DEFAULT_TIME_PROFILE)).toBe(100);
    expect(
      cellTripTotal(100, {
        ...DEFAULT_TIME_PROFILE,
        timeWindow: { startSeconds: 0, endSeconds: 5400 },
      }),
    ).toBeNull();
  });
});
