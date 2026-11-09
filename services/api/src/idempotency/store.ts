// Idempotency_Record persistence over the `Db` port (design "Idempotency",
// Requirement 12). Every write is conditional, so concurrent requests with one
// key cannot both hold the lock.
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Condition, Item } from '../ports/types.js';
import { idempotencyRecordKey, idempotencyRecordToItem } from '../store/items.js';
import {
  IDEMPOTENCY_LOCK_SECONDS,
  IDEMPOTENCY_TTL_SECONDS,
  type IdemRecord,
  type ReservedIds,
} from './gate.js';

/** Result of `acquireLock`: the lock was taken (with its expiry) or another request won. */
export type AcquireResult =
  { readonly acquired: true; readonly lockExpiresAt: number } | { readonly acquired: false };

/** Outcome of a finished request, as the pipeline sees it. */
export interface CompletionOutcome {
  readonly status: number;
  readonly body: string;
  /** From `ERROR_CODE_TABLE`: 5xx and `RATE_LIMITED` are retryable. */
  readonly retryable: boolean;
}

const STATE_ATTRIBUTE = 'state';
const LOCK_ATTRIBUTE = 'lockExpiresAt';

const equals = (attribute: string, value: unknown): Condition => ({
  kind: 'equals',
  attribute,
  value,
});

/** Reads the stored record, or `null`. A consistent read, so a retry sees its own lock. */
export async function loadIdempotencyRecord(
  db: Db,
  sub: string,
  idempotencyKey: string,
): Promise<IdemRecord | null> {
  const item = await db.get(idempotencyRecordKey(sub, idempotencyKey), { consistent: true });
  return item === null ? null : toRecord(item);
}

/**
 * Takes the lock. `observed` is the record the gate decided on, `null` when it
 * counted as absent.
 *
 * - Fresh (`takeover` false): writes `IN_PROGRESS` with `lockExpiresAt = now + 60 s`
 *   and `expiresAt = now + 86,400 s` under `attribute_not_exists(PK) OR expiresAt < :now`.
 * - Takeover: rewrites the observed `RETRYABLE` record, or `IN_PROGRESS` record with
 *   an expired lock, keeping its `reserved` IDs and `expiresAt`, under a condition on
 *   the observed state and lock, so only one concurrent takeover wins.
 *
 * Returns `acquired: false` on `ConditionFailed`; the caller re-reads and decides again.
 */
export async function acquireLock(
  db: Db,
  args: {
    readonly sub: string;
    readonly idempotencyKey: string;
    readonly requestHash: string;
    readonly nowEpochS: number;
    readonly reserved: ReservedIds;
    readonly observed: IdemRecord | null;
    readonly takeover: boolean;
  },
): Promise<AcquireResult> {
  const lockExpiresAt = args.nowEpochS + IDEMPOTENCY_LOCK_SECONDS;
  const { observed } = args;
  let expiresAt = args.nowEpochS + IDEMPOTENCY_TTL_SECONDS;
  let cond: Condition = {
    kind: 'or',
    conditions: [
      { kind: 'attributeNotExists', attribute: 'PK' },
      { kind: 'lessThan', attribute: 'expiresAt', value: args.nowEpochS },
    ],
  };
  if (args.takeover) {
    if (observed === null || observed.state === 'COMPLETED') {
      throw new TypeError('a takeover needs an observed RETRYABLE or IN_PROGRESS record');
    }
    expiresAt = observed.expiresAt;
    cond = {
      kind: 'and',
      conditions: [
        equals(STATE_ATTRIBUTE, observed.state),
        equals('requestHash', observed.requestHash),
        // The lock holder may have stored its reserved IDs after the observation;
        // a takeover on stale `reserved` would pick different IDs (12.6).
        equals('reserved', observed.reserved),
        ...(observed.state === 'IN_PROGRESS'
          ? [equals(LOCK_ATTRIBUTE, observed.lockExpiresAt)]
          : []),
      ],
    };
  }
  const record: IdemRecord = {
    state: 'IN_PROGRESS',
    requestHash: args.requestHash,
    reserved: args.reserved,
    lockExpiresAt,
    expiresAt,
  };
  try {
    await db.put(idempotencyRecordToItem(args.sub, args.idempotencyKey, record), cond);
  } catch (error) {
    if (error instanceof ConditionFailed) return { acquired: false };
    throw error;
  }
  return { acquired: true, lockExpiresAt };
}

/**
 * Stores the IDs the handler reserved, before any resource write (12.6). Only the
 * holder of the lock (same `lockExpiresAt`) may write. Returns `false` when the lock
 * was lost.
 */
export async function saveReservedIds(
  db: Db,
  args: {
    readonly sub: string;
    readonly idempotencyKey: string;
    readonly lockExpiresAt: number;
    readonly reserved: ReservedIds;
  },
): Promise<boolean> {
  return conditionalUpdate(db, args, { set: { reserved: args.reserved } });
}

/**
 * Completes the record: 2xx and non-retryable 4xx become `COMPLETED` with the status
 * and body (a repeat replays exactly that); retryable failures become `RETRYABLE`
 * and keep their reserved IDs. Only the lock holder may complete. Returns `false`
 * when the lock was lost.
 */
export async function completeIdempotency(
  db: Db,
  args: {
    readonly sub: string;
    readonly idempotencyKey: string;
    readonly lockExpiresAt: number;
    readonly outcome: CompletionOutcome;
  },
): Promise<boolean> {
  const { outcome } = args;
  return conditionalUpdate(
    db,
    args,
    outcome.retryable
      ? { set: { state: 'RETRYABLE' }, remove: [LOCK_ATTRIBUTE] }
      : {
          set: { state: 'COMPLETED', status: outcome.status, body: outcome.body },
          remove: [LOCK_ATTRIBUTE, 'reserved'],
        },
  );
}

async function conditionalUpdate(
  db: Db,
  args: { sub: string; idempotencyKey: string; lockExpiresAt: number },
  update: { set: Record<string, unknown>; remove?: string[] },
): Promise<boolean> {
  try {
    await db.update(idempotencyRecordKey(args.sub, args.idempotencyKey), update, {
      kind: 'and',
      conditions: [
        equals(STATE_ATTRIBUTE, 'IN_PROGRESS'),
        equals(LOCK_ATTRIBUTE, args.lockExpiresAt),
      ],
    });
    return true;
  } catch (error) {
    if (error instanceof ConditionFailed) return false;
    throw error;
  }
}

function toRecord(item: Item): IdemRecord {
  const { state, requestHash, expiresAt } = item;
  if (typeof requestHash !== 'string' || typeof expiresAt !== 'number') {
    throw new TypeError('malformed Idempotency_Record');
  }
  if (state === 'COMPLETED') {
    const { status, body } = item;
    if (typeof status !== 'number' || typeof body !== 'string') {
      throw new TypeError('malformed Idempotency_Record');
    }
    return { state, requestHash, status, body, expiresAt };
  }
  const reserved = item['reserved'];
  if (typeof reserved !== 'object' || reserved === null) {
    throw new TypeError('malformed Idempotency_Record');
  }
  const ids = reserved as ReservedIds;
  if (state === 'RETRYABLE') return { state, requestHash, reserved: ids, expiresAt };
  const lockExpiresAt = item[LOCK_ATTRIBUTE];
  if (state === 'IN_PROGRESS' && typeof lockExpiresAt === 'number') {
    return { state, requestHash, reserved: ids, lockExpiresAt, expiresAt };
  }
  throw new TypeError('malformed Idempotency_Record');
}
