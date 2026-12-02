import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONGESTION_RAMP,
  colorForValue,
  levelForValue,
  opacityForValue,
  relativeLuminance,
} from './congestion-ramp.js';
const R = DEFAULT_CONGESTION_RAMP;
describe('congestion levels', () => {
  it('returns the level color exactly at a breakpoint (5.7)', () => {
    expect(colorForValue(R, 0)).toBe('#6EF0A0');
    expect(colorForValue(R, 2)).toBe('#F5C542');
    expect(colorForValue(R, 10)).toBe('#FF8A3D');
    expect(colorForValue(R, 25)).toBe('#FF4D5E');
  });
  it('is discrete: a value inside a level takes the level color, with no blend', () => {
    expect(colorForValue(R, 1.99)).toBe('#6EF0A0');
    expect(colorForValue(R, 5)).toBe('#F5C542');
    expect(colorForValue(R, 24.9)).toBe('#FF8A3D');
  });
  it('clamps outside the levels and uses the no-data color for missing values (5.4)', () => {
    expect(colorForValue(R, -10)).toBe('#6EF0A0');
    expect(colorForValue(R, 500)).toBe('#FF4D5E');
    expect(colorForValue(R, undefined)).toBe('#9E9E9E');
    expect(colorForValue(R, Number.NaN)).toBe('#9E9E9E');
    expect(levelForValue(R, undefined)).toBeUndefined();
    expect(opacityForValue(R, undefined)).toBe(0.12);
  });
  it('orders lightness from Free-flowing to Congested for color-vision deficiencies (28.3)', () => {
    const lum = R.levels.map((l) => relativeLuminance(l.color));
    for (let i = 0; i + 1 < lum.length; i += 1) {
      expect(lum[i] as number).toBeGreaterThan(lum[i + 1] as number);
    }
  });
  // Measured on the real baseline (services/simulation/fixtures/outputs/baseline-real, 645 edges):
  // p50 0.04 %, p95 0.86 %, p99 6.77 %, max 37.54 %; 628 / 10 / 4 / 3 edges per level.
  it('puts the measured baseline percentiles on the expected levels', () => {
    expect([0.04, 0.86, 6.77, 37.54].map((v) => levelForValue(R, v))).toEqual([0, 0, 1, 3]);
  });
});
