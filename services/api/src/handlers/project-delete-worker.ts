// Component `project-delete-worker` (design "Project deletion", GP-19 to GP-23,
// IR-019): the cascade. Asynchronous, not routed. It deletes the Project_Item_Set
// (all but the `Project` item), then the current S3 objects under
// `projects/{projectId}/` with no VersionId (the noncurrent versions expire under
// the bucket lifecycle rule), then the `Project` item, then re-lists.
import {
  ERROR_CODE_TABLE,
  ID_SCHEMAS,
  projectItemsPartitionValue,
  type ErrorCode,
} from '@simtj/contracts';
import {
  projectS3Prefix,
  selectDeletionTargets,
  type DeletionItemRef,
  type DeletionTargets,
} from '../domain/deletion-target-selector.js';
import { hasActiveRuns } from '../domain/project-deletion.js';
import type { Deps } from '../http/pipeline.js';
import { ConditionFailed } from '../ports/db.js';
import type { Item, Key, TableName } from '../ports/types.js';
import {
  createMaxProjectDeletionSecondsReader,
  createProjectDeleteWorkerDeps,
} from '../runtime/deletion-deps.js';
import { projectKey, projectPk } from '../store/items.js';
import { projectDeletionUpdates } from '../store/queries.js';
import { projectDeletionRecordKey } from '@simtj/contracts';

export interface DeletionWorkerEvent {
  readonly projectId: string;
  readonly correlationId: string;
  readonly attemptId: string;
}

export interface DeletionWorkerOptions {
  readonly maxProjectDeletionSeconds: number;
  /** Lambda `context.getRemainingTimeInMillis()`. */
  readonly remainingMs: () => number;
  /** Injected so tests need no real timers. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** In [0, 1); jitter for the `UnprocessedItems` backoff. */
  readonly random?: () => number;
}

export type DeletionOutcome = 'DELETED' | 'FAILED' | 'STALE_ATTEMPT';

export interface DeletionResult {
  readonly outcome: DeletionOutcome;
  readonly passes: number;
  readonly deletedObjectCount: number;
  readonly deletedItemCount: number;
}

const MAX_PASSES = 3;
const DEADLINE_MARGIN_MS = 60_000;
const ITEM_BATCH = 25;
const OBJECT_BATCH = 1000;
const PAGE_LIMIT = 1000;
const MAX_UNPROCESSED_RETRIES = 6;
const BACKOFF_BASE_MS = 50;
const BACKOFF_CAP_MS = 2000;
const PROJECT_ITEMS_PREFIX = projectItemsPartitionValue({ projectId: 'prj-x' }).slice(
  0,
  -'prj-x'.length,
);

/** A delete or deadline failure that becomes a `FAILED` record. */
class DeletionAbort extends Error {
  override readonly name = 'DeletionAbort';
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}

const sleepReal = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const itemId = (i: { table: TableName; PK: string; SK: string }): string =>
  `${i.table}\u0000${i.PK}\u0000${i.SK}`;

interface Listing {
  readonly targets: DeletionTargets;
  readonly itemsWithoutProjectItemsPk: number;
}

/** `GetItem`/`Query`/`ListObjectsV2` only (29.14): never a scan. */
async function listProject(deps: Deps, projectId: string): Promise<Listing> {
  const { db, blob } = deps;
  const refs: DeletionItemRef[] = [];
  const seen = new Set<string>();
  let withoutPk = 0;

  // Pass 2 of the listing: the consistent base partition catches an item with no ProjectItemsPK.
  let startKey: Key | undefined;
  do {
    const page = await db.query({
      pk: projectPk(projectId),
      forward: true,
      limit: PAGE_LIMIT,
      consistent: true,
      ...(startKey === undefined ? {} : { startKey }),
    });
    for (const item of page.items) {
      const ref: DeletionItemRef = {
        table: 'projects',
        PK: String(item['PK']),
        SK: String(item['SK']),
        ownerProjectId: projectId,
      };
      if (typeof item['ProjectItemsPK'] !== 'string') withoutPk += 1;
      seen.add(itemId(ref));
      refs.push(ref);
    }
    startKey = page.lastKey;
  } while (startKey !== undefined);

  // Pass 1: the sparse ProjectItemsIndex on both tables (eventually consistent, KEYS_ONLY).
  // A hit outside the base partition is confirmed with a consistent GetItem, so a
  // stale index entry for an already deleted item is not a remaining item (GP-20).
  for (const table of ['projects', 'simulations'] as const) {
    let indexKey: Key | undefined;
    do {
      const page = await db.query({
        table,
        index: 'ProjectItemsIndex',
        pk: projectItemsPartitionValue({ projectId }),
        forward: true,
        limit: PAGE_LIMIT,
        ...(indexKey === undefined ? {} : { startKey: indexKey }),
      });
      for (const hit of page.items) {
        const key: Key = { PK: String(hit['PK']), SK: String(hit['SK']) };
        const ref: DeletionItemRef = {
          table,
          ...key,
          ownerProjectId: ownerOf(hit, projectId),
        };
        if (seen.has(itemId(ref))) continue;
        const live = await db.get(key, { consistent: true, table });
        if (live === null) continue;
        seen.add(itemId(ref));
        refs.push(ref);
      }
      indexKey = page.lastKey;
    } while (indexKey !== undefined);
  }

  // Pass 3: current objects, strongly consistent.
  const s3Keys: string[] = [];
  let after: string | undefined;
  do {
    const page = await blob.list(projectS3Prefix(projectId), after);
    for (const o of page.objects) s3Keys.push(o.key);
    after = page.next;
  } while (after !== undefined);

  const targets = selectDeletionTargets(projectId, s3Keys, refs, (a) => {
    deps.logger.log('warn', 'deletion.pass', { projectId, outcome: 'ANOMALY', step: a.table });
  });
  return { targets, itemsWithoutProjectItemsPk: withoutPk };
}

