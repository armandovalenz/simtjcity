// Project deletion, API side (Requirement 29.1 to 29.10, 29.23 to 29.25; design
// "Project deletion", GP-19, GP-22). Pure domain code over the ports.
import {
  CURRENT_SCHEMA_VERSION,
  ERROR_CODE_TABLE,
  RUN_STATUSES,
  TERMINAL_RUN_STATUSES,
  projectDeletionRecordKey,
  projectItemsPartitionValue,
  type ProjectDeletionRecord,
} from '@simtj/contracts';
import { DomainError } from '../http/errors.js';
import { ConditionFailed, TransactionCanceled, type Db } from '../ports/db.js';
import type { Clock, Ids, Invoker } from '../ports/services.js';
import type { Item } from '../ports/types.js';
import { fromItem, projectDeletionRecordToItem, projectKey } from '../store/items.js';
import { projectDeletionUpdates } from '../store/queries.js';

/** Default of the Limits_Parameter `maxProjectDeletionSeconds` (proposed 900). */
export const DEFAULT_MAX_PROJECT_DELETION_SECONDS = 900;

/** Runs in these statuses block a deletion (29.4). */
const TERMINAL: readonly string[] = TERMINAL_RUN_STATUSES;
export const ACTIVE_RUN_STATUSES: readonly string[] = RUN_STATUSES.filter(
  (s) => !TERMINAL.includes(s),
);

export type DeletionPlan =
  | { readonly kind: 'NOT_FOUND' }
  | { readonly kind: 'DONE'; readonly record: ProjectDeletionRecord }
  | { readonly kind: 'ACTIVE_RUNS' }
  | { readonly kind: 'IN_PROGRESS'; readonly record: ProjectDeletionRecord }
  | { readonly kind: 'START' }
  | { readonly kind: 'RESTART'; readonly record: ProjectDeletionRecord }
  | {
      readonly kind: 'STALE_RESTART';
      readonly record: ProjectDeletionRecord;
      readonly storedAttemptId: string;
    };

export interface PlanInput {
  /** The stored `Project` item, or `null`. */
  readonly project: Item | null;
  /** The stored Project_Deletion_Record item, or `null`. */
  readonly record: Item | null;
  readonly activeRuns: boolean;
  readonly nowMs: number;
  readonly maxProjectDeletionSeconds: number;
}

/** Stale when `now − startedAt > 3 × maxProjectDeletionSeconds` (29.23); equal is not stale. */
export function isStaleDeletion(
  record: Pick<ProjectDeletionRecord, 'startedAt'>,
  nowMs: number,
  maxProjectDeletionSeconds: number,
): boolean {
  return nowMs - Date.parse(record.startedAt) > 3 * maxProjectDeletionSeconds * 1000;
}

/**
 * Decides what a `DELETE` does. A finished `DELETED` record answers 200 first;
 * an active run blocks only a new start or a restart of a `FAILED` record
 * (29.4); a `DELETING` record is in progress unless stale (29.5, 29.23).
 */
export function planDeletionRequest(input: PlanInput): DeletionPlan {
  if (input.project === null && input.record === null) return { kind: 'NOT_FOUND' };
  if (input.record === null) {
    return input.activeRuns ? { kind: 'ACTIVE_RUNS' } : { kind: 'START' };
  }
  const record = fromItem('ProjectDeletionRecord', input.record);
  switch (record.status) {
    case 'DELETED':
      return { kind: 'DONE', record };
    case 'FAILED':
      return input.activeRuns ? { kind: 'ACTIVE_RUNS' } : { kind: 'RESTART', record };
    case 'DELETING': {
      if (!isStaleDeletion(record, input.nowMs, input.maxProjectDeletionSeconds)) {
        return { kind: 'IN_PROGRESS', record };
      }
      const attempt = input.record['workerAttemptId'];
      return {
        kind: 'STALE_RESTART',
        record,
        storedAttemptId: typeof attempt === 'string' ? attempt : '',
      };
    }
  }
}

/**
 * Whether the Simulations_Table `ProjectItemsIndex` holds a run in a
 * non-terminal status. The status is projected by the index, so there is no
 * `GetItem` (29.4, X-18).
 */
export async function hasActiveRuns(db: Db, projectId: string): Promise<boolean> {
  const pk = projectItemsPartitionValue({ projectId });
  let startKey: { PK: string; SK: string } | undefined;
  do {
    const page = await db.query({
      table: 'simulations',
      index: 'ProjectItemsIndex',
      pk,
      forward: true,
      limit: 1000,
      ...(startKey === undefined ? {} : { startKey }),
    });
    for (const item of page.items) {
      const status = item['status'];
      if (typeof status === 'string' && ACTIVE_RUN_STATUSES.includes(status)) return true;
    }
    startKey = page.lastKey;
  } while (startKey !== undefined);
  return false;
}

export interface DeleteProjectDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly ids: Ids;
  readonly invoker: Invoker;
}

export interface DeleteProjectInput {
  readonly projectId: string;
  readonly sub: string;
  readonly correlationId: string;
  readonly maxProjectDeletionSeconds: number;
}

export interface DeleteProjectResult {
  readonly status: 200 | 202;
  readonly record: ProjectDeletionRecord;
}

const MAX_ATTEMPTS = 3;

/** A new `attemptId`: the ULID part of an ID from the `Ids` port (GP-19). */
function newAttemptId(ids: Ids): string {
  return ids.next('req').slice('req-'.length);
}

