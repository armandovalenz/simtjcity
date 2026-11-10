import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mapExitCode, readTaskStop } from './exit-codes.js';

const NULLS = {
  exitCode: null,
  startedAt: null,
  stoppedAt: null,
  stoppedReason: null,
  taskArn: null,
  cpu: null,
  memory: null,
};

describe('readTaskStop', () => {
  it('reads a $.task stop from the ResultSelector fields', () => {
    expect(
      readTaskStop({
        task: {
          exitCode: 4,
          startedAt: '2026-01-01T00:00:10.000Z',
          stoppedAt: '2026-01-01T00:05:10.000Z',
          stoppedReason: 'Essential container in task exited',
          taskArn: 'arn:aws:ecs:us-west-2:123456789012:task/c/t',
          cpu: '1024',
          memory: '4096',
        },
      }),
    ).toEqual({
      exitCode: 4,
      startedAt: '2026-01-01T00:00:10.000Z',
      stoppedAt: '2026-01-01T00:05:10.000Z',
      stoppedReason: 'Essential container in task exited',
      taskArn: 'arn:aws:ecs:us-west-2:123456789012:task/c/t',
      cpu: 1024,
      memory: 4096,
    });
  });

  it('reads the container exit code from a States.TaskFailed Cause', () => {
    const cause = JSON.stringify({
      Containers: [{ ExitCode: 5 }],
      StartedAt: 1767225610000,
      StoppedAt: 1767225910000,
      StoppedReason: 'Essential container in task exited',
      TaskArn: 'arn:aws:ecs:us-west-2:123456789012:task/c/t',
      Cpu: '1024',
      Memory: '4096',
    });
    expect(
      readTaskStop({ taskFailure: { Error: 'States.TaskFailed', Cause: cause } }),
    ).toMatchObject({
      exitCode: 5,
      startedAt: '2026-01-01T00:00:10.000Z',
      stoppedAt: '2026-01-01T00:05:10.000Z',
      cpu: 1024,
    });
  });

  it('gives a null exit code when no container ran (CannotPullContainerError)', () => {
    const cause = JSON.stringify({
      Containers: [{ Reason: 'CannotPullContainerError' }],
      StoppedReason: 'CannotPullContainerError: image not found',
      TaskArn: 'arn:aws:ecs:us-west-2:123456789012:task/c/t',
    });
    const stop = readTaskStop({ taskFailure: { Cause: cause } });
    expect(stop.exitCode).toBeNull();
    expect(stop.taskArn).toBe('arn:aws:ecs:us-west-2:123456789012:task/c/t');
  });

  it('gives all-null fields for a malformed or missing Cause', () => {
    expect(readTaskStop({ taskFailure: { Cause: '{not json' } })).toEqual(NULLS);
    expect(readTaskStop({ taskFailure: { Cause: '[1,2]' } })).toEqual(NULLS);
    expect(readTaskStop({ taskFailure: {} })).toEqual(NULLS);
    expect(readTaskStop({})).toEqual(NULLS);
    expect(readTaskStop(null)).toEqual(NULLS);
    expect(readTaskStop('x')).toEqual(NULLS);
  });

  it('ignores values of the wrong type instead of throwing', () => {
    const stop = readTaskStop({ task: { exitCode: 'four', startedAt: {}, taskArn: 7, cpu: 1.5 } });
    expect(stop).toEqual(NULLS);
  });
});

describe('Feature: simulation-lifecycle', () => {
  it('property 18: Exit codes map to exactly one failure category (Validates: Requirements 5.2, 2.4)', () => {
    const expected: Record<number, string> = {
      0: 'OK',
      2: 'INPUT_MISSING',
      3: 'VALIDATION_FAILED',
      4: 'SUMO_ERROR',
      5: 'TIMEOUT',
      6: 'INFRASTRUCTURE_ERROR',
    };
    fc.assert(
      fc.property(
        fc.oneof(fc.integer(), fc.integer({ min: -3, max: 300 }), fc.constant(null)),
        (code) => {
          const mapped = mapExitCode(code);
          if (code === null) expect(mapped.category).toBe('INFRASTRUCTURE_ERROR');
          else expect(mapped.category).toBe(expected[code] ?? 'SUMO_ERROR');
          // OK carries no code; every failure carries exactly one.
          expect('code' in mapped).toBe(mapped.category !== 'OK');
        },
      ),
    );
  });

  it('maps each category to its default code', () => {
    expect(mapExitCode(2)).toEqual({ category: 'INPUT_MISSING', code: 'INTERNAL_ERROR' });
    expect(mapExitCode(3)).toEqual({ category: 'VALIDATION_FAILED', code: 'VALIDATION_ERROR' });
    expect(mapExitCode(5)).toEqual({ category: 'TIMEOUT', code: 'SERVICE_UNAVAILABLE' });
    expect(mapExitCode(143)).toEqual({ category: 'SUMO_ERROR', code: 'INTERNAL_ERROR' });
    expect(mapExitCode(null)).toEqual({
      category: 'INFRASTRUCTURE_ERROR',
      code: 'SERVICE_UNAVAILABLE',
    });
  });
});
