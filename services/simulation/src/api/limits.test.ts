import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TestClock } from '../adapters/memory/clock.js';
import { MemorySsm } from '../adapters/memory/ssm.js';
import { SimulationError, toSafeEnvelope } from '../errors/safe-error.js';
import { LIMITS_TTL_MS, LimitsCache } from './limits.js';

const PREFIX = '/simtj/test/limits';
const FLAG = '/simtj/test/flags/fallbackMode';
const ALL = {
  maxConcurrentRuns: '2',
  maxRunsPerUserPerDay: '20',
  maxRunDurationSeconds: '7200',
  maxStudyAreaKm2: '4',
  maxUnroutableFraction: '0.02',
  runTaskTimeoutSeconds: '3600',
};

function setup(values: Record<string, string> = ALL, flag?: string) {
  const ssm = new MemorySsm();
  for (const [k, v] of Object.entries(values)) ssm.parameters.set(`${PREFIX}/${k}`, v);
  if (flag !== undefined) ssm.parameters.set(FLAG, flag);
  const clock = new TestClock();
  const cache = new LimitsCache(ssm, clock, {
    limitsPrefix: PREFIX,
    ...(flag === undefined ? {} : { fallbackFlagName: FLAG }),
  });
  return { ssm, clock, cache };
}

describe('LimitsCache', () => {
  it('reads every limit and reports the Fallback_Flag as off when it is not configured', async () => {
    const { cache } = setup();
    expect(await cache.get()).toEqual({
      limits: {
        maxConcurrentRuns: 2,
        maxRunsPerUserPerDay: 20,
        maxRunDurationSeconds: 7200,
        maxStudyAreaKm2: 4,
        maxUnroutableFraction: '0.02',
        runTaskTimeoutSeconds: 3600,
      },
      fallbackMode: 'off',
    });
  });

  it('reports the Fallback_Flag value `precomputed` (7.9)', async () => {
    const { cache } = setup(ALL, 'precomputed');
    expect((await cache.get()).fallbackMode).toBe('precomputed');
  });

  it('reads once inside the TTL and again after it', async () => {
    const { cache, ssm, clock } = setup();
    await cache.get();
    const reads = ssm.reads.length;
    clock.advanceMs(LIMITS_TTL_MS - 1);
    await cache.get();
    expect(ssm.reads.length).toBe(reads);
    clock.advanceMs(1);
    await cache.get();
    expect(ssm.reads.length).toBeGreaterThan(reads);
  });

  it('fails with 503 SERVICE_UNAVAILABLE when SSM fails, never defaulting (7.10)', async () => {
    const { cache, ssm } = setup();
    ssm.failWith = new Error('throttled');
    const error = await cache.get().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SimulationError);
    expect(toSafeEnvelope(error, '11111111-2222-3333-4444-555555555555')).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: 'The run limits could not be read. Try again.',
      retryable: true,
    });
  });

  it('does not serve a stale snapshot when the refresh fails', async () => {
    const { cache, ssm, clock } = setup();
    await cache.get();
    clock.advanceMs(LIMITS_TTL_MS);
    ssm.failWith = new Error('down');
    await expect(cache.get()).rejects.toBeInstanceOf(SimulationError);
  });

  it('fails on a missing, non-numeric or out-of-form parameter', async () => {
    for (const bad of [
      { ...ALL, maxConcurrentRuns: 'two' },
      { ...ALL, maxConcurrentRuns: '1.5' },
      { ...ALL, maxStudyAreaKm2: '-1' },
      { ...ALL, maxUnroutableFraction: '1.5' },
      { ...ALL, maxUnroutableFraction: '0.1234567' },
      Object.fromEntries(Object.entries(ALL).filter(([k]) => k !== 'runTaskTimeoutSeconds')),
    ]) {
      await expect(setup(bad).cache.get()).rejects.toBeInstanceOf(SimulationError);
    }
  });

  it('fails when the flag is configured but absent or has an unknown value', async () => {
    await expect(setup(ALL, 'maybe').cache.get()).rejects.toBeInstanceOf(SimulationError);
    const missing = setup(ALL);
    const cache = new LimitsCache(missing.ssm, missing.clock, {
      limitsPrefix: PREFIX,
      fallbackFlagName: FLAG,
    });
    await expect(cache.get()).rejects.toBeInstanceOf(SimulationError);
  });

  it('reads the two prices, tolerates a missing one and fails on a read error (17.2)', async () => {
    const { cache, ssm } = setup();
    expect(await cache.getPrices()).toEqual({});
    ssm.parameters.set(`${PREFIX}/fargateArm64VcpuHourUsd`, '0.03238');
    ssm.parameters.set(`${PREFIX}/fargateArm64GbHourUsd`, '0.00356');
    const fresh = new LimitsCache(ssm, new TestClock(), { limitsPrefix: PREFIX });
    expect(await fresh.getPrices()).toEqual({
      fargateArm64VcpuHourUsd: '0.03238',
      fargateArm64GbHourUsd: '0.00356',
    });
    ssm.failWith = new Error('x');
    await expect(
      new LimitsCache(ssm, new TestClock(), { limitsPrefix: PREFIX }).getPrices(),
    ).rejects.toBeInstanceOf(SimulationError);
  });
});

describe('Feature: simulation-lifecycle', () => {
  type Step =
    | { kind: 'advance'; ms: number }
    | { kind: 'get' }
    | { kind: 'fail'; down: boolean }
    | { kind: 'set'; value: number };
  const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('advance' as const), ms: fc.integer({ min: 0, max: 130_000 }) }),
    fc.constant({ kind: 'get' as const }),
    fc.record({ kind: fc.constant('fail' as const), down: fc.boolean() }),
    fc.record({ kind: fc.constant('set' as const), value: fc.integer({ min: 1, max: 20 }) }),
  );

  it('property 33: Limits are never more than 60 seconds stale (Validates: Requirements 7.10)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 40 }), async (steps) => {
        const { cache, ssm, clock } = setup();
        // Model: the value in force at the last successful read, and when that read happened.
        let current = 2;
        let snapshot: { value: number; at: number } | undefined;
        for (const s of steps) {
          if (s.kind === 'advance') clock.advanceMs(s.ms);
          else if (s.kind === 'fail') ssm.failWith = s.down ? new Error('down') : undefined;
          else if (s.kind === 'set') {
            current = s.value;
            ssm.parameters.set(`${PREFIX}/maxConcurrentRuns`, String(s.value));
          } else {
            const now = clock.nowMs();
            const fresh = snapshot !== undefined && now - snapshot.at < LIMITS_TTL_MS;
            if (fresh) {
              const got = await cache.get();
              expect(got.limits.maxConcurrentRuns).toBe(snapshot?.value);
            } else if (ssm.failWith !== undefined) {
              // A stale cache plus a failing refresh is an error, never a default or a stale value.
              await expect(cache.get()).rejects.toBeInstanceOf(SimulationError);
            } else {
              const got = await cache.get();
              expect(got.limits.maxConcurrentRuns).toBe(current);
              snapshot = { value: current, at: now };
            }
            if (snapshot !== undefined && (fresh || ssm.failWith === undefined)) {
              expect(now - snapshot.at).toBeLessThanOrEqual(LIMITS_TTL_MS);
            }
          }
        }
      }),
    );
  });
});
