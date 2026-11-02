// Property 47 (design "Correctness Properties"; Requirements 26.14, 26.15,
// 26.17): the two DynamoDB deletion key values are distinct across distinct
// project IDs and strip back to the original ID.
//
// Distinctness is interesting precisely when one `projectId` is a string prefix
// of another (for example `prj-a` and `prj-ab`): a naive concatenation with no
// separator could in principle let two different IDs collide once a fixed prefix
// is prepended. `projectId` can never contain the `#` used by the
// `PROJECTDELETION#` / `PROJECTITEMS#` prefixes (its `prj-` pattern allows only
// `[a-z0-9-]`), so prepending that prefix is injective and stripping it back is
// its exact inverse. The generator draws pairs so that about half of them have
// the first ID as a string prefix of the second, to concentrate on that case.
//
// Validates: Requirements 26.14, 26.15, 26.17.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PROJECT_DELETION_PK_PREFIX,
  PROJECT_DELETION_SK,
  PROJECT_ITEMS_PK_PREFIX,
  projectDeletionRecordKey,
  projectItemsPartitionValue,
} from './keys.js';

/**
 * A valid `projectId`: `prj-` followed by `[a-z0-9][a-z0-9-]{0,47}`. The suffix
 * is kept short here so that prefix-pair extensions stay within the 48-character
 * suffix bound.
 */
const idSuffix = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,15}$/);
const projectIdArbitrary = idSuffix.map((suffix) => `prj-${suffix}`);

/**
 * A pair of distinct valid `projectId` values. With roughly even odds the pair
 * is a string-prefix pair — the first ID is a strict prefix of the second,
 * because the second is the first plus a non-empty extra `[a-z0-9-]` run — and
 * otherwise the pair is two independently drawn IDs. Either way the two are
 * filtered to be distinct.
 */
const projectIdPairArbitrary = fc
  .oneof(
    // Prefix pair: b = a + non-empty extension, so a is a string prefix of b.
    fc
      .tuple(projectIdArbitrary, fc.stringMatching(/^[a-z0-9-]{1,15}$/))
      .map(([a, extra]) => [a, `${a}${extra}`] as const),
    // Unrelated pair: two independent IDs.
    fc.tuple(projectIdArbitrary, projectIdArbitrary),
  )
  .filter(([a, b]) => a !== b);

describe('Feature: data-contracts', () => {
  it('Property 47: Deletion key values are distinct and strip back to the project ID (TypeScript) (Validates: Requirements 26.14, 26.15, 26.17)', () => {
    // Distinctness across two distinct project IDs (26.17).
    fc.assert(
      fc.property(projectIdPairArbitrary, ([a, b]) => {
        expect(a).not.toBe(b);

        const itemsA = projectItemsPartitionValue({ projectId: a });
        const itemsB = projectItemsPartitionValue({ projectId: b });
        expect(itemsA).not.toBe(itemsB);

        const pkA = projectDeletionRecordKey({ projectId: a }).PK;
        const pkB = projectDeletionRecordKey({ projectId: b }).PK;
        expect(pkA).not.toBe(pkB);
      }),
    );

    // Strip-back: removing the fixed prefix returns the original ID, and the
    // deletion record SK is the fixed META sort key (26.14, 26.15).
    fc.assert(
      fc.property(projectIdArbitrary, (projectId) => {
        const itemsValue = projectItemsPartitionValue({ projectId });
        expect(itemsValue.startsWith(PROJECT_ITEMS_PK_PREFIX)).toBe(true);
        expect(itemsValue.slice(PROJECT_ITEMS_PK_PREFIX.length)).toBe(projectId);

        const deletionKey = projectDeletionRecordKey({ projectId });
        expect(deletionKey.PK.startsWith(PROJECT_DELETION_PK_PREFIX)).toBe(true);
        expect(deletionKey.PK.slice(PROJECT_DELETION_PK_PREFIX.length)).toBe(projectId);
        expect(deletionKey.SK).toBe(PROJECT_DELETION_SK);
      }),
    );
  });
});
