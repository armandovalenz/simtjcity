import { describe, expect, it } from 'vitest';
import { computeLauncherLift, SPIN_AVOID_ATTRIBUTE, type AvoidRect } from './launcher-avoid';

const VIEWPORT = { width: 1280, height: 800 };
// Resting launcher: 72 px button, 16 px from the right and bottom, 200 px menu above it.
const BUTTON: AvoidRect = { left: 1192, top: 712, right: 1264, bottom: 784 };
const CONTAINER: AvoidRect = { left: 1192, top: 500, right: 1264, bottom: 784 };
const rect = (left: number, top: number, right: number, bottom: number): AvoidRect => ({
  left,
  top,
  right,
  bottom,
});
const lift = (avoid: AvoidRect[], container: AvoidRect = CONTAINER): number =>
  computeLauncherLift({ container, button: BUTTON, avoid, viewport: VIEWPORT });

describe('computeLauncherLift', () => {
  it('names the attribute', () => {
    expect(SPIN_AVOID_ATTRIBUTE).toBe('data-spin-avoid');
  });

  it('is 0 with nothing to avoid, or when removed', () => {
    expect(lift([])).toBe(0);
    expect(lift([rect(1000, 700, 1270, 760)])).toBeGreaterThan(0);
    expect(lift([])).toBe(0);
  });

  it('is 0 without overlap: other column, far above, or 12 px clear', () => {
    expect(lift([rect(100, 700, 600, 780)])).toBe(0);
    expect(lift([rect(1000, 100, 1270, 200)])).toBe(0);
    expect(lift([rect(1000, 796, 1270, 799)])).toBe(0);
  });

  it('lifts the bottom edge 12 px above an overlapping bar', () => {
    const bar = rect(900, 728, 1270, 768);
    const l = lift([bar]);
    expect(l).toBe(784 - 728 + 12);
    expect(BUTTON.bottom - l).toBeLessThanOrEqual(bar.top - 12);
  });

  it('follows the highest of several elements', () => {
    expect(lift([rect(900, 728, 1270, 768), rect(1200, 690, 1270, 730)])).toBe(784 - 690 + 12);
  });

  it('settles when the lifted launcher lands on a second element', () => {
    const l = lift([rect(1100, 728, 1270, 768), rect(1100, 640, 1270, 680)]);
    expect(784 - l).toBeLessThanOrEqual(640 - 12);
  });

  it('ignores empty and off-screen rects', () => {
    expect(lift([rect(1200, 730, 1200, 760), rect(1200, 900, 1270, 960)])).toBe(0);
  });

  it('clamps to the top of the viewport', () => {
    const tall = rect(1100, 0, 1270, 770);
    expect(lift([tall])).toBe(CONTAINER.top);
    expect(lift([tall], rect(1192, -20, 1264, 784))).toBe(0);
  });
});
