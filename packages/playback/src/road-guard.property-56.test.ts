import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbGridSpec,
  arbGuardTracks,
  gridNetwork,
  guardChunk,
} from './testing/road-guard-arbitraries.js';
import { createRoadIndex } from './road-guard.js';
import {
  createInterpolator,
  interpolateAt,
  interpolateAtDetailed,
  type VehicleState,
} from './interpolator.js';
import { buildTrackWindow } from './track-window.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 56: The guard only removes vehicles; without an index nothing changes
  it('Property 56: The guard only removes vehicles; without an index nothing changes (Validates: Requirements 30.9, 30.6)', () => {
    fc.assert(
      fc.property(
        arbGridSpec,
        arbGuardTracks,
        fc.array(fc.double({ min: 0, max: 30, noNaN: true }), { minLength: 1, maxLength: 12 }),
        (spec, tracks, times) => {
          const chunk = guardChunk(tracks);
          const plain = buildTrackWindow([chunk]);
          const guarded = buildTrackWindow([chunk], {
            roadIndex: createRoadIndex(gridNetwork(spec)),
          });
          expect(plain.guards).toBeUndefined();
          for (const t of times) {
            const base = interpolateAt(plain, t);
            const detailed = interpolateAtDetailed(plain, t);
            expect(detailed.hiddenByRoadGuard).toBe(0);
            // The unguarded sampler is unchanged and reports nothing hidden.
            const out: VehicleState[] = [];
            const sampler = createInterpolator(plain);
            expect(out.slice(0, sampler.sample(t, out))).toEqual(base);
            expect(sampler.hiddenByRoadGuard()).toBe(0);
            // Guarded result = unguarded result minus the hidden ones, with identical values.
            const g = interpolateAtDetailed(guarded, t);
            expect(
              base.filter((v) => g.vehicles.some((x) => x.trackIndex === v.trackIndex)),
            ).toEqual(g.vehicles);
            expect(g.vehicles.length + g.hiddenByRoadGuard).toBe(base.length);
          }
        },
      ),
    );
  });
});
