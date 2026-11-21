import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveEntryCamera, reconcileCamera } from './camera.js';
import { INITIAL_CAMERA_MODE, reduceCameraMode } from './camera-mode.js';
import { applyCameraOp, clampView } from './camera-rig.js';
import { ENTRY_PITCH_DEGREES, ENTRY_PITCH_MIN_DEGREES } from './constants.js';
import { arbCameraOps, arbRigLimits, arbViewWithin } from './testing/arbitraries.js';

const arbScenario = arbRigLimits.chain((limits) =>
  fc.record({
    limits: fc.constant(limits),
    view: arbViewWithin(limits),
    ops: arbCameraOps(50),
  }),
);

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 24: The camera view survives a trip through 2D
  it('Property 24: The camera view survives a trip through 2D (Validates: Requirements 16.14)', () => {
    fc.assert(
      fc.property(arbScenario, ({ limits, view, ops }) => {
        let v = view;
        for (const op of ops) v = applyCameraOp(v, op, limits, { w: 1000, h: 800 });
        // Written to Shared_View_State on moveend or unmount (16.12), clamped (16.3).
        const written = clampView(v, limits);
        // Back in 3D: entry camera, then the map (unclamped here) reports the same view.
        const entry = deriveEntryCamera(written);
        expect(reconcileCamera(entry, entry)).toBeNull();
        expect(entry.center).toEqual(written.center);
        expect(entry.zoom).toBe(written.zoom);
        expect(Math.abs(entry.bearing - written.bearing)).toBeLessThanOrEqual(0.1);
        expect(entry.pitch).toBe(
          written.pitch >= ENTRY_PITCH_MIN_DEGREES ? written.pitch : ENTRY_PITCH_DEGREES,
        );
        // Mounting always starts in free mode, whatever the mode was before (16.13).
        expect(INITIAL_CAMERA_MODE).toEqual({ mode: 'free', resumeVehicleId: null });
        expect(reduceCameraMode(INITIAL_CAMERA_MODE, { type: 'userMoved' }).mode).toBe('free');
      }),
    );
  });
});
