// Property 14 (design "Correctness Properties"; Requirements 4.9, 4.10):
// Version and patch set consistency. For any `ScenarioVersion` and `PatchSet`,
// `checkVersionMatchesPatchSet` returns `NETWORK_REVISION_MISMATCH` at
// `/networkRevisionId` (alone) exactly when the version's `networkRevisionId`
// differs from the patch set's `baseNetworkRevisionId`; otherwise
// `PATCH_SET_MISMATCH` at `/operationCount` exactly when the version's
// `operationCount` differs from the number of operations in the patch set; and
// `[]` otherwise. The network check precedes the count check, so when both
// mismatch only `NETWORK_REVISION_MISMATCH` is returned.
//
// The generator drives all four cells of the (network match?) × (count match?)
// grid: it draws a base version and patch set, then independently chooses
// whether to force each field to match or mismatch. This guarantees the
// both-mismatch case appears, which is the one that proves the precedence.
//
// The reference below re-implements the 4.9/4.10 rule independently of the
// function under test, so the test does not merely mirror the implementation.
//
// Validates: Requirements 4.9, 4.10

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  patchSetArbitrary,
  scenarioVersionArbitrary,
} from '../testing/arbitraries.js';
import {
  checkVersionMatchesPatchSet,
  type ScenarioVersion,
  type VersionPatchSetError,
} from './scenario-version.js';
import type { PatchSet } from './patch-set.js';

/**
 * Independent reference for the 4.9/4.10 rule. The network revision is checked
 * first; only when it agrees is the operation count checked. An empty array
 * means the version and patch set agree.
 */
function referenceCheck(version: ScenarioVersion, patchSet: PatchSet): VersionPatchSetError[] {
  if (version.networkRevisionId !== patchSet.baseNetworkRevisionId) {
    return [{ code: 'NETWORK_REVISION_MISMATCH', path: '/networkRevisionId' }];
  }
  if (version.operationCount !== patchSet.operations.length) {
    return [{ code: 'PATCH_SET_MISMATCH', path: '/operationCount' }];
  }
  return [];
}

describe('Feature: data-contracts', () => {
  it('Property 14: Version and patch set consistency (Validates: Requirements 4.9, 4.10)', () => {
    fc.assert(
      fc.property(
        scenarioVersionArbitrary,
        patchSetArbitrary,
        fc.boolean(),
        fc.boolean(),
        (rawVersion, rawPatchSet, networkMatches, countMatches) => {
          const version = rawVersion as unknown as ScenarioVersion;
          const basePatchSet = rawPatchSet as unknown as PatchSet;

          // Force the network revision to agree or disagree with the version.
          const baseNetworkRevisionId = networkMatches
            ? version.networkRevisionId
            : `${version.networkRevisionId}-x`;

          // Force operationCount to agree or disagree with operations.length.
          // The patch set's own operation list is kept as generated; only the
          // version's declared count is adjusted, since the count rule compares
          // operationCount against operations.length.
          const operationCount = countMatches
            ? basePatchSet.operations.length
            : basePatchSet.operations.length + 1;

          const patchSet: PatchSet = { ...basePatchSet, baseNetworkRevisionId };
          const adjustedVersion: ScenarioVersion = { ...version, operationCount };

          const actual = checkVersionMatchesPatchSet(adjustedVersion, patchSet);
          const expected = referenceCheck(adjustedVersion, patchSet);

          expect(actual).toEqual(expected);

          // Explicit branch assertions, including the precedence of the network
          // check over the count check when both mismatch.
          if (!networkMatches) {
            expect(actual).toEqual([
              { code: 'NETWORK_REVISION_MISMATCH', path: '/networkRevisionId' },
            ]);
          } else if (!countMatches) {
            expect(actual).toEqual([{ code: 'PATCH_SET_MISMATCH', path: '/operationCount' }]);
          } else {
            expect(actual).toEqual([]);
          }
        },
      ),
    );
  });
});
