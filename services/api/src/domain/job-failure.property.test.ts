import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MemoryDb, TestClock } from '../adapters/memory/index.js';
import { createCapturingLogger } from '../log/logger.js';
import { ConditionFailed } from '../ports/db.js';
import type { Item } from '../ports/types.js';
import { demandBuildKey, studyAreaKey } from '../store/items.js';
import {
  JOB_STATUS_GUARDS,
  demandBuildUpdates,
  studyAreaUpdates,
  type GuardedUpdate,
} from '../store/queries.js';
import { recordJobFailure, type JobKind } from './job-failure.js';

const PROJECT = 'prj-01aaaa';
const AREA = 'area-01aaaa';
const BUILD = 'dbuild-01aaaa';
const CORRELATION = '0b9f6a52-3c1e-4d6e-8a52-5f1f0a6f9a10';
const AREA_STATUSES = ['PENDING', 'PREPARING', 'VALIDATING', 'READY', 'FAILED'] as const;
const BUILD_STATUSES = ['PENDING', 'BUILDING', 'READY', 'FAILED'] as const;
const TERMINAL = new Set(['READY', 'FAILED']);

type Op =
  | { kind: 'update'; name: 'toPreparing' | 'toValidating' | 'toBuilding' | 'toReady' | 'toFailed' }
  | { kind: 'catch'; errorName: string; cause: string | undefined }
  | { kind: 'malformed'; projectId: string };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('update' as const),
    name: fc.constantFrom('toPreparing', 'toValidating', 'toBuilding', 'toReady', 'toFailed'),
  }),
  fc.record({
    kind: fc.constant('catch' as const),
    errorName: fc.constantFrom(
      'States.Timeout',
      'States.TaskFailed',
      'CannotPullContainerError',
      'ECS.AmazonECSException',
      'Whatever',
    ),
    cause: fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
  }),
  fc.record({
    kind: fc.constant('malformed' as const),
    projectId: fc.constantFrom('', 'PRJ-1', 'prj-', 'prj-A', '../x', 'prj-1/2'),
  }),
);

function guardedFor(kind: JobKind, name: string): GuardedUpdate | null {
  if (kind === 'networkPrep') {
    switch (name) {
      case 'toPreparing':
        return studyAreaUpdates.toPreparing(PROJECT, AREA);
      case 'toValidating':
        return studyAreaUpdates.toValidating(PROJECT, AREA);
      case 'toReady':
        return studyAreaUpdates.toReady(PROJECT, AREA, 'net-01aaaa');
      case 'toFailed':
        return studyAreaUpdates.toFailed(PROJECT, AREA, { code: 'NETCONVERT_FAILED', reasons: [] });
      default:
        return null;
    }
  }
  switch (name) {
    case 'toBuilding':
      return demandBuildUpdates.toBuilding(PROJECT, BUILD);
    case 'toReady':
      return demandBuildUpdates.toReady(PROJECT, BUILD, 'demand-01aaaa');
    case 'toFailed':
      return demandBuildUpdates.toFailed(PROJECT, BUILD, {
        code: 'INTERNAL_ERROR',
        message: 'The demand build failed.',
        retryable: false,
      });
    default:
      return null;
  }
}

/** Reference model of the allowed source states (design "Job status guards"). */
function modelNext(kind: JobKind, status: string, target: string): string {
  const table: Record<string, string[]> =
    kind === 'networkPrep'
      ? {
          PREPARING: ['PENDING'],
          VALIDATING: ['PREPARING'],
          READY: ['VALIDATING'],
          FAILED: ['PENDING', 'PREPARING', 'VALIDATING'],
        }
      : { BUILDING: ['PENDING'], READY: ['PENDING', 'BUILDING'], FAILED: ['PENDING', 'BUILDING'] };
  const sources = table[target] ?? [];
  return sources.includes(status) ? target : status;
}

const TARGET: Record<string, string> = {
  toPreparing: 'PREPARING',
  toValidating: 'VALIDATING',
  toBuilding: 'BUILDING',
  toReady: 'READY',
  toFailed: 'FAILED',
};

describe('Property 27: Job status writes never leave a terminal state', () => {
  // Validates: Requirements 2.1, 2.6, 2.7, 27.8, 27.9, 27.11
  it('Property 27 guarded updates and failure handlers follow the guard model and never change a terminal item', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<JobKind>('networkPrep', 'demandBuild'),
        fc.nat(4),
        fc.array(opArb, { maxLength: 12 }),
        async (kind, statusIndex, ops) => {
          const statuses = kind === 'networkPrep' ? AREA_STATUSES : BUILD_STATUSES;
          let status: string = statuses[statusIndex % statuses.length] ?? 'PENDING';
          const key =
            kind === 'networkPrep' ? studyAreaKey(PROJECT, AREA) : demandBuildKey(PROJECT, BUILD);
          const db = new MemoryDb({ clock: new TestClock() });
          await db.put({ ...key, status });
          const logger = createCapturingLogger();

          for (const op of ops) {
            const before: Item | null = await db.get(key, { consistent: true });
            let target: string | null = null;
            if (op.kind === 'update') {
              const guarded = guardedFor(kind, op.name);
              if (guarded !== null) {
                target = TARGET[op.name] ?? null;
                try {
                  await db.update(guarded.key, guarded.update, guarded.cond);
                } catch (error) {
                  expect(error).toBeInstanceOf(ConditionFailed);
                }
              }
            } else if (op.kind === 'catch') {
              target = 'FAILED';
              const result = await recordJobFailure({ db, logger }, kind, {
                projectId: PROJECT,
                correlationId: CORRELATION,
                jobId: kind === 'networkPrep' ? AREA : BUILD,
                inputKey: 'k',
                error: {
                  Error: op.errorName,
                  ...(op.cause === undefined ? {} : { Cause: op.cause }),
                },
              });
              expect(result.outcome).toBe(
                modelNext(kind, status, 'FAILED') === 'FAILED' && !TERMINAL.has(status)
                  ? 'FAILED_RECORDED'
                  : 'ALREADY_TERMINAL',
              );
            } else {
              const result = await recordJobFailure({ db, logger }, kind, {
                projectId: op.projectId,
                jobId: kind === 'networkPrep' ? AREA : BUILD,
                error: { Error: 'States.Timeout' },
              });
              expect(result.outcome).toBe('INVALID_PAYLOAD');
            }
            const after = await db.get(key, { consistent: true });
            if (target !== null) status = modelNext(kind, status, target);
            expect(after?.['status']).toBe(status);
            if (TERMINAL.has(String(before?.['status']))) expect(after).toEqual(before);
          }
          // The guard table itself never lists a terminal source for FAILED.
          const failedSources =
            kind === 'networkPrep'
              ? JOB_STATUS_GUARDS.studyArea.FAILED
              : JOB_STATUS_GUARDS.demandBuild.FAILED;
          for (const source of failedSources) expect(TERMINAL.has(source)).toBe(false);
        },
      ),
    );
  });
});
