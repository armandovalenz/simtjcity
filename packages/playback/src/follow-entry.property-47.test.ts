import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { followEntryZoom } from './camera-rig.js';
import {
  FOLLOW_ENTRY_ZOOM,
  FOLLOW_ENTRY_ZOOM_THRESHOLD,
  FOLLOW_PITCH_DEGREES,
} from './constants.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 47: A follow never zooms out, and only zooms in from a wide view
  it('Property 47: A follow never zooms out, and only zooms in from a wide view (Validates: Requirements 27.12)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 24, noNaN: true, noDefaultInfinity: true }), (zoom) => {
        const z = followEntryZoom(zoom);
        expect(z).toBeGreaterThanOrEqual(zoom);
        if (zoom < FOLLOW_ENTRY_ZOOM_THRESHOLD) expect(z).toBe(FOLLOW_ENTRY_ZOOM);
        else expect(z).toBe(zoom);
      }),
    );
    expect(FOLLOW_PITCH_DEGREES).toBe(55);
  });
});
