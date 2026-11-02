// Property 49 (design "Correctness Properties"; Requirements 26.7, 26.8, 26.9,
// 26.10, 26.11, 26.18): a `ProjectDeletionRecord` is accepted exactly when the
// status coupling of RF-33, the time arithmetic of RF-34 and the `retryable`
// rule of RF-15 all hold together.
//
// The generator draws a status and an independent presence pattern for every
// status-dependent field (`finishedAt`, `deletedObjectCount`, `deletedItemCount`,
// `expiresAt`, `failure`), plus the raw values that RF-34 and RF-15 constrain:
// the started/finished instants (so `finishedAt` can land before or after
// `startedAt`), the stored `expiresAt` (so it can match or miss the retention
// window) and the failure `retryable` flag (so it can match or miss the error
// code table). Every other field is held valid, so acceptance turns only on the
// coupling. The reference predicate is written here from the requirement text,
// without calling the package's helpers (`projectDeletionExpiresAt`,
// `utcTimestampToEpochMillis` or the refinement functions); the only package
// value it reads is the error code table, which is data, not validation logic.
//
// Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PROJECT_DELETION_RECORD_RETENTION_SECONDS } from '../constants/bounds.js';
import { ERROR_CODES, ERROR_CODE_TABLE } from '../errors/codes.js';
import { PROJECT_DELETION_STATUSES } from './project-deletion.js';
import { parseContract } from '../validate.js';

const UUID = '11111111-2222-3333-4444-555555555555';
const PROJECT_ID = 'prj-tijuana';

const present = fc.boolean();

// A started instant kept well inside the UtcTimestamp range so that every
// derived `expiresAt` stays within 0..MAX_EPOCH_SECONDS and no base-shape bound
// ever masks the coupling under test. Milliseconds are included so the
// floor-to-seconds step of RF-34/26.11 is exercised.
const startedMillisArbitrary = fc.integer({
  min: Date.UTC(1970, 0, 2, 0, 0, 0),
  max: Date.UTC(3000, 0, 1, 0, 0, 0),
});

// A non-negative gap gives a finishedAt at or after startedAt; a small negative
// gap lets finishedAt fall before startedAt (RF-34a). Kept coarse enough that
// flooring to seconds does not accidentally equalise a sub-second difference.
const elapsedMillisArbitrary = fc.integer({ min: -5_000, max: 86_400_000 });

/** Reference expiry: floor(finished epoch millis / 1000) + retention (26.11). */
function expectedExpiresAt(finishedMillis: number): number {
  return Math.floor(finishedMillis / 1_000) + PROJECT_DELETION_RECORD_RETENTION_SECONDS;
}

describe('Feature: data-contracts', () => {
  it('Property 49: Deletion record acceptance follows the status coupling (TypeScript) (Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PROJECT_DELETION_STATUSES),
        present, // finishedAt present?
        present, // deletedObjectCount present?
        present, // deletedItemCount present?
        present, // expiresAt present?
        present, // failure present?
        startedMillisArbitrary,
        elapsedMillisArbitrary,
        // When expiresAt is present, either store the correct retention value or
        // perturb it by one second (RF-34b).
        fc.boolean(),
        fc.constantFrom(...ERROR_CODES),
        // When failure is present, either store the table-correct retryable or
        // its negation (RF-15).
        fc.boolean(),
        (
          status,
          hasFinishedAt,
          hasObjectCount,
          hasItemCount,
          hasExpiresAt,
          hasFailure,
          startedMillis,
          elapsedMillis,
          expiresAtCorrect,
          failureCode,
          retryableCorrect,
        ) => {
          const finishedMillis = startedMillis + elapsedMillis;
          const startedAt = new Date(startedMillis).toISOString();
          const finishedAt = new Date(finishedMillis).toISOString();

          const doc: Record<string, unknown> = {
            schemaVersion: '1.0.0',
            projectId: PROJECT_ID,
            status,
            requestedBy: UUID,
            startedAt,
            correlationId: UUID,
          };
          if (hasFinishedAt) doc['finishedAt'] = finishedAt;
          if (hasObjectCount) doc['deletedObjectCount'] = 7;
          if (hasItemCount) doc['deletedItemCount'] = 3;
          if (hasExpiresAt) {
            const correct = expectedExpiresAt(finishedMillis);
            doc['expiresAt'] = expiresAtCorrect ? correct : correct + 1;
          }
          if (hasFailure) {
            const tableRetryable = ERROR_CODE_TABLE[failureCode].retryable;
            doc['failure'] = {
              code: failureCode,
              retryable: retryableCorrect ? tableRetryable : !tableRetryable,
            };
          }

          const isDeleting = status === 'DELETING';
          const isDeleted = status === 'DELETED';
          const isFailed = status === 'FAILED';

          // --- RF-33 (26.7, 26.8, 26.9): status coupling -----------------------
          // (a) finishedAt: absent when DELETING, present otherwise.
          const finishedAtOk = isDeleting ? !hasFinishedAt : hasFinishedAt;
          // (b) counts and expiresAt: all present exactly when DELETED.
          const countsOk =
            isDeleted === hasObjectCount &&
            isDeleted === hasItemCount &&
            isDeleted === hasExpiresAt;
          // (c) failure: present exactly when FAILED.
          const failureOk = isFailed === hasFailure;

          // --- RF-34 (26.10, 26.11): time arithmetic ---------------------------
          // (a) finishedAt at or after startedAt. Compared in epoch milliseconds,
          //     which for canonical ISO strings equals the millis they were built
          //     from. Only relevant when finishedAt is present.
          const chronologyOk = !hasFinishedAt || finishedMillis >= startedMillis;
          // (b) for a DELETED record with both finishedAt and expiresAt present,
          //     expiresAt equals the retention window after finishedAt.
          const expiresValueOk =
            !(isDeleted && hasFinishedAt && hasExpiresAt) || expiresAtCorrect;

          // --- RF-15 (26.5): failure.retryable matches the error code table ----
          const retryableOk = !hasFailure || retryableCorrect;

          const expected =
            finishedAtOk &&
            countsOk &&
            failureOk &&
            chronologyOk &&
            expiresValueOk &&
            retryableOk;

          expect(parseContract('ProjectDeletionRecord', doc).ok).toBe(expected);
        },
      ),
    );
  });
});
