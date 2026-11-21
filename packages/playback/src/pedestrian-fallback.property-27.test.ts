import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FPS_FALLBACK_THRESHOLD } from './constants.js';
import { fpsOverWindow } from './detail.js';
import { decidePedestrians } from './pedestrian-fallback.js';
import { arbFrameTimeWindow } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 27: The pedestrian fallback only turns the layer off, and only at low fps
  it('Property 27: The pedestrian fallback only turns the layer off, and only at low fps (Validates: Requirements 18.24, 18.19)', () => {
    fc.assert(
      fc.property(arbFrameTimeWindow, fc.boolean(), (frameTimesMs, layerOn) => {
        const fps = fpsOverWindow(frameTimesMs);
        const decision = decidePedestrians({ layerOn, frameTimesMs });
        const expected =
          layerOn && fps !== undefined && fps < FPS_FALLBACK_THRESHOLD ? 'turnOff' : 'keep';
        expect(decision).toBe(expected);
        // An off layer is always kept as it is: no output turns it on.
        expect(decidePedestrians({ layerOn: false, frameTimesMs })).toBe('keep');
        expect(['keep', 'turnOff']).toContain(decision);
      }),
    );
  });
});
