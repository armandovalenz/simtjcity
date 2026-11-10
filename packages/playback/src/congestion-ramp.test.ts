import { describe, expect, it } from 'vitest';
import { DEFAULT_CONGESTION_RAMP, colorForValue, rampPosition } from './congestion-ramp.js';

describe('congestion ramp', () => {
  it('returns the stop color exactly at a breakpoint (5.7)', () => {
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 25)).toBe('#21918C');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 0)).toBe('#FDE725');
  });
  it('interpolates per channel between stops', () => {
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 5)).toBe('#AED844');
  });
  it('clamps outside the stops and uses the no-data color for missing values (5.4)', () => {
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, -10)).toBe('#FDE725');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 500)).toBe('#440154');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, undefined)).toBe('#9E9E9E');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, Number.NaN)).toBe('#9E9E9E');
    expect(rampPosition(DEFAULT_CONGESTION_RAMP, 17.5)).toBeCloseTo(1.5, 12);
  });
});
