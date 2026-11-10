import { canonicalJson, D02_METRICS } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { computeDeltaEntry, outcomeOf } from './deltas.js';

const RUN = 'run-01aaaaaaaaaaaaaaaaaaaaaaaa';

describe('computeDeltaEntry', () => {
  it('happy path: 312.4 to 298.1 on meanTravelTimeSeconds', () => {
    const e = computeDeltaEntry(RUN, 'meanTravelTimeSeconds', 312.4, 298.1);
    expect(e).toEqual({
      candidateRunId: RUN,
      metric: 'meanTravelTimeSeconds',
      unit: 'seconds',
      baseline: 312.4,
      candidate: 298.1,
      delta: 298.1 - 312.4,
      deltaPercent: ((298.1 - 312.4) / 312.4) * 100,
      betterDirection: 'LOWER',
      outcome: 'IMPROVED',
    });
  });
  it.each(D02_METRICS)('a zero baseline gives a null deltaPercent for %s', (metric) => {
    const e = computeDeltaEntry(RUN, metric, 0, 5);
    expect(e.deltaPercent).toBeNull();
    expect(e.deltaPercentReason).toBe('ZERO_BASELINE');
    expect(e.delta).toBe(5);
  });
  it('equal values are UNCHANGED with delta 0, never -0, in canonical JSON', () => {
    const e = computeDeltaEntry(RUN, 'throughputVehicles', 0, 0);
    expect(e.outcome).toBe('UNCHANGED');
    expect(Object.is(e.delta, 0)).toBe(true);
    expect(canonicalJson(e)).toContain('"delta":0');
    const neg = computeDeltaEntry(RUN, 'meanStopCount', 4, 4);
    expect(Object.is(neg.deltaPercent, 0)).toBe(true);
  });
  it('throughput is better when higher, the rest when lower', () => {
    expect(outcomeOf(5, 'HIGHER')).toBe('IMPROVED');
    expect(outcomeOf(-5, 'HIGHER')).toBe('REGRESSED');
    expect(outcomeOf(5, 'LOWER')).toBe('REGRESSED');
    expect(outcomeOf(-5, 'LOWER')).toBe('IMPROVED');
    expect(outcomeOf(-0, 'LOWER')).toBe('UNCHANGED');
  });
  it('has no tolerance band: the smallest difference changes the outcome', () => {
    expect(outcomeOf(Number.MIN_VALUE, 'LOWER')).toBe('REGRESSED');
  });
  it('values are stored unrounded', () => {
    expect(computeDeltaEntry(RUN, 'totalDelaySeconds', 0.1, 0.3).delta).toBe(0.3 - 0.1);
  });
});

describe('out-of-range deltaPercent (CR-04)', () => {
  it('a denormal baseline gives a null deltaPercent with reason OUT_OF_RANGE, never Infinity', () => {
    const e = computeDeltaEntry(RUN, 'meanStopCount', Number.MIN_VALUE, 8.881784197001253e-18);
    expect(e.deltaPercent).toBeNull();
    expect(e.deltaPercentReason).toBe('OUT_OF_RANGE');
  });
  it('a percentage over MAX_DELTA_PERCENT is OUT_OF_RANGE; exactly at the bound it is kept', () => {
    const over = computeDeltaEntry(RUN, 'meanStopCount', 1, 1 + 1e14);
    expect(over.deltaPercent).toBeNull();
    expect(over.deltaPercentReason).toBe('OUT_OF_RANGE');
    const at = computeDeltaEntry(RUN, 'meanStopCount', 1, 1 + 1e13);
    expect(at.deltaPercent).toBe(1e15);
    expect(at.deltaPercentReason).toBeUndefined();
  });
});
