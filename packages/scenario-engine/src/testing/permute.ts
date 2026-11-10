// Permutation generator shared by the order-independence properties (7, 8, 12).

import fc from 'fast-check';

/** A patch set paired with a random reordering of its operations. */
export function withPermutation<P extends { operations: readonly unknown[] }>(
  patchSet: P,
): fc.Arbitrary<{ original: P; permuted: P }> {
  const n = patchSet.operations.length;
  return fc
    .shuffledSubarray([...patchSet.operations], { minLength: n, maxLength: n })
    .map((operations) => ({ original: patchSet, permuted: { ...patchSet, operations } }));
}
