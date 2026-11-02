// ProjectDeletionRecord (Requirements 1.1, 26.1–26.11; design "Project, study
// area, network", DC-17, DC-18, DC-20, RF-15, RF-33, RF-34). The record is the
// stored metadata item that tracks the cascade deletion of one project. It lives
// outside the project's own partition (A-26), so the cascade never deletes it.
//
// A deletion moves through three statuses (`PROJECT_DELETION_STATUSES`):
//   DELETING — in progress: `finishedAt`, the counts, `expiresAt` and `failure`
//              are all absent.
//   DELETED  — finished: `finishedAt`, `deletedObjectCount`, `deletedItemCount`
//              and `expiresAt` are present (and `expiresAt` is the DynamoDB TTL
//              exactly `projectDeletionExpiresAt(finishedAt)`); `failure` absent.
//   FAILED   — finished with an error: `finishedAt` and `failure` present; the
//              counts and `expiresAt` absent, so TTL never removes it and the
//              Admin can restart the deletion.
//
// `expiresAt` is Epoch_Seconds, not a UtcTimestamp (1.7), because it is the
// Projects_Table TTL attribute, which DynamoDB reads as a Unix epoch-seconds
// number (A-26).
//
// Refinements:
// - RF-33 (26.7, 26.8, 26.9): the status coupling, as three independent checks
//   emitting at most one issue each (DC-20): (a) `finishedAt`, (b) the first
//   `deletedObjectCount`/`deletedItemCount`/`expiresAt` field that breaks the
//   presence rule, (c) `failure`.
// - RF-34 (26.10, 26.11): the time arithmetic, in epoch milliseconds, not string
//   comparison: `finishedAt` is at or after `startedAt`, and for a DELETED record
//   `expiresAt` equals `projectDeletionExpiresAt(finishedAt)`.
// - RF-15 (26.5): `failure.retryable` equals `ERROR_CODE_TABLE[code].retryable`.

import { z } from 'zod';
import { PROJECT_DELETION_RECORD_RETENTION_SECONDS } from '../constants/bounds.js';
import { ErrorCodeSchema, refineRetryable } from '../errors/envelope.js';
import { boundedInt, boundedSafeInt } from '../primitives/bounded.js';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import {
  UtcTimestampSchema,
  epochMillisOfValidTimestamp,
  utcTimestampToEpochMillis,
  type UtcTimestamp,
} from '../primitives/time.js';

/** The deletion lifecycle statuses (26.2). */
export const PROJECT_DELETION_STATUSES = ['DELETING', 'DELETED', 'FAILED'] as const;

export type ProjectDeletionStatus = (typeof PROJECT_DELETION_STATUSES)[number];

/** A deletion status value (26.2). */
export const ProjectDeletionStatusSchema = z.enum(PROJECT_DELETION_STATUSES);

/**
 * The Epoch_Seconds a DELETED record expires (26.11): the floor of the finished
 * time in seconds, plus the retention window. Dropping milliseconds is the
 * "rounded down" rule of 26.11. The argument is validated against
 * `UtcTimestampSchema`, so a malformed string throws `ContractValidationError`
 * without ever appearing in the message; the RF-34 refinement calls the internal
 * unchecked variant below because the base shape has already passed.
 *
 * `geospatial-persistence` calls this when it writes a DELETED record, so the
 * stored TTL and the schema rule use one definition and cannot disagree.
 */
export function projectDeletionExpiresAt(finishedAt: UtcTimestamp): number {
  return (
    Math.floor(utcTimestampToEpochMillis(finishedAt) / 1_000) +
    PROJECT_DELETION_RECORD_RETENTION_SECONDS
  );
}

/** Internal variant for RF-34: the argument already matched the timestamp pattern. */
function expiresAtOfValidTimestamp(finishedAt: string): number {
  return (
    Math.floor(epochMillisOfValidTimestamp(finishedAt) / 1_000) +
    PROJECT_DELETION_RECORD_RETENTION_SECONDS
  );
}

/**
 * The `ProjectDeletionRecord.failure` object (26.5): exactly a `code` and a
 * `retryable`, both required. Strict, so `message`, `stack`, `cause` and any
 * other key is rejected like `ErrorEnvelope`. RF-15 ties `retryable` to the code
 * table.
 */
export const ProjectDeletionFailureSchema = z.strictObject({
  code: ErrorCodeSchema,
  retryable: z.boolean(),
});

export type ProjectDeletionFailure = z.infer<typeof ProjectDeletionFailureSchema>;

const ProjectDeletionRecordBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ProjectDeletionRecord'),
  projectId: ID_SCHEMAS.prj,
  status: ProjectDeletionStatusSchema,
  /** Cognito `sub` of the Admin who requested the deletion (26.1). */
  requestedBy: UuidSchema,
  startedAt: UtcTimestampSchema,
  correlationId: UuidSchema,
  /** Present when DELETED or FAILED, absent when DELETING (RF-33). */
  finishedAt: UtcTimestampSchema.optional(),
  /**
   * Present exactly when DELETED (RF-33). Bounded by `MAX_DELETED_COUNT`, which
   * is `Number.MAX_SAFE_INTEGER`, so the ceiling is the implicit safe-integer
   * range that `boundedSafeInt` emits without an `x-simtj-bound` (20.2), exactly
   * as `RunEvent.sequence` does for `MAX_EVENT_SEQUENCE`.
   */
  deletedObjectCount: boundedSafeInt(0).optional(),
  /** Present exactly when DELETED (RF-33). Bounded by `MAX_DELETED_COUNT` (see above). */
  deletedItemCount: boundedSafeInt(0).optional(),
  /** Present exactly when FAILED (RF-33). */
  failure: ProjectDeletionFailureSchema.optional(),
  /** The DynamoDB TTL, Epoch_Seconds; present exactly when DELETED (RF-33, RF-34). */
  expiresAt: boundedInt(0, 'MAX_EPOCH_SECONDS').optional(),
});

/**
 * The `ProjectDeletionRecord` Contract (26.1) with RF-33, RF-34 and RF-15 applied
 * in refinement-register order. Each check emits at most one issue, so a record
 * that breaks several rules reports one issue per broken rule, and the reported
 * path set does not depend on check order (DC-20).
 */
export const ProjectDeletionRecordSchema = ProjectDeletionRecordBaseSchema.superRefine(
  (value, ctx) => {
    const isDeleting = value.status === 'DELETING';
    const isDeleted = value.status === 'DELETED';
    const isFailed = value.status === 'FAILED';

    // --- RF-33 (26.7, 26.8, 26.9): status coupling, three independent checks ---
    // (a) finishedAt: absent when DELETING, present when DELETED or FAILED.
    const hasFinishedAt = value.finishedAt !== undefined;
    if (isDeleting) {
      if (hasFinishedAt) {
        addRefinementIssue(
          ctx,
          ['finishedAt'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A record still deleting has no finished time.',
        );
      }
    } else if (!hasFinishedAt) {
      addRefinementIssue(
        ctx,
        ['finishedAt'],
        { fieldCode: 'REQUIRED' },
        'A finished record has a finished time.',
      );
    }

    // (b) deletedObjectCount, deletedItemCount, expiresAt, walked in that order.
    // When DELETED, the first absent field fails; otherwise the first present
    // field fails. At most one issue (DC-20).
    const countFields: readonly ['deletedObjectCount' | 'deletedItemCount' | 'expiresAt', boolean][] =
      [
        ['deletedObjectCount', value.deletedObjectCount !== undefined],
        ['deletedItemCount', value.deletedItemCount !== undefined],
        ['expiresAt', value.expiresAt !== undefined],
      ];
    for (const [field, present] of countFields) {
      if (isDeleted && !present) {
        addRefinementIssue(
          ctx,
          [field],
          { fieldCode: 'REQUIRED' },
          'A deleted record records its counts and expiry.',
        );
        break;
      }
      if (!isDeleted && present) {
        addRefinementIssue(
          ctx,
          [field],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'Only a deleted record records its counts and expiry.',
        );
        break;
      }
    }

    // (c) failure: present exactly when FAILED.
    const hasFailure = value.failure !== undefined;
    if (isFailed !== hasFailure) {
      addRefinementIssue(
        ctx,
        ['failure'],
        { fieldCode: isFailed ? 'REQUIRED' : 'INVARIANT_VIOLATED' },
        'A failure is recorded exactly when the deletion failed.',
      );
    }

    // --- RF-34 (26.10, 26.11): time arithmetic, in epoch milliseconds ----------
    // (a) finishedAt is at or after startedAt. Equal times pass.
    if (hasFinishedAt && value.finishedAt !== undefined) {
      const finishedMillis = epochMillisOfValidTimestamp(value.finishedAt);
      const startedMillis = epochMillisOfValidTimestamp(value.startedAt);
      if (finishedMillis < startedMillis) {
        addRefinementIssue(
          ctx,
          ['finishedAt'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'The finished time is not before the started time.',
        );
      }
      // (b) For a DELETED record, expiresAt equals projectDeletionExpiresAt(finishedAt).
      if (isDeleted && value.expiresAt !== undefined) {
        if (value.expiresAt !== expiresAtOfValidTimestamp(value.finishedAt)) {
          addRefinementIssue(
            ctx,
            ['expiresAt'],
            { fieldCode: 'INVARIANT_VIOLATED' },
            'The expiry is the retention window after the finished time.',
          );
        }
      }
    }

    // --- RF-15 (26.5): failure.retryable matches the error code table ----------
    if (value.failure !== undefined) {
      refineRetryable(ctx, ['failure', 'retryable'], value.failure.code, value.failure.retryable);
    }
  },
);

export type ProjectDeletionRecord = z.infer<typeof ProjectDeletionRecordSchema>;
