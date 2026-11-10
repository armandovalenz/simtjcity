// Item builders and key helpers for the Simulations_Table (design "Data Models").
// The Run item is written only through `buildRunItem`, which sets `ProjectItemsPK`
// (geo X-16, X-18), and so is the Idempotency_Record. The two counters carry no
// `ProjectItemsPK`: they count across projects and a project deletion must not touch them.
import { parseContract, projectItemsPartitionValue, type Run } from '@simtj/contracts';
import type { DbItem, DbKey, DbUpdate } from '../ports/db.js';

export const RUN_SORT_KEY = 'META';
export const LIMITS_PARTITION_KEY = 'LIMITS';
export const ACTIVE_RUNS_SORT_KEY = 'ACTIVE_RUNS';

/** `RUN#<runId>` / `META`. */
export function runKey(runId: string): DbKey {
  return { PK: `RUN#${runId}`, SK: RUN_SORT_KEY };
}

/** The environment-wide active-run counter item `LIMITS` / `ACTIVE_RUNS`. */
export function activeRunsKey(): DbKey {
  return { PK: LIMITS_PARTITION_KEY, SK: ACTIVE_RUNS_SORT_KEY };
}

const STORAGE_ATTRIBUTES = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'ProjectItemsPK'] as const;

/** The stored Run item: contract fields plus keys, the scenario index and `ProjectItemsPK`. */
export function buildRunItem(run: Run): DbItem {
  return {
    ...run,
    ...runKey(run.runId),
    GSI1PK: `SCENARIO#${run.scenarioId}`,
    GSI1SK: `STARTED#${run.createdAt}#${run.runId}`,
    ProjectItemsPK: projectItemsPartitionValue({ projectId: run.projectId }),
  };
}

/** Parses a stored item as a Run; storage attributes are removed first. */
export function runFromItem(item: DbItem): Run {
  const body: Record<string, unknown> = { ...item };
  for (const attribute of STORAGE_ATTRIBUTES) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete body[attribute];
  }
  const parsed = parseContract('Run', body);
  // The message carries no stored values.
  if (!parsed.ok) throw new TypeError('stored run item does not satisfy the Run contract');
  return parsed.value;
}

/** TTL of an Idempotency_Record (Requirement 1.6): 24 hours. */
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
/** TTL of a daily counter: the end of its UTC day plus 48 hours. */
export const DAY_COUNTER_TTL_EXTRA_SECONDS = 48 * 60 * 60;

/** `IDEMP#<sub>` / `RUNKEY#<idempotencyKey>`. */
export function idempotencyRecordKey(sub: string, idempotencyKey: string): DbKey {
  return { PK: `IDEMP#${sub}`, SK: `RUNKEY#${idempotencyKey}` };
}

/** `USER#<sub>` / `RUNDAY#<YYYY-MM-DD>` (UTC day). */
export function dayCounterKey(sub: string, utcDay: string): DbKey {
  return { PK: `USER#${sub}`, SK: `RUNDAY#${utcDay}` };
}

/** The UTC calendar day (`YYYY-MM-DD`) of an ISO timestamp. */
export function utcDayOf(iso: string): string {
  return iso.slice(0, 10);
}

export interface IdempotencyRecordFields {
  readonly sub: string;
  readonly idempotencyKey: string;
  readonly bodyHash: string;
  readonly runId: string;
  readonly projectId: string;
  readonly createdAt: string;
}

/** Epoch seconds of an ISO timestamp (the unit of the TTL attribute `expiresAt`). */
export function epochSeconds(iso: string): number {
  return Math.floor(Date.parse(iso) / 1000);
}

/** The stored Idempotency_Record: `expiresAt` is a numeric epoch-seconds TTL attribute. */
export function buildIdempotencyRecord(f: IdempotencyRecordFields): DbItem {
  return {
    ...idempotencyRecordKey(f.sub, f.idempotencyKey),
    bodyHash: f.bodyHash,
    runId: f.runId,
    createdAt: f.createdAt,
    expiresAt: epochSeconds(f.createdAt) + IDEMPOTENCY_TTL_SECONDS,
    ProjectItemsPK: projectItemsPartitionValue({ projectId: f.projectId }),
  };
}

/** `ADD activeRuns 1`, allowed only while the counter is absent or below `maxConcurrentRuns`. */
export function buildActiveRunsIncrement(maxConcurrentRuns: number): DbUpdate {
  return {
    key: activeRunsKey(),
    add: { activeRuns: 1 },
    ifBelow: { attribute: 'activeRuns', limit: maxConcurrentRuns },
  };
}

/** `ADD runCount 1` on the caller's UTC-day counter, allowed below `maxRunsPerUserPerDay`. */
export function buildDayCounterIncrement(
  sub: string,
  nowIso: string,
  maxRunsPerUserPerDay: number,
): DbUpdate {
  const day = utcDayOf(nowIso);
  const dayEnd = Date.parse(`${day}T00:00:00.000Z`) / 1000 + 24 * 60 * 60;
  return {
    key: dayCounterKey(sub, day),
    add: { runCount: 1 },
    set: { expiresAt: dayEnd + DAY_COUNTER_TTL_EXTRA_SECONDS },
    ifBelow: { attribute: 'runCount', limit: maxRunsPerUserPerDay },
  };
}
