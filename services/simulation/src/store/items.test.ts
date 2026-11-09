import {
  MAX_ARN_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_S3_KEY_LENGTH,
  parseContract,
  type Run,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createdRun } from '../../test/fakes.js';
import {
  IDEMPOTENCY_TTL_SECONDS,
  buildActiveRunsIncrement,
  buildDayCounterIncrement,
  buildIdempotencyRecord,
  buildRunItem,
  dayCounterKey,
  epochSeconds,
  idempotencyRecordKey,
  runFromItem,
  utcDayOf,
} from './items.js';

const SUB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('ProjectItemsPK presence (geo X-16)', () => {
  it('the Run item carries it, with the index keys and a top-level status', () => {
    const item = buildRunItem(createdRun('run-1', { projectId: 'prj-a' }));
    expect(item).toMatchObject({
      PK: 'RUN#run-1',
      SK: 'META',
      GSI1PK: 'SCENARIO#scn-zonario',
      GSI1SK: 'STARTED#2026-01-01T00:00:00.000Z#run-1',
      ProjectItemsPK: 'PROJECTITEMS#prj-a',
      status: 'CREATED',
    });
  });

  it('the Idempotency_Record carries it and a 24-hour numeric TTL', () => {
    const item = buildIdempotencyRecord({
      sub: SUB,
      idempotencyKey: 'idem-0123456789abcdef',
      bodyHash: 'sha256:x',
      runId: 'run-1',
      projectId: 'prj-a',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(item).toMatchObject({
      PK: `IDEMP#${SUB}`,
      SK: 'RUNKEY#idem-0123456789abcdef',
      ProjectItemsPK: 'PROJECTITEMS#prj-a',
      bodyHash: 'sha256:x',
      runId: 'run-1',
    });
    expect(item['expiresAt']).toBe(
      epochSeconds('2026-01-01T00:00:00.000Z') + IDEMPOTENCY_TTL_SECONDS,
    );
    expect(item['expiresAt']).toBe(1767225600 + 86400);
  });

  it('the two counters carry none (they count across projects)', () => {
    const active = buildActiveRunsIncrement(3);
    const day = buildDayCounterIncrement(SUB, '2026-01-01T10:00:00.000Z', 5);
    expect(active.key).toEqual({ PK: 'LIMITS', SK: 'ACTIVE_RUNS' });
    expect(day.key).toEqual({ PK: `USER#${SUB}`, SK: 'RUNDAY#2026-01-01' });
    for (const update of [active, day]) {
      expect(update.set?.['ProjectItemsPK']).toBeUndefined();
      expect(Object.keys(update.key)).not.toContain('ProjectItemsPK');
    }
  });
});

describe('counters', () => {
  it('guard the active counter and the day counter with their limits', () => {
    expect(buildActiveRunsIncrement(3)).toMatchObject({
      add: { activeRuns: 1 },
      ifBelow: { attribute: 'activeRuns', limit: 3 },
    });
    expect(buildDayCounterIncrement(SUB, '2026-01-01T23:59:59.999Z', 5)).toMatchObject({
      add: { runCount: 1 },
      ifBelow: { attribute: 'runCount', limit: 5 },
      // End of 2026-01-01 UTC is 1767312000; plus 48 hours.
      set: { expiresAt: 1767312000 + 48 * 3600 },
    });
  });

  it('keys use the UTC day', () => {
    expect(utcDayOf('2026-03-04T23:59:59.999Z')).toBe('2026-03-04');
    expect(dayCounterKey(SUB, '2026-03-04').SK).toBe('RUNDAY#2026-03-04');
    expect(idempotencyRecordKey(SUB, 'k').SK).toBe('RUNKEY#k');
  });
});

describe('Run item size (8.8)', () => {
  it('serializes below 400 KB at every contract maximum', () => {
    const run: Run = createdRun(`run-${'a'.repeat(48)}`, {
      status: 'FAILED',
      executionArn: 'a'.repeat(MAX_ARN_LENGTH),
      ecsTaskArn: 'b'.repeat(MAX_ARN_LENGTH),
      resultManifestS3Key: 'k'.repeat(MAX_S3_KEY_LENGTH),
      failure: {
        category: 'SUMO_ERROR',
        code: 'INTERNAL_ERROR',
        message: 'm'.repeat(MAX_MESSAGE_LENGTH),
      },
    });
    expect(parseContract('Run', run).ok).toBe(true);
    const bytes = Buffer.byteLength(JSON.stringify(buildRunItem(run)), 'utf8');
    expect(bytes).toBeLessThan(400 * 1024);
  });
});

describe('runFromItem', () => {
  it('strips storage attributes and parses the contract', () => {
    const run = createdRun('run-1');
    expect(runFromItem(buildRunItem(run))).toEqual(run);
  });
  it('throws a fixed message for an item that breaks the contract', () => {
    expect(() => runFromItem({ PK: 'RUN#x', SK: 'META', status: 'NOPE', secret: 'top' })).toThrow(
      'stored run item does not satisfy the Run contract',
    );
  });
});
