import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveEntryCamera, reconcileCamera } from './camera.js';
import { ENTRY_PITCH_DEGREES, ENTRY_PITCH_MIN_DEGREES } from './constants.js';
import { arbCameraView } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 15: Entering 3D keeps the place and raises a flat pitch
  it('Property 15: Entering 3D keeps the place and raises a flat pitch (Validates: Requirements 1.1, 1.2, 1.3)', () => {
    fc.assert(
      fc.property(arbCameraView, (view) => {
        const entry = deriveEntryCamera(view);
        expect(entry.center).toEqual(view.center);
        expect(entry.zoom).toBe(view.zoom);
        expect(entry.bearing).toBe(view.bearing);
        expect(entry.pitch).toBe(
          view.pitch < ENTRY_PITCH_MIN_DEGREES ? ENTRY_PITCH_DEGREES : view.pitch,
        );
        expect(entry.pitch).toBeGreaterThanOrEqual(ENTRY_PITCH_MIN_DEGREES);
        // Entering twice changes nothing more.
        expect(deriveEntryCamera(entry)).toEqual(entry);
        // A map that honored the request needs no write-back; a clamped one is written back as is.
        expect(reconcileCamera(entry, entry)).toBeNull();
        const clamped = { ...entry, zoom: entry.zoom + 1 };
        expect(reconcileCamera(entry, clamped)).toEqual(clamped);
      }),
    );
  });
});
