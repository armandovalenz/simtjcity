import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbGridSpec,
  arbGuardTracks,
  gridNetwork,
  guardChunk,
} from './testing/road-guard-arbitraries.js';
import { createRoadIndex, MAX_PLAUSIBLE_SPEED_MPS } from './road-guard.js';
import { createInterpolator, interpolateAtDetailed, type VehicleState } from './interpolator.js';
import { buildTrackWindow } from './track-window.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 55: No vehicle is drawn on an invalid segment or frame
  it('Property 55: No vehicle is drawn on an invalid segment or frame (Validates: Requirements 30.8, 30.4, 30.5)', () => {
    fc.assert(
      fc.property(
        arbGridSpec,
        arbGuardTracks,
        fc.double({ min: 0.01, max: 0.99, noNaN: true }),
        (spec, tracks, f) => {
          const index = createRoadIndex(gridNetwork(spec));
          const w = buildTrackWindow([guardChunk(tracks)], { roadIndex: index });
          const sampler = createInterpolator(w);
          w.tracks.forEach((track, k) => {
            const guard = w.guards?.[k];
            expect(guard).toBeDefined();
            if (guard === undefined) return;
            const drawnAt = (t: number): boolean =>
              interpolateAtDetailed(w, t).vehicles.some((v) => v.trackIndex === k);
            for (let i = 0; i < track.times.length; i += 1) {
              const t0 = track.times[i] as number;
              // A frame whose own point is off-road is hidden at its exact time (30.5).
              expect(drawnAt(t0)).toBe(guard.pointOk[i] === 1);
              expect(guard.pointOk[i] === 1).toBe(
                index.onRoad(track.lon[i] as number, track.lat[i] as number),
              );
              if (i + 1 >= track.times.length) continue;
              const t1 = track.times[i + 1] as number;
              const t = t0 + f * (t1 - t0);
              if (!(t > t0 && t < t1)) continue;
              const gap = t1 - t0 > (track.maxGapSeconds as number);
              const endpointsOk = guard.pointOk[i] === 1 && guard.pointOk[i + 1] === 1;
              const implied =
                Math.hypot(
                  ((track.lon[i + 1] as number) - (track.lon[i] as number)) * 85_000,
                  ((track.lat[i + 1] as number) - (track.lat[i] as number)) * 111_000,
                ) /
                (t1 - t0);
              if (gap) expect(drawnAt(t)).toBe(false);
              // Invalid stretch: absent. Necessary conditions of a valid one are checked too.
              if (guard.segmentOk[i] === 0) expect(drawnAt(t)).toBe(false);
              if (!gap && drawnAt(t)) {
                expect(endpointsOk).toBe(true);
                expect(implied).toBeLessThanOrEqual(MAX_PLAUSIBLE_SPEED_MPS * 1.05);
              }
              // Hiding is local: the next frame is judged on its own point (30.5).
              if (i + 1 < track.times.length) {
                expect(drawnAt(t1)).toBe(guard.pointOk[i + 1] === 1);
              }
            }
          });
          // `sample` agrees with `interpolateAt`, values and hidden count included.
          const ts = tracks.flatMap((tr) => [...tr.times, ...Array.from(tr.times, (x) => x + f)]);
          for (const t of ts.sort((a, b) => a - b)) {
            const ref = interpolateAtDetailed(w, t);
            const out: VehicleState[] = [];
            const count = sampler.sample(t, out);
            expect(out.slice(0, count)).toEqual(ref.vehicles);
            expect(sampler.hiddenByRoadGuard()).toBe(ref.hiddenByRoadGuard);
          }
        },
      ),
    );
  });
});
