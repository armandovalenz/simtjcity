import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbGridSpec,
  arbGuardTracks,
  gridNetwork,
  guardChunk,
} from './testing/road-guard-arbitraries.js';
import { createRoadIndex, SEGMENT_PROBE_SPACING_METERS } from './road-guard.js';
import { interpolateAt } from './interpolator.js';
import { buildTrackWindow } from './track-window.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 54: A drawn vehicle is on a road
  it('Property 54: A drawn vehicle is on a road (Validates: Requirements 30.7, 30.1, 30.2)', () => {
    fc.assert(
      fc.property(
        arbGridSpec,
        arbGuardTracks,
        fc.array(fc.double({ min: 0, max: 30, noNaN: true }), { minLength: 1, maxLength: 12 }),
        (spec, tracks, times) => {
          const strict = createRoadIndex(gridNetwork(spec));
          // Every position within half a probe spacing of an on-road probe lies inside this index.
          const slack = createRoadIndex(gridNetwork(spec, SEGMENT_PROBE_SPACING_METERS));
          const w = buildTrackWindow([guardChunk(tracks)], { roadIndex: strict });
          for (const t of [...times, ...tracks.flatMap((tr) => [...tr.times])]) {
            const exact = tracks.some((tr) => tr.times.includes(t));
            for (const v of interpolateAt(w, t)) {
              expect(slack.onRoad(v.lon, v.lat)).toBe(true);
              const track = tracks[w.tracks.findIndex((x) => x.vehicleId === v.vehicleId)];
              if (track !== undefined && track.times.includes(t) && exact) {
                // At a frame time the drawn position is the frame itself, strictly on-road.
                expect(strict.onRoad(v.lon, v.lat)).toBe(true);
              }
            }
          }
        },
      ),
    );
  });
});
