// Inputs for the validation properties: valid patch sets, defective ones, a mix of both, and
// arbitrary non-patch-set values.
import fc from 'fast-check';
import type { NetworkContext } from '../network-context.js';
import { ISSUE_CODES } from '../issue-codes.js';
import { arbDefectivePatchSetFor } from './defects.js';
import { arbPatchSetFor } from './edits.js';

type PatchSetLike = {
  schemaVersion: unknown;
  baseNetworkRevisionId: unknown;
  operations: unknown[];
};

const isPatchSetLike = (value: unknown): value is PatchSetLike =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as { operations?: unknown }).operations);

/** A patch set (valid, defective, or both mixed) whose `operations` can be permuted. */
export function arbPatchSetLikeFor(ctx: NetworkContext): fc.Arbitrary<PatchSetLike> {
  const defective = fc
    .constantFrom(...ISSUE_CODES)
    .chain((code) => arbDefectivePatchSetFor(ctx, code))
    .map((defect) => defect?.patchSet)
    .filter(isPatchSetLike);
  return fc.oneof(
    arbPatchSetFor(ctx) as fc.Arbitrary<PatchSetLike>,
    defective,
    fc.tuple(arbPatchSetFor(ctx), defective).map(([valid, bad]) => ({
      ...valid,
      operations: [...valid.operations, ...bad.operations],
    })),
  );
}

/** Anything at all: the validator is total. */
export function arbAnyInputFor(ctx: NetworkContext): fc.Arbitrary<unknown> {
  return fc.oneof(
    arbPatchSetLikeFor(ctx),
    fc.anything(),
    fc.constant(undefined),
    fc.constant(null),
  );
}
