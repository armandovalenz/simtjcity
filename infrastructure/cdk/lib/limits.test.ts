import {
  MAX_INDEX_EDGES,
  MAX_RUN_DURATION_SECONDS,
  MAX_SIM_TIME_SECONDS,
  MAX_TRIP_COUNT,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';

import { ConfigError } from './config.js';
import { LIMIT_DEFINITIONS, resolveLimits } from './limits.js';

const NAMES = LIMIT_DEFINITIONS.map((d) => d.name);

describe('LIMIT_DEFINITIONS', () => {
  it('has the exact set of names from the design table, in order', () => {
    expect(NAMES).toEqual([
      'maxConcurrentRuns',
      'maxRunsPerUserPerDay',
      'maxStudyAreaKm2',
      'maxRunDurationSeconds',
      'maxAiRequestsPerUserPerDay',
      'runTaskTimeoutSeconds',
      // SR-05 (IR-012): Fargate ARM64 list prices for the run cost estimate.
      'fargateArm64VcpuHourUsd',
      'fargateArm64GbHourUsd',
      'maxNetworkEdges',
      'maxPreparationSeconds',
      'maxDemandTrips',
      'maxDemandWindowSeconds',
      'maxDemandBuildSeconds',
      'maxUnroutableFraction',
      'maxProjectDeletionSeconds',
    ]);
  });

  it('declares no duplicate names', () => {
    expect(new Set(NAMES).size).toBe(NAMES.length);
  });

  it('sources its upper ranges from the contract constants', () => {
    const byName = Object.fromEntries(LIMIT_DEFINITIONS.map((d) => [d.name, d]));
    expect(byName['maxRunDurationSeconds']?.max).toBe(MAX_RUN_DURATION_SECONDS);
    expect(byName['maxNetworkEdges']?.max).toBe(MAX_INDEX_EDGES);
    expect(byName['maxDemandTrips']?.max).toBe(MAX_TRIP_COUNT);
    expect(byName['maxDemandWindowSeconds']?.max).toBe(MAX_SIM_TIME_SECONDS);
  });

  it('keeps every default inside its own range', () => {
    for (const d of LIMIT_DEFINITIONS) {
      expect(d.default).toBeGreaterThanOrEqual(d.min);
      expect(d.default).toBeLessThanOrEqual(d.max);
    }
  });

  it('pins maxProjectDeletionSeconds to 900 with range 60..900', () => {
    const d = LIMIT_DEFINITIONS.find((x) => x.name === 'maxProjectDeletionSeconds');
    expect(d).toMatchObject({
      default: 900,
      min: 60,
      max: 900,
      // The API reads it too for the deletion staleness rule (geo 29.23).
      readers: ['project-delete-worker', 'project-delete-api'],
    });
  });

  it('mirrors runTaskTimeoutSeconds with a non-overridable range', () => {
    const d = LIMIT_DEFINITIONS.find((x) => x.name === 'runTaskTimeoutSeconds');
    expect(d?.min).toBe(d?.max);
    expect(d?.requestId).toBe('IR-012');
  });

  it('marks maxDemandWindowSeconds as a multiple of 3600', () => {
    const d = LIMIT_DEFINITIONS.find((x) => x.name === 'maxDemandWindowSeconds');
    expect(d?.multipleOf).toBe(3_600);
  });
});

describe('resolveLimits', () => {
  it('returns every name exactly once, defaulting when absent', () => {
    const resolved = resolveLimits({});
    expect(Object.keys(resolved).sort()).toEqual([...NAMES].sort());
    for (const d of LIMIT_DEFINITIONS) {
      expect(resolved[d.name]).toBe(d.default);
    }
  });

  it('accepts undefined and null as an empty override map', () => {
    expect(resolveLimits(undefined)).toEqual(resolveLimits({}));
    expect(resolveLimits(null)).toEqual(resolveLimits({}));
  });

  it('applies a valid in-range override', () => {
    const resolved = resolveLimits({ maxConcurrentRuns: 5 });
    expect(resolved.maxConcurrentRuns).toBe(5);
    expect(resolved.maxRunsPerUserPerDay).toBe(20);
  });

  it('parses a numeric string override (lists arrive as JSON strings)', () => {
    expect(resolveLimits({ maxConcurrentRuns: '7' }).maxConcurrentRuns).toBe(7);
  });

  it('accepts a fractional value where integer is false', () => {
    expect(resolveLimits({ maxUnroutableFraction: 0.5 }).maxUnroutableFraction).toBe(0.5);
  });

  it('freezes the returned map', () => {
    expect(Object.isFrozen(resolveLimits({}))).toBe(true);
  });

  it('rejects an unknown name with limits.<name>', () => {
    expect(() => resolveLimits({ bogus: 1 })).toThrow(new ConfigError('INVALID', 'limits.bogus'));
  });

  it('rejects a non-numeric value', () => {
    try {
      resolveLimits({ maxConcurrentRuns: 'abc' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).message).toBe('SIMTJ_CONFIG_INVALID: limits.maxConcurrentRuns');
    }
  });

  it('rejects a below-min value', () => {
    expect(() => resolveLimits({ maxConcurrentRuns: 0 })).toThrow(
      'SIMTJ_CONFIG_INVALID: limits.maxConcurrentRuns',
    );
  });

  it('rejects an above-max value', () => {
    expect(() => resolveLimits({ maxRunDurationSeconds: MAX_RUN_DURATION_SECONDS + 1 })).toThrow(
      'SIMTJ_CONFIG_INVALID: limits.maxRunDurationSeconds',
    );
  });

  it('rejects a non-integer where integer is required', () => {
    expect(() => resolveLimits({ maxConcurrentRuns: 1.5 })).toThrow(
      'SIMTJ_CONFIG_INVALID: limits.maxConcurrentRuns',
    );
  });

  it('rejects a value that is not a multiple of multipleOf', () => {
    expect(() => resolveLimits({ maxDemandWindowSeconds: 5_400 })).toThrow(
      'SIMTJ_CONFIG_INVALID: limits.maxDemandWindowSeconds',
    );
    expect(resolveLimits({ maxDemandWindowSeconds: 7_200 }).maxDemandWindowSeconds).toBe(7_200);
  });

  it('refuses to override the runTaskTimeoutSeconds mirror out of range', () => {
    expect(() => resolveLimits({ runTaskTimeoutSeconds: 3_600 })).toThrow(
      'SIMTJ_CONFIG_INVALID: limits.runTaskTimeoutSeconds',
    );
  });

  it('never includes the rejected value in the error message', () => {
    try {
      resolveLimits({ maxConcurrentRuns: 999_999 });
      expect.unreachable();
    } catch (e) {
      expect((e as ConfigError).message).not.toContain('999999');
      expect((e as ConfigError).message).not.toContain('999_999');
    }
  });

  it('rejects a non-object override container', () => {
    expect(() => resolveLimits([])).toThrow('SIMTJ_CONFIG_INVALID: limits');
    expect(() => resolveLimits(42)).toThrow('SIMTJ_CONFIG_INVALID: limits');
  });
});
