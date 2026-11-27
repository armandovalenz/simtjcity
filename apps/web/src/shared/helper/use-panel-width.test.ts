import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clampPanelWidth, SPIN_DEFAULT_WIDTH, SPIN_MIN_WIDTH } from './use-panel-width';
describe('clampPanelWidth', () => {
  it('keeps 420 inside a wide viewport and raises small values to 360', () => {
    expect(clampPanelWidth(420, 1280)).toBe(420);
    expect(clampPanelWidth(100, 1280)).toBe(SPIN_MIN_WIDTH);
  });
  it('caps at half the viewport', () => {
    expect(clampPanelWidth(2000, 1600)).toBe(800);
  });
  it('falls back to the default for NaN', () => {
    expect(clampPanelWidth(Number.NaN, 1280)).toBe(SPIN_DEFAULT_WIDTH);
  });
  // Property 2: the width is always within [360, max(360, 50vw)].
  it('Property 2: stays within the minimum and half the viewport', () => {
    fc.assert(
      fc.property(
        fc.double({ noNaN: true, min: -1e6, max: 1e6 }),
        fc.integer({ min: 320, max: 8000 }),
        (width, viewport) => {
          const out = clampPanelWidth(width, viewport);
          expect(out).toBeGreaterThanOrEqual(SPIN_MIN_WIDTH);
          expect(out).toBeLessThanOrEqual(Math.max(SPIN_MIN_WIDTH, Math.floor(viewport / 2)));
          expect(clampPanelWidth(out, viewport)).toBe(out);
        },
      ),
    );
  });
});