async function readBoth(
  db: Db,
  projectId: string,
): Promise<{ project: Item | null; record: Item | null }> {
  const [project, record] = await db.batchGet(
    [projectKey(projectId), projectDeletionRecordKey({ projectId })],
    { consistent: true },
  );
  return { project: project ?? null, record: record ?? null };
}

/** `DELETE /projects/{projectId}`, steps 1 to 5 of the design. */
export async function deleteProject(
  deps: DeleteProjectDeps,
  input: DeleteProjectInput,
): Promise<DeleteProjectResult> {
  const { db, clock } = deps;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const stored = await readBoth(db, input.projectId);
    const base = {
      ...stored,
      nowMs: clock.now().getTime(),
      maxProjectDeletionSeconds: input.maxProjectDeletionSeconds,
    };
    let plan = planDeletionRequest({ ...base, activeRuns: false });
    if (
      (plan.kind === 'START' || plan.kind === 'RESTART') &&
      (await hasActiveRuns(db, input.projectId))
    ) {
      plan = planDeletionRequest({ ...base, activeRuns: true });
    }

    switch (plan.kind) {
      case 'NOT_FOUND':
        throw new DomainError('NOT_FOUND');
      case 'ACTIVE_RUNS':
        throw new DomainError('PROJECT_HAS_ACTIVE_RUNS');
      case 'DONE':
        return { status: 200, record: plan.record };
      case 'IN_PROGRESS':
        return { status: 202, record: plan.record };
      case 'START': {
        const attemptId = newAttemptId(deps.ids);
        const record: ProjectDeletionRecord = {
          schemaVersion: CURRENT_SCHEMA_VERSION.ProjectDeletionRecord,
          projectId: input.projectId,
          status: 'DELETING',
          requestedBy: input.sub,
          startedAt: clock.now().toISOString(),
          correlationId: input.correlationId,
        };
        try {
          await db.transact([
            {
              kind: 'put',
              item: projectDeletionRecordToItem(record, attemptId),
              cond: { kind: 'attributeNotExists', attribute: 'PK' },
            },
            {
              kind: 'update',
              key: projectKey(input.projectId),
              update: { set: { deleting: true }, remove: ['GSI1PK', 'GSI1SK'] },
              cond: { kind: 'attributeExists', attribute: 'PK' },
            },
          ]);
        } catch (error) {
          if (error instanceof TransactionCanceled) continue; // lost a race: re-read
          throw error;
        }
        return startWorker(deps, input, record, attemptId);
      }
      case 'RESTART': {
        const attemptId = newAttemptId(deps.ids);
        const guarded = projectDeletionUpdates.restartFailed(input.projectId, {
          requestedBy: input.sub,
          startedAt: clock.now().toISOString(),
          correlationId: input.correlationId,
          workerAttemptId: attemptId,
        });
        let updated: Item;
        try {
          updated = await db.update(guarded.key, guarded.update, guarded.cond);
        } catch (error) {
          if (error instanceof ConditionFailed) continue;
          throw error;
        }
        return startWorker(deps, input, fromItem('ProjectDeletionRecord', updated), attemptId);
      }
      case 'STALE_RESTART': {
        const attemptId = newAttemptId(deps.ids);
        const guarded = projectDeletionUpdates.restartStale(
          input.projectId,
          { startedAt: plan.record.startedAt, workerAttemptId: plan.storedAttemptId },
          {
            startedAt: clock.now().toISOString(),
            correlationId: input.correlationId,
            workerAttemptId: attemptId,
          },
        );
        let updated: Item;
        try {
          updated = await db.update(guarded.key, guarded.update, guarded.cond);
        } catch (error) {
          if (!(error instanceof ConditionFailed)) throw error;
          // Another request restarted it (29.24): answer with the stored record, start nothing.
          const again = await readBoth(db, input.projectId);
          if (again.record === null) continue;
          return { status: 202, record: fromItem('ProjectDeletionRecord', again.record) };
        }
        return startWorker(deps, input, fromItem('ProjectDeletionRecord', updated), attemptId);
      }
    }
  }
  throw new DomainError('SERVICE_UNAVAILABLE');
}

/** Invokes the worker. A failed invoke sets `FAILED` and answers 503 (29.2, GP-19). */
async function startWorker(
  deps: DeleteProjectDeps,
  input: DeleteProjectInput,
  record: ProjectDeletionRecord,
  attemptId: string,
): Promise<DeleteProjectResult> {
  try {
    await deps.invoker.invokeDeletionWorker({
      projectId: input.projectId,
      correlationId: input.correlationId,
      attemptId,
    });
  } catch {
    const code = 'PROJECT_DELETION_FAILED' as const;
    const guarded = projectDeletionUpdates.toFailed(input.projectId, attemptId, {
      finishedAt: deps.clock.now().toISOString(),
      failure: { code, retryable: ERROR_CODE_TABLE[code].retryable },
    });
    try {
      await deps.db.update(guarded.key, guarded.update, guarded.cond);
    } catch {
      // The record stays DELETING; the stale restart (29.23) recovers it.
    }
    throw new DomainError(code);
  }
  return { status: 202, record };
}

/** `GET /projects/{projectId}/deletion`: the stored record, unchanged (29.8, 29.25). */
export async function getProjectDeletion(
  db: Db,
  projectId: string,
): Promise<ProjectDeletionRecord> {
  const item = await db.get(projectDeletionRecordKey({ projectId }), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('ProjectDeletionRecord', item);
}
