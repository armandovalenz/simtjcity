// Property 53 (design "Correctness Properties", RF-33; Requirement 26.21):
// A deleted record relabelled to another status is rejected (TypeScript).
//
// For any valid `ProjectDeletionRecord` with `status` DELETED, changing ONLY the
// `status` to another value in {DELETING, FAILED} — while leaving every coupled
// field (`finishedAt`, `deletedObjectCount`, `deletedItemCount`, `expiresAt`,
// `failure`) exactly as the DELETED record had them — makes `parseContract`
// reject the document. A DELETED record carries `finishedAt`, both counts and
// `expiresAt`, and no `failure`; those fields are precisely the ones RF-33
// couples to the status, so relabelling without rewriting them must break the
// coupling:
//
//   → DELETING: `finishedAt` is now forbidden (RF-33a) and the first present
//     count/expiry field, `deletedObjectCount`, is now forbidden (RF-33b). The
//     reported path set therefore includes `/finishedAt` and
//     `/deletedObjectCount`.
//   → FAILED: `finishedAt` is still allowed, but `deletedObjectCount` is now
//     forbidden (RF-33b) and a `failure` is now required (RF-33c). The reported
//     path set therefore includes `/deletedObjectCount` and `/failure`.
//
// RF-33b walks `deletedObjectCount`, `deletedItemCount`, `expiresAt` in order and
// emits at most one issue at the first offending field (DC-20); on a DELETED
// record all three are present, so that first field is always
// `deletedObjectCount`. Each check reports on its own path, so the asserted paths
// are a subset of the reported set, which is what Property 53 states ("the paths
// include ...").
//
// The valid DELETED base is drawn from the package's own
// `projectDeletionRecordArbitrary`, filtered to DELETED, so the control is always
// a schema-valid, RF-33/RF-34/RF-15-correct record before relabelling.
//
// Validates: Requirements 26.21

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { projectDeletionRecordArbitrary } from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';

/** A valid `ProjectDeletionRecord` whose `status` is DELETED. */
const deletedRecordArbitrary = projectDeletionRecordArbitrary.filter(
  (record): record is typeof record & { status: 'DELETED' } => record.status === 'DELETED',
);

/** The replacement statuses a DELETED record can be relabelled to (26.21). */
const replacementStatusArbitrary = fc.constantFrom('DELETING', 'FAILED');

/** The paths Property 53 requires in the reported field errors, per replacement. */
const REQUIRED_PATHS: Record<'DELETING' | 'FAILED', readonly string[]> = {
  DELETING: ['/finishedAt', '/deletedObjectCount'],
  FAILED: ['/deletedObjectCount', '/failure'],
};

describe('Feature: data-contracts', () => {
  it('Property 53: A deleted record relabelled to another status is rejected (Validates: Requirements 26.21)', () => {
    fc.assert(
      fc.property(
        deletedRecordArbitrary,
        replacementStatusArbitrary,
        (deleted, replacement) => {
          // The control: the unmodified DELETED record is accepted.
          expect(parseContract('ProjectDeletionRecord', deleted).ok).toBe(true);

          // Relabel ONLY `status`; every coupled field keeps its DELETED value.
          const relabelled = { ...deleted, status: replacement };

          const result = parseContract('ProjectDeletionRecord', relabelled);
          expect(result.ok).toBe(false);
          if (result.ok) return;

          // A failed base-shape parse would short-circuit the refinement, so the
          // top-level code is the refinement rejection VALIDATION_ERROR.
          expect(result.issues.code).toBe('VALIDATION_ERROR');

          // The required paths for this replacement are a subset of the reported
          // paths (Property 53: "the paths include ...").
          const reported = new Set(result.issues.fieldErrors.map((e) => e.path));
          for (const path of REQUIRED_PATHS[replacement]) {
            expect(reported.has(path)).toBe(true);
          }
        },
      ),
    );
  });
});