function ownerOf(hit: Item, fallback: string): string {
  const value = hit['ProjectItemsPK'];
  return typeof value === 'string' && value.startsWith(PROJECT_ITEMS_PREFIX)
    ? value.slice(PROJECT_ITEMS_PREFIX.length)
    : fallback;
}

/**
 * Runs one deletion attempt. It never throws for a delete failure: it records
 * `FAILED` (conditioned on its own `attemptId`) and returns.
 */
export async function runProjectDeletion(
  deps: Deps,
  event: DeletionWorkerEvent,
  options: DeletionWorkerOptions,
): Promise<DeletionResult> {
  const { db, clock, logger } = deps;
  const { projectId, correlationId, attemptId } = event;
  if (!ID_SCHEMAS.prj.safeParse(projectId).success || attemptId === '') {
    throw new TypeError('invalid project deletion event');
  }
  const sleep = options.sleep ?? sleepReal;
  const random = options.random ?? Math.random;
  const startedMs = clock.now().getTime();
  const base = { projectId, correlationId };
  const durationMs = (): number => Math.max(0, clock.now().getTime() - startedMs);

  // A worker proceeds only while the record is DELETING with its own attemptId (GP-19).
  const record = await db.get(projectDeletionRecordKey({ projectId }), { consistent: true });
  if (
    record === null ||
    record['status'] !== 'DELETING' ||
    record['workerAttemptId'] !== attemptId
  ) {
    logger.log('info', 'deletion.pass', {
      ...base,
      pass: 0,
      durationMs: durationMs(),
      outcome: 'STALE_ATTEMPT',
    });
    return { outcome: 'STALE_ATTEMPT', passes: 0, deletedObjectCount: 0, deletedItemCount: 0 };
  }

  // GP-23: min(max, remaining) minus a 60 s margin.
  const budgetMs = Math.min(options.maxProjectDeletionSeconds * 1000, options.remainingMs());
  const deadlineMs = startedMs + budgetMs - DEADLINE_MARGIN_MS;
  const checkDeadline = (): void => {
    if (clock.now().getTime() > deadlineMs) throw new DeletionAbort('PROJECT_DELETION_FAILED');
  };

  const deletedItems = new Set<string>();
  const deletedObjects = new Set<string>();
  let pass = 0;

  const deleteItems = async (table: TableName, keys: Key[]): Promise<void> => {
    for (let i = 0; i < keys.length; i += ITEM_BATCH) {
      let pending = keys.slice(i, i + ITEM_BATCH);
      for (let retry = 0; pending.length > 0; retry += 1) {
        checkDeadline();
        const { unprocessed } = await db.batchDelete(table, pending);
        const left = new Set(unprocessed.map((k) => `${k.PK}\u0000${k.SK}`));
        for (const k of pending) {
          if (!left.has(`${k.PK}\u0000${k.SK}`)) deletedItems.add(itemId({ table, ...k }));
        }
        pending = pending.filter((k) => left.has(`${k.PK}\u0000${k.SK}`));
        if (pending.length === 0) break;
        if (retry >= MAX_UNPROCESSED_RETRIES) throw new DeletionAbort('PROJECT_DELETION_FAILED');
        await sleep(Math.floor(random() * Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** retry)));
      }
    }
  };

  const deleteObjects = async (keys: string[]): Promise<void> => {
    for (let i = 0; i < keys.length; i += OBJECT_BATCH) {
      checkDeadline();
      const { deleted, failed } = await deps.blob.deleteCurrent(keys.slice(i, i + OBJECT_BATCH));
      for (const k of deleted) deletedObjects.add(k);
      if (failed.length > 0) throw new DeletionAbort('PROJECT_DELETION_FAILED');
    }
  };

  const fail = async (code: ErrorCode): Promise<DeletionResult> => {
    const guarded = projectDeletionUpdates.toFailed(projectId, attemptId, {
      finishedAt: clock.now().toISOString(),
      failure: { code, retryable: ERROR_CODE_TABLE[code].retryable },
    });
    try {
      await db.update(guarded.key, guarded.update, guarded.cond);
    } catch {
      // Superseded attempt, or the write itself failed: the stale restart recovers it.
    }
    logger.log('error', 'deletion.pass', {
      ...base,
      pass,
      deletedObjectCount: deletedObjects.size,
      deletedItemCount: deletedItems.size,
      durationMs: durationMs(),
      outcome: 'FAILED',
      errorCode: code,
    });
    return {
      outcome: 'FAILED',
      passes: pass,
      deletedObjectCount: deletedObjects.size,
      deletedItemCount: deletedItems.size,
    };
  };

  try {
    checkDeadline();
    // Start-of-attempt active-run re-check (29.4 applies to a restart as well).
    if (await hasActiveRuns(db, projectId)) throw new DeletionAbort('PROJECT_HAS_ACTIVE_RUNS');

    let listing = await listProject(deps, projectId);
    const projectItemKey = projectKey(projectId);
    for (pass = 1; pass <= MAX_PASSES; pass += 1) {
      const { targets } = listing;
      if (targets.items.length === 0 && targets.s3Keys.length === 0) {
        pass -= 1;
        return await finish();
      }
      const others = targets.items.filter(
        (i) =>
          !(i.table === 'projects' && i.PK === projectItemKey.PK && i.SK === projectItemKey.SK),
      );
      const hasProjectItem = others.length !== targets.items.length;
      for (const table of ['projects', 'simulations'] as const) {
        const keys = others
          .filter((i) => i.table === table)
          .map((i): Key => ({ PK: i.PK, SK: i.SK }));
        if (keys.length > 0) await deleteItems(table, keys);
      }
      if (targets.s3Keys.length > 0) await deleteObjects(targets.s3Keys);
      if (hasProjectItem) {
        checkDeadline();
        await db.delete(projectItemKey);
        deletedItems.add(itemId({ table: 'projects', ...projectItemKey }));
      }

      // Verification listing (29.15).
      listing = await listProject(deps, projectId);
      logger.log('info', 'deletion.pass', {
        ...base,
        pass,
        deletedObjectCount: deletedObjects.size,
        deletedItemCount: deletedItems.size,
        itemsWithoutProjectItemsPk: listing.itemsWithoutProjectItemsPk,
        durationMs: durationMs(),
        outcome: 'PASS_COMPLETE',
      });
      if (listing.targets.items.length === 0 && listing.targets.s3Keys.length === 0) {
        return await finish();
      }
    }
    pass = MAX_PASSES;
    return await fail('PROJECT_DELETION_FAILED');
  } catch (error) {
    return fail(error instanceof DeletionAbort ? error.code : 'PROJECT_DELETION_FAILED');
  }

  async function finish(): Promise<DeletionResult> {
    const finishedAt = clock.now().toISOString();
    const guarded = projectDeletionUpdates.toDeleted(projectId, attemptId, {
      finishedAt,
      deletedObjectCount: deletedObjects.size,
      deletedItemCount: deletedItems.size,
    });
    try {
      await db.update(guarded.key, guarded.update, guarded.cond);
    } catch (error) {
      if (!(error instanceof ConditionFailed)) throw error;
      logger.log('info', 'deletion.pass', {
        ...base,
        pass,
        durationMs: durationMs(),
        outcome: 'STALE_ATTEMPT',
      });
      return {
        outcome: 'STALE_ATTEMPT',
        passes: pass,
        deletedObjectCount: deletedObjects.size,
        deletedItemCount: deletedItems.size,
      };
    }
    logger.log('info', 'deletion.pass', {
      ...base,
      pass,
      deletedObjectCount: deletedObjects.size,
      deletedItemCount: deletedItems.size,
      durationMs: durationMs(),
      outcome: 'DELETED',
    });
    return {
      outcome: 'DELETED',
      passes: pass,
      deletedObjectCount: deletedObjects.size,
      deletedItemCount: deletedItems.size,
    };
  }
}

let productionDeps: Deps | undefined;
const readMax = createMaxProjectDeletionSecondsReader();

/** Lambda entry point. */
export async function handler(
  event: DeletionWorkerEvent,
  context: { getRemainingTimeInMillis(): number },
): Promise<DeletionResult> {
  productionDeps ??= createProjectDeleteWorkerDeps();
  return runProjectDeletion(productionDeps, event, {
    maxProjectDeletionSeconds: await readMax(),
    remainingMs: () => context.getRemainingTimeInMillis(),
  });
}
