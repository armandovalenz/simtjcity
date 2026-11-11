import { describe, expect, it } from 'vitest';
import { DEFAULT_CONGESTION_RAMP, colorForValue, rampPosition } from './congestion-ramp.js';

describe('congestion ramp', () => {
  it('returns the stop color exactly at a breakpoint (5.7)', () => {
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 2)).toBe('#21918C');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 0)).toBe('#FDE725');
  });
  it('interpolates per channel between stops', () => {
    // Halfway between 0 (#FDE725) and 0.5 (#5EC962).
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 0.25)).toBe('#AED844');
  });
  it('clamps outside the stops and uses the no-data color for missing values (5.4)', () => {
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, -10)).toBe('#FDE725');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, 500)).toBe('#440154');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, undefined)).toBe('#9E9E9E');
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, Number.NaN)).toBe('#9E9E9E');
    expect(rampPosition(DEFAULT_CONGESTION_RAMP, 1.25)).toBeCloseTo(1.5, 12);
  });

  // Measured on the real baseline (services/simulation/fixtures/outputs/baseline-real, 645 edges):
  // p50 0.04 %, p95 0.86 %, p99 6.77 %, max 37.54 %. Whole-run averages stay far below 100 %.
  it('keeps the observed 0 to 37.5 % range distinguishable', () => {
    const channels = (hex: string): number[] =>
      [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const distance = (a: number, b: number): number => {
      const x = channels(colorForValue(DEFAULT_CONGESTION_RAMP, a));
      const y = channels(colorForValue(DEFAULT_CONGESTION_RAMP, b));
      return Math.hypot(...x.map((v, i) => v - (y[i] as number)));
    };
    const samples = [0.04, 0.86, 6.77, 37.54];
    for (let i = 0; i + 1 < samples.length; i += 1) {
      expect(distance(samples[i] as number, samples[i + 1] as number)).toBeGreaterThan(40);
    }
    expect(distance(0.86, 37.54)).toBeGreaterThan(150);
  });
});
