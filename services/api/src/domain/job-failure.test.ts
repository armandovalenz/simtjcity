import { describe, expect, it } from 'vitest';
import { MemoryDb, TestClock } from '../adapters/memory/index.js';
import { createCapturingLogger } from '../log/logger.js';
import { demandBuildKey, studyAreaKey } from '../store/items.js';
import { planJobFailure, recordJobFailure } from './job-failure.js';

const PROJECT = 'prj-01aaaa';
const AREA = 'area-01aaaa';
const BUILD = 'dbuild-01aaaa';
const CORRELATION = '0b9f6a52-3c1e-4d6e-8a52-5f1f0a6f9a10';

function setup() {
  return { db: new MemoryDb({ clock: new TestClock() }), logger: createCapturingLogger() };
}
const payload = (
  error: { Error: string; Cause?: string },
  extra: Record<string, unknown> = {},
) => ({
  projectId: PROJECT,
  correlationId: CORRELATION,
  jobId: AREA,
  inputKey: 'k',
  error,
  ...extra,
});

describe('planJobFailure', () => {
  it('maps study area errors to their codes', () => {
    expect(planJobFailure('networkPrep', { Error: 'States.Timeout' }).code).toBe(
      'PREPARATION_TIMEOUT',
    );
    expect(planJobFailure('networkPrep', { Error: 'States.TaskFailed' }).code).toBe(
      'PREPARATION_TASK_FAILED',
    );
    expect(planJobFailure('networkPrep', { Error: 'CannotPullContainerError' }).code).toBe(
      'PREPARATION_START_FAILED',
    );
    expect(planJobFailure('networkPrep', { Error: 'ECS.AmazonECSException' }).code).toBe(
      'PREPARATION_START_FAILED',
    );
    expect(
      planJobFailure('networkPrep', {
        Error: 'States.TaskFailed',
        Cause: 'StoppedReason: CannotPullContainerError: x',
      }).code,
    ).toBe('PREPARATION_START_FAILED');
    expect(planJobFailure('networkPrep', { Error: 'Mystery' }).code).toBe(
      'PREPARATION_TASK_FAILED',
    );
  });

  it('maps demand build errors to their codes and retryability', () => {
    expect(planJobFailure('demandBuild', { Error: 'States.Timeout' })).toEqual({
      code: 'DEMAND_BUILD_TIMEOUT',
      retryable: true,
    });
    expect(planJobFailure('demandBuild', { Error: 'CannotPullContainerError' })).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
    });
    expect(planJobFailure('demandBuild', { Error: 'States.TaskFailed' })).toEqual({
      code: 'INTERNAL_ERROR',
      retryable: false,
    });
    expect(planJobFailure('demandBuild', { Error: 'Mystery' })).toEqual({
      code: 'INTERNAL_ERROR',
      retryable: false,
    });
  });
});

describe('recordJobFailure', () => {
  it('moves a PREPARING study area to FAILED with the mapped code', async () => {
    const { db, logger } = setup();
    await db.put({ ...studyAreaKey(PROJECT, AREA), status: 'PREPARING' });
    const result = await recordJobFailure(
      { db, logger },
      'networkPrep',
      payload({ Error: 'States.Timeout' }),
    );
    expect(result).toEqual({ outcome: 'FAILED_RECORDED', code: 'PREPARATION_TIMEOUT' });
    const item = await db.get(studyAreaKey(PROJECT, AREA));
    expect(item?.['status']).toBe('FAILED');
    expect(item?.['failure']).toEqual({ code: 'PREPARATION_TIMEOUT', reasons: [] });
  });

  it('leaves a READY study area untouched and still succeeds', async () => {
    const { db, logger } = setup();
    const ready = {
      ...studyAreaKey(PROJECT, AREA),
      status: 'READY',
      networkRevisionId: 'net-01aaaa',
    };
    await db.put(ready);
    const result = await recordJobFailure(
      { db, logger },
      'networkPrep',
      payload({ Error: 'States.TaskFailed' }),
    );
    expect(result.outcome).toBe('ALREADY_TERMINAL');
    expect(await db.get(studyAreaKey(PROJECT, AREA))).toEqual(ready);
    expect(logger.lines.join('\n')).toContain('ALREADY_TERMINAL');
  });

  it('does not create an item for an unknown job', async () => {
    const { db, logger } = setup();
    const result = await recordJobFailure(
      { db, logger },
      'networkPrep',
      payload({ Error: 'States.Timeout' }),
    );
    expect(result.outcome).toBe('ALREADY_TERMINAL');
    expect(await db.get(studyAreaKey(PROJECT, AREA))).toBeNull();
  });

  it('makes no write for a malformed projectId or jobId', async () => {
    const { db, logger } = setup();
    const item = { ...studyAreaKey(PROJECT, AREA), status: 'PENDING' };
    await db.put(item);
    const bad = await recordJobFailure(
      { db, logger },
      'networkPrep',
      payload({ Error: 'States.Timeout' }, { projectId: 'prj-../x' }),
    );
    const badJob = await recordJobFailure(
      { db, logger },
      'networkPrep',
      payload({ Error: 'States.Timeout' }, { jobId: 'dbuild-1' }),
    );
    expect(bad.outcome).toBe('INVALID_PAYLOAD');
    expect(badJob.outcome).toBe('INVALID_PAYLOAD');
    expect(await db.get(studyAreaKey(PROJECT, AREA))).toEqual(item);
  });

  it('fails a BUILDING demand build with a retryable timeout and keeps Cause out of the item and logs', async () => {
    const { db, logger } = setup();
    await db.put({ ...demandBuildKey(PROJECT, BUILD), status: 'BUILDING' });
    const result = await recordJobFailure(
      { db, logger },
      'demandBuild',
      payload({ Error: 'States.Timeout', Cause: 'secret-cause-text' }, { jobId: BUILD }),
    );
    expect(result.code).toBe('DEMAND_BUILD_TIMEOUT');
    const item = await db.get(demandBuildKey(PROJECT, BUILD));
    expect(item?.['status']).toBe('FAILED');
    expect(item?.['failure']).toEqual({
      code: 'DEMAND_BUILD_TIMEOUT',
      message: 'The demand build timed out.',
      retryable: true,
    });
    expect(JSON.stringify(item)).not.toContain('secret-cause-text');
    expect(logger.lines.join('\n')).not.toContain('secret-cause-text');
  });
});
